// Cleanup of unused charity pictures (Order 34.2): the replaced box illustrations and the report photographs
// that no report ever kept. Nothing here runs on its own or on a schedule, and nothing scans storage: the
// candidates come from the list of pictures this section stored (charity_files).
//
// The database decides under a lock shared with report saves and illustration changes (own file, not the
// current illustration, in no report text, published copy or saved report version, no other reference,
// older than a day); the intent is recorded before a provider is contacted; exactly one object key is
// addressed — never a folder — and the picture counts as deleted only after the working area (R2) and the
// reserve (B2) were both proven empty. The storage steps mirror src/lib/site-design/background-removal.server.ts.

import type { AdminRead, AdminWrite, UnusedFile, UnusedFiles } from "./admin-model";

type AreaState = "pending" | "verified_absent" | "failed" | "unknown";
type Json = Record<string, unknown>;

const obj = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {});

const message = async (err: unknown): Promise<string> => {
  const { sanitize } = await import("@/lib/cleanup/engine");
  return sanitize(err instanceof Error ? err.message : String(err)) ?? "error";
};

/** The pictures nothing uses any more. Reads records only; storage addresses stay on the server. */
export async function unusedCharityFiles(actor: string): Promise<AdminRead<UnusedFiles>> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin.rpc("charity_admin_unused_files", { p_actor: actor, p_limit: 50, p_offset: 0 });
  if (error) {
    console.error("Charity unused pictures could not be read:", error.message);
    return { ok: false, code: "unavailable" };
  }
  const answer = obj(data);
  if (answer["ok"] !== true) return { ok: false, code: answer["error"] === "forbidden" ? "forbidden" : "unavailable" };
  const rows = (Array.isArray(answer["items"]) ? answer["items"] : []).map(obj);
  const intact = rows.filter((r) => r["removal_state"] === null && typeof r["path"] === "string");
  let urls: (string | null)[] = [];
  try {
    const { signFiles } = await import("@/lib/site-design/files.server");
    urls = await signFiles(intact.map((r) => ({ bucket: String(r["bucket"]), path: String(r["path"]) })), 60 * 60);
  } catch {
    urls = [];
  }
  const items: UnusedFile[] = rows.map((r) => {
    const at = intact.indexOf(r);
    const operation = obj(r["operation"]);
    return {
      id: String(r["id"]),
      kind: r["kind"] === "illustration" ? "illustration" : "report_photo",
      created_at: String(r["created_at"]),
      removal_state: r["removal_state"] === "deleting" || r["removal_state"] === "partial" ? r["removal_state"] : null,
      eligible: r["eligible"] === true,
      busy: operation["busy"] === true,
      url: at >= 0 ? urls[at] ?? null : null,
    };
  });
  return {
    ok: true,
    data: {
      total: typeof answer["total"] === "number" ? answer["total"] : items.length,
      grace_hours: typeof answer["grace_hours"] === "number" ? answer["grace_hours"] : 24,
      items,
    },
  };
}

/**
 * Deletes ONE unused picture from the working area and the reserve. Reports "deleted" only when both areas
 * answered that the object (and, in the reserve, every version of it) is gone; everything else is a refusal
 * or an unfinished deletion that can be repeated.
 */
export async function deleteCharityFile(actor: string, fileId: string): Promise<AdminWrite> {
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  // Before anything is recorded: both areas must be reachable in normal mode.
  const { readPlatformState } = await import("@/lib/storage/platform-state.server");
  const { storageFor, providerById } = await import("@/lib/storage/registry.server");
  let normal = false;
  try { normal = (await readPlatformState("global", true)).mode === "normal"; } catch { normal = false; }
  const r2 = storageFor("primary");
  const b2 = providerById("b2");
  if (!normal || !r2 || !b2) return { ok: false, code: "file_unavailable" };

  const token = crypto.randomUUID();
  const claim = await db.rpc("charity_file_claim_removal", { p_actor: actor, p_file: fileId, p_token: token });
  if (claim.error) {
    console.error("Charity picture removal could not be claimed:", claim.error.message);
    return { ok: false, code: "failed" };
  }
  const claimed = obj(claim.data);
  const key = claimed["key"];
  const operation = claimed["operation"];
  if (claimed["result"] !== "claimed" || typeof key !== "string" || typeof operation !== "string") {
    const reason = typeof claimed["result"] === "string" ? claimed["result"] : "failed";
    if (reason === "forbidden" || reason === "not_found") return { ok: false, code: reason };
    return { ok: false, code: ["in_use", "too_recent", "busy", "already_deleted", "ownership_uncertain"].includes(reason) ? `file_${reason}` : "failed" };
  }

  let r2State: AreaState = "pending";
  let b2State: AreaState = "pending";
  let error: string | null = null;
  let touched = false;
  try {
    // Pause reserve copying under the same conditions the backup claim uses: a row changes only while no copy
    // or lease is active, so a concurrent backup either wins first and is seen below, or sees "deleting" and
    // cannot start. A late reserve copy can therefore never recreate the file.
    const now = new Date().toISOString();
    const marked = await db.from("storage_placements").update({ status: "deleting" })
      .eq("object_key", key).neq("status", "copying")
      .or(`backup_lease_until.is.null,backup_lease_until.lte.${now}`)
      .select("id");
    if (marked.error) throw new Error("placements_unwritable");
    const placements = await db.from("storage_placements").select("status, backup_lease_until").eq("object_key", key);
    if (placements.error) throw new Error("placements_unreadable");
    const rows = (placements.data ?? []) as Array<{ status: string; backup_lease_until: string | null }>;
    const copying = rows.some((p) => p.status !== "deleting" || (p.backup_lease_until !== null && Date.parse(p.backup_lease_until) > Date.now()));
    if (copying) {
      touched = (marked.data ?? []).length > 0 || rows.some((p) => p.status === "deleting");
      error = "backup_in_progress";
    } else {
      touched = true;
      // 1. The working area: exactly this object, then proof that it is gone.
      const before = await r2.check(key);
      if (before.state === "exists") {
        if (!(await r2.deleteObject(key))) throw new Error("r2_delete_failed");
      } else if (before.state !== "missing") {
        r2State = "unknown";
        throw new Error("r2_state_unknown");
      }
      r2State = (await r2.check(key)).state === "missing" ? "verified_absent" : "failed";
      if (r2State !== "verified_absent") throw new Error("r2_absence_not_verified");
      await db.from("storage_placements").update({ status: "deleted", verified_at: null }).eq("object_key", key).eq("provider", "r2");

      // 2. The reserve keeps versions: every version of exactly this key, then proof.
      for (const version of (await b2.listVersions(key)).filter((v) => v.key === key)) await b2.deleteVersion(key, version.versionId);
      const rest = (await b2.listVersions(key)).filter((v) => v.key === key);
      b2State = rest.length === 0 && (await b2.check(key)).state === "missing" ? "verified_absent" : "failed";
      if (b2State !== "verified_absent") throw new Error("b2_absence_not_verified");
      await db.from("storage_placements").update({ status: "deleted", verified_at: null }).eq("object_key", key).eq("provider", "b2");
    }
  } catch (err) {
    error = await message(err);
    if (r2State === "pending" && touched) r2State = "failed";
    else if (r2State === "verified_absent" && b2State === "pending") b2State = "failed";
  }

  // The database records the outcome and writes the audit entry in one step.
  const done = await db.rpc("charity_file_finish_removal", {
    p_operation: operation, p_token: token, p_actor: actor, p_r2: r2State, p_b2: b2State, p_error: error ?? "", p_touched: touched,
  });
  if (!done.error && done.data === "completed") return { ok: true };
  if (done.error) console.error("Charity picture removal outcome could not be recorded:", done.error.message);
  return { ok: false, code: touched ? "file_partial" : "file_not_started" };
}
