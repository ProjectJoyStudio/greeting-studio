// Recalculates Create Card retention from original recorded events only.
// Independent cards use their own first delivery/deletion and exact draft links.
// Legacy completed contexts retain their recorded historical grouping; packages never inherit a card deadline.
import { getAdmin } from "./deleted-cards.server";
import { planCardDeadline } from "@/lib/greeting-card/retention";

type Admin = Awaited<ReturnType<typeof getAdmin>>;
type CardRow = {
  id: string;
  user_id: string;
  attempt_session_key: string | null;
  deleted_at: string | null;
  delivered_at: string | null;
  retention_started_at: string | null;
  purge_after: string | null;
  permanently_deleted_at: string | null;
};
type SessionRow = {
  id: string;
  user_id: string;
  session_key: string;
  completed_at: string | null;
  retention_started_at: string | null;
  purge_after: string | null;
};
type DraftRow = {
  id: string;
  user_id: string | null;
  source_session_key: string | null;
  order_retention_started_at: string | null;
  order_purge_after: string | null;
  permanently_deleted_at: string | null;
};
type CardPatch = { purge_after: string; retention_started_at?: string };

const HOUR = 3_600_000;
const keyOf = (userId: string, sessionKey: string) => `${userId}:${sessionKey}`;
const valid = (value: string | null) => value && Number.isFinite(Date.parse(value)) ? Date.parse(value) : NaN;

function cardOrderPatch(card: CardRow, completedAt: string, completedHours: number, deletedHours: number): CardPatch {
  const completedDeadline = valid(completedAt) + completedHours * HOUR;
  const deletion = valid(card.deleted_at);
  const deletedDeadline = Number.isFinite(deletion) ? deletion + deletedHours * HOUR : NaN;
  const deadline = Number.isFinite(deletedDeadline) ? Math.min(completedDeadline, deletedDeadline) : completedDeadline;
  // If deletion happened before completion and there was no earlier completion
  // anchor, the trash anchor stays intact. Otherwise the original order
  // completion is the common anchor for every variant.
  const retention = card.retention_started_at ?? (Number.isFinite(deletion) && deletion < valid(completedAt) ? card.deleted_at! : completedAt);
  return { purge_after: new Date(deadline).toISOString(), retention_started_at: retention };
}

/** Applies one completed order's deadline to all its current variants/drafts. */
export async function applyOrderDeadline(
  db: Admin,
  input: { userId: string; sessionKey: string; completedAt: string; orderPurgeAfter: string; completedHours: number; deletedHours: number },
) {
  const [{ data: cards, error: cardError }, { data: drafts, error: draftError }] = await Promise.all([
    db.from("user_greeting_cards").select("id, user_id, attempt_session_key, deleted_at, delivered_at, retention_started_at, purge_after, permanently_deleted_at").eq("user_id", input.userId).eq("attempt_session_key", input.sessionKey).is("generation_package_id",null),
    db.from("user_card_drafts").select("id, user_id, source_session_key, order_retention_started_at, order_purge_after, permanently_deleted_at").eq("user_id", input.userId).eq("source_session_key", input.sessionKey),
  ]);
  if (cardError) throw new Error(cardError.message);
  if (draftError) throw new Error(draftError.message);
  for (const card of (cards ?? []) as CardRow[]) {
    if (card.permanently_deleted_at) continue;
    const patch = cardOrderPatch(card, input.completedAt, input.completedHours, input.deletedHours);
    if (patch.purge_after === card.purge_after && patch.retention_started_at === card.retention_started_at) continue;
    let q = db.from("user_greeting_cards").update(patch).eq("id", card.id);
    q = card.purge_after ? q.eq("purge_after", card.purge_after) : q.is("purge_after", null);
    const { error } = await q;
    if (error) throw new Error(error.message);
  }
  for (const draft of (drafts ?? []) as DraftRow[]) {
    if (draft.permanently_deleted_at) continue;
    if (draft.order_purge_after === input.orderPurgeAfter && draft.order_retention_started_at === input.completedAt) continue;
    let q = db.from("user_card_drafts").update({ order_retention_started_at: input.completedAt, order_purge_after: input.orderPurgeAfter }).eq("id", draft.id);
    q = draft.order_purge_after ? q.eq("order_purge_after", draft.order_purge_after) : q.is("order_purge_after", null);
    const { error } = await q;
    if (error) throw new Error(error.message);
  }
}

export type RecalcPreview = { eligible: number; changed: number; wouldExpire: number; shortened: number };
type Plan = {
  cards: { row: CardRow; patch: CardPatch }[];
  sessions: { row: SessionRow; patch: { retention_started_at: string; purge_after: string } }[];
  drafts: { row: DraftRow; patch: { order_retention_started_at: string; order_purge_after: string } }[];
};

/** Stable SQL batches, never a full collection of cards/contexts in server memory. */
async function* buildPlans(completedHours: number, deletedHours: number): AsyncGenerator<Plan> {
  const db = await getAdmin();
  for (let offset=0;;) {
    const result = await db.rpc("admin_create_card_retention_plan",{_completed_hours:completedHours,_deleted_hours:deletedHours,_offset:offset});
    if (result.error || !Array.isArray(result.data)) throw new Error("retention_plan_unavailable");
    if (!result.data.length) return;
    const plan: Plan = {cards:[],sessions:[],drafts:[]};
    for (const entry of result.data as unknown as Array<{kind:string;row:CardRow | SessionRow | DraftRow;patch:Record<string,string>}>) {
      const changed = Object.entries(entry.patch).some(([key,value]) => (entry.row as unknown as Record<string,unknown>)[key] !== value);
      if (!changed) continue;
      if (entry.kind === "card") plan.cards.push({row:entry.row as CardRow,patch:entry.patch as CardPatch});
      else if (entry.kind === "session") plan.sessions.push({row:entry.row as SessionRow,patch:entry.patch as Plan["sessions"][number]["patch"]});
      else if (entry.kind === "draft") plan.drafts.push({row:entry.row as DraftRow,patch:entry.patch as Plan["drafts"][number]["patch"]});
    }
    yield plan;
    offset += result.data.length;
  }
}

function summarize(plan: Plan): RecalcPreview {
  const now = Date.now();
  const deadlines = [
    ...plan.cards.map((p) => ({ next: p.patch.purge_after, previous: p.row.purge_after })),
    ...plan.sessions.map((p) => ({ next: p.patch.purge_after, previous: p.row.purge_after })),
    ...plan.drafts.map((p) => ({ next: p.patch.order_purge_after, previous: p.row.order_purge_after })),
  ];
  return {
    eligible: deadlines.length,
    changed: deadlines.length,
    wouldExpire: deadlines.filter((p) => Date.parse(p.next) <= now).length,
    shortened: deadlines.filter((p) => p.previous && Date.parse(p.next) < Date.parse(p.previous)).length,
  };
}

export async function previewRecalc(completedHours: number, deletedHours: number): Promise<RecalcPreview> {
  const summary: RecalcPreview = {eligible:0,changed:0,wouldExpire:0,shortened:0};
  for await (const plan of buildPlans(completedHours,deletedHours)) { const part=summarize(plan); for (const key of Object.keys(summary) as Array<keyof RecalcPreview>) summary[key] += part[key]; }
  return summary;
}

/** Compare-and-set writes leave a concurrent customer/admin change untouched. */
export async function applyRecalc(completedHours: number, deletedHours: number) {
  const db = await getAdmin();
  const summary: RecalcPreview = {eligible:0,changed:0,wouldExpire:0,shortened:0};
  let updated = 0, skipped = 0;
  const failed: string[] = [];
  for await (const plan of buildPlans(completedHours,deletedHours)) {
  const part=summarize(plan); for (const key of Object.keys(summary) as Array<keyof RecalcPreview>) summary[key] += part[key];
  for (const { row, patch } of plan.cards) {
    let q = db.from("user_greeting_cards").update(patch).eq("id", row.id).eq("user_id",row.user_id).is("permanently_deleted_at",null);
    q = row.delivered_at ? q.eq("delivered_at",row.delivered_at) : q.is("delivered_at",null);
    q = row.deleted_at ? q.eq("deleted_at",row.deleted_at) : q.is("deleted_at",null);
    q = row.purge_after ? q.eq("purge_after", row.purge_after) : q.is("purge_after", null);
    const { data, error } = await q.select("id");
    if (error) failed.push(row.id);
    else if (!data?.length) skipped++;
    else updated++;
  }
  for (const { row, patch } of plan.sessions) {
    let q = db.from("user_card_attempt_sessions").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", row.id);
    q = row.purge_after ? q.eq("purge_after", row.purge_after) : q.is("purge_after", null);
    const { data, error } = await q.select("id");
    if (error) failed.push(row.id);
    else if (!data?.length) skipped++;
    else updated++;
  }
  for (const { row, patch } of plan.drafts) {
    let q = db.from("user_card_drafts").update(patch).eq("id", row.id);
    q = row.order_purge_after ? q.eq("order_purge_after", row.order_purge_after) : q.is("order_purge_after", null);
    const { data, error } = await q.select("id");
    if (error) failed.push(row.id);
    else if (!data?.length) skipped++;
    else updated++;
  }
  }
  return { ...summary, updated, skipped, failed };
}
