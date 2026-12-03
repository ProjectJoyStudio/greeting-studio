// Global Create Card keep periods, editable by Admin and Super Admin only.
// A change recalculates every stored card's deadline from its original
// download/share/deletion time; files are never deleted by the change itself.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

async function assertAdminOnly(userId: string) {
  const { getAdmin } = await import("./deleted-cards.server");
  const db = await getAdmin();
  const [a, s] = await Promise.all([
    db.rpc("has_role", { _user_id: userId, _role: "admin" }),
    db.rpc("has_role", { _user_id: userId, _role: "super_admin" }),
  ]);
  if (a.data !== true && s.data !== true) throw new Error("forbidden");
}

async function runningCount(kind: "completed" | "deleted"): Promise<number> {
  const { getAdmin } = await import("./deleted-cards.server");
  const db = await getAdmin();
  let q = db
    .from("user_greeting_cards")
    .select("id", { count: "exact", head: true })
    .gt("purge_after", new Date().toISOString());
  q = kind === "deleted" ? q.not("deleted_at", "is", null) : q.is("deleted_at", null).not("retention_started_at", "is", null);
  const { count, error } = await q;
  if (error) throw new Error(error.message);
  return count ?? 0;
}

/** Finished cards with no recorded download, share or deletion: kept, no deadline. */
async function missingDatesCount(): Promise<number> {
  const { getAdmin } = await import("./deleted-cards.server");
  const db = await getAdmin();
  const { count, error } = await db
    .from("user_greeting_cards")
    .select("id", { count: "exact", head: true })
    .neq("status", "preview")
    .is("deleted_at", null)
    .is("delivered_at", null)
    .is("retention_started_at", null);
  if (error) throw new Error(error.message);
  return count ?? 0;
}

export const getCardRetentionSettings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdminOnly(context.userId);
    const { readCardRetentionHours } = await import("./deleted-cards.server");
    const [completed, deleted, completedRunning, deletedRunning] = await Promise.all([
      readCardRetentionHours("completed"),
      readCardRetentionHours("deleted"),
      runningCount("completed"),
      runningCount("deleted"),
    ]);
    const missingCount = await missingDatesCount();
    return { completed, deleted, completedRunning, deletedRunning, missingCount };
  });

export const setCardRetentionSetting = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        kind: z.enum(["completed", "deleted"]),
        hours: z.number().int().min(1).max(100 * 365 * 24),
        confirmShorten: z.boolean().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdminOnly(context.userId);
    const { getAdmin, readCardRetentionHours, recordAdminAction } = await import("./deleted-cards.server");
    const { COMPLETED_RETENTION_KEY, DELETED_RETENTION_KEY } = await import("@/lib/greeting-card/retention");
    const key = data.kind === "completed" ? COMPLETED_RETENTION_KEY : DELETED_RETENTION_KEY;
    const previous = await readCardRetentionHours(data.kind);
    const other = await readCardRetentionHours(data.kind === "completed" ? "deleted" : "completed");
    const completedH = data.kind === "completed" ? data.hours : other;
    const deletedH = data.kind === "deleted" ? data.hours : other;
    const { previewRecalc, applyRecalc } = await import("./card-retention.server");
    if (data.hours < previous && !data.confirmShorten) {
      const p = await previewRecalc(completedH, deletedH);
      return { ok: false as const, needsConfirm: true as const, affected: p.shortened, wouldExpire: p.wouldExpire, previous };
    }
    const db = await getAdmin();
    const { error } = await db
      .from("app_settings")
      .upsert({ key, value: { hours: data.hours }, updated_by: context.userId }, { onConflict: "key" });
    if (error) throw new Error(error.message);
    const recalc = await applyRecalc(completedH, deletedH);
    await recordAdminAction({
      actorUserId: context.userId,
      action: "settings.create_card_retention_changed",
      entityType: "app_setting",
      entityId: key,
      previous: { hours: previous },
      next: { hours: data.hours, applies_to: "all_create_card_orders_variants_and_drafts_from_original_events", recalc: { ...recalc, failed: recalc.failed.length } },
    });
    if (recalc.failed.length) throw new Error(`Setting saved, but ${recalc.failed.length} card deadlines could not be updated. Save again to retry.`);
    return { ok: true as const, hours: data.hours, updated: recalc.updated, wouldExpire: recalc.wouldExpire };
  });
