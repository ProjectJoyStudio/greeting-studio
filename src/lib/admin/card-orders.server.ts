// Server-only unified Create Card order source. Existing attempt sessions are
// orders; cards and drafts are their generated variants. No files are changed.
import { getAdmin } from "./deleted-cards.server";
import type { CreateCardOrderSummary } from "./card-orders";

export type CardRecord = {
  id: string;
  generation_package_id: string | null;
  source_card_id: string | null;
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
  generation_package_id: string | null;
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
  item_total: number;
  cards: CardRecord[];
  drafts: DraftRecord[];
};

const CARD_COLUMNS = "id, generation_package_id, source_card_id, user_id, title, status, prompt, keywords, greeting_text, greeting_mode, language, text_design, created_at, attempt_session_key, deleted_at, delivered_at, purge_after, retention_started_at, recovered_at, is_shared, storage_bucket, storage_path, storage_routing, final_storage_bucket, final_storage_path, delivered_final_storage_bucket, delivered_final_storage_path, permanently_deleted_at";
const DRAFT_COLUMNS = "id, user_id, prompt, keywords, greeting_text, created_at, storage_bucket, storage_path, source_card_id, source_session_key, deleted_at, purge_after, order_retention_started_at, order_purge_after, permanently_deleted_at, source_storage_bucket, source_storage_path, restored_to_card_id";
const SESSION_COLUMNS = "id, generation_package_id, user_id, session_key, card_id, created_at, closed_at, completed_at, delivered_card_id, delivery_channel, retention_started_at, purge_after";
/** One page of already grouped database rows, never whole tables in application memory. */
export async function searchCreateCardOrders(query: string, direction: string, page: number) {
  const db = await getAdmin();
  const result = await db.rpc("admin_search_create_card_orders", { _query:query, _direction:direction, _offset:page * 25 });
  if (result.error) throw new Error("orders_unavailable");
  return result.data as unknown as import("./card-orders").CreateCardSearchResult;
}
export async function findCreateCardOrder(key: string, options: { page?: number; imageId?: string } = {}): Promise<OrderBase | null> {
  const db = await getAdmin();
  const summary = await db.from("admin_create_card_summaries").select("*").eq("key",key).maybeSingle();
  if (summary.error) throw new Error("orders_unavailable");
  if (!summary.data) return null;
  let members = db.from("admin_create_card_members").select("id,kind",{count:"exact"}).eq("order_key",key).order("created_at").order("id");
  if (options.imageId) members = members.eq("id",options.imageId); else members = members.range((options.page ?? 0)*25,(options.page ?? 0)*25+24);
  const ids = await members;
  if (ids.error) throw new Error("orders_unavailable");
  const cardIds = (ids.data ?? []).filter(m => m.kind === "card").map(m => m.id!);
  const draftIds = (ids.data ?? []).filter(m => m.kind === "draft").map(m => m.id!);
  const [cards,drafts,session] = await Promise.all([
    cardIds.length ? db.from("user_greeting_cards").select(CARD_COLUMNS).in("id",cardIds) : {data:[],error:null},
    draftIds.length ? db.from("user_card_drafts").select(DRAFT_COLUMNS).in("id",draftIds) : {data:[],error:null},
    summary.data.package_id ? db.from("user_card_attempt_sessions").select(SESSION_COLUMNS).eq("id",summary.data.package_id).eq("user_id",summary.data.user_id!).maybeSingle() : {data:null,error:null},
  ]);
  if (cards.error || drafts.error || session.error) throw new Error("orders_unavailable");
  return {...summary.data, cards:cards.data ?? [], drafts:drafts.data ?? [], session:session.data, item_total:ids.count ?? 0} as unknown as OrderBase;
}
export async function orderKeyForCard(cardId: string): Promise<string | null> {
  const db = await getAdmin();
  const result = await db.from("admin_create_card_members").select("order_key").eq("id",cardId).eq("kind","card").maybeSingle();
  if (result.error) throw new Error("orders_unavailable");
  return result.data?.order_key ?? null;
}
