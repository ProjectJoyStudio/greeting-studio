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
  // Release check for AI content marking: the file handed out is the marked copy when one is
  // recorded; while marking is off the stored file passes unchanged.
  const marking = await import("@/lib/content-marking/products.server");
  const gate = await marking.openReleaseGate();
  const pngReady = !expired && snapshot.success && snapshot.data.cardId === data.cardId;
  const item = video
    ? ready && job.data ? { key: marking.contentKeys.cardFilm(job.data.output_key), file: { bucket: "r2", path: job.data.output_key } } : null
    : pngReady && snapshot.success ? { key: marking.contentKeys.card(snapshot.data.cardId), file: { bucket: snapshot.data.bucket, path: snapshot.data.path } } : null;
  const release = item && gate.active ? await gate.release(item) : null;
  // A file that may not leave yet is simply not offered: the page keeps showing the order's state.
  const url = !item || (release && !release.allowed) ? null : release?.marked ? await marking.signMarkedCopy(release.file, 600) : await signedCustomerUrl(item.file.bucket, item.file.path, 600);
  return { video: Boolean(video), reserved: snapshot.success, lockedCardId: snapshot.success ? snapshot.data.cardId : job.data?.card_id ?? null, jobId: job.data?.id ?? null, status: job.data?.status ?? "not_started", error: job.data?.error_code ?? null, url, sha256: release?.marked ? release.sha256 : job.data?.sha256 ?? null, sizeBytes: release?.marked ? release.size : job.data?.size_bytes ?? null,
    // Why the finished file is not offered yet, when its AI content marking is still missing.
    hold: release && !release.allowed ? release.hold ?? "delayed" : null };
});
export const reserveCardPng = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(d => input.parse(d)).handler(async ({ data, context }) => {
  const { ownMusicOrder, musicDb } = await import("./operations.server");
  const order = await ownMusicOrder(context.userId, data.sessionKey);
  const reserved = await (await musicDb()).rpc("reserve_create_card_png", { _user_id: context.userId, _order_id: order.id, _card_id: data.cardId });
  if (reserved.error) throw new Error(reserved.error.message);
  const snapshot = z.object({ bucket: z.string(), path: z.string() }).parse(reserved.data);
  const { signedCustomerUrl } = await import("@/lib/storage/customer-files.server");
  const marking = await import("@/lib/content-marking/products.server");
  const release = await marking.releaseStoredFile({ key: marking.contentKeys.card(data.cardId), file: { bucket: snapshot.bucket, path: snapshot.path } });
  if (!release.allowed) throw new Error((await import("@/lib/content-marking/hold")).holdCode(release.hold ?? "delayed"));
  const url = release.marked ? await marking.signMarkedCopy(release.file, 600) : await signedCustomerUrl(snapshot.bucket, snapshot.path, 600);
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