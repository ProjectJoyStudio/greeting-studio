// Project Joy Accounting, financial documents, server side (Order 35.4.2): the antivirus switch, cancelling
// an unfinished upload, the archive, retention rules, protection against deletion and permanent deletion.
// Reached only through documents.functions.ts.
//
// Permanent deletion is the Super Administrator's alone, by hand, one document at a time. Nothing here runs
// on its own or on a schedule and nothing deletes by folder: exactly one object key is addressed, the
// document's own. The database decides whether the document is eligible, under a lock, and records the
// authorization before a storage is contacted. The document counts as deleted only when the working area
// and the reserve (every stored version of that key) were both proven empty; anything else is recorded as
// it is and can be repeated only by a new, confirmed authorization. The storage steps mirror
// src/lib/charity/file-removal.server.ts. A financial record is never touched.
import {
  DELETE_WORD, RETENTION_BASES,
  type AreaState, type DeleteResult, type DocumentSave, type RetentionBasis, type RetentionData, type RetentionRule, type RetentionSaved,
} from "./documents";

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
function saved(result: { data: unknown; error: unknown }): DocumentSave {
  if (result.error) return { ok: false, code: "failed" };
  const answer = obj(result.data);
  return answer["ok"] === true ? { ok: true } : { ok: false, code: text(answer["error"]) ?? "failed" };
}
/** A document's own file and nothing else: the private folder, this document's id. */
const ownKey = (key: unknown, id: string): key is string =>
  typeof key === "string" && /^system\/accounting\/documents\/[0-9a-f-]{36}\/original\.(pdf|jpg|png|csv|xlsx|xml)$/.test(key) && key.includes(`/${id}/`);

async function storages() {
  const { readPlatformState } = await import("@/lib/storage/platform-state.server");
  const { storageFor, providerById } = await import("@/lib/storage/registry.server");
  let normal = false;
  try { normal = (await readPlatformState("global", true)).mode === "normal"; } catch { normal = false; }
  return { normal, r2: storageFor("primary"), b2: providerById("b2") };
}

// ---- Settings ----
export async function saveAntivirus(actor: string, enabled: boolean): Promise<DocumentSave> {
  const db = await service();
  return saved(await db.rpc("accounting_antivirus_save", { p_actor: actor, p_enabled: enabled }));
}

export async function retentionData(actor: string): Promise<RetentionData> {
  const db = await service();
  const answer = await db.rpc("accounting_document_retention_list", { p_actor: actor });
  if (answer.error) throw new Error("unavailable");
  const data = obj(answer.data);
  if (data["ok"] !== true) throw new Error(data["error"] === "forbidden" ? "forbidden" : "unavailable");
  const basis = (v: unknown): RetentionBasis => RETENTION_BASES.find((b) => b === v) ?? "document_date";
  const rules: RetentionRule[] = list(data["rules"]).map((r) => ({
    docType: String(r["docType"]), active: r["active"] === true, indefinite: r["indefinite"] === true,
    months: whole(r["months"]) > 0 ? whole(r["months"]) : null, startBasis: basis(r["startBasis"]), fromYearEnd: r["fromYearEnd"] === true,
    version: whole(r["version"]), documents: whole(r["documents"]),
  }));
  const usedTypes = Array.isArray(data["usedTypes"]) ? data["usedTypes"].filter((v): v is string => typeof v === "string") : [];
  return { antivirus: data["antivirus"] === true, rules, usedTypes };
}

export async function saveRetention(actor: string, value: {
  docType: string; active: boolean; indefinite: boolean; months: number | null; startBasis: RetentionBasis; fromYearEnd: boolean;
  shorten: boolean; reason: string | null; expectedVersion: number;
}): Promise<RetentionSaved> {
  const db = await service();
  const result = await db.rpc("accounting_document_retention_save", {
    p_actor: actor, p_doc_type: value.docType,
    p_value: { active: value.active, indefinite: value.indefinite, months: value.indefinite ? null : value.months, startBasis: value.startBasis, fromYearEnd: value.fromYearEnd },
    p_shorten: value.shorten, p_reason: value.reason, p_expected_version: value.expectedVersion,
  });
  if (result.error) return { ok: false, code: "failed" };
  const answer = obj(result.data);
  if (answer["ok"] !== true) return { ok: false, code: text(answer["error"]) ?? "failed" };
  return { ok: true, set: whole(answer["set"]), extended: whole(answer["extended"]), kept: whole(answer["kept"]), shortened: whole(answer["shortened"]) };
}

// ---- Archive and protection ----
export async function archiveDocument(actor: string, id: string, archive: boolean, reason: string | null): Promise<DocumentSave> {
  const db = await service();
  return saved(await db.rpc("accounting_document_archive", { p_actor: actor, p_id: id, p_archive: archive, p_reason: reason }));
}
export async function setDocumentHold(actor: string, id: string, kind: string, reason: string): Promise<DocumentSave> {
  const db = await service();
  return saved(await db.rpc("accounting_document_hold_set", { p_actor: actor, p_id: id, p_kind: kind, p_reason: reason }));
}
export async function releaseDocumentHold(actor: string, holdId: string, reason: string): Promise<DocumentSave> {
  const db = await service();
  return saved(await db.rpc("accounting_document_hold_release", { p_actor: actor, p_hold: holdId, p_reason: reason }));
}

// ---- Cancelling an unfinished upload ----
/**
 * Cancels ONE unfinished upload: the storage's own unfinished session of this document's address and the
 * parts it holds. It is claimed in the database first, so it cannot run together with the completion or
 * the check of the same upload. If a file already exists under the address, nothing is cancelled and
 * nothing is deleted: a completed file is never removed this way.
 */
export async function cancelDocumentUpload(actor: string, id: string, confirmed: boolean): Promise<DocumentSave> {
  const db = await service();
  const { normal, r2 } = await storages();
  if (!normal || !r2 || !r2.listParts) return { ok: false, code: "doc_storage_unavailable" };
  const claim = await db.rpc("accounting_document_upload_cancel_claim", { p_actor: actor, p_id: id, p_confirmed: confirmed });
  if (claim.error) return { ok: false, code: "failed" };
  const claimed = obj(claim.data);
  if (claimed["ok"] !== true) return { ok: false, code: text(claimed["error"]) ?? "failed" };
  const key = claimed["key"];
  const uploadId = text(claimed["uploadId"]);
  let outcome: "aborted" | "object_exists" | "failed" = "failed";
  if (ownKey(key, id)) {
    try {
      const before = await r2.check(key);
      if (before.state === "exists") {
        outcome = "object_exists";
      } else if (before.state === "missing") {
        if (uploadId) {
          if ((await r2.listParts(key, uploadId)) !== null) await r2.abortMultipart(key, uploadId);
          // Proof, not trust: the session must be gone and no file may have appeared.
          const rest = await r2.listParts(key, uploadId);
          const after = await r2.check(key);
          outcome = after.state === "exists" ? "object_exists" : rest === null && after.state === "missing" ? "aborted" : "failed";
        } else {
          outcome = "aborted";
        }
      }
    } catch (err) {
      console.error("Accounting document upload could not be cancelled:", err instanceof Error ? err.message : err);
      outcome = "failed";
    }
  }
  return saved(await db.rpc("accounting_document_upload_cancel_finish", { p_actor: actor, p_id: id, p_result: outcome }));
}

// ---- Permanent deletion ----
/**
 * Permanently deletes ONE document's file from the working area and the reserve, for the Super
 * Administrator who typed the reason and the word DELETE. The word, the reason, the Super Administrator
 * status and the eligibility are checked here and again in the database. Returns ok only when both
 * storages were proven empty; the document's record, its links and every financial record stay.
 */
export async function deleteDocument(actor: string, id: string, reason: string, confirmation: string): Promise<DeleteResult> {
  if (confirmation !== DELETE_WORD) return { ok: false, code: "confirmation_required" };
  if (reason.trim().length < 5) return { ok: false, code: "reason_required" };
  const db = await service();
  // Before anything is recorded: both storages must be reachable in normal mode.
  const { normal, r2, b2 } = await storages();
  if (!normal || !r2 || !b2) return { ok: false, code: "doc_storage_unavailable" };

  const token = crypto.randomUUID();
  const claim = await db.rpc("accounting_document_delete_claim", { p_actor: actor, p_id: id, p_reason: reason.trim(), p_confirmation: confirmation, p_token: token });
  if (claim.error) {
    console.error("Accounting document deletion could not be authorized:", claim.error.message);
    return { ok: false, code: "failed" };
  }
  const claimed = obj(claim.data);
  if (claimed["ok"] !== true) {
    const blocked = text(claimed["reason"]);
    return { ok: false, code: text(claimed["error"]) ?? "failed", ...(blocked ? { reason: blocked } : {}) };
  }
  const key = claimed["key"];
  const operation = text(claimed["operation"]);
  const absent = (v: unknown): boolean => v === "verified_absent";
  let r2State: AreaState = absent(claimed["primary"]) ? "verified_absent" : "pending";
  let b2State: AreaState = absent(claimed["backup"]) ? "verified_absent" : "pending";
  let error: string | null = null;
  let touched = false;
  if (!operation) return { ok: false, code: "failed" };
  if (!ownKey(key, id)) {
    error = "foreign_file";
  } else {
    try {
      // Pause reserve copying under the conditions the backup claim uses: a row changes only while no copy or
      // lease is active, so a concurrent copy either wins first and is seen below, or sees "deleting" and
      // cannot start. A late reserve copy can therefore never recreate the file.
      const now = new Date().toISOString();
      const marked = await db.from("storage_placements").update({ status: "deleting" })
        .eq("object_key", key).neq("status", "deleted")
        .or(`backup_lease_until.is.null,backup_lease_until.lte.${now}`)
        .select("id");
      if (marked.error) throw new Error("placements_unwritable");
      const placements = await db.from("storage_placements").select("status, backup_lease_until").eq("object_key", key);
      if (placements.error) throw new Error("placements_unreadable");
      const rows = (placements.data ?? []) as Array<{ status: string; backup_lease_until: string | null }>;
      const copying = rows.some((p) => (p.status !== "deleting" && p.status !== "deleted") || (p.backup_lease_until !== null && Date.parse(p.backup_lease_until) > Date.now()));
      touched = (marked.data ?? []).length > 0;
      if (copying) {
        error = "backup_in_progress";
      } else {
        // 1. The working area holds no versions: exactly this object, then proof that it is gone.
        if (r2State !== "verified_absent") {
          const before = await r2.check(key);
          if (before.state === "exists") {
            touched = true;
            if (!(await r2.deleteObject(key))) { r2State = "failed"; throw new Error("r2_delete_failed"); }
          } else if (before.state !== "missing") {
            r2State = "unknown";
            throw new Error("r2_state_unknown");
          }
          r2State = (await r2.check(key)).state === "missing" ? "verified_absent" : "failed";
          if (r2State !== "verified_absent") throw new Error("r2_absence_not_verified");
          await db.from("storage_placements").update({ status: "deleted", verified_at: null }).eq("object_key", key).eq("provider", "r2");
        }
        // 2. The reserve keeps versions: every version of exactly this key, then proof.
        if (b2State !== "verified_absent") {
          const versions = (await b2.listVersions(key)).filter((v) => v.key === key);
          if (versions.length > 0) touched = true;
          b2State = "failed";
          for (const version of versions) await b2.deleteVersion(key, version.versionId);
          const rest = (await b2.listVersions(key)).filter((v) => v.key === key);
          b2State = rest.length === 0 && (await b2.check(key)).state === "missing" ? "verified_absent" : "failed";
          if (b2State !== "verified_absent") throw new Error("b2_absence_not_verified");
          await db.from("storage_placements").update({ status: "deleted", verified_at: null }).eq("object_key", key).eq("provider", "b2");
        }
      }
    } catch (err) {
      const { sanitize } = await import("@/lib/cleanup/engine");
      error = sanitize(err instanceof Error ? err.message : String(err)) ?? "error";
      if (r2State === "pending" && touched) r2State = "failed";
    }
  }

  // The database records what each storage answered and writes the history entry in one step.
  const done = await db.rpc("accounting_document_delete_finish", {
    p_actor: actor, p_operation: operation, p_token: token, p_primary: r2State, p_backup: b2State, p_error: error ?? "", p_touched: touched,
  });
  if (done.error) {
    console.error("Accounting document deletion outcome could not be recorded:", done.error.message);
    return { ok: false, code: "doc_delete_partial" };
  }
  const outcome = obj(done.data);
  if (outcome["ok"] === true && outcome["result"] === "deleted") return { ok: true };
  if (outcome["ok"] === true && outcome["result"] === "not_started") return { ok: false, code: error === "backup_in_progress" ? "doc_delete_busy" : "doc_delete_not_started" };
  return { ok: false, code: "doc_delete_partial" };
}
