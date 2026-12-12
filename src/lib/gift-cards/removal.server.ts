// "Delete" for ONE gift card design. A design a purchased or sent gift uses
// is only hidden and its file kept. An unused design the library itself
// stored is removed from the working area (R2) and the reserve (B2): the
// database decides under a row lock, the intent is recorded before a
// provider is contacted, exactly one object key is addressed — never a
// folder — and the design counts as deleted only after both areas were
// proven empty. Nothing here runs on its own or on a schedule.
// The storage steps mirror src/lib/site-design/background-removal.server.ts,
// which is deliberately not shared with other products.
import { audit, service } from "./designs.server";
import type { GiftDesignRemovalOutcome } from "./model";

type AreaState = "pending" | "verified_absent" | "failed" | "unknown";

const message = async (err: unknown): Promise<string> => {
  const { sanitize } = await import("@/lib/cleanup/engine");
  return sanitize(err instanceof Error ? err.message : String(err)) ?? "error";
};

export async function deleteGiftDesign(actor: string, id: string, confirmation: string): Promise<GiftDesignRemovalOutcome> {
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
  const claim = await db.rpc("gift_card_claim_design_removal", { _design: id, _actor: actor, _token: token });
  if (claim.error || !claim.data || typeof claim.data !== "object") throw new Error("unavailable");
  const claimed = claim.data as { result?: string; operation?: string; key?: string; uses?: number };
  if (claimed.result === "retained") {
    await audit(actor, "hidden_file_kept", id, null, { reason: "in_use", uses: claimed.uses ?? 0 });
    return { result: "retained", uses: Number(claimed.uses) || 0 };
  }
  if (claimed.result !== "claimed" || !claimed.operation || !claimed.key) {
    await audit(actor, "deletion_refused", id, null, { reason: claimed.result ?? "unknown" });
    if (claimed.result === "not_found") throw new Error("not_found");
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

  try {
    // Pause reserve copying under the same conditions the backup claim uses:
    // a row changes only while no copy or lease is active, so a concurrent
    // backup either wins first and is seen below, or sees "deleting" and
    // cannot start. A late B2 copy can therefore never recreate the file.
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

  const done = await db.rpc("gift_card_finish_design_removal", {
    _operation: operation, _token: token, _actor: actor, _r2: r2State, _b2: b2State, _error: error, _touched: touched,
  });
  const recorded = done.error || typeof done.data !== "string" ? "unrecorded" : done.data;
  const details = { key, r2: r2State, b2: b2State, error, recorded };
  if (recorded === "completed") {
    await audit(actor, "deleted", id, { path: key }, { ...details, deleted: true });
    return { result: "deleted" };
  }
  await audit(actor, "deletion_incomplete", id, { path: key }, details);
  if (!touched) return { result: "not_started", reason: error ?? "unknown" };
  return { result: "partial", r2: r2State, b2: b2State, error };
}
