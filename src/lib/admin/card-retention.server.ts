// Recalculates Create Card retention from original recorded events only.
// Completed orders share one deadline across every variant and related draft;
// explicit deletion keeps its independent, possibly earlier, deadline.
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

async function allRows<T>(table: string, columns: string, order: string): Promise<T[]> {
  const db = await getAdmin();
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await (db as unknown as { from: (t: string) => any }).from(table).select(columns).order(order).range(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < 1000) break;
  }
  return out;
}

function completionFor(session: SessionRow | undefined, cards: CardRow[]): string | null {
  if (session?.completed_at && Number.isFinite(valid(session.completed_at))) return session.completed_at;
  const candidates: number[] = [];
  for (const card of cards) {
    const plan = planCardDeadline(card, 1, 1);
    const at = valid(plan.completedStart);
    if (Number.isFinite(at)) candidates.push(at);
  }
  return candidates.length ? new Date(Math.min(...candidates)).toISOString() : null;
}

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
    db.from("user_greeting_cards").select("id, user_id, attempt_session_key, deleted_at, delivered_at, retention_started_at, purge_after, permanently_deleted_at").eq("user_id", input.userId).eq("attempt_session_key", input.sessionKey),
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

async function buildPlan(completedHours: number, deletedHours: number): Promise<Plan> {
  const [cards, sessions, drafts] = await Promise.all([
    allRows<CardRow>("user_greeting_cards", "id, user_id, attempt_session_key, deleted_at, delivered_at, retention_started_at, purge_after, permanently_deleted_at", "id"),
    allRows<SessionRow>("user_card_attempt_sessions", "id, user_id, session_key, completed_at, retention_started_at, purge_after", "id"),
    allRows<DraftRow>("user_card_drafts", "id, user_id, source_session_key, order_retention_started_at, order_purge_after, permanently_deleted_at", "id"),
  ]);
  const sessionByKey = new Map(sessions.map((s) => [keyOf(s.user_id, s.session_key), s]));
  const cardsByOrder = new Map<string, CardRow[]>();
  for (const card of cards) {
    if (!card.attempt_session_key) continue;
    const key = keyOf(card.user_id, card.attempt_session_key);
    cardsByOrder.set(key, [...(cardsByOrder.get(key) ?? []), card]);
  }
  const orderKeys = new Set([...sessionByKey.keys(), ...cardsByOrder.keys()]);
  const plan: Plan = { cards: [], sessions: [], drafts: [] };

  for (const card of cards) {
    if (card.permanently_deleted_at) continue;
    if (card.attempt_session_key && orderKeys.has(keyOf(card.user_id, card.attempt_session_key))) continue;
    const p = planCardDeadline(card, completedHours, deletedHours);
    if (!p.purge_after) continue;
    const patch: CardPatch = { purge_after: p.purge_after };
    if (!card.retention_started_at && p.completedStart) patch.retention_started_at = p.completedStart;
    if (patch.purge_after !== card.purge_after || patch.retention_started_at) plan.cards.push({ row: card, patch });
  }

  for (const key of orderKeys) {
    const orderCards = cardsByOrder.get(key) ?? [];
    const session = sessionByKey.get(key);
    const completedAt = completionFor(session, orderCards);
    if (!completedAt) {
      // An open order has no completed-order countdown, but a variant the
      // customer explicitly deleted still follows the global trash period.
      for (const card of orderCards) {
        if (card.permanently_deleted_at || !card.deleted_at) continue;
        const p = planCardDeadline(card, completedHours, deletedHours);
        if (!p.purge_after) continue;
        const patch: CardPatch = { purge_after: p.purge_after, retention_started_at: card.retention_started_at ?? card.deleted_at };
        if (patch.purge_after !== card.purge_after || patch.retention_started_at !== card.retention_started_at) plan.cards.push({ row: card, patch });
      }
      continue;
    }
    const orderPurgeAfter = new Date(valid(completedAt) + completedHours * HOUR).toISOString();
    for (const card of orderCards) {
      if (card.permanently_deleted_at) continue;
      const patch = cardOrderPatch(card, completedAt, completedHours, deletedHours);
      if (patch.purge_after !== card.purge_after || patch.retention_started_at !== card.retention_started_at) plan.cards.push({ row: card, patch });
    }
    if (session && (session.retention_started_at !== completedAt || session.purge_after !== orderPurgeAfter)) {
      // This plan changes the two retention fields, never invents an event.
      plan.sessions.push({ row: session, patch: { retention_started_at: completedAt, purge_after: orderPurgeAfter } });
    }
    for (const draft of drafts) {
      if (draft.permanently_deleted_at || !draft.user_id || !draft.source_session_key || keyOf(draft.user_id, draft.source_session_key) !== key) continue;
      if (draft.order_retention_started_at !== completedAt || draft.order_purge_after !== orderPurgeAfter) {
        plan.drafts.push({ row: draft, patch: { order_retention_started_at: completedAt, order_purge_after: orderPurgeAfter } });
      }
    }
  }
  return plan;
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
  return summarize(await buildPlan(completedHours, deletedHours));
}

/** Compare-and-set writes leave a concurrent customer/admin change untouched. */
export async function applyRecalc(completedHours: number, deletedHours: number) {
  const db = await getAdmin();
  const plan = await buildPlan(completedHours, deletedHours);
  const summary = summarize(plan);
  let updated = 0, skipped = 0;
  const failed: string[] = [];
  for (const { row, patch } of plan.cards) {
    let q = db.from("user_greeting_cards").update(patch).eq("id", row.id);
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
  return { ...summary, updated, skipped, failed };
}
