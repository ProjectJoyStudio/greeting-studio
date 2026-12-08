import { musicDb, musicRuntime, providerRequest, readMusicHistory, readMusicTariffs } from "./operations.server";
import { musicProviderOrder } from "./providers.server";
import type { MusicBrief } from "./operations";

export type AdditionalMusicProduct = "live_cards" | "memory_book";

/** Resolve a product-native editor identity; never accept another product's order ID. */
export async function ownProductMusicOrder(userId: string, product: AdditionalMusicProduct, contextId: string) {
  const db = await musicDb();
  if (product === "memory_book") {
    const { data, error } = await db.from("memory_book_projects").select("id,status,credits_spent").eq("id", contextId).eq("user_id", userId).single();
    if (error || !data || data.credits_spent <= 0) throw new Error("order_not_found");
    const { lifecycleAccess } = await import("@/lib/memory-book/recovery-access.server");
    if (!(await lifecycleAccess(contextId)).allowed) throw new Error("book_access_unavailable");
    return { id: data.id, closed: data.status === "completed" };
  }
  const animation = await db.from("live_card_animations").select("session_id,delivered_at").eq("id", contextId).eq("user_id", userId).single();
  if (animation.error || !animation.data?.session_id) throw new Error("order_not_found");
  const session = await db.from("live_card_attempt_sessions").select("id").eq("session_key", animation.data.session_id).eq("user_id", userId).single();
  if (session.error || !session.data) throw new Error("order_not_found");
  return { id: session.data.id, closed: Boolean(animation.data.delivered_at) };
}

export async function productMusicState(userId: string, product: AdditionalMusicProduct, contextId: string) {
  const order = await ownProductMusicOrder(userId, product, contextId);
  const db = await musicDb();
  const [preferences, tariffs, runtime, history] = await Promise.all([
    db.from("product_music_preferences").select("briefs,selected_generation_id").eq("product", product).eq("order_id", order.id).eq("owner_user_id", userId).maybeSingle(),
    readMusicTariffs(product), musicRuntime(), readMusicHistory({ ownerId: userId, product, orderId: order.id, origin: "customer" }),
  ]);
  if (preferences.error) throw new Error("music_preferences_unavailable");
  const selectedId = preferences.data?.selected_generation_id ?? null;
  return { ...order, tariffs, briefs: (preferences.data?.briefs ?? {}) as Partial<Record<"vocal" | "instrumental", MusicBrief>>, generationReady: runtime.generation_enabled && runtime.customer_enabled && runtime.dispatch_enabled && !order.closed, blockers: [...(runtime.generation_enabled ? [] : ["music_generation_disabled"]), ...(runtime.customer_enabled ? [] : ["music_customer_not_activated"]), ...(runtime.dispatch_enabled ? [] : ["music_dispatch_not_activated"])], history: history.map(item => ({ ...item, selected: item.id === selectedId })) };
}

export async function beginProductMusic(userId: string, product: AdditionalMusicProduct, contextId: string, requestKey: string, brief: MusicBrief, expectedPrice: number) {
  const order = await ownProductMusicOrder(userId, product, contextId);
  if (order.closed) throw new Error("order_not_open");
  const providers = await musicProviderOrder(providerRequest(brief));
  if (!providers.length) throw new Error("music_no_eligible_generator");
  const { data, error } = await (await musicDb()).rpc("begin_product_music_generation", { _user_id: userId, _product: product, _order_id: order.id, _request_key: requestKey, _request: brief, _providers: providers, _expected_price: expectedPrice });
  if (error || !data) throw new Error(error?.message ?? "music_start_failed");
  return data;
}