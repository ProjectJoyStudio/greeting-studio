// Customer support, stage 8: background work, server only.
// - AI continuation: a customer question whose page was closed before the assistant looked at
//   it is processed here. The same database claim as on the page allows one run per message,
//   so there is never a second answer.
// - Cleanup of expired support history. Locked off in the database (cleanup_enabled is
//   constrained to false) until the owner authorizes it; this code then stops at once.
//   Records are handled in the database in small batches; this module only removes the
//   attachment files those batches decided on, from both storage areas, and reports each
//   result. A run with any failure is recorded as partial or failed, never as complete.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
async function service(): Promise<Json> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

/** Only objects written by support attachments may ever be removed here. */
const SUPPORT_KEY = /^(users\/[0-9a-f-]{36}\/support\/[0-9a-f-]{36}\/|system\/other\/support-chat\/[0-9a-f-]{36}\/)[^?#]+$/i;

/** Removes exactly one attachment object from the working area (R2) and the reserve (B2) and verifies both are gone. */
async function removeSupportFile(key: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!SUPPORT_KEY.test(key) || key.includes("..")) return { ok: false, error: "out_of_scope" };
  const { storageFor } = await import("@/lib/storage/registry.server");
  const primary = storageFor("primary");
  const backup = storageFor("backup");
  if (!primary || !backup) return { ok: false, error: "provider_not_ready" };
  const db = await service();
  const mark = (status: string, provider?: string) => {
    let query = db.from("storage_placements").update({ status, updated_at: new Date().toISOString() }).eq("object_key", key);
    if (provider) query = query.eq("provider", provider);
    return query;
  };
  try {
    // Stops the backup process from copying the file again while it is being removed.
    await mark("deleting");
    if (!(await primary.deleteObject(key))) return { ok: false, error: "primary_delete_failed" };
    if ((await primary.check(key)).state !== "missing") return { ok: false, error: "primary_absence_not_verified" };
    await mark("deleted", primary.id);
    // The reserve keeps versions: every version of exactly this key goes.
    for (const version of (await backup.listVersions(key)).filter((v) => v.key === key)) await backup.deleteVersion(key, version.versionId);
    if ((await backup.listVersions(key)).some((v) => v.key === key)) return { ok: false, error: "backup_versions_remaining" };
    if ((await backup.check(key)).state !== "missing") return { ok: false, error: "backup_absence_not_verified" };
    await mark("deleted", backup.id);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message.slice(0, 160) : "unknown" };
  }
}

export interface CleanupOutcome { state: "off" | "busy" | "completed" | "partial" | "failed"; counts: Record<string, number>; filesDeleted: number; filesFailed: number }

/** One bounded cleanup run. Does nothing while cleanup is switched off. */
export async function runSupportCleanup(): Promise<CleanupOutcome> {
  const db = await service();
  const none = { counts: {}, filesDeleted: 0, filesFailed: 0 };
  const batch = await db.rpc("support_cleanup_batch", { _limit: null });
  if (batch.error) {
    console.error("Customer support cleanup: the batch failed; nothing of it was applied.", batch.error);
    await db.from("support_cleanup_runs").insert({ status: "failed", finished_at: new Date().toISOString(), error: String(batch.error.message ?? "batch_failed").slice(0, 300) });
    return { state: "failed", ...none };
  }
  const result = batch.data as { state?: string; run?: string; counts?: Record<string, number> } | null;
  if (result?.state !== "run" || !result.run) return { state: result?.state === "busy" ? "busy" : "off", ...none };
  let deleted = 0;
  let failed = 0;
  let error: string | null = null;
  try {
    const claimed = await db.rpc("support_cleanup_files_claim", { _limit: 10 });
    if (claimed.error) throw new Error(claimed.error.message);
    for (const file of (claimed.data ?? []) as Array<{ id: string; path: string }>) {
      const removed = await removeSupportFile(file.path);
      const saved = await db.rpc("support_cleanup_file_done", { _id: file.id, _ok: removed.ok, _error: removed.ok ? null : removed.error });
      if (removed.ok && !saved.error) deleted += 1; else failed += 1;
    }
  } catch (err) {
    error = err instanceof Error ? err.message.slice(0, 300) : "unknown";
    console.error("Customer support cleanup: files could not be processed.", err);
  }
  await db.rpc("support_cleanup_finish", { _run: result.run, _deleted: deleted, _failed: failed, _error: error });
  return { state: error ? "failed" : failed > 0 ? "partial" : "completed", counts: result.counts ?? {}, filesDeleted: deleted, filesFailed: failed };
}

/** Customer questions waiting for the assistant with no open page behind them. Nothing happens while the assistant is off. */
export async function continueSupportAi(): Promise<{ closed: number; processed: number }> {
  const db = await service();
  const reaped = await db.rpc("support_ai_reap");
  const pending = await db.rpc("support_ai_pending", { _limit: 5 });
  const ids = pending.error ? [] : ((pending.data ?? []) as unknown[]).filter((id): id is string => typeof id === "string");
  if (ids.length === 0) return { closed: Number(reaped.data ?? 0), processed: 0 };
  const { answerCustomer } = await import("./ai.server");
  let processed = 0;
  for (const id of ids) {
    // answerCustomer never throws: a failure hands the request to a person.
    const outcome = await answerCustomer(id);
    if (outcome === "answered" || outcome === "handover") processed += 1;
  }
  return { closed: Number(reaped.data ?? 0), processed };
}

/** One scheduler tick: counts only, no customer data. */
export async function runSupportMaintenance(): Promise<{ ai: { closed: number; processed: number }; cleanup: CleanupOutcome }> {
  const ai = await continueSupportAi().catch((err) => {
    console.error("Customer support maintenance: AI continuation failed.", err);
    return { closed: 0, processed: 0 };
  });
  const cleanup = await runSupportCleanup().catch((err): CleanupOutcome => {
    console.error("Customer support maintenance: cleanup failed.", err);
    return { state: "failed", counts: {}, filesDeleted: 0, filesFailed: 0 };
  });
  return { ai, cleanup };
}
