// Project Joy Accounting, financial documents, server side (Order 35.4). Reached only through
// documents.functions.ts and the download route.
//
// Storage: the site's existing two-storage system. A document is written once to the working area under its
// own private folder (system/accounting/documents/<document id>/), recorded there, and copied to the
// independent reserve by the existing leased, SHA-256-verified backup queue. No address ever leaves the
// server: uploads pass through the server, which checks the bytes before anything is written, and downloads
// are streamed after the right was checked. Nothing here deletes or overwrites a file.
import {
  DOCUMENT_EXTS, DOCUMENT_HARD_MAX_MB, DOCUMENT_MIME, DOCUMENT_PAGE_SIZE, MB, TARGET_KINDS, contentFits, isDocumentStatus, sha256Hex,
  type CopyState, type DocTarget, type DocumentDetail, type DocumentExt, type DocumentFilter, type DocumentHistory, type DocumentLink,
  type DocumentMeta, type DocumentRow, type HistoryValues, type DocumentSave, type DocumentsData, type RegisterResult, type SourceChoice, type TargetDocs,
} from "./documents";
import type { AccountingRights } from "./model";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;
type Json = Record<string, unknown>;
async function service(): Promise<Loose> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.map(obj) : []);
const text = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
const whole = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : 0);
const failure = (answer: Json): string => text(answer["error"]) ?? "failed";

/** The private folder of accounting documents; anything else is refused before a storage is asked. */
const KEY = /^system\/accounting\/documents\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/original\.(pdf|jpg|png|csv|xlsx|xml)$/;

function rowOf(raw: Json): DocumentRow {
  const status = raw["status"];
  return {
    id: String(raw["id"]), docType: String(raw["docType"]), title: String(raw["title"]), number: text(raw["number"]), issuer: text(raw["issuer"]),
    sourceId: text(raw["sourceId"]), sourceName: text(raw["sourceName"]), documentDate: text(raw["documentDate"]),
    periodStart: text(raw["periodStart"]), periodEnd: text(raw["periodEnd"]), amount: text(raw["amount"]), currency: text(raw["currency"]),
    note: text(raw["note"]), fileName: String(raw["fileName"]), ext: String(raw["ext"]), size: whole(raw["size"]), sha256: String(raw["sha256"]),
    createdAt: String(raw["createdAt"]), createdBy: text(raw["createdBy"]), storedAt: text(raw["storedAt"]), stateReason: text(raw["stateReason"]),
    // An unreadable state is shown as a problem, never as protected.
    status: isDocumentStatus(status) ? status : "primary_problem",
    links: whole(raw["links"]), replacesId: text(raw["replacesId"]), replacedById: text(raw["replacedById"]), version: whole(raw["version"]),
  };
}
const filterJson = (f: DocumentFilter): Json => ({
  docType: f.docType, sourceId: f.sourceId, q: f.q, number: f.number, fileName: f.fileName, from: f.from, to: f.to,
  periodFrom: f.periodFrom, periodTo: f.periodTo, currency: f.currency, status: f.status, linked: f.linked,
  targetKind: f.target?.kind ?? null, targetId: f.target?.id ?? null, targetMonth: f.target?.month ?? null,
});
const metaJson = (m: DocumentMeta): Json => ({ ...m });

// ---- Reading ----
export async function documentsData(actor: string, rights: AccountingRights, filter: DocumentFilter, page: number): Promise<DocumentsData> {
  const db = await service();
  const [answer, sources, settings] = await Promise.all([
    db.rpc("accounting_documents_list", { p_actor: actor, p_filter: filterJson(filter), p_limit: DOCUMENT_PAGE_SIZE, p_offset: (page - 1) * DOCUMENT_PAGE_SIZE }),
    db.from("accounting_sources").select("id, name, active").order("name").order("id").limit(1000),
    db.from("accounting_settings").select("time_zone").eq("id", true).maybeSingle(),
  ]);
  if (answer.error || sources.error || settings.error) throw new Error("unavailable");
  const data = obj(answer.data);
  if (data["ok"] !== true) throw new Error(data["error"] === "forbidden" ? "forbidden" : "unavailable");
  const choices: SourceChoice[] = ((sources.data ?? []) as Json[]).map((s) => ({ id: String(s["id"]), name: String(s["name"]), active: s["active"] === true }));
  return {
    rights, rows: list(data["rows"]).map(rowOf), total: whole(data["total"]), page, pageSize: whole(data["limit"]) || DOCUMENT_PAGE_SIZE,
    maxMb: Math.min(DOCUMENT_HARD_MAX_MB, Math.max(1, whole(data["maxMb"]) || 10)), sources: choices,
    timeZone: text(obj(settings.data)["time_zone"]) ?? "UTC",
  };
}

function valuesOf(raw: unknown): HistoryValues | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: HistoryValues = {};
  for (const [key, value] of Object.entries(raw as Json)) {
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") out[key] = String(value);
    else if (value === null) out[key] = null;
  }
  return out;
}
const copyOf = (raw: unknown): CopyState | null => {
  const row = obj(raw);
  const status = text(row["status"]);
  return status ? { status, verifiedAt: text(row["verifiedAt"]), matches: row["matches"] === true } : null;
};
const named = (raw: unknown): { id: string; title: string } | null => {
  const row = obj(raw);
  const id = text(row["id"]);
  return id ? { id, title: String(row["title"] ?? "") } : null;
};
export async function documentDetail(actor: string, id: string): Promise<DocumentDetail> {
  const db = await service();
  const answer = await db.rpc("accounting_document_get", { p_actor: actor, p_id: id });
  if (answer.error) throw new Error("unavailable");
  const data = obj(answer.data);
  if (data["ok"] !== true) throw new Error(data["error"] === "forbidden" ? "forbidden" : "unavailable");
  const storage = obj(data["storage"]);
  const links: DocumentLink[] = list(data["links"]).map((l) => ({
    kind: TARGET_KINDS.find((k) => k === l["kind"]) ?? "record", id: text(l["id"]), month: text(l["month"]), visible: l["visible"] === true,
    nature: text(l["nature"]), amount: text(l["amount"]), currency: text(l["currency"]), occurredAt: text(l["occurredAt"]),
    sourceName: text(l["sourceName"]), reference: text(l["reference"]), periodStart: text(l["periodStart"]), out: l["out"] === true,
    active: l["active"] === true, linkedAt: String(l["linkedAt"]), linkedBy: text(l["linkedBy"]), endedAt: text(l["endedAt"]),
    endedBy: text(l["endedBy"]), endReason: text(l["endReason"]),
  }));
  const history: DocumentHistory[] = list(data["history"]).map((h) => ({
    action: String(h["action"]), at: String(h["at"]), by: text(h["by"]),
    previous: valuesOf(h["previous"]), next: valuesOf(h["next"]),
  }));
  return {
    document: rowOf(obj(data["document"])), primary: copyOf(storage["primary"]), backup: copyOf(storage["backup"]), links, history,
    replaces: named(data["replaces"]), replacedBy: named(data["replacedBy"]),
  };
}

export async function documentsForTargets(actor: string, targets: DocTarget[]): Promise<TargetDocs[]> {
  if (targets.length === 0) return [];
  const db = await service();
  const answer = await db.rpc("accounting_documents_for_targets", { p_actor: actor, p_targets: targets });
  if (answer.error) throw new Error("unavailable");
  const data = obj(answer.data);
  if (data["ok"] !== true) throw new Error(data["error"] === "forbidden" ? "forbidden" : "unavailable");
  return list(data["rows"]).map((r) => ({
    kind: TARGET_KINDS.find((k) => k === r["kind"]) ?? "record", id: String(r["id"]), month: text(r["month"]),
    docs: list(r["docs"]).map((d) => ({
      id: text(d["id"]), title: text(d["title"]), docType: String(d["docType"]),
      status: isDocumentStatus(d["status"]) ? d["status"] : "primary_problem",
    })),
  }));
}

// ---- Changes that touch only the register ----
function saved(result: { data: unknown; error: unknown }): DocumentSave {
  if (result.error) return { ok: false, code: "failed" };
  const answer = obj(result.data);
  return answer["ok"] === true ? { ok: true } : { ok: false, code: failure(answer) };
}

export async function registerDocument(actor: string, value: {
  meta: DocumentMeta; fileName: string; ext: DocumentExt; size: number; sha256: string; replacesId: string | null; targets: DocTarget[]; clientKey: string;
}): Promise<RegisterResult> {
  const db = await service();
  const result = await db.rpc("accounting_document_begin", {
    p_actor: actor, p_client_key: value.clientKey,
    p_value: { ...metaJson(value.meta), fileName: value.fileName, ext: value.ext, size: value.size, sha256: value.sha256, replacesId: value.replacesId, targets: value.targets },
  });
  if (result.error) {
    console.error("Accounting document could not be registered:", result.error.message);
    return { ok: false, code: "failed" };
  }
  const answer = obj(result.data);
  const id = text(answer["id"]);
  if (answer["ok"] === true && id) return { ok: true, id, stored: answer["state"] === "stored" };
  const maxMb = whole(answer["maxMb"]);
  return { ok: false, code: failure(answer), documentId: text(answer["documentId"]), ...(maxMb > 0 ? { maxMb } : {}) };
}

export async function updateDocument(actor: string, value: { id: string; meta: DocumentMeta; reason: string; expectedVersion: number }): Promise<DocumentSave> {
  const db = await service();
  return saved(await db.rpc("accounting_document_update", {
    p_actor: actor, p_id: value.id, p_value: metaJson(value.meta), p_reason: value.reason, p_expected_version: value.expectedVersion,
  }));
}

export async function linkDocument(actor: string, value: { documentId: string; target: DocTarget; active: boolean; reason: string | null }): Promise<DocumentSave> {
  const db = await service();
  return saved(await db.rpc("accounting_document_link", {
    p_actor: actor, p_doc: value.documentId, p_kind: value.target.kind, p_target: value.target.id, p_month: value.target.month,
    p_active: value.active, p_reason: value.reason,
  }));
}

export async function saveDocumentLimit(actor: string, maxMb: number): Promise<DocumentSave> {
  const db = await service();
  return saved(await db.rpc("accounting_document_limit_save", { p_actor: actor, p_max_mb: maxMb }));
}

// ---- The file ----
interface FileFacts { key: string; fileName: string; ext: DocumentExt; size: number; sha256: string; state: string; maxBytes: number }
async function fileFacts(db: Loose, actor: string, id: string, purpose: "store" | "recover" | "download"): Promise<{ ok: true; facts: FileFacts } | { ok: false; code: string }> {
  const result = await db.rpc("accounting_document_file", { p_actor: actor, p_id: id, p_purpose: purpose });
  if (result.error) return { ok: false, code: "failed" };
  const answer = obj(result.data);
  if (answer["ok"] !== true) return { ok: false, code: failure(answer) };
  const key = text(answer["key"]);
  const ext = DOCUMENT_EXTS.find((e) => e === answer["ext"]);
  const sha256 = text(answer["sha256"]);
  if (!key || !KEY.test(key) || !key.includes(`/${id}/`) || !ext || !sha256 || !/^[0-9a-f]{64}$/.test(sha256)) return { ok: false, code: "failed" };
  return { ok: true, facts: {
    key, fileName: String(answer["fileName"] ?? "document"), ext, size: whole(answer["size"]), sha256, state: String(answer["state"]),
    maxBytes: Math.min(whole(answer["maxBytes"]), DOCUMENT_HARD_MAX_MB * MB),
  } };
}

async function areas() {
  const { readPlatformState } = await import("@/lib/storage/platform-state.server");
  const { storageFor } = await import("@/lib/storage/registry.server");
  let normal = false;
  try { normal = (await readPlatformState("global", true)).mode === "normal"; } catch { normal = false; }
  return { normal, primary: storageFor("primary"), backup: storageFor("backup") };
}

/** Records the working copy (which persists the reserve copy job) and marks the document as stored. */
async function confirmStored(db: Loose, actor: string, id: string, key: string): Promise<DocumentSave> {
  const { recordPrimary } = await import("@/lib/storage/backup.server");
  let recorded = false;
  try { recorded = await recordPrimary(key); } catch (err) {
    console.error("Accounting document: the working copy could not be recorded.", err instanceof Error ? err.message : err);
  }
  if (!recorded) return { ok: false, code: "doc_not_verified" };
  // The database accepts "stored" only when the recorded checksum is the registered one.
  const marked = saved(await db.rpc("accounting_document_mark", { p_actor: actor, p_id: id, p_state: "stored", p_reason: null }));
  // Recording the working copy also queued the reserve copy; the existing backup queue owns it and its retries.
  return marked;
}

/**
 * Stores the original file of a registered document. The bytes are compared with the registered size and
 * SHA-256 and with the format the name claims before anything is written; an address that already holds a
 * file is never overwritten. The file is written exactly as received.
 */
export async function storeDocumentFile(actor: string, id: string, file: File): Promise<DocumentSave> {
  const db = await service();
  const found = await fileFacts(db, actor, id, "store");
  if (!found.ok) return found;
  const { facts } = found;
  if (facts.state === "stored") return { ok: true };
  if (facts.state !== "awaiting_upload") return { ok: false, code: "doc_rejected" };
  if (file.size !== facts.size || facts.size > facts.maxBytes) return { ok: false, code: "doc_file_differs" };
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength !== facts.size || (await sha256Hex(bytes)) !== facts.sha256) return { ok: false, code: "doc_file_differs" };
  if (!contentFits(bytes, facts.ext)) {
    // The content is not what the name says: the registration is closed and no file is stored.
    await db.rpc("accounting_document_mark", { p_actor: actor, p_id: id, p_state: "rejected", p_reason: "type_mismatch" });
    return { ok: false, code: "doc_bad_content" };
  }
  const { normal, primary } = await areas();
  if (!normal || !primary) return { ok: false, code: "doc_storage_unavailable" };
  try {
    const before = await primary.check(facts.key);
    if (before.state === "error") return { ok: false, code: "doc_storage_unavailable" };
    if (before.state === "exists") {
      // An earlier attempt wrote the file but could not finish: continue only if it is this very file.
      const digest = await primary.digest(facts.key);
      if (digest.checksum !== `sha256:${facts.sha256}` || digest.sizeBytes !== facts.size) return { ok: false, code: "doc_storage_conflict" };
    } else if (!(await primary.put(facts.key, bytes as unknown as BodyInit, DOCUMENT_MIME[facts.ext]))) {
      return { ok: false, code: "doc_storage_unavailable" };
    }
  } catch (err) {
    console.error("Accounting document could not be stored:", err instanceof Error ? err.message : err);
    return { ok: false, code: "doc_storage_unavailable" };
  }
  return confirmStored(db, actor, id, facts.key);
}

/**
 * Controlled recovery of one document, started by a person: finishes a registration whose file is already
 * in the working area, repeats the reserve copy, or brings the working copy back from a verified reserve
 * copy. It never writes over a file and never deletes one. The outcome goes to the action history.
 */
export async function recoverDocument(actor: string, id: string): Promise<DocumentSave> {
  const db = await service();
  const found = await fileFacts(db, actor, id, "recover");
  if (!found.ok) return found;
  const { facts } = found;
  if (facts.state === "rejected") return { ok: false, code: "doc_rejected" };
  const { normal, primary, backup } = await areas();
  if (!normal || !primary || !backup) return { ok: false, code: "doc_storage_unavailable" };
  const expected = `sha256:${facts.sha256}`;
  const steps: string[] = [];
  let result: DocumentSave = { ok: true };
  try {
    const check = await primary.check(facts.key);
    if (check.state === "error") {
      result = { ok: false, code: "doc_storage_unavailable" };
    } else if (check.state === "missing" && facts.state === "awaiting_upload") {
      result = { ok: false, code: "doc_needs_file" };
    } else if (check.state === "missing") {
      const { verifiedBackupCopy } = await import("@/lib/storage/emergency-read.server");
      const copy = await verifiedBackupCopy(facts.key);
      if (!copy || copy.checksum !== expected) {
        result = { ok: false, code: "doc_primary_lost" };
      } else {
        const { restoreFromReserve } = await import("@/lib/storage/backup.server");
        const restored = await restoreFromReserve(facts.key);
        steps.push(restored.ok ? "working_copy_restored" : "working_copy_restore_failed");
        if (!restored.ok) result = { ok: false, code: "doc_recovery_failed" };
      }
    } else {
      const digest = await primary.digest(facts.key);
      if (digest.checksum !== expected || digest.sizeBytes !== facts.size) {
        steps.push("working_copy_differs");
        result = { ok: false, code: "doc_integrity_mismatch" };
      } else if (facts.state === "awaiting_upload") {
        result = await confirmStored(db, actor, id, facts.key);
        steps.push(result.ok ? "registration_finished" : "registration_not_finished");
      } else {
        const { recordPrimary, backupToReserve } = await import("@/lib/storage/backup.server");
        await recordPrimary(facts.key);
        const copied = await backupToReserve(facts.key, { manual: true });
        steps.push(copied.ok ? "reserve_copy_verified" : "reserve_copy_failed");
        if (!copied.ok) result = { ok: false, code: "doc_backup_failed" };
      }
    }
  } catch (err) {
    console.error("Accounting document recovery failed:", err instanceof Error ? err.message : err);
    result = { ok: false, code: "doc_recovery_failed" };
  }
  await db.rpc("accounting_document_recovery_note", {
    p_actor: actor, p_id: id, p_result: { ok: result.ok, code: result.ok ? null : result.code, steps },
  });
  return result;
}

/**
 * The original file, streamed to a person whose right was checked a moment ago (the database writes the
 * download into the action history in the same step). Always a download, never a page: the site does not
 * open or run document content. While the working area is switched off, only a verified reserve copy is used.
 */
export async function documentDownload(actor: string, id: string): Promise<Response> {
  const db = await service();
  const found = await fileFacts(db, actor, id, "download");
  if (!found.ok) {
    const status = found.code === "forbidden" ? 403 : found.code === "not_found" ? 404 : found.code === "doc_not_stored" ? 409 : 500;
    return new Response(found.code, { status });
  }
  const { facts } = found;
  let link: string | null = null;
  try {
    const { normal, primary } = await areas();
    if (normal) link = (await primary?.signedReadUrl(facts.key, 60)) ?? null;
    else link = await (await import("@/lib/storage/emergency-read.server")).verifiedBackupReadUrl(facts.key, 60);
  } catch (err) {
    console.error("Accounting document could not be located:", err instanceof Error ? err.message : err);
  }
  if (!link) return new Response("unavailable", { status: 502 });
  const upstream = await fetch(link);
  if (!upstream.ok || !upstream.body) return new Response("unavailable", { status: 502 });
  const length = Number(upstream.headers.get("content-length") ?? 0);
  if (length !== facts.size) { void upstream.body.cancel(); return new Response("unavailable", { status: 502 }); }
  const headers = new Headers({
    "Content-Type": "application/octet-stream", "Content-Length": String(length),
    "Content-Disposition": `attachment; filename="document.${facts.ext}"; filename*=UTF-8''${encodeURIComponent(facts.fileName)}`,
    "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox",
  });
  return new Response(upstream.body, { status: 200, headers });
}
