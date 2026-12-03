// Server-only unified Create Card order source. Existing attempt sessions are
// orders; cards and drafts are their generated variants. No files are changed.
import { getAdmin } from "./deleted-cards.server";
import type { CreateCardOrderSummary } from "./card-orders";

export type CardRecord = {
  id: string;
  user_id: string;
  title: string | null;
  status: string;
  prompt: string;
  keywords: string[];
  greeting_text: string;
  greeting_mode: string;
  language: string;
  text_design: unknown;
  created_at: string;
  attempt_session_key: string | null;
  deleted_at: string | null;
  delivered_at: string | null;
  purge_after: string | null;
  retention_started_at: string | null;
  recovered_at: string | null;
  is_shared: boolean;
  storage_bucket: string;
  storage_path: string;
  storage_routing: string | null;
  final_storage_bucket: string | null;
  final_storage_path: string | null;
  delivered_final_storage_bucket: string | null;
  delivered_final_storage_path: string | null;
  permanently_deleted_at: string | null;
};
export type DraftRecord = {
  id: string;
  user_id: string | null;
  prompt: string;
  keywords: string[];
  greeting_text: string;
  created_at: string;
  storage_bucket: string;
  storage_path: string;
  source_card_id: string | null;
  source_session_key: string | null;
  deleted_at: string | null;
  purge_after: string | null;
  order_retention_started_at: string | null;
  order_purge_after: string | null;
  permanently_deleted_at: string | null;
  source_storage_bucket: string | null;
  source_storage_path: string | null;
  restored_to_card_id: string | null;
};
export type CardEventRecord = { card_id: string; event_type: string; channel: string | null; created_at: string };
export type SessionRecord = {
  id: string;
  user_id: string;
  session_key: string;
  card_id: string | null;
  created_at: string;
  closed_at: string | null;
  completed_at: string | null;
  delivered_card_id: string | null;
  delivery_channel: string | null;
  retention_started_at: string | null;
  purge_after: string | null;
};
export type OrderBase = CreateCardOrderSummary & {
  session: SessionRecord | null;
  cards: CardRecord[];
  drafts: DraftRecord[];
};

const CARD_COLUMNS = "id, user_id, title, status, prompt, keywords, greeting_text, greeting_mode, language, text_design, created_at, attempt_session_key, deleted_at, delivered_at, purge_after, retention_started_at, recovered_at, is_shared, storage_bucket, storage_path, storage_routing, final_storage_bucket, final_storage_path, delivered_final_storage_bucket, delivered_final_storage_path, permanently_deleted_at";
const DRAFT_COLUMNS = "id, user_id, prompt, keywords, greeting_text, created_at, storage_bucket, storage_path, source_card_id, source_session_key, deleted_at, purge_after, order_retention_started_at, order_purge_after, permanently_deleted_at, source_storage_bucket, source_storage_path, restored_to_card_id";
const SESSION_COLUMNS = "id, user_id, session_key, card_id, created_at, closed_at, completed_at, delivered_card_id, delivery_channel, retention_started_at, purge_after";
const orderKey = (userId: string, sessionKey: string) => `session|${userId}|${sessionKey}`;
const earliest = (values: (string | null)[]) => {
  const valid = values.filter((v): v is string => !!v && Number.isFinite(Date.parse(v)));
  return valid.length ? new Date(Math.min(...valid.map(Date.parse))).toISOString() : null;
};

async function all<T>(table: string, columns: string, order: string): Promise<T[]> {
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

export async function loadCreateCardOrders(): Promise<OrderBase[]> {
  const [sessions, cards, drafts, events] = await Promise.all([
    all<SessionRecord>("user_card_attempt_sessions", SESSION_COLUMNS, "created_at"),
    all<CardRecord>("user_greeting_cards", CARD_COLUMNS, "created_at"),
    all<DraftRecord>("user_card_drafts", DRAFT_COLUMNS, "created_at"),
    all<CardEventRecord>("user_card_events", "card_id, event_type, channel, created_at", "created_at"),
  ]);
  const map = new Map<string, OrderBase>();
  const cardOrder = new Map<string, string>();
  const ensure = (key: string, id: string, userId: string, createdAt: string): OrderBase => {
    const existing = map.get(key);
    if (existing) return existing;
    const created: OrderBase = {
      key, id, user_id: userId, created_at: createdAt, status: "in_progress", total_images: 0,
      completed_count: 0, completed_at: null, purge_after: null, delivered_card_id: null,
      delivery_channel: null, delivery_identity_reliable: false, session: null, cards: [], drafts: [],
    };
    map.set(key, created);
    return created;
  };

  for (const session of sessions) {
    const order = ensure(orderKey(session.user_id, session.session_key), session.session_key, session.user_id, session.created_at);
    order.session = session;
  }
  for (const card of cards) {
    const key = card.attempt_session_key ? orderKey(card.user_id, card.attempt_session_key) : `card|${card.id}`;
    const order = ensure(key, card.attempt_session_key ?? card.id, card.user_id, card.created_at);
    order.cards.push(card);
    cardOrder.set(card.id, key);
    if (!order.session && card.created_at < order.created_at) order.created_at = card.created_at;
  }
  for (const draft of drafts) {
    const userId = draft.user_id ?? "";
    const key = draft.user_id && draft.source_session_key
      ? orderKey(draft.user_id, draft.source_session_key)
      : draft.source_card_id && cardOrder.has(draft.source_card_id)
        ? cardOrder.get(draft.source_card_id)!
        : `draft|${draft.id}`;
    const order = ensure(key, draft.source_session_key ?? draft.source_card_id ?? draft.id, userId, draft.created_at);
    order.drafts.push(draft);
    if (!order.session && draft.created_at < order.created_at) order.created_at = draft.created_at;
  }

  for (const order of map.values()) {
    order.total_images = order.cards.length + order.drafts.filter((d) => !d.restored_to_card_id).length;
    const delivered = order.cards.filter((c) => !!c.delivered_at);
    const pinned = order.session?.delivered_card_id;
    const pinnedCard = pinned ? order.cards.find((c) => c.id === pinned) : undefined;
    const reliable = pinnedCard ? true : delivered.length === 1;
    const deliveredCard = pinnedCard ?? (delivered.length === 1 ? delivered[0] : undefined);
    const recordedCompletion = (c: CardRecord) => c.retention_started_at && (!c.deleted_at || Date.parse(c.retention_started_at) < Date.parse(c.deleted_at)) ? c.retention_started_at : null;
    const completionAnchors = order.cards.map(recordedCompletion);
    const completed = Boolean(order.session?.closed_at || order.session?.completed_at || delivered.length || completionAnchors.some(Boolean));
    order.status = completed ? "completed" : "in_progress";
    order.delivered_card_id = reliable ? deliveredCard?.id ?? null : null;
    order.delivery_identity_reliable = reliable;
    order.completed_count = delivered.length;
    order.completed_at = order.session?.completed_at ?? earliest([...delivered.map((c) => c.delivered_at), ...completionAnchors]);
    const deliveryEvent = events.find((e) => deliveredCard ? e.card_id === deliveredCard.id && (e.event_type === "share" || e.event_type === "delivered") : order.cards.some((c) => c.id === e.card_id) && e.event_type === "share");
    order.delivery_channel = order.session?.delivery_channel ?? (deliveryEvent?.event_type === "share" ? "share" : deliveryEvent?.channel ?? null);
    order.purge_after = order.session?.purge_after ?? deliveredCard?.purge_after ?? order.cards.find((c) => recordedCompletion(c))?.purge_after ?? null;
  }
  return [...map.values()];
}

export async function findCreateCardOrder(key: string): Promise<OrderBase | null> {
  return (await loadCreateCardOrders()).find((o) => o.key === key) ?? null;
}

export async function orderKeyForCard(cardId: string): Promise<string | null> {
  const db = await getAdmin();
  const { data, error } = await db.from("user_greeting_cards").select("id, user_id, attempt_session_key").eq("id", cardId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return data.attempt_session_key ? orderKey(data.user_id, data.attempt_session_key) : `card|${data.id}`;
}
