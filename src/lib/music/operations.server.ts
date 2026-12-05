import type { MusicBrief, MusicTariffs, MusicHistoryItem, CardMusicState } from "./operations";
import { musicProviderOrder, type MusicRequest } from "./providers.server";
import { signedCustomerUrl } from "@/lib/storage/customer-files.server";

export async function musicDb() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}
export function providerRequest(brief: MusicBrief): MusicRequest {
  const details = [brief.prompt, brief.recipient && `Recipient: ${brief.recipient}`, brief.occasion && `Occasion: ${brief.occasion}`, brief.style && `Style: ${brief.style}`, brief.mood && `Mood: ${brief.mood}`, brief.wishes && `Wishes: ${brief.wishes}`].filter(Boolean).join("\n");
  return { kind: brief.kind, language: brief.language, prompt: details.slice(0, 1800), lyrics: brief.lyrics };
}
export async function musicRuntime() {
  const { data, error } = await (await musicDb()).from("music_runtime_state").select("generation_enabled,customer_enabled,mp4_enabled,pause_reason,dispatch_enabled").eq("id", true).single();
  if (error) throw new Error("music_settings_unavailable");
  return data;
}
export async function readMusicTariffs(): Promise<MusicTariffs> {
  const { data, error } = await (await musicDb()).from("tariff_settings").select("key,credits").eq("product", "create_card").like("key", "music_%");
  if (error) throw new Error("music_tariffs_unavailable");
  const value = (key: string) => data.find(r => r.key === key)?.credits ?? null;
  const tariff = (kind: string) => ({ price: value(`music_${kind}_credits`), attempts: value(`music_${kind}_attempt_limit`), seconds: value(`music_${kind}_max_seconds`), enabled: value(`music_${kind}_enabled`) === 1 });
  return { instrumental: tariff("instrumental"), vocal: tariff("vocal") };
}
export async function ownMusicOrder(userId: string, sessionKey: string) {
  const { data, error } = await (await musicDb()).from("user_card_attempt_sessions").select("id,user_id,session_key,closed_at,purge_after,completed_at,music_briefs,delivery_snapshot").eq("user_id", userId).eq("session_key", sessionKey).maybeSingle();
  if (error || !data) throw new Error("order_not_found");
  return data;
}
export async function beginMusic(userId: string, origin: "admin" | "customer", orderId: string | null, requestKey: string, brief: MusicBrief, expectedPrice: number | null) {
  if (brief.kind === "vocal" && !brief.lyrics.trim()) throw new Error("music_lyrics_required");
  const providers = await musicProviderOrder(providerRequest(brief));
  if (!providers.length) throw new Error("music_no_eligible_generator");
  const { data, error } = await (await musicDb()).rpc("begin_music_generation", { _user_id: userId, _origin: origin, _order_id: orderId as string, _request_key: requestKey, _request: brief, _providers: providers, _expected_price: expectedPrice as number });
  if (error || !data) throw new Error(error?.message ?? "music_start_failed");
  return data;
}

/** Caller authorizes owner/order or existing library editor access before calling. */
export async function readMusicHistory(filter: { orderId?: string; ownerId?: string; origin?: "admin" | "customer" }): Promise<MusicHistoryItem[]> {
  const db = await musicDb();
  let query = db.from("music_generation_operations").select("*").order("created_at", { ascending: false }).limit(200);
  if (filter.orderId) query = query.eq("order_id", filter.orderId);
  if (filter.ownerId) query = query.eq("owner_user_id", filter.ownerId);
  if (filter.origin) query = query.eq("origin", filter.origin);
  const { data, error } = await query;
  if (error) throw new Error("music_history_unavailable");
  const result: MusicHistoryItem[] = [];
  for (const op of data) {
    const brief = op.request as unknown as MusicBrief;
    const [attempts, session, selection, placements, debit, refund] = await Promise.all([
      db.from("music_provider_attempts").select("attempt,provider,model,status,provider_task_id,created_at,cost_usd,error_code").eq("operation_id", op.id).order("attempt"),
      op.order_id ? db.from("user_card_attempt_sessions").select("purge_after,completed_at").eq("id", op.order_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
      op.order_id ? db.from("create_card_music_selections").select("generation_id").eq("order_id", op.order_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
      op.storage_path ? db.from("storage_placements").select("provider,status,checksum,size_bytes").eq("object_key", op.storage_path) : Promise.resolve({ data: [], error: null }),
      op.charge_txn_id ? db.from("credit_transactions").select("amount").eq("id", op.charge_txn_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
      op.refund_txn_id ? db.from("credit_transactions").select("amount").eq("id", op.refund_txn_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    ]);
    if ([attempts, session, selection, placements, debit, refund].some(r => r.error)) throw new Error("music_history_unavailable");
    const jobs = op.order_id ? await db.from("create_card_mp4_jobs").select("status,input_snapshot").eq("order_id", op.order_id) : { data: [], error: null };
    if (jobs.error) throw new Error("music_history_unavailable");
    const r2 = placements.data?.find(p => p.provider === "r2");
    const b2 = placements.data?.find(p => p.provider === "b2");
    const validCopy = Boolean(op.sha256 && r2?.status === "present" && b2?.status === "present" && r2.checksum === op.sha256 && b2.checksum === op.sha256 && Number(r2.size_bytes) === Number(op.size_bytes) && Number(b2.size_bytes) === Number(op.size_bytes));
    const expired = session.data?.purge_after && Date.parse(session.data.purge_after) <= Date.now();
    result.push({
      id: op.id, ownerId: op.owner_user_id, orderId: op.order_id, origin: op.origin,
      createdAt: op.created_at, completedAt: op.completed_at, kind: brief.kind, language: brief.language,
      title: brief.title || brief.prompt, status: op.status, error: op.error_code, duration: op.duration_seconds,
      selected: selection.data?.generation_id === op.id,
      includedInMp4: Boolean(jobs.data?.some(j => (j.input_snapshot as { generationId?: string })?.generationId === op.id && j.status === "delivered")),
      deadline: session.data?.purge_after ?? null,
      url: !expired && !op.files_deleted_at && op.status === "succeeded" ? await signedCustomerUrl(op.storage_bucket, op.storage_path, 600) : null,
      bucket: op.storage_bucket, path: op.storage_path, primary: r2?.status ?? "unknown", backup: b2?.status ?? "unknown", checksumVerified: validCopy,
      charged: -(debit.data?.amount ?? 0), refunded: refund.data?.amount ?? 0, costUsd: op.cost_usd,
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
  return { orderId: order.id, closed: Boolean(order.closed_at || order.delivery_snapshot), briefs: order.music_briefs as unknown as CardMusicState["briefs"], selection: { mode: (selection.data?.mode ?? "none") as CardMusicState["selection"]["mode"], trackId: selection.data?.library_track_id ?? null, generationId: selection.data?.generation_id ?? null }, tariffs, history,
    generationReady: runtime.generation_enabled && runtime.customer_enabled,
    deliveryReady: runtime.mp4_enabled && runtime.customer_enabled && Boolean(process.env["CREATE_CARD_MP4_ENDPOINT_ID"]),
  };
}
