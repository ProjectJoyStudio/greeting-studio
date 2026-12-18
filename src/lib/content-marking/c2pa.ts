// Server-side inspection of C2PA content credentials, without any outside service.
// It locates the manifest store in the file and checks, for the active manifest:
//   1. every assertion the claim lists is present and has the listed hash,
//   2. the hard binding (c2pa.hash.data) matches the file's bytes,
//   3. the COSE signature over the claim verifies with the signer's certificate.
// Not evaluated: whether the signer is on a trust list, certificate validity dates, revocation and
// time-stamps (`trust` is always "not_evaluated"). Bindings other than c2pa.hash.data (video box
// hashes) cannot be checked here and give "unverifiable" — never "valid".
import { sha256, sha384, sha512 } from "@noble/hashes/sha2.js";
import type { FileFormat } from "./formats";
import { C2PA_IMPOSSIBLE, C2PA_READABLE } from "./formats";

export type CredentialState = "valid" | "incomplete" | "invalid" | "unverifiable" | "missing";

export interface CredentialsInspection {
  state: CredentialState;
  reasons: string[];
  // Meaningful only when state is "valid".
  indicatesAi: boolean;
  digitalSourceTypes: string[];
  // Watermarks the signed manifest says the file carries (soft-binding algorithms).
  softBindings: string[];
  signer: string | null;
  claimGenerator: string | null;
  signatureAlg: string | null;
  manifests: number;
  trust: "not_evaluated";
}

// ---- bytes ------------------------------------------------------------------------------------

const at = (b: Uint8Array, i: number): number => {
  if (i < 0 || i >= b.length) throw new Error("out_of_range");
  return b[i] ?? 0;
};
const u16 = (b: Uint8Array, i: number): number => (at(b, i) << 8) | at(b, i + 1);
const u32 = (b: Uint8Array, i: number): number => at(b, i) * 0x1000000 + ((at(b, i + 1) << 16) | (at(b, i + 2) << 8) | at(b, i + 3));
const u32le = (b: Uint8Array, i: number): number => at(b, i + 3) * 0x1000000 + ((at(b, i + 2) << 16) | (at(b, i + 1) << 8) | at(b, i));
const u64 = (b: Uint8Array, i: number): number => {
  const hi = u32(b, i);
  if (hi > 0x1fffff) throw new Error("too_large");
  return hi * 0x100000000 + u32(b, i + 4);
};
const ascii = (b: Uint8Array, i: number, n: number): string => {
  let s = "";
  for (let k = 0; k < n; k++) s += String.fromCharCode(at(b, i + k));
  return s;
};
const cut = (b: Uint8Array, from: number, to: number): Uint8Array => {
  if (from < 0 || to > b.length || from > to) throw new Error("out_of_range");
  return b.subarray(from, to);
};
function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let p = 0;
  for (const part of parts) { out.set(part, p); p += part.length; }
  return out;
}
const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

// ---- CBOR (definite lengths, as C2PA writes it) -----------------------------------------------

export type Cbor = number | string | boolean | null | undefined | Uint8Array | Cbor[] | Map<Cbor, Cbor> | { tag: number; value: Cbor };

export function decodeCbor(bytes: Uint8Array): Cbor {
  const r = { p: 0 };
  const read = (depth: number): Cbor => {
    if (depth > 64) throw new Error("cbor_depth");
    const first = at(bytes, r.p++);
    const major = first >> 5;
    const info = first & 31;
    if (major === 7) {
      if (info === 20) return false;
      if (info === 21) return true;
      if (info === 22) return null;
      if (info === 23) return undefined;
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      if (info === 26) { const v = view.getFloat32(r.p); r.p += 4; return v; }
      if (info === 27) { const v = view.getFloat64(r.p); r.p += 8; return v; }
      if (info === 25) {
        const h = u16(bytes, r.p); r.p += 2;
        const e = (h >> 10) & 31; const f = h & 1023; const s = h & 0x8000 ? -1 : 1;
        return s * (e === 0 ? f * 2 ** -24 : e === 31 ? (f ? NaN : Infinity) : (f + 1024) * 2 ** (e - 25));
      }
      if (info === 24) return at(bytes, r.p++);
      if (info < 20) return info;
      throw new Error("cbor_unsupported");
    }
    let arg: number;
    if (info < 24) arg = info;
    else if (info === 24) arg = at(bytes, r.p++);
    else if (info === 25) { arg = u16(bytes, r.p); r.p += 2; }
    else if (info === 26) { arg = u32(bytes, r.p); r.p += 4; }
    else if (info === 27) { arg = u64(bytes, r.p); r.p += 8; }
    else throw new Error("cbor_unsupported");
    switch (major) {
      case 0: return arg;
      case 1: return -1 - arg;
      case 2: { const v = cut(bytes, r.p, r.p + arg); r.p += arg; return v; }
      case 3: { const v = new TextDecoder().decode(cut(bytes, r.p, r.p + arg)); r.p += arg; return v; }
      case 4: { const v: Cbor[] = []; for (let i = 0; i < arg; i++) v.push(read(depth + 1)); return v; }
      case 5: { const v = new Map<Cbor, Cbor>(); for (let i = 0; i < arg; i++) { const k = read(depth + 1); v.set(k, read(depth + 1)); } return v; }
      default: return { tag: arg, value: read(depth + 1) };
    }
  };
  return read(0);
}
const asMap = (v: Cbor): Map<Cbor, Cbor> => (v instanceof Map ? v : new Map());
const asList = (v: Cbor): Cbor[] => (Array.isArray(v) ? v : []);
const asText = (v: Cbor): string | null => (typeof v === "string" ? v : null);
const asBytes = (v: Cbor): Uint8Array | null => (v instanceof Uint8Array ? v : null);

// ---- JUMBF ------------------------------------------------------------------------------------

interface Box { type: string; start: number; body: number; end: number }
interface SuperBox { kind: string; label: string; box: Box; children: SuperBox[]; content: Box[] }

function listBoxes(b: Uint8Array, from: number, to: number): Box[] {
  const out: Box[] = [];
  let p = from;
  while (p + 8 <= to) {
    let len = u32(b, p);
    let body = p + 8;
    if (len === 1) { len = u64(b, p + 8); body = p + 16; } else if (len === 0) len = to - p;
    if (len < body - p || p + len > to) throw new Error("box_malformed");
    out.push({ type: ascii(b, p + 4, 4), start: p, body, end: p + len });
    p += len;
  }
  return out;
}

function readSuper(b: Uint8Array, box: Box, depth = 0): SuperBox {
  if (depth > 8) throw new Error("box_depth");
  const inner = listBoxes(b, box.body, box.end);
  const desc = inner[0];
  if (!desc || desc.type !== "jumd") throw new Error("box_malformed");
  const kind = ascii(b, desc.body, 4);
  const toggles = at(b, desc.body + 16);
  let label = "";
  if (toggles & 2) {
    let q = desc.body + 17;
    while (q < desc.end && at(b, q) !== 0) q++;
    label = new TextDecoder().decode(cut(b, desc.body + 17, q));
  }
  const rest = inner.slice(1);
  return {
    kind, label, box,
    children: rest.filter((x) => x.type === "jumb").map((x) => readSuper(b, x, depth + 1)),
    content: rest.filter((x) => x.type !== "jumb"),
  };
}
const cborOf = (b: Uint8Array, s: SuperBox): Uint8Array | null => {
  const c = s.content.find((x) => x.type === "cbor");
  return c ? cut(b, c.body, c.end) : null;
};

// ---- Finding the manifest store in a file -----------------------------------------------------

export interface JpegSegment { marker: number; start: number; data: Uint8Array }
// Segments before the picture data. `start` is the position of the 0xFF marker byte.
export function jpegSegments(b: Uint8Array): JpegSegment[] {
  const out: JpegSegment[] = [];
  let p = 2;
  while (p + 4 <= b.length && b[p] === 0xff) {
    const m = b[p + 1] ?? 0;
    if (m === 0xff) { p++; continue; }
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { p += 2; continue; }
    if (m === 0xda || m === 0xd9) break;
    const len = u16(b, p + 2);
    if (len < 2) throw new Error("jpeg_malformed");
    out.push({ marker: m, start: p, data: cut(b, p + 4, p + 2 + len) });
    p += 2 + len;
  }
  return out;
}

function fromJpeg(b: Uint8Array): Uint8Array | null {
  const groups = new Map<number, { z: number; first: Uint8Array; rest: Uint8Array }[]>();
  for (const s of jpegSegments(b)) {
    const d = s.data;
    if (s.marker !== 0xeb || d.length < 16 || d[0] !== 0x4a || d[1] !== 0x50) continue;
    if (ascii(d, 12, 4) !== "jumb") continue;
    const header = u32(d, 8) === 1 ? 16 : 8;
    const en = u16(d, 2);
    const list = groups.get(en) ?? [];
    list.push({ z: u32(d, 4), first: d.subarray(8), rest: d.subarray(Math.min(d.length, 8 + header)) });
    groups.set(en, list);
  }
  for (const list of groups.values()) {
    list.sort((x, y) => x.z - y.z);
    return concat(list.map((part, i) => (i === 0 ? part.first : part.rest)));
  }
  return null;
}

function fromPng(b: Uint8Array): Uint8Array | null {
  let p = 8;
  while (p + 12 <= b.length) {
    const len = u32(b, p);
    const type = ascii(b, p + 4, 4);
    if (type === "caBX") return cut(b, p + 8, p + 8 + len);
    if (type === "IEND") break;
    p += 12 + len;
  }
  return null;
}

function fromRiff(b: Uint8Array): Uint8Array | null {
  let p = 12;
  while (p + 8 <= b.length) {
    const size = u32le(b, p + 4);
    if (ascii(b, p, 4) === "C2PA") return cut(b, p + 8, p + 8 + size);
    p += 8 + size + (size & 1);
  }
  return null;
}

const C2PA_UUID = [0xd8, 0xfe, 0xc3, 0xd6, 0x1b, 0x0e, 0x48, 0x3c, 0x92, 0x97, 0x58, 0x28, 0x87, 0x7e, 0xc4, 0x81];
function fromBmff(b: Uint8Array): Uint8Array | null {
  for (const box of listBoxes(b, 0, b.length)) {
    if (box.type !== "uuid" || box.end - box.body < 24) continue;
    if (!C2PA_UUID.every((v, i) => b[box.body + i] === v)) continue;
    let q = box.body + 20;
    const from = q;
    while (q < box.end && at(b, q) !== 0) q++;
    const purpose = ascii(b, from, q - from);
    q++;
    if (purpose !== "manifest") continue;
    return cut(b, q + 8, box.end);
  }
  return null;
}

function fromMp3(b: Uint8Array): Uint8Array | null {
  if (ascii(b, 0, 3) !== "ID3") return null;
  const version = at(b, 3);
  const safe = (i: number): number => ((at(b, i) & 127) << 21) | ((at(b, i + 1) & 127) << 14) | ((at(b, i + 2) & 127) << 7) | (at(b, i + 3) & 127);
  const end = Math.min(b.length, 10 + safe(6));
  let p = 10;
  while (p + 10 <= end) {
    const id = ascii(b, p, 4);
    if (!/^[A-Z0-9]{4}$/.test(id)) break;
    const size = version >= 4 ? safe(p + 4) : u32(b, p + 4);
    const body = p + 10;
    if (id === "GEOB" && body + size <= end) {
      const wide = at(b, body) === 1 || at(b, body) === 2;
      let q = body + 1;
      const mimeFrom = q;
      while (q < body + size && at(b, q) !== 0) q++;
      const mime = ascii(b, mimeFrom, q - mimeFrom).toLowerCase();
      q++;
      // File name and description, each ended by one zero (or two for wide text).
      for (let n = 0; n < 2; n++) {
        if (wide) { while (q + 1 < body + size && !(at(b, q) === 0 && at(b, q + 1) === 0)) q += 2; q += 2; }
        else { while (q < body + size && at(b, q) !== 0) q++; q++; }
      }
      if (mime.includes("c2pa") && q <= body + size) return cut(b, q, body + size);
    }
    p = body + size;
  }
  return null;
}

export function findManifestStore(bytes: Uint8Array, format: FileFormat): Uint8Array | null {
  switch (format) {
    case "jpeg": return fromJpeg(bytes);
    case "png": return fromPng(bytes);
    case "webp": case "wav": return fromRiff(bytes);
    case "mp4": case "mov": case "m4a": return fromBmff(bytes);
    case "mp3": return fromMp3(bytes);
    default: return null;
  }
}

// ---- Validation -------------------------------------------------------------------------------

const HASHERS = { sha256, sha384, sha512 } as const;
type HashName = keyof typeof HASHERS;
const hashName = (v: Cbor): HashName | null => {
  const s = (asText(v) ?? "").toLowerCase().replace("-", "");
  return s === "sha256" || s === "sha384" || s === "sha512" ? s : null;
};

interface Der { tag: number; body: number; end: number }
function der(b: Uint8Array, p: number): Der {
  const tag = at(b, p);
  let len = at(b, p + 1);
  let head = 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n === 0 || n > 4) throw new Error("der_length");
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + at(b, p + 2 + i);
    head = 2 + n;
  }
  const end = p + head + len;
  if (end > b.length) throw new Error("der_length");
  return { tag, body: p + head, end };
}
function derStrings(b: Uint8Array, from: number, to: number, out: string[]): void {
  let p = from;
  while (p < to) {
    const t = der(b, p);
    if (t.tag & 0x20) derStrings(b, t.body, t.end, out);
    else if (t.tag === 0x0c || t.tag === 0x13 || t.tag === 0x16 || t.tag === 0x14) out.push(new TextDecoder().decode(cut(b, t.body, t.end)));
    p = t.end;
  }
}
// The public key (SubjectPublicKeyInfo) and the subject's names from an X.509 certificate.
function certificateKey(cert: Uint8Array): { spki: Uint8Array; subject: string } {
  const tbs = der(cert, der(cert, 0).body);
  let p = tbs.body;
  if (der(cert, p).tag === 0xa0) p = der(cert, p).end; // version
  for (let i = 0; i < 4; i++) p = der(cert, p).end;      // serial, algorithm, issuer, validity
  const subject = der(cert, p);
  const names: string[] = [];
  derStrings(cert, subject.body, subject.end, names);
  const spki = der(cert, subject.end);
  return { spki: cut(cert, subject.end, spki.end), subject: names.join(", ").slice(0, 200) };
}

const bstrHead = (n: number): Uint8Array =>
  n < 24 ? Uint8Array.of(0x40 | n) : n < 256 ? Uint8Array.of(0x58, n) : n < 65536 ? Uint8Array.of(0x59, n >> 8, n & 255)
    : Uint8Array.of(0x5a, (n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255);
const buffer = (u: Uint8Array): ArrayBuffer => u.slice().buffer as ArrayBuffer;

const COSE_ALGS: Record<number, { name: string; key: RsaHashedImportParams | EcKeyImportParams | { name: string }; verify: AlgorithmIdentifier | RsaPssParams | EcdsaParams }> = {
  [-7]: { name: "ES256", key: { name: "ECDSA", namedCurve: "P-256" }, verify: { name: "ECDSA", hash: "SHA-256" } },
  [-35]: { name: "ES384", key: { name: "ECDSA", namedCurve: "P-384" }, verify: { name: "ECDSA", hash: "SHA-384" } },
  [-36]: { name: "ES512", key: { name: "ECDSA", namedCurve: "P-521" }, verify: { name: "ECDSA", hash: "SHA-512" } },
  [-37]: { name: "PS256", key: { name: "RSA-PSS", hash: "SHA-256" }, verify: { name: "RSA-PSS", saltLength: 32 } },
  [-38]: { name: "PS384", key: { name: "RSA-PSS", hash: "SHA-384" }, verify: { name: "RSA-PSS", saltLength: 48 } },
  [-39]: { name: "PS512", key: { name: "RSA-PSS", hash: "SHA-512" }, verify: { name: "RSA-PSS", saltLength: 64 } },
  [-8]: { name: "EdDSA", key: { name: "Ed25519" }, verify: { name: "Ed25519" } },
};

interface SignatureCheck { result: "ok" | "bad" | "unsupported"; alg: string | null; signer: string | null }
async function checkSignature(signature: Uint8Array, claim: Uint8Array): Promise<SignatureCheck> {
  let alg: string | null = null;
  let signer: string | null = null;
  try {
    let v = decodeCbor(signature);
    if (v && typeof v === "object" && !(v instanceof Uint8Array) && !(v instanceof Map) && !Array.isArray(v)) v = v.value;
    const parts = asList(v);
    const protectedBytes = asBytes(parts[0]);
    const sig = asBytes(parts[3]);
    // C2PA signs a detached payload: the claim itself.
    if (!protectedBytes || !sig || parts.length !== 4 || (parts[2] !== null && parts[2] !== undefined)) return { result: "unsupported", alg, signer };
    const prot = asMap(protectedBytes.length ? decodeCbor(protectedBytes) : new Map());
    const open = asMap(parts[1]);
    const id = prot.get(1);
    const spec = typeof id === "number" ? COSE_ALGS[id] : undefined;
    if (!spec) return { result: "unsupported", alg, signer };
    alg = spec.name;
    const chain = prot.get(33) ?? open.get(33) ?? open.get("x5chain");
    const leaf = asBytes(chain) ?? asBytes(asList(chain)[0]);
    if (!leaf) return { result: "unsupported", alg, signer };
    const cert = certificateKey(leaf);
    signer = cert.subject || null;
    const toSign = concat([
      Uint8Array.of(0x84, 0x6a), new TextEncoder().encode("Signature1"),
      bstrHead(protectedBytes.length), protectedBytes, Uint8Array.of(0x40), bstrHead(claim.length), claim,
    ]);
    const key = await crypto.subtle.importKey("spki", buffer(cert.spki), spec.key, false, ["verify"]);
    const ok = await crypto.subtle.verify(spec.verify, key, buffer(sig), buffer(toSign));
    return { result: ok ? "ok" : "bad", alg, signer };
  } catch {
    // An unreadable certificate or a key this runtime cannot import: not checked, so not valid.
    return { result: "unsupported", alg, signer };
  }
}

const AI_SOURCE = /(?:^|\/)(trainedAlgorithmicMedia|compositeWithTrainedAlgorithmicMedia)$/;

function result(state: CredentialState, reasons: string[], more: Partial<CredentialsInspection> = {}): CredentialsInspection {
  return { indicatesAi: false, digitalSourceTypes: [], softBindings: [], signer: null, claimGenerator: null, signatureAlg: null, manifests: 0, ...more, state, reasons, trust: "not_evaluated" };
}

export async function inspectCredentials(bytes: Uint8Array, format: FileFormat): Promise<CredentialsInspection> {
  let store: Uint8Array | null;
  try {
    store = findManifestStore(bytes, format);
  } catch {
    return result("invalid", ["container_malformed"]);
  }
  if (!store) {
    if (C2PA_IMPOSSIBLE.includes(format)) return result("missing", ["format_cannot_hold_credentials"]);
    return C2PA_READABLE.includes(format) ? result("missing", ["no_manifest_store"]) : result("unverifiable", ["format_not_inspected"]);
  }

  let top: SuperBox;
  try {
    const first = listBoxes(store, 0, store.length)[0];
    if (!first || first.type !== "jumb") return result("invalid", ["manifest_store_malformed"]);
    top = readSuper(store, first);
  } catch {
    return result("invalid", ["manifest_store_malformed"]);
  }
  if (top.label !== "c2pa") return result("invalid", ["not_a_c2pa_store"]);
  const manifests = top.children.length;
  const active = top.children[manifests - 1];
  if (!active) return result("incomplete", ["no_manifest"], { manifests });

  const claimBox = active.children.find((c) => c.label.startsWith("c2pa.claim"));
  const signatureBox = active.children.find((c) => c.label === "c2pa.signature");
  const assertions = active.children.find((c) => c.label === "c2pa.assertions");
  const claimBytes = claimBox ? cborOf(store, claimBox) : null;
  const signatureBytes = signatureBox ? cborOf(store, signatureBox) : null;
  if (!claimBytes || !signatureBytes || !assertions) return result("incomplete", ["manifest_parts_missing"], { manifests });

  const reasons: string[] = [];
  let invalid = false;
  let incomplete = false;
  let unverifiable = false;
  const more: Partial<CredentialsInspection> = { manifests };
  try {
    const claim = asMap(decodeCbor(claimBytes));
    const info = asMap(asList(claim.get("claim_generator_info") ?? null)[0] ?? null);
    more.claimGenerator = (asText(info.get("name") ?? null) ?? asText(claim.get("claim_generator") ?? null))?.slice(0, 200) ?? null;
    const refs = [...asList(claim.get("assertions") ?? null), ...asList(claim.get("created_assertions") ?? null), ...asList(claim.get("gathered_assertions") ?? null)];
    if (refs.length === 0) { incomplete = true; reasons.push("no_assertions"); }

    const checked = new Map<string, Uint8Array>();
    for (const ref of refs) {
      const r = asMap(ref);
      const label = (asText(r.get("url") ?? null) ?? "").split("/").pop() ?? "";
      const expected = asBytes(r.get("hash") ?? null);
      const alg = hashName(r.get("alg") ?? claim.get("alg") ?? "sha256");
      const box = assertions.children.find((c) => c.label === label);
      if (!box || !expected) { incomplete = true; reasons.push("assertion_missing"); continue; }
      if (!alg) { unverifiable = true; reasons.push("hash_algorithm_not_supported"); continue; }
      if (!same(HASHERS[alg](cut(store, box.box.body, box.box.end)), expected)) { invalid = true; reasons.push("assertion_changed"); continue; }
      const content = cborOf(store, box);
      if (content) checked.set(label, content);
    }

    const sources = new Set<string>();
    const soft = new Set<string>();
    let bound = false;
    for (const [label, content] of checked) {
      if (label.startsWith("c2pa.actions")) {
        for (const action of asList(asMap(decodeCbor(content)).get("actions") ?? null)) {
          const type = asText(asMap(action).get("digitalSourceType") ?? null);
          if (type) sources.add(type.slice(0, 200));
        }
      } else if (label.startsWith("c2pa.soft-binding")) {
        const alg = asText(asMap(decodeCbor(content)).get("alg") ?? null);
        if (alg) soft.add(alg.slice(0, 100));
      } else if (label.startsWith("c2pa.hash.data")) {
        bound = true;
        const data = asMap(decodeCbor(content));
        const alg = hashName(data.get("alg") ?? claim.get("alg") ?? "sha256");
        const expected = asBytes(data.get("hash") ?? null);
        if (!alg || !expected) { unverifiable = true; reasons.push("binding_not_supported"); continue; }
        const skip = asList(data.get("exclusions") ?? null)
          .map((e) => ({ start: Number(asMap(e).get("start")), length: Number(asMap(e).get("length")) }))
          .filter((e) => Number.isInteger(e.start) && Number.isInteger(e.length) && e.start >= 0 && e.length >= 0)
          .sort((x, y) => x.start - y.start);
        const hasher = HASHERS[alg].create();
        let p = 0;
        for (const e of skip) {
          if (e.start > p) hasher.update(bytes.subarray(p, Math.min(e.start, bytes.length)));
          p = Math.max(p, e.start + e.length);
        }
        if (p < bytes.length) hasher.update(bytes.subarray(p));
        if (!same(hasher.digest(), expected)) { invalid = true; reasons.push("content_changed_after_signing"); }
      } else if (label.startsWith("c2pa.hash.")) {
        bound = true;
        unverifiable = true;
        reasons.push("binding_not_supported");
      }
    }
    if (!bound && !incomplete) { incomplete = true; reasons.push("no_hard_binding"); }
    more.digitalSourceTypes = [...sources];
    more.softBindings = [...soft];
    more.indicatesAi = [...sources].some((s) => AI_SOURCE.test(s));
  } catch {
    return result("invalid", ["claim_malformed"], more);
  }

  const signature = await checkSignature(signatureBytes, claimBytes);
  more.signer = signature.signer;
  more.signatureAlg = signature.alg;
  if (signature.result === "bad") { invalid = true; reasons.push("signature_invalid"); }
  if (signature.result === "unsupported") { unverifiable = true; reasons.push("signature_not_checked"); }

  const state: CredentialState = invalid ? "invalid" : incomplete ? "incomplete" : unverifiable ? "unverifiable" : "valid";
  if (state !== "valid") more.indicatesAi = false;
  return result(state, reasons, more);
}
