import type { MusicProduct } from "./dispatch";
import type { MusicBrief, MusicTariffs, MusicHistoryItem, CardMusicState } from "./operations";
import { musicProviderOrder, type MusicRequest } from "./providers.server";
import { signedCustomerUrl } from "@/lib/storage/customer-files.server";
import { creditTxnTotals } from "@/lib/credits/txn-totals.server";

export async function musicDb() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}
export function providerRequest(brief: MusicBrief): MusicRequest {
  const details = [brief.prompt, brief.recipient && `Recipient: ${brief.recipient}`, brief.occasion && `Occasion: ${brief.occasion}`, brief.style && `Style: ${brief.style}`, brief.mood && `Mood: ${brief.mood}`, brief.wishes && `Wishes: ${brief.wishes}`].filter(Boolean).join("\n");
  return { kind: brief.kind, language: brief.language, prompt: details.slice(0, 1800), lyrics: brief.lyrics, seconds: brief.seconds };
}
export async function musicRuntime() {
  const { data, error } = await (await musicDb()).from("music_runtime_state").select("generation_enabled,customer_enabled,library_enabled,mp4_enabled,pause_reason,dispatch_enabled,updated_at").eq("id", true).single();
  if (error) throw new Error("music_settings_unavailable");
  return data;
}
export async function readMusicTariffs(product: MusicProduct = "create_card"): Promise<MusicTariffs> {
  const { data, error } = await (await musicDb()).from("tariff_settings").select("key,credits").eq("product", product === "live_cards" ? "live_card" : product).like("key", "music_%");
  if (error) throw new Error("music_tariffs_unavailable");
  const value = (key: string) => data.find(r => r.key === key)?.credits ?? null;
  const tariff = (kind: string) => ({ price: value(`music_${kind}_credits`), repeatPrice: value(`music_${kind}_repeat_credits`), seconds: value(`music_${kind}_max_seconds`), enabled: value(`music_${kind}_enabled`) === 1 });
  return { instrumental: tariff("instrumental"), vocal: tariff("vocal") };
}
export async function ownMusicOrder(userId: string, sessionKey: string) {
  const { data, error } = await (await musicDb()).from("user_card_attempt_sessions").select("id,user_id,session_key,closed_at,purge_after,completed_at,music_briefs,delivery_snapshot,free_grant").eq("user_id", userId).eq("session_key", sessionKey).maybeSingle();
  if (error || !data) throw new Error("order_not_found");
  return data;
}
export async function beginMusic(userId: string, origin: "admin" | "customer", orderId: string | null, requestKey: string, brief: MusicBrief, expectedPrice: number | null) {
  if (origin === "customer") {
    const { data: order, error } = await (await musicDb()).from("user_card_attempt_sessions").select("free_grant").eq("id", orderId ?? "").eq("user_id", userId).maybeSingle();
    if (error || !order) throw new Error("order_not_found");
    if (order.free_grant) throw new Error("free_card_library_only");
    const { cardMusicReadiness } = await import("./readiness.server");
    const readiness = await cardMusicReadiness();
    if (!readiness.generationReady) throw new Error(readiness.blockers[0] ?? "music_processing_not_activated");
  }
  if (brief.kind === "vocal" && !brief.lyrics.trim()) throw new Error("music_lyrics_required");
  const providers = await musicProviderOrder(providerRequest(brief));
  if (!providers.length) throw new Error("music_no_eligible_generator");
  if (origin === "customer" && orderId) {
    const { data, error } = await (await musicDb()).rpc("begin_product_music_generation", { _user_id: userId, _product: "create_card", _order_id: orderId, _request_key: requestKey, _request: brief, _providers: providers, _expected_price: expectedPrice as number });
    if (error || !data) throw new Error(error?.message ?? "music_start_failed");
    return data;
  }
  const runtime = await musicRuntime();
  if (!runtime.dispatch_enabled) throw new Error("music_dispatch_not_activated");
  const { data, error } = await (await musicDb()).rpc("begin_music_generation", { _user_id: userId, _origin: origin, _order_id: orderId as string, _request_key: requestKey, _request: brief, _providers: providers, _expected_price: expectedPrice as number });
  if (error || !data) throw new Error(error?.message ?? "music_start_failed");
  return data;
}

/** Caller authorizes owner/order or existing library editor access before calling. */
export async function readMusicHistory(filter: { orderId?: string; ownerId?: string; origin?: "admin" | "customer"; product?: MusicProduct }): Promise<MusicHistoryItem[]> {
  const db = await musicDb();
  let query = db.from("music_generation_operations").select("*").order("created_at", { ascending: false }).limit(200);
  if (filter.orderId) query = query.eq("product_order_id", filter.orderId);
  if (filter.ownerId) query = query.eq("owner_user_id", filter.ownerId);
  if (filter.product) query = query.eq("product", filter.product);
  if (filter.origin) query = query.eq("origin", filter.origin);
  const { data, error } = await query;
  if (error) throw new Error("music_history_unavailable");
  const result: MusicHistoryItem[] = [];
  for (const op of data) {
    const brief = op.request as unknown as MusicBrief;
    const [attempts, session, selection, placements, totals] = await Promise.all([
      db.from("music_provider_attempts").select("attempt,provider,model,status,provider_task_id,created_at,cost_usd,error_code").eq("operation_id", op.id).order("attempt"),
      op.order_id ? db.from("user_card_attempt_sessions").select("purge_after,completed_at").eq("id", op.order_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
      op.order_id ? db.from("create_card_music_selections").select("generation_id").eq("order_id", op.order_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
      op.storage_path ? db.from("storage_placements").select("provider,status,checksum,size_bytes").eq("object_key", op.storage_path) : Promise.resolve({ data: [], error: null }),
      creditTxnTotals(db, [op.charge_txn_id, op.refund_txn_id].filter((v): v is string => Boolean(v))).then(data => ({ data, error: null }), () => ({ data: null, error: true })),
    ]);
    if ([attempts, session, selection, placements, totals].some(r => r.error)) throw new Error("music_history_unavailable");
    const jobs = op.order_id ? await db.from("create_card_mp4_jobs").select("status,input_snapshot").eq("order_id", op.order_id) : { data: [], error: null };
    if (jobs.error) throw new Error("music_history_unavailable");
    const r2 = placements.data?.find(p => p.provider === "r2");
    const b2 = placements.data?.find(p => p.provider === "b2");
    const validCopy = Boolean(op.sha256 && r2?.status === "present" && b2?.status === "present" && r2.checksum === op.sha256 && b2.checksum === op.sha256 && Number(r2.size_bytes) === Number(op.size_bytes) && Number(b2.size_bytes) === Number(op.size_bytes));
    const deadline = op.product === "create_card" ? session.data?.purge_after ?? null : await productDeadline(op.owner_user_id, op.product as MusicProduct, op.product_order_id);
    const expired = deadline && Date.parse(deadline) <= Date.now();
    let playableUrl: string | null = null;
    if (!expired && !op.files_deleted_at && op.status === "succeeded" && op.storage_bucket && op.storage_path) {
      if (op.product === "memory_book" && op.product_order_id) {
        const { lifecycleAccess } = await import("@/lib/memory-book/recovery-access.server");
        const { memoryBookFileUrl } = await import("@/lib/memory-book/storage.server");
        if ((await lifecycleAccess(op.product_order_id)).allowed) playableUrl = await memoryBookFileUrl(op.storage_bucket, op.storage_path, 600, op.product_order_id);
      } else playableUrl = await signedCustomerUrl(op.storage_bucket, op.storage_path, 600);
    }
    result.push({
      product: op.product, retryAt: op.next_attempt_at, refundError: op.refund_error, refundState: op.refund_txn_id ? "refunded" : op.charge_txn_id && op.status === "failed" ? op.refund_attempts >= 10 ? "needs_review" : "pending" : "none",
      id: op.id, ownerId: op.owner_user_id, orderId: op.product_order_id ?? op.order_id, origin: op.origin,
      createdAt: op.created_at, completedAt: op.completed_at, kind: brief.kind, language: brief.language,
      title: brief.title || brief.prompt, status: op.status, error: op.error_code, duration: op.duration_seconds,
      selected: selection.data?.generation_id === op.id,
      includedInMp4: Boolean(jobs.data?.some(j => (j.input_snapshot as { generationId?: string })?.generationId === op.id && j.status === "delivered")),
      deadline,
      url: playableUrl,
      bucket: op.storage_bucket, path: op.storage_path, primary: r2?.status ?? "unknown", backup: b2?.status ?? "unknown", checksumVerified: validCopy,
      charged: -((op.charge_txn_id && totals.data?.get(op.charge_txn_id)) || 0), refunded: (op.refund_txn_id && totals.data?.get(op.refund_txn_id)) || 0, costUsd: op.cost_usd, sequence: op.sequence_no, repeat: op.is_repeat, priceSnapshot: op.price_snapshot,
      attempts: (attempts.data ?? []).map(a => ({ number: a.attempt, provider: a.provider, model: a.model, status: a.status, taskId: a.provider_task_id, createdAt: a.created_at, costUsd: a.cost_usd, error: a.error_code })),
    });
  }
  return result;
}
export async function cardMusicState(userId: string, sessionKey: string): Promise<CardMusicState> {
  const order = await ownMusicOrder(userId, sessionKey);
  const db = await musicDb();
  const [selection, tariffs, runtime] = await Promise.all([
    db.from("create_card_music_selections").select("mode,library_track_id,generation_id").eq("order_id", order.id).maybeSingle(),
    readMusicTariffs(), musicRuntime(),
  ]);
  if (selection.error) throw new Error("music_selection_unavailable");
  const history = await readMusicHistory({ orderId: order.id, ownerId: userId });
  const { cardMusicReadiness } = await import("./readiness.server");
  const readiness = await cardMusicReadiness();
  return { orderId: order.id, freeGrant: Boolean(order.free_grant), closed: Boolean(order.closed_at || order.delivery_snapshot), briefs: order.music_briefs as unknown as CardMusicState["briefs"], selection: { mode: (selection.data?.mode ?? "none") as CardMusicState["selection"]["mode"], trackId: selection.data?.library_track_id ?? null, generationId: selection.data?.generation_id ?? null }, tariffs, history,
    generationReady: readiness.generationReady && !order.free_grant,
    deliveryReady: readiness.deliveryReady,
    libraryReady: readiness.libraryReady,
    generationBlockers: readiness.generationBlockers,
    deliveryBlockers: readiness.deliveryBlockers,
  };
}

export async function productDeadline(userId: string, product: MusicProduct, orderId: string | null) {
  if (!orderId) return null;
  const { data, error } = await (await musicDb()).rpc("music_order_state", { _user: userId, _product: product, _order: orderId });
  if (error) throw new Error("music_order_unavailable");
  const state = data as { deadline?: string | null } | null;
  return state?.deadline ?? null;
}
