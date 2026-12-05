import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const input = z.object({ sessionKey: z.string().min(1).max(64), cardId: z.string().uuid() });
export const getCardDelivery = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(d => input.parse(d)).handler(async ({ data, context }) => {
  const { ownMusicOrder, musicDb } = await import("./operations.server");
  const order = await ownMusicOrder(context.userId, data.sessionKey);
  const db = await musicDb();
  const [selection, job] = await Promise.all([
    db.from("create_card_music_selections").select("mode").eq("order_id", order.id).maybeSingle(),
    db.from("create_card_mp4_jobs").select("id,card_id,status,output_key,sha256,size_bytes,error_code,files_deleted_at").eq("order_id", order.id).eq("owner_user_id", context.userId).maybeSingle(),
  ]);
  if (selection.error || job.error) throw new Error("card_delivery_unavailable");
  const video = selection.data?.mode && selection.data.mode !== "none";
  const expired = Boolean(order.purge_after && Date.parse(order.purge_after) <= Date.now());
  const ready = !expired && !job.data?.files_deleted_at && job.data?.card_id === data.cardId && ["ready", "delivered"].includes(job.data.status);
  const { signedCustomerUrl } = await import("@/lib/storage/customer-files.server");
  const snapshot = z.object({ cardId: z.string().uuid(), bucket: z.string(), path: z.string(), format: z.literal("image/png") }).safeParse(order.delivery_snapshot);
  const pngUrl = !expired && snapshot.success && snapshot.data.cardId === data.cardId ? await signedCustomerUrl(snapshot.data.bucket, snapshot.data.path, 600) : null;
  return { video: Boolean(video), reserved: snapshot.success, lockedCardId: snapshot.success ? snapshot.data.cardId : job.data?.card_id ?? null, jobId: job.data?.id ?? null, status: job.data?.status ?? "not_started", error: job.data?.error_code ?? null, url: video ? ready && job.data ? await signedCustomerUrl("r2", job.data.output_key, 600) : null : pngUrl, sha256: job.data?.sha256 ?? null, sizeBytes: job.data?.size_bytes ?? null };
});
export const reserveCardPng = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(d => input.parse(d)).handler(async ({ data, context }) => {
  const { ownMusicOrder, musicDb } = await import("./operations.server");
  const order = await ownMusicOrder(context.userId, data.sessionKey);
  const reserved = await (await musicDb()).rpc("reserve_create_card_png", { _user_id: context.userId, _order_id: order.id, _card_id: data.cardId });
  if (reserved.error) throw new Error(reserved.error.message);
  const snapshot = z.object({ bucket: z.string(), path: z.string() }).parse(reserved.data);
  const { signedCustomerUrl } = await import("@/lib/storage/customer-files.server");
  const url = await signedCustomerUrl(snapshot.bucket, snapshot.path, 600);
  if (!url) throw new Error("card_delivery_unavailable");
  return { url };
});
export const requestCardMp4 = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(d => input.parse(d)).handler(async ({ data, context }) => {
  const { ownMusicOrder } = await import("./operations.server");
  const order = await ownMusicOrder(context.userId, data.sessionKey);
  const { prepareCardMp4 } = await import("./card-mp4.server");
  return { jobId: await prepareCardMp4(context.userId, order.id, data.cardId) };
});
export const markCardMp4Delivered = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(d => input.extend({ jobId: z.string().uuid(), channel: z.enum(["download", "share"]) }).parse(d)).handler(async ({ data, context }) => {
  const { completeCardOrder } = await import("@/lib/greeting-card/order-completion.server");
  return completeCardOrder({ userId: context.userId, cardId: data.cardId, sessionKey: data.sessionKey, channel: data.channel, mediaType: "video/mp4", mp4JobId: data.jobId });
});