// Project Joy Accounting, financial documents, server side (Orders 35.4 and 35.4.1). Reached only through
// documents.functions.ts and the download route.
//
// Storage: the site's existing two-storage system. A document is written once to the working area under its
// own private folder (system/accounting/documents/<document id>/), recorded there, and copied to the
// independent reserve by the existing leased, SHA-256-verified backup queue.
//
// Upload: the browser sends the file in parts straight to the working area. This server never holds the
// file: it opens one upload session for the document's own address, hands out write addresses that are each
// good for one part of that one session for a few minutes, and afterwards compares what the storage holds
// with the registration, reading the stored file in bounded pieces (size, leading bytes, SHA-256). The
// checksum the browser gave is only a claim until then. Downloads are streamed after the right was checked
// and only for a file a scan found no threat in. Nothing here deletes or overwrites a file.
import {
  DOCUMENT_EXTS, DOCUMENT_MIME, DOCUMENT_PAGE_SIZE, HEAD_BYTES, HISTORY_PAGE_SIZE, TARGET_KINDS, contentFits, isDocumentSecurity, isDocumentStatus,
  partBytes, partPlan, sha256Hex,
  type CopyState, type DocTarget, type DocumentDetail, type DocumentExt, type DocumentFilter, type DocumentHistory, type DocumentLink,
  type DocumentMeta, type DocumentRow, type DocumentSave, type DocumentsData, type DownloadPass, type HistoryPage, type HistoryValues,
  type PartUrls, type PlannedMove, type RegisterResult, type ScanOutcome, type SourceChoice, type StepResult, type TargetDocs, type UploadPlan,
  type AreaState, type BackupProgress, type CheckProgress, type DocumentDeletion, type DocumentHold, type DocumentRetention,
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
const count = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : null);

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
    // An unreadable security state is shown as not checked, never as passed.
    security: isDocumentSecurity(raw["security"]) ? raw["security"] : "pending",
    scanAt: text(raw["scanAt"]), scanEngine: text(raw["scanEngine"]), scanDetail: text(raw["scanDetail"]), scanAttempts: whole(raw["scanAttempts"]),
    replaceReason: text(raw["replaceReason"]), movesPlanned: whole(raw["movesPlanned"]),
    archivedAt: text(raw["archivedAt"]),
    deletionState: raw["deletionState"] === "deleting" || raw["deletionState"] === "partial" || raw["deletionState"] === "deleted" ? raw["deletionState"] : null,
    deletedAt: text(raw["deletedAt"]), holds: whole(raw["holds"]), retention: retentionOf(raw["retention"]),
    // An unreadable answer never makes a document eligible for deletion.
    deletionBlock: "deletionBlock" in raw ? text(raw["deletionBlock"]) : "unknown",
    checkBytes: count(raw["checkBytes"]), backupBytes: count(raw["backupBytes"]), backupVerifiedBytes: count(raw["backupVerifiedBytes"]),
    uploadOpen: raw["uploadOpen"] === true,
  };
}
function retentionOf(raw: unknown): DocumentRetention {
  const row = obj(raw);
  return { ruleActive: row["ruleActive"] === true, fixed: row["fixed"] === true, indefinite: row["indefinite"] === true, until: text(row["until"]) };
}
const filterJson = (f: DocumentFilter): Json => ({
  docType: f.docType, sourceId: f.sourceId, q: f.q, number: f.number, fileName: f.fileName, from: f.from, to: f.to,
  periodFrom: f.periodFrom, periodTo: f.periodTo, currency: f.currency, status: f.status, linked: f.linked, security: f.security, view: f.view,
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
    maxMb: whole(data["maxMb"]) > 0 ? whole(data["maxMb"]) : null, sources: choices,
    timeZone: text(obj(settings.data)["time_zone"]) ?? "UTC", antivirus: data["antivirus"] === true,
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
  const moves: PlannedMove[] = list(data["moves"]).map((m) => ({
    kind: TARGET_KINDS.find((k) => k === m["kind"]) ?? "record", id: text(m["id"]), month: text(m["month"]), visible: m["visible"] === true,
    nature: text(m["nature"]), amount: text(m["amount"]), currency: text(m["currency"]), occurredAt: text(m["occurredAt"]),
    sourceName: text(m["sourceName"]), reference: text(m["reference"]), state: text(m["state"]) ?? "planned",
  }));
  const area = (v: unknown): AreaState => (v === "verified_absent" || v === "failed" || v === "unknown" ? v : "pending");
  const holds: DocumentHold[] = list(data["holds"]).map((h) => ({
    id: String(h["id"]), kind: String(h["kind"]), reason: String(h["reason"] ?? ""), placedAt: String(h["placedAt"]), placedBy: text(h["placedBy"]),
    releasedAt: text(h["releasedAt"]), releasedBy: text(h["releasedBy"]), releaseReason: text(h["releaseReason"]),
  }));
  const del = obj(data["deletion"]);
  const deletion: DocumentDeletion | null = text(del["authorizedAt"]) ? {
    reason: String(del["reason"] ?? ""), authorizedAt: String(del["authorizedAt"]), authorizedBy: text(del["authorizedBy"]),
    lastAuthorizedAt: text(del["lastAuthorizedAt"]), lastAuthorizedBy: text(del["lastAuthorizedBy"]), attempts: whole(del["attempts"]),
    primary: area(del["primary"]), primaryAt: text(del["primaryAt"]), backup: area(del["backup"]), backupAt: text(del["backupAt"]),
    error: text(del["error"]), completedAt: text(del["completedAt"]), busy: del["busy"] === true,
  } : null;
  const chk = obj(data["check"]);
  const check: CheckProgress | null = text(chk["purpose"]) ? {
    purpose: String(chk["purpose"]), bytes: whole(chk["bytes"]), size: whole(chk["size"]), busy: chk["busy"] === true, updatedAt: text(chk["updatedAt"]),
    done: text(chk["completedAt"]) !== null && chk["result"] === "match", mismatches: whole(chk["mismatches"]), restarts: whole(chk["restarts"]),
  } : null;
  const bak = obj(data["backupProgress"]);
  const backupProgress: BackupProgress | null = text(bak["status"]) ? {
    status: String(bak["status"]), stage: text(bak["stage"]), copiedBytes: count(bak["copiedBytes"]), verifiedBytes: count(bak["verifiedBytes"]),
    busy: bak["busy"] === true, attempts: whole(bak["attempts"]), error: text(bak["error"]), updatedAt: text(bak["updatedAt"]),
  } : null;
  return {
    document: rowOf(obj(data["document"])), primary: copyOf(storage["primary"]), backup: copyOf(storage["backup"]), links,
    moves, movesAppliedAt: text(data["movesAppliedAt"]),
    replaces: named(data["replaces"]), replacedBy: named(data["replacedBy"]),
    antivirus: data["antivirus"] === true, archivedBy: text(data["archivedBy"]), holds, deletion, check, backupProgress,
  };
}

/** One page of the whole action history of a document, newest first. */
export async function documentHistory(actor: string, id: string, page: number): Promise<HistoryPage> {
  const db = await service();
  const answer = await db.rpc("accounting_document_history", { p_actor: actor, p_id: id, p_limit: HISTORY_PAGE_SIZE, p_offset: (page - 1) * HISTORY_PAGE_SIZE });
  if (answer.error) throw new Error("unavailable");
  const data = obj(answer.data);
  if (data["ok"] !== true) throw new Error(data["error"] === "forbidden" ? "forbidden" : "unavailable");
  const rows: DocumentHistory[] = list(data["rows"]).map((h) => ({
    action: String(h["action"]), at: String(h["at"]), by: text(h["by"]), previous: valuesOf(h["previous"]), next: valuesOf(h["next"]),
  }));
  return { rows, total: whole(data["total"]), page, pageSize: whole(data["limit"]) || HISTORY_PAGE_SIZE };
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
      security: isDocumentSecurity(d["security"]) ? d["security"] : "pending",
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
  meta: DocumentMeta; fileName: string; ext: DocumentExt; size: number; sha256: string; replacesId: string | null;
  replaceReason: string | null; confirmed: boolean; moves: DocTarget[]; targets: DocTarget[]; clientKey: string;
}): Promise<RegisterResult> {
  const db = await service();
  const result = await db.rpc("accounting_document_begin", {
    p_actor: actor, p_client_key: value.clientKey,
    p_value: { ...metaJson(value.meta), fileName: value.fileName, ext: value.ext, size: value.size, sha256: value.sha256, replacesId: value.replacesId,
      replaceReason: value.replaceReason, confirmed: value.confirmed, moves: value.moves, targets: value.targets },
  });
  if (result.error) {
    console.error("Accounting document could not be registered:", result.error.message);
    return { ok: false, code: "failed" };
  }
  const answer = obj(result.data);
  const id = text(answer["id"]);
  if (answer["ok"] === true && id) {
    // Whether a scan is asked for after the upload is the Super Administrator's setting, read now.
    const setting = await db.from("accounting_settings").select("antivirus_enabled").eq("id", true).maybeSingle();
    return { ok: true, id, stored: answer["state"] === "stored", antivirus: obj(setting.data)["antivirus_enabled"] === true };
  }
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

export async function saveDocumentLimit(actor: string, maxMb: number | null): Promise<DocumentSave> {
  const db = await service();
  return saved(await db.rpc("accounting_document_limit_save", { p_actor: actor, p_max_mb: maxMb }));
}

// ---- The file ----
interface FileFacts { key: string; fileName: string; ext: DocumentExt; size: number; sha256: string; state: string; maxBytes: number | null }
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
    // The owner's optional limit; null = none.
    maxBytes: whole(answer["maxBytes"]) > 0 ? whole(answer["maxBytes"]) : null,
  } };
}

async function areas() {
  const { readPlatformState } = await import("@/lib/storage/platform-state.server");
  const { storageFor } = await import("@/lib/storage/registry.server");
  let normal = false;
  try { normal = (await readPlatformState("global", true)).mode === "normal"; } catch { normal = false; }
  return { normal, primary: storageFor("primary"), backup: storageFor("backup") };
}
const problem = (label: string, err: unknown) => console.error(label, err instanceof Error ? err.message : err);

// ---- Upload in parts, straight to the working area ----
interface Session { uploadId: string; partSize: number; partCount: number; assembled: boolean; cancel: string | null }
async function sessionOf(db: Loose, id: string): Promise<Session | null> {
  const { data, error } = await db.from("accounting_document_uploads").select("upload_id, part_size, part_count, assembled_at, cancel_state").eq("document_id", id).maybeSingle();
  if (error) throw new Error("unavailable");
  if (!data) return null;
  return { uploadId: String(data.upload_id), partSize: Number(data.part_size), partCount: whole(data.part_count), assembled: data.assembled_at !== null, cancel: text(data.cancel_state) };
}

/**
 * Opens the upload of a registered document, or continues it: parts the storage already holds with the
 * right size are reported as done and are not sent again. An address that already holds a file is never
 * written to; the caller then goes straight to the check of that file.
 */
export async function beginDocumentUpload(actor: string, id: string): Promise<UploadPlan> {
  const db = await service();
  const found = await fileFacts(db, actor, id, "store");
  if (!found.ok) return found;
  const { facts } = found;
  const plan = partPlan(facts.size);
  if (facts.state === "stored") return { ok: true, stored: true, assembled: true, ...plan, done: [] };
  if (facts.state !== "awaiting_upload") return { ok: false, code: "doc_rejected" };
  if (facts.maxBytes !== null && facts.size > facts.maxBytes) return { ok: false, code: "doc_too_large" };
  const { normal, primary } = await areas();
  if (!normal || !primary || !primary.listParts || !primary.signedPartUrl) return { ok: false, code: "doc_storage_unavailable" };
  try {
    const before = await primary.check(facts.key);
    if (before.state === "error") return { ok: false, code: "doc_storage_unavailable" };
    if (before.state === "exists") return { ok: true, stored: false, assembled: true, ...plan, done: [] };
    const session = await sessionOf(db, id);
    // An upload being cancelled is not continued or reopened.
    if (session?.cancel) return { ok: false, code: "doc_upload_cancelled" };
    if (session && !session.assembled && session.partSize === plan.partSize && session.partCount === plan.partCount) {
      const parts = await primary.listParts(facts.key, session.uploadId);
      if (parts !== null) {
        const done = parts.filter((p) => p.number >= 1 && p.number <= plan.partCount && p.sizeBytes === partBytes(facts.size, plan.partSize, plan.partCount, p.number)).map((p) => p.number);
        return { ok: true, stored: false, assembled: false, ...plan, done };
      }
      // The storage dropped the unfinished session: a new one starts from the first part.
    }
    const uploadId = await primary.beginMultipart(facts.key, DOCUMENT_MIME[facts.ext]);
    const noted = saved(await db.rpc("accounting_document_upload_session", {
      p_actor: actor, p_id: id, p_upload_id: uploadId, p_part_size: plan.partSize, p_part_count: plan.partCount,
    }));
    if (!noted.ok) return noted;
    return { ok: true, stored: false, assembled: false, ...plan, done: [] };
  } catch (err) {
    problem("Accounting document upload could not be opened:", err);
    return { ok: false, code: "doc_storage_unavailable" };
  }
}

/** Write addresses for a few parts. Each is good for one part of this document's own upload session, for 15 minutes. */
export async function documentPartUrls(actor: string, id: string, numbers: number[]): Promise<PartUrls> {
  const db = await service();
  const found = await fileFacts(db, actor, id, "store");
  if (!found.ok) return found;
  if (found.facts.state !== "awaiting_upload") return { ok: false, code: "conflict" };
  const { normal, primary } = await areas();
  if (!normal || !primary?.signedPartUrl) return { ok: false, code: "doc_storage_unavailable" };
  try {
    const session = await sessionOf(db, id);
    if (session?.cancel) return { ok: false, code: "doc_upload_cancelled" };
    if (!session || session.assembled) return { ok: false, code: "doc_upload_expired" };
    const urls: { number: number; url: string }[] = [];
    for (const number of [...new Set(numbers)]) {
      if (number > session.partCount) return { ok: false, code: "invalid" };
      const url = await primary.signedPartUrl(found.facts.key, session.uploadId, number, 900);
      if (!url) return { ok: false, code: "doc_storage_unavailable" };
      urls.push({ number, url });
    }
    return { ok: true, urls };
  } catch (err) {
    problem("Accounting document part addresses could not be made:", err);
    return { ok: false, code: "doc_storage_unavailable" };
  }
}

/**
 * Puts the parts together. The list of parts comes from the storage, never from the browser: every part
 * must be there with exactly the expected size. Nothing is assembled over an existing file.
 */
export async function assembleDocumentUpload(actor: string, id: string): Promise<DocumentSave> {
  const db = await service();
  const found = await fileFacts(db, actor, id, "store");
  if (!found.ok) return found;
  const { facts } = found;
  if (facts.state === "stored") return { ok: true };
  if (facts.state !== "awaiting_upload") return { ok: false, code: "doc_rejected" };
  const { normal, primary } = await areas();
  if (!normal || !primary?.listParts) return { ok: false, code: "doc_storage_unavailable" };
  try {
    const before = await primary.check(facts.key);
    if (before.state === "error") return { ok: false, code: "doc_storage_unavailable" };
    if (before.state === "missing") {
      const session = await sessionOf(db, id);
      if (!session) return { ok: false, code: "doc_needs_file" };
      const parts = await primary.listParts(facts.key, session.uploadId);
      if (parts === null) return { ok: false, code: "doc_upload_expired" };
      const byNumber = new Map(parts.map((p) => [p.number, p]));
      const ordered: { number: number; etag: string }[] = [];
      for (let number = 1; number <= session.partCount; number += 1) {
        const part = byNumber.get(number);
        if (!part || part.sizeBytes !== partBytes(facts.size, session.partSize, session.partCount, number)) return { ok: false, code: "doc_upload_incomplete" };
        ordered.push({ number, etag: part.etag });
      }
      if (parts.length !== session.partCount) return { ok: false, code: "doc_upload_incomplete" };
      // Completion and cancellation exclude each other: the database lets only one of them through.
      const claimed = saved(await db.rpc("accounting_document_upload_assemble_claim", { p_actor: actor, p_id: id }));
      if (!claimed.ok) return claimed;
      await primary.completeMultipart(facts.key, session.uploadId, ordered);
    }
    return saved(await db.rpc("accounting_document_upload_assembled", { p_actor: actor, p_id: id }));
  } catch (err) {
    problem("Accounting document upload could not be completed:", err);
    return { ok: false, code: "doc_storage_unavailable" };
  }
}

/** How long one step of an integrity check works, and how much it reads at most, before it lets go. */
const CHECK_STEP_MS = 15_000;
const CHECK_STEP_BYTES = 256 * 1024 * 1024;
type Primary = NonNullable<Awaited<ReturnType<typeof areas>>["primary"]>;

/**
 * One bounded step of the server's own check of the stored file: its size, its leading bytes against the
 * format its name claims, and the SHA-256 of the WHOLE file, computed here from the stored bytes in
 * sections. Progress is saved after every section under a lease, bound to the stored object's identity,
 * so a timeout or an interruption continues where it stopped and two workers never advance the same check.
 * The checksum the browser gave is only a claim until this ends. Only a finished, matching check makes the
 * document "stored" and queues the reserve copy; an unfinished one answers `done: false`. A file that
 * differs closes the registration; it stays in the private area, unreachable, and is not deleted.
 */
async function verifyStep(db: Loose, actor: string, id: string, facts: FileFacts, primary: Primary, purpose: "upload" | "recheck"): Promise<StepResult> {
  const reject = async (reason: string, code: string): Promise<StepResult> => {
    if (purpose !== "upload") return { ok: false, code: "doc_integrity_mismatch" };
    await db.rpc("accounting_document_mark", { p_actor: actor, p_id: id, p_state: "rejected", p_reason: reason });
    return { ok: false, code };
  };
  const check = await primary.check(facts.key);
  if (check.state === "error") return { ok: false, code: "doc_storage_unavailable" };
  if (check.state === "missing") return { ok: false, code: "doc_needs_file" };
  if (check.info.sizeBytes !== facts.size) return reject("size_mismatch", "doc_file_differs");
  // The identity of the stored object: saved progress counts only for this very object.
  const etag = check.info.etag;
  if (!etag) return { ok: false, code: "doc_storage_unavailable" };
  const token = crypto.randomUUID();
  const claimed = await db.rpc("accounting_document_check_claim", { p_actor: actor, p_id: id, p_purpose: purpose, p_token: token, p_etag: etag, p_size: facts.size });
  if (claimed.error) return { ok: false, code: "failed" };
  const claim = obj(claimed.data);
  if (claim["ok"] !== true) return { ok: false, code: failure(claim) };
  const release = async () => { try { await db.rpc("accounting_document_check_release", { p_id: id, p_token: token }); } catch { /* the lease ends by itself */ } };
  let checksum: string;
  if (claim["done"] === true) {
    // A finished check of this very object exists; only the steps after it are repeated.
    checksum = facts.sha256;
  } else {
    try {
      const { digestSections, isDigestCheckpoint } = await import("@/lib/storage/resumable-sha256");
      const candidate = { offset: whole(claim["offset"]), words: claim["words"] };
      const from = isDigestCheckpoint(candidate, facts.size) ? candidate : null;
      if (!from && purpose === "upload") {
        const head = await primary.readRange(facts.key, 0, Math.min(facts.size, HEAD_BYTES) - 1);
        if (!contentFits(head, facts.ext)) { await release(); return await reject("type_mismatch", "doc_bad_content"); }
      }
      const outcome = await digestSections({
        read: (start, end) => primary.readRange(facts.key, start, end), size: facts.size, from,
        deadline: Date.now() + CHECK_STEP_MS, maxBytes: CHECK_STEP_BYTES,
        save: async (checkpoint) => {
          const kept = await db.rpc("accounting_document_check_save", { p_id: id, p_token: token, p_offset: checkpoint.offset, p_words: checkpoint.words });
          if (kept.error || obj(kept.data)["ok"] !== true) throw new Error("doc_check_lost");
        },
      });
      if (!outcome.done) { await release(); return { ok: true, done: false, bytes: outcome.offset, total: facts.size }; }
      // The object must still be the one the check began with; otherwise nothing was proven.
      const after = await primary.head(facts.key);
      if (!after || after.etag !== etag || after.sizeBytes !== facts.size) { await release(); return { ok: false, code: "doc_check_object_changed" }; }
      const finished = await db.rpc("accounting_document_check_finish", { p_actor: actor, p_id: id, p_token: token, p_checksum: outcome.checksum, p_bytes: facts.size });
      if (finished.error) { await release(); return { ok: false, code: "failed" }; }
      const end = obj(finished.data);
      if (end["ok"] !== true) return { ok: false, code: failure(end) };
      if (end["match"] !== true) {
        // A different checksum is checked once more from the first byte before the file is called different.
        if (whole(end["mismatches"]) < 2) return { ok: true, done: false, bytes: 0, total: facts.size };
        return await reject("checksum_mismatch", "doc_file_differs");
      }
      checksum = outcome.checksum;
    } catch (err) {
      await release();
      problem("Accounting document integrity check stopped:", err);
      return { ok: false, code: err instanceof Error && err.message === "doc_check_lost" ? "doc_check_lost" : "doc_not_verified" };
    }
  }
  const { recordPrimary } = await import("@/lib/storage/backup.server");
  // Recording the working copy also queues the reserve copy; the existing backup queue owns it and its retries.
  if (!(await recordPrimary(facts.key, { checksum: `sha256:${checksum}`, sizeBytes: facts.size }))) return { ok: false, code: "doc_not_verified" };
  await (await import("@/lib/storage/stepped-backup.server")).noteVerifiedSource(facts.key, etag);
  if (purpose === "upload") {
    // The database accepts "stored" only with a finished matching check and the recorded checksum.
    const marked = saved(await db.rpc("accounting_document_mark", { p_actor: actor, p_id: id, p_state: "stored", p_reason: null }));
    if (!marked.ok) return marked;
  }
  return { ok: true, done: true, bytes: facts.size, total: facts.size };
}

/** One step of the check after an upload. The browser calls it again while the answer is `done: false`. */
export async function verifyDocumentUpload(actor: string, id: string): Promise<StepResult> {
  const db = await service();
  const found = await fileFacts(db, actor, id, "store");
  if (!found.ok) return found;
  const { facts } = found;
  if (facts.state === "stored") return { ok: true, done: true, bytes: facts.size, total: facts.size };
  if (facts.state !== "awaiting_upload") return { ok: false, code: "doc_rejected" };
  const { normal, primary } = await areas();
  if (!normal || !primary) return { ok: false, code: "doc_storage_unavailable" };
  try {
    return await verifyStep(db, actor, id, facts, primary, "upload");
  } catch (err) {
    problem("Accounting document could not be verified:", err);
    return { ok: false, code: "doc_not_verified" };
  }
}

/**
 * Controlled recovery of one document, started by a person, one bounded step per call: finishes a
 * registration whose file is already in the working area, checks the working copy again, continues the
 * reserve copy, or brings the working copy back from a verified reserve copy. It never writes over a file
 * and never deletes one. `done: false` means the work is unfinished and the same call continues it. The
 * final outcome goes to the action history.
 */
export async function recoverDocument(actor: string, id: string): Promise<StepResult> {
  const db = await service();
  const found = await fileFacts(db, actor, id, "recover");
  if (!found.ok) return found;
  const { facts } = found;
  if (facts.state === "rejected") return { ok: false, code: "doc_rejected" };
  const { normal, primary, backup } = await areas();
  if (!normal || !primary || !backup) return { ok: false, code: "doc_storage_unavailable" };
  const expected = `sha256:${facts.sha256}`;
  const steps: string[] = [];
  const whole_ = { bytes: facts.size, total: facts.size };
  let result: StepResult = { ok: true, done: true, ...whole_ };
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
    } else if (facts.state === "awaiting_upload") {
      result = await verifyStep(db, actor, id, facts, primary, "upload");
      if (!result.ok || result.done) steps.push(result.ok ? "registration_finished" : "registration_not_finished");
    } else {
      const placements = await db.from("storage_placements").select("role, status, checksum, backup_diagnostics").eq("object_key", facts.key);
      if (placements.error) throw new Error("placements_unreadable");
      const rows = (placements.data ?? []) as Json[];
      const working = rows.find((r) => r["role"] === "primary");
      const reserve = rows.find((r) => r["role"] === "backup");
      const known = working?.["status"] === "present" && working["checksum"] === expected
        && typeof check.info.etag === "string" && obj(reserve?.["backup_diagnostics"])["sourceEtag"] === check.info.etag;
      if (!known) {
        // The working copy is checked again, in steps, before anything is copied from it.
        result = await verifyStep(db, actor, id, facts, primary, "recheck");
        if (result.ok && result.done) { steps.push("working_copy_verified"); result = { ok: true, done: false, bytes: 0, total: facts.size }; }
        else if (!result.ok) steps.push("working_copy_differs");
      } else {
        const { backupToReserve } = await import("@/lib/storage/backup.server");
        const copied = await backupToReserve(facts.key, { manual: true });
        if (copied.ok) steps.push("reserve_copy_verified");
        else if (copied.more) result = { ok: true, done: false, bytes: 0, total: facts.size };
        else { steps.push("reserve_copy_failed"); result = { ok: false, code: "doc_backup_failed" }; }
      }
    }
  } catch (err) {
    problem("Accounting document recovery failed:", err);
    result = { ok: false, code: "doc_recovery_failed" };
  }
  // Only an outcome is written to the history, not every step on the way to it.
  if (!result.ok || result.done || steps.length > 0) {
    await db.rpc("accounting_document_recovery_note", {
      p_actor: actor, p_id: id, p_result: { ok: result.ok, code: result.ok ? null : result.code, finished: result.ok && result.done, steps },
    });
  }
  return result;
}

/** A short-lived address of the stored original, for this server's own reading only. */
async function readAddress(key: string): Promise<string | null> {
  const { normal, primary } = await areas();
  if (normal) return (await primary?.signedReadUrl(key, 60)) ?? null;
  // While the working area is switched off, only a verified reserve copy is used.
  return (await import("@/lib/storage/emergency-read.server")).verifiedBackupReadUrl(key, 60);
}

// ---- Security check ----
/**
 * One antivirus scan of a stored document, started by a person. The state is claimed first, so two scans
 * never run at once; the outcome is written whatever happens. Without a connected scanner the outcome is
 * "scanning unavailable" and the document stays closed.
 */
export async function scanDocument(actor: string, id: string): Promise<ScanOutcome> {
  const db = await service();
  const token = crypto.randomUUID();
  const claimed = saved(await db.rpc("accounting_document_scan_claim", { p_actor: actor, p_id: id, p_token: token }));
  if (!claimed.ok) return claimed;
  const { scanDocumentFile } = await import("./scan.server");
  let verdict: Awaited<ReturnType<typeof scanDocumentFile>> = { state: "failed", engine: null, detail: "scan_error" };
  try {
    const found = await fileFacts(db, actor, id, "recover");
    if (found.ok) {
      const { facts } = found;
      verdict = await scanDocumentFile({
        size: facts.size, sha256: facts.sha256,
        open: async () => {
          const link = await readAddress(facts.key);
          if (!link) return null;
          const upstream = await fetch(link);
          if (!upstream.ok || !upstream.body || Number(upstream.headers.get("content-length") ?? 0) !== facts.size) { await upstream.body?.cancel(); return null; }
          return upstream.body;
        },
      });
    }
  } catch (err) {
    problem("Accounting document scan failed:", err);
  }
  const written = saved(await db.rpc("accounting_document_scan_result", {
    p_actor: actor, p_id: id, p_token: token, p_state: verdict.state, p_engine: verdict.engine, p_detail: verdict.detail,
  }));
  if (!written.ok) return written;
  return { ok: true, security: verdict.state };
}

// ---- Download ----
const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

/**
 * A one-time pass for one download: valid for a minute, for this person and this document, kept only as a
 * hash. It lets the browser save a large file straight to disk; the rights are read again when it is used.
 */
export async function documentDownloadPass(actor: string, id: string): Promise<DownloadPass> {
  const db = await service();
  const pass = hex(crypto.getRandomValues(new Uint8Array(32)));
  const result = saved(await db.rpc("accounting_document_ticket", { p_actor: actor, p_id: id, p_hash: await sha256Hex(new TextEncoder().encode(pass)) }));
  return result.ok ? { ok: true, pass } : result;
}

/**
 * The original file, streamed to the person a one-time pass was made for. The pass is used up first, then
 * the person's rights are read again (the database writes the download into the action history in that
 * step) and the file must have passed the security check. Always a download, never a page.
 */
export async function documentDownload(pass: string): Promise<Response> {
  const db = await service();
  const used = await db.rpc("accounting_document_ticket_use", { p_hash: await sha256Hex(new TextEncoder().encode(pass)) });
  const ticket = obj(used.data);
  const actor = text(ticket["actor"]);
  const id = text(ticket["id"]);
  if (used.error || ticket["ok"] !== true || !actor || !id) return new Response("forbidden", { status: 403 });
  const found = await fileFacts(db, actor, id, "download");
  if (!found.ok) {
    const status = found.code === "forbidden" ? 403 : found.code === "not_found" ? 404
      : found.code === "doc_not_stored" || found.code === "doc_not_scanned" || found.code === "doc_threat" ? 409 : 500;
    return new Response(found.code, { status });
  }
  const { facts } = found;
  let link: string | null = null;
  try { link = await readAddress(facts.key); } catch (err) { problem("Accounting document could not be located:", err); }
  if (!link) return new Response("unavailable", { status: 502 });
  const upstream = await fetch(link);
  if (!upstream.ok || !upstream.body) return new Response("unavailable", { status: 502 });
  const length = Number(upstream.headers.get("content-length") ?? 0);
  if (length !== facts.size) { void upstream.body.cancel(); return new Response("unavailable", { status: 502 }); }
  const headers = new Headers({
    "Content-Type": "application/octet-stream", "Content-Length": String(length),
    "Content-Disposition": `attachment; filename="document.${facts.ext}"; filename*=UTF-8''${encodeURIComponent(facts.fileName)}`,
    "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox",
    "Referrer-Policy": "no-referrer",
  });
  // The body is passed on as it arrives; the file is never held here.
  return new Response(upstream.body, { status: 200, headers });
}
