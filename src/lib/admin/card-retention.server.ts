// Recalculates every stored Create Card deadline from its original recorded
// events and the current global periods. Never deletes files: the daily
// cleanup removes expired cards later through its verified engine.
import { getAdmin } from "./deleted-cards.server";
import { planCardDeadline } from "@/lib/greeting-card/retention";

type Row = { id: string; deleted_at: string | null; delivered_at: string | null; retention_started_at: string | null; purge_after: string | null };

async function loadEligible(): Promise<Row[]> {
  const db = await getAdmin();
  const out: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from("user_greeting_cards")
      .select("id, deleted_at, delivered_at, retention_started_at, purge_after")
      .or("deleted_at.not.is.null,delivered_at.not.is.null,retention_started_at.not.is.null")
      .order("id")
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

export type RecalcPreview = { eligible: number; changed: number; wouldExpire: number; shortened: number };

export async function previewRecalc(completedHours: number, deletedHours: number): Promise<RecalcPreview & { rows: Row[] }> {
  const rows = await loadEligible();
  const now = Date.now();
  let changed = 0, wouldExpire = 0, shortened = 0;
  for (const r of rows) {
    const p = planCardDeadline(r, completedHours, deletedHours);
    if (!p.purge_after || p.purge_after === r.purge_after) continue;
    changed++;
    if (Date.parse(p.purge_after) <= now) wouldExpire++;
    if (r.purge_after && Date.parse(p.purge_after) < Date.parse(r.purge_after)) shortened++;
  }
  return { eligible: rows.length, changed, wouldExpire, shortened, rows };
}

/** Applies the plan; compare-and-set on purge_after so a concurrent recovery or deletion wins. */
export async function applyRecalc(completedHours: number, deletedHours: number) {
  const db = await getAdmin();
  const { rows, ...summary } = await previewRecalc(completedHours, deletedHours);
  let updated = 0, skipped = 0;
  const failed: string[] = [];
  for (const r of rows) {
    const p = planCardDeadline(r, completedHours, deletedHours);
    const fillStart = !r.retention_started_at && p.completedStart;
    if (!p.purge_after || (p.purge_after === r.purge_after && !fillStart)) continue;
    const patch: { purge_after: string; retention_started_at?: string } = { purge_after: p.purge_after };
    // Only the recorded download time is copied in; no date is invented.
    if (fillStart) patch.retention_started_at = p.completedStart!;
    let q = db.from("user_greeting_cards").update(patch).eq("id", r.id);
    q = r.purge_after ? q.eq("purge_after", r.purge_after) : q.is("purge_after", null);
    const { data, error } = await q.select("id");
    if (error) failed.push(r.id);
    else if (!data?.length) skipped++;
    else updated++;
  }
  return { ...summary, updated, skipped, failed };
}
