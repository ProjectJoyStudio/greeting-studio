// Permanent removal of ONE theme background the studio itself stored, from
// the working area (R2) and the reserve (B2). The owner asked for this manual
// action on 2026-12-11; nothing here runs on its own, on a schedule or for
// any other kind of file. The database decides eligibility under a row lock
// (ownership + no reference anywhere), the intent is recorded before a
// provider is contacted, exactly one object key is addressed — never a folder
// — and the background counts as deleted only after both areas were proven empty.
import { audit, service } from "./access.server";
import {
  backgroundOwned, backgroundVerdict, type BackgroundReference, type BackgroundRemovalOutcome, type BackgroundStatus,
} from "./model";

type AssetRow = { id: string; kind: string; status: string; name: string; bucket: string; path: string; removal_state: string | null };
type AreaState = "pending" | "verified_absent" | "failed" | "unknown";

const referenceOf = (r: { kind?: unknown; ref_id?: unknown; id?: unknown; ref_name?: unknown; name?: unknown; detail?: unknown }): BackgroundReference => ({
  kind: r.kind === "decoration" ? "decoration" : r.kind === "customer_file" ? "customer_file" : "theme",
  id: String(r.ref_id ?? r.id ?? ""), name: String(r.ref_name ?? r.name ?? ""), detail: String(r.detail ?? ""),
});

/** For every listed background: where it is used, and whether it may be removed. Reads records only. */
export async function backgroundStatuses(): Promise<Record<string, BackgroundStatus>> {
  const db = await service();
  const [assets, refs, operations] = await Promise.all([
    db.from("site_design_assets").select("id, kind, status, name, bucket, path, removal_state").eq("kind", "background").eq("status", "ready"),
    db.rpc("site_design_background_references", {}),
    db.from("site_design_asset_removals").select("asset_id, status, r2_state, b2_state, attempts, last_error, lease_until, updated_at"),
  ]);
  // An unreadable source of references means "cannot prove unused".
  if (assets.error || refs.error || operations.error) throw new Error("unavailable");
  const now = Date.now();
  const out: Record<string, BackgroundStatus> = {};
  for (const row of (assets.data ?? []) as AssetRow[]) {
    const references = ((refs.data ?? []) as Array<Record<string, unknown>>).filter((r) => r["asset_id"] === row.id).map(referenceOf);
    const op = ((operations.data ?? []) as Array<Record<string, unknown>>).find((o) => o["asset_id"] === row.id);
    const removal = row.removal_state === "deleting" || row.removal_state === "partial" ? row.removal_state : null;
    out[row.id] = {
      references,
      verdict: backgroundVerdict({
        owned: backgroundOwned(row), references: references.length, removal,
        leaseActive: Boolean(op && typeof op["lease_until"] === "string" && Date.parse(op["lease_until"]) > now),
      }),
      operation: op ? {
        r2: String(op["r2_state"]), b2: String(op["b2_state"]), attempts: Number(op["attempts"]) || 0,
        lastError: typeof op["last_error"] === "string" ? op["last_error"] : null, updatedAt: String(op["updated_at"]),
      } : null,
    };
  }
  return out;
}

const message = async (err: unknown): Promise<string> => {
  const { sanitize } = await import("@/lib/cleanup/engine");
  return sanitize(err instanceof Error ? err.message : String(err)) ?? "error";
};

/**
 * "Удалить из библиотеки и хранилищ". Returns exactly what happened; a
 * background is reported deleted only when R2 and B2 both answered that the
 * object (and, in B2, every version of it) is gone.
 */
export async function deleteBackground(actor: string, id: string, confirmation: string): Promise<BackgroundRemovalOutcome> {
  if (confirmation !== "DELETE") throw new Error("confirmation_required");
  const db = await service();
  // Before anything is recorded: both areas must be reachable in normal mode.
  const { readPlatformState } = await import("@/lib/storage/platform-state.server");
  const { storageFor, providerById } = await import("@/lib/storage/registry.server");
  let normal = false;
  try { normal = (await readPlatformState("global", true)).mode === "normal"; } catch { normal = false; }
  const r2 = storageFor("primary");
  const b2 = providerById("b2");
  if (!normal || !r2 || !b2) throw new Error("storage_unavailable");

  const token = crypto.randomUUID();
  const claim = await db.rpc("site_design_claim_background_removal", { _asset: id, _actor: actor, _token: token });
  if (claim.error || !claim.data || typeof claim.data !== "object") throw new Error("unavailable");
  const claimed = claim.data as { result?: string; operation?: string; key?: string; references?: unknown[] };
  if (claimed.result !== "claimed" || !claimed.operation || !claimed.key) {
    const references = Array.isArray(claimed.references) ? (claimed.references as Array<Record<string, unknown>>).map(referenceOf) : [];
    await audit(actor, "background.deletion_refused", "site_design_asset", id, null, { reason: claimed.result ?? "unknown", references });
    if (claimed.result === "not_found") throw new Error("not_found");
    if (claimed.result === "in_use") return { result: "in_use", references };
    if (claimed.result === "ownership_uncertain") return { result: "ownership_uncertain" };
    if (claimed.result === "busy") return { result: "busy" };
    if (claimed.result === "already_deleted") return { result: "already_deleted" };
    throw new Error("unavailable");
  }
  const key = claimed.key;
  const operation = claimed.operation;
  let r2State: AreaState = "pending";
  let b2State: AreaState = "pending";
  let error: string | null = null;
  let touched = false;

  const finish = async (): Promise<string> => {
    const done = await db.rpc("site_design_finish_background_removal", { _operation: operation, _token: token, _r2: r2State, _b2: b2State, _error: error, _touched: touched });
    return done.error || typeof done.data !== "string" ? "unrecorded" : done.data;
  };

  try {
    // Pause reserve copying with the same conditions used by the backup claim.
    // Each row changes only if no copy/lease is active; a concurrent backup
    // therefore either wins first and is seen below, or sees "deleting" and
    // cannot start. A separate pre-check followed by an unconditional update
    // would leave a race in which a late B2 copy could recreate the file.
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
      // If this attempt paused even one row, keep the operation retryable;
      // otherwise finish() restores the untouched asset's previous state.
      touched = (marked.data ?? []).length > 0 || rows.some((p) => p.status === "deleting");
      error = "backup_in_progress";
    } else {
      // From here every reserve claim refuses this exact key.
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

  const recorded = await finish();
  const details = { key, r2: r2State, b2: b2State, error, recorded };
  if (recorded === "completed") {
    await audit(actor, "background.deleted", "site_design_asset", id, { path: key }, { ...details, deleted: true });
    return { result: "deleted" };
  }
  await audit(actor, "background.deletion_incomplete", "site_design_asset", id, { path: key }, details);
  if (!touched) return { result: "not_started", reason: error ?? "unknown" };
  return { result: "partial", r2: r2State, b2: b2State, error };
}
