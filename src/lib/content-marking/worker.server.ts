// The website's side of the independent marking worker (services/content-marking): one signed,
// server-only HTTP call per operation. Configuration lives in two server secrets:
//   MARKING_WORKER_URL     the worker's HTTPS address
//   MARKING_WORKER_SECRET  the shared signing secret (the same value on the worker)
// Until both exist every worker engine reports "worker_not_configured". Nothing here simulates a
// result: an engine's verify() asks the worker to read the marking back from the file, or relies on
// the worker's signed statement about exactly these bytes.
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { storageFor } from "@/lib/storage/registry.server";
import { inspectCredentials, type CredentialState } from "./c2pa";
import { EngineNotStartedError, type ApplyResult, type EngineAvailability, type MarkingEngine, type MarkingFile, type StoredMarkingFile } from "./engines";
import { sniffFormat, type FileFormat } from "./formats";
import type { FileInspection } from "./inspect";
import type { Channel, Media, PublicMarkingClaims } from "./model";

const CONTRACT = "pj-marking-v1";
// Files up to this size travel in the request: the web server holds the file and the answer in
// memory at once. Larger files never enter the web server: see callWorkerStored below.
export const WORKER_MAX_BYTES = 32 * 1024 * 1024;
// Lifetime of the object-specific storage links given to the worker for one operation.
const LINK_SECONDS = 60 * 60;
const TIMEOUT_MS: Record<Media, number> = { image: 120_000, audio: 300_000, video: 900_000, text: 30_000, other: 30_000 };
const BUSY_RETRIES = 2;

export type WorkerOp = "icon_image" | "icon_video" | "watermark_embed" | "watermark_detect" | "credentials_sign" | "credentials_validate";

function config(): { url: string; secret: string } | null {
  const url = (process.env["MARKING_WORKER_URL"] ?? "").trim().replace(/\/+$/, "");
  const secret = process.env["MARKING_WORKER_SECRET"] ?? "";
  return url.startsWith("https://") && secret.length >= 32 ? { url, secret } : null;
}
export const workerAvailability = (): EngineAvailability => (config() ? { available: true } : { available: false, reason: "worker_not_configured" });

const base64url = (text: string): string => btoa(String.fromCharCode(...new TextEncoder().encode(text))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromBase64url = (text: string): string => new TextDecoder().decode(Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)));
async function hmacHex(secret: string, text: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return bytesToHex(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text))));
}
const sameText = (a: string, b: string): boolean => {
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length && i < b.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
};

export interface WorkerAnswer {
  bytes: Uint8Array;
  detail: Record<string, unknown>;
}

// One operation on one file. Controlled retries: only when the worker answered "busy" (nothing
// started). A timeout or a broken connection is never repeated, because the first run may still be
// working. "Cannot do this" (501) and "busy" after the retries mean the engine never started.
export async function callWorker(op: WorkerOp, file: MarkingFile, params: Record<string, string>): Promise<WorkerAnswer> {
  const cfg = config();
  if (!cfg) throw new EngineNotStartedError("worker_not_configured");
  if (file.bytes.length > WORKER_MAX_BYTES) throw new EngineNotStartedError("file_too_large");
  const format = sniffFormat(file.bytes);
  const bodyHash = bytesToHex(sha256(file.bytes));
  const body = file.bytes.slice().buffer as ArrayBuffer;

  for (let attempt = 0; ; attempt++) {
    const job = base64url(JSON.stringify({
      contract: CONTRACT, job_key: `${op}:${bodyHash}`, op, media: file.media, format,
      issued_at: Math.floor(Date.now() / 1000), body_sha256: bodyHash, params,
    }));
    let response: Response;
    try {
      response = await fetch(`${cfg.url}/v1/run`, {
        method: "POST", body, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS[file.media]),
        headers: { "Content-Type": "application/octet-stream", "X-Marking-Job": job, "X-Marking-Signature": await hmacHex(cfg.secret, job) },
      });
    } catch {
      throw new Error("worker_unreachable_or_timeout");
    }
    if (response.status === 503 && attempt < BUSY_RETRIES) {
      const wait = Math.min(Math.max(Number(response.headers.get("Retry-After")) || 3, 1), 10);
      await new Promise((resolve) => setTimeout(resolve, wait * 1000));
      continue;
    }
    if (response.status === 503) throw new EngineNotStartedError("worker_busy");
    if (!response.ok) {
      const code = await response.json().then((b: unknown) => String((b as { error?: unknown })?.error ?? ""), () => "");
      const reason = /^[a-z0-9_]{1,60}$/.test(code) ? code : `worker_http_${response.status}`;
      if (response.status === 501) throw new EngineNotStartedError(reason);
      throw new Error(reason);
    }
    // The answer must be the worker's own statement about this request and exactly these bytes.
    const encoded = response.headers.get("X-Marking-Result") ?? "";
    const signature = response.headers.get("X-Marking-Result-Signature") ?? "";
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!encoded || !sameText(await hmacHex(cfg.secret, encoded), signature)) throw new Error("worker_answer_not_authentic");
    const result = JSON.parse(fromBase64url(encoded)) as { contract?: string; op?: string; input_sha256?: string; output_sha256?: string; detail?: Record<string, unknown> };
    if (result.contract !== CONTRACT || result.op !== op || result.input_sha256 !== bodyHash || result.output_sha256 !== bytesToHex(sha256(bytes))) {
      throw new Error("worker_answer_not_authentic");
    }
    return { bytes, detail: result.detail ?? {} };
  }
}

export interface StoredWorkerAnswer {
  detail: Record<string, unknown>;
  // The object the worker wrote, as storage itself reports it. Null for read-only operations.
  output: { sha256: string; size: number } | null;
}

// One operation on a file that stays in private storage (order 30). The worker gets a short-lived
// read link to exactly the source object and, for operations that produce a file, a short-lived
// write link to exactly the target object; no storage credential leaves the website and the web
// server never loads the file. The job names the source's SHA-256 and size, so the worker refuses
// any other bytes; the answer is accepted only when storage itself reports the object the worker
// says it wrote. Retries follow the same rule as callWorker: only after "busy".
export async function callWorkerStored(
  op: WorkerOp, file: StoredMarkingFile, params: Record<string, string>, target?: { key: string; contentType: string },
): Promise<StoredWorkerAnswer> {
  const cfg = config();
  if (!cfg) throw new EngineNotStartedError("worker_not_configured");
  const primary = storageFor("primary");
  if (!primary) throw new EngineNotStartedError("storage_unavailable");
  let sourceUrl: string | null = null;
  let targetUrl: string | null = null;
  try {
    sourceUrl = await primary.signedReadUrl(file.key, LINK_SECONDS);
    if (target) targetUrl = await primary.signedWriteUrl(target.key, LINK_SECONDS, target.contentType);
  } catch {
    // Includes the platform's emergency mode, in which nothing may be written to primary storage.
    throw new EngineNotStartedError("storage_unavailable");
  }
  if (!sourceUrl || (target && !targetUrl)) throw new EngineNotStartedError("storage_unavailable");
  const inputHash = file.sha256.replace(/^sha256:/, "");
  const jobKey = `${op}:${inputHash}`;

  for (let attempt = 0; ; attempt++) {
    const body = JSON.stringify({
      contract: CONTRACT, mode: "stored", job_key: jobKey, op, media: file.media, format: file.format,
      issued_at: Math.floor(Date.now() / 1000), params,
      source_url: sourceUrl, source_sha256: inputHash, source_size: file.size,
      ...(target && targetUrl ? { target_url: targetUrl, target_content_type: target.contentType } : {}),
    });
    let response: Response;
    try {
      response = await fetch(`${cfg.url}/v1/run-stored`, {
        method: "POST", body, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS[file.media]),
        headers: { "Content-Type": "application/json", "X-Marking-Signature": await hmacHex(cfg.secret, body) },
      });
    } catch {
      throw new Error("worker_unreachable_or_timeout");
    }
    if (response.status === 503 && attempt < BUSY_RETRIES) {
      const wait = Math.min(Math.max(Number(response.headers.get("Retry-After")) || 3, 1), 10);
      await new Promise((resolve) => setTimeout(resolve, wait * 1000));
      continue;
    }
    if (response.status === 503) throw new EngineNotStartedError("worker_busy");
    if (!response.ok) {
      const code = await response.json().then((b: unknown) => String((b as { error?: unknown })?.error ?? ""), () => "");
      const reason = /^[a-z0-9_]{1,60}$/.test(code) ? code : `worker_http_${response.status}`;
      if (response.status === 501) throw new EngineNotStartedError(reason);
      throw new Error(reason);
    }
    const text = await response.text();
    const signature = response.headers.get("X-Marking-Result-Signature") ?? "";
    if (!text || !sameText(await hmacHex(cfg.secret, text), signature)) throw new Error("worker_answer_not_authentic");
    const result = JSON.parse(text) as {
      contract?: string; mode?: string; op?: string; job_key?: string; input_sha256?: string;
      output_sha256?: string; output_size?: number; detail?: Record<string, unknown>;
    };
    if (result.contract !== CONTRACT || result.mode !== "stored" || result.op !== op || result.job_key !== jobKey || result.input_sha256 !== inputHash) {
      throw new Error("worker_answer_not_authentic");
    }
    if (!target) return { detail: result.detail ?? {}, output: null };
    // The stored object itself must be exactly what the worker says it wrote.
    const stored = await primary.digest(target.key);
    if (typeof result.output_sha256 !== "string" || stored.sizeBytes <= 0 || stored.sizeBytes !== result.output_size || stored.checksum !== `sha256:${result.output_sha256}`) {
      throw new Error("worker_output_mismatch");
    }
    return { detail: result.detail ?? {}, output: { sha256: stored.checksum, size: stored.sizeBytes } };
  }
}

// What a file in storage carries, read by the worker's C2PA library (the web server cannot load
// the file). No watermark detector result is implied: that stays "unverifiable" here.
export async function inspectStoredFile(file: StoredMarkingFile): Promise<FileInspection> {
  let detail: Record<string, unknown> = {};
  let reason = "checked_by_marking_worker";
  try {
    ({ detail } = await callWorkerStored("credentials_validate", file, {}));
  } catch (error) {
    // A format that cannot hold credentials is a finding, not a failure. Anything else stops the work.
    if (error instanceof EngineNotStartedError || !(error instanceof Error) || error.message !== "credentials_format_not_supported") throw error;
    reason = "format_not_supported";
  }
  const reported = String(detail["state"] ?? "");
  const state: CredentialState = reported === "valid" || reported === "trusted" ? "valid" : reported === "missing" ? "missing" : reported === "invalid" ? "invalid" : "unverifiable";
  const text = (value: unknown): string | null => (typeof value === "string" && value ? value.slice(0, 200) : null);
  return {
    format: file.format, media: file.media, size: file.size,
    credentials: {
      state, reasons: [reason], indicatesAi: state === "valid" && detail["indicates_ai"] === true, digitalSourceTypes: [], softBindings: [],
      signer: text(detail["signer"]), claimGenerator: text(detail["claim_generator"]), signatureAlg: null, manifests: state === "missing" || state === "unverifiable" ? 0 : 1,
      trust: "not_evaluated",
    },
    watermark: { state: "unverifiable", schemes: [], reasons: ["no_detector"] },
  };
}

const CONTENT_TYPES: Partial<Record<FileFormat, string>> = {
  jpeg: "image/jpeg", png: "image/png", webp: "image/webp", mp4: "video/mp4", mov: "video/quicktime",
  wav: "audio/wav", mp3: "audio/mpeg", flac: "audio/flac",
};
const claimParams = (claims: PublicMarkingClaims): Record<string, string> => ({
  disclosure: claims.disclosure, digital_source_type: claims.digitalSourceType, rule_version: claims.ruleVersion, marked_at: claims.markedAt,
});

interface WorkerEngineSpec {
  id: string;
  channel: Channel;
  media: Media;
  formats: readonly FileFormat[];
  role: "primary" | "backup";
  apply: WorkerOp;
  //  detect   — the worker reads the watermark back from the file
  //  validate — the server's own check plus the worker's library validation
  //  receipt  — the worker's signed statement that it verified exactly these bytes
  verify: "detect" | "validate" | "receipt";
}

function workerEngine(spec: WorkerEngineSpec): MarkingEngine {
  // Statements about files this engine produced, kept only as long as the bytes themselves.
  const receipts = new WeakMap<Uint8Array, Record<string, unknown>>();
  // The same for files in storage, by the SHA-256 storage reported; removed when read.
  const storedReceipts = new Map<string, Record<string, unknown>>();
  return {
    id: spec.id, source: "project_joy", channel: spec.channel, media: [spec.media], formats: spec.formats, role: spec.role, alters: true,
    availability: workerAvailability,
    async apply(file, claims): Promise<ApplyResult> {
      const answer = await callWorker(spec.apply, file, claimParams(claims));
      if (answer.bytes.length === 0) throw new Error("worker_returned_no_file");
      const format = sniffFormat(answer.bytes);
      receipts.set(answer.bytes, answer.detail);
      return { file: { bytes: answer.bytes, media: file.media, contentType: CONTENT_TYPES[format] ?? file.contentType } };
    },
    async verify(file) {
      try {
        if (spec.verify === "receipt") return { verified: receipts.get(file.bytes)?.["verified"] === true };
        if (spec.verify === "detect") {
          const { detail } = await callWorker("watermark_detect", file, {});
          return { verified: detail["found"] === true && detail["payload_match"] === true, indicatesAi: detail["payload_match"] === true };
        }
        const local = await inspectCredentials(file.bytes, sniffFormat(file.bytes));
        const { detail } = await callWorker("credentials_validate", file, {});
        const sound = (detail["state"] === "valid" || detail["state"] === "trusted") && detail["indicates_ai"] === true;
        // Video bindings cannot be checked by the server itself; there the library's validation decides.
        const locally = local.state === "valid" ? local.indicatesAi : local.state === "unverifiable" && local.reasons.every((r) => r === "binding_not_supported");
        return { verified: sound && locally, indicatesAi: sound };
      } catch {
        return { verified: false };
      }
    },
    stored: {
      async apply(file, targetKey, claims) {
        const answer = await callWorkerStored(spec.apply, file, claimParams(claims), { key: targetKey, contentType: file.contentType });
        if (!answer.output) throw new Error("worker_returned_no_file");
        if (storedReceipts.size > 200) storedReceipts.clear();
        storedReceipts.set(answer.output.sha256, answer.detail);
        return { file: { ...file, key: targetKey, sha256: answer.output.sha256, size: answer.output.size } };
      },
      async verify(file) {
        try {
          if (spec.verify === "receipt") {
            const receipt = storedReceipts.get(file.sha256);
            storedReceipts.delete(file.sha256);
            return { verified: receipt?.["verified"] === true };
          }
          if (spec.verify === "detect") {
            const { detail } = await callWorkerStored("watermark_detect", file, {});
            return { verified: detail["found"] === true && detail["payload_match"] === true, indicatesAi: detail["payload_match"] === true };
          }
          // The web server cannot read a file this large itself: the library's validation decides.
          const { detail } = await callWorkerStored("credentials_validate", file, {});
          const sound = (detail["state"] === "valid" || detail["state"] === "trusted") && detail["indicates_ai"] === true;
          return { verified: sound, indicatesAi: sound };
        } catch {
          return { verified: false };
        }
      },
    },
  };
}

const PICTURES: readonly FileFormat[] = ["jpeg", "png", "webp"];
const FILMS: readonly FileFormat[] = ["mp4", "mov"];

export const WORKER_ENGINES: readonly MarkingEngine[] = [
  // Pictures the web server's own icon engine cannot take (WebP, very large or unusual files).
  workerEngine({ id: "pj.worker.visible.eu-icon.image", channel: "visible", media: "image", formats: PICTURES, role: "backup", apply: "icon_image", verify: "receipt" }),
  workerEngine({ id: "pj.worker.visible.eu-icon.video", channel: "visible", media: "video", formats: FILMS, role: "primary", apply: "icon_video", verify: "receipt" }),
  workerEngine({ id: "pj.worker.watermark.trustmark", channel: "watermark", media: "image", formats: PICTURES, role: "primary", apply: "watermark_embed", verify: "detect" }),
  workerEngine({ id: "pj.worker.watermark.videoseal", channel: "watermark", media: "video", formats: FILMS, role: "primary", apply: "watermark_embed", verify: "detect" }),
  workerEngine({ id: "pj.worker.watermark.audioseal", channel: "watermark", media: "audio", formats: ["wav", "mp3", "flac"], role: "primary", apply: "watermark_embed", verify: "detect" }),
  ...(["image", "video", "audio"] as const).map((media) => workerEngine({
    id: `pj.worker.credentials.c2pa.${media}`, channel: "credentials", media, role: "primary", apply: "credentials_sign", verify: "validate",
    formats: media === "image" ? PICTURES : media === "video" ? FILMS : ["wav", "mp3"],
  })),
];
