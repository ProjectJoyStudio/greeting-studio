import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { musicBriefSchema } from "./operations";

const orderInput = z.object({ sessionKey: z.string().min(1).max(64) });
const editableBrief = musicBriefSchema.omit({ seconds: true }).extend({ prompt: z.string().trim().max(1200), seconds: z.number().int().min(0).max(3600) });
export const saveCardMusicBrief = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(d => orderInput.extend({ brief: editableBrief }).parse(d)).handler(async ({ data, context }) => {
  const { ownMusicOrder, musicDb } = await import("./operations.server");
  const order = await ownMusicOrder(context.userId, data.sessionKey);
  if (order.free_grant) throw new Error("free_card_library_only");
  const { error } = await (await musicDb()).rpc("save_create_card_music_brief", { _user_id: context.userId, _order_id: order.id, _kind: data.brief.kind, _brief: data.brief });
  if (error) throw new Error(error.message);
  return { ok: true };
});
export const prepareMusicLyrics = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(d => z.object({ sessionKey: z.string().min(1).max(64).optional(), brief: editableBrief }).parse(d)).handler(async ({ data, context }) => {
  if (data.brief.prompt.length < 3) throw new Error("music_description_required");
  if (data.sessionKey) {
    const { ownMusicOrder } = await import("./operations.server");
    const order = await ownMusicOrder(context.userId, data.sessionKey);
    if (order.free_grant) throw new Error("free_card_library_only");
    if (order.closed_at) throw new Error("order_not_open");
  } else {
    const { data: permitted } = await context.supabase.rpc("staff_section", { _section: "music", _user_id: context.userId });
    if (permitted !== true) throw new Error("forbidden");
  }
  const { prepareLyrics } = await import("./lyrics.server");
  return { lyrics: await prepareLyrics(data.brief) };
});
export const getCardMusic = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(d => orderInput.parse(d)).handler(async ({ data, context }) => {
  const { cardMusicState } = await import("./operations.server");
  return cardMusicState(context.userId, data.sessionKey);
});
export const selectCardMusic = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(d => orderInput.extend({ mode: z.enum(["none", "library", "generated"]), trackId: z.string().uuid().nullable(), generationId: z.string().uuid().nullable() }).parse(d)).handler(async ({ data, context }) => {
  const { ownMusicOrder, musicDb, cardMusicState } = await import("./operations.server");
  const order = await ownMusicOrder(context.userId, data.sessionKey);
  if (order.free_grant && data.mode === "generated") throw new Error("free_card_library_only");
  if (data.mode === "library") {
    // Its own switch plus processing, storage and the MP4 service; never a generator or provider key.
    const { cardMusicReadiness } = await import("./readiness.server");
    if (!(await cardMusicReadiness()).libraryReady) throw new Error("music_library_not_activated");
  }
  const { error } = await (await musicDb()).rpc("select_create_card_music", { _user_id: context.userId, _order_id: order.id, _mode: data.mode, _track_id: data.trackId as string, _generation_id: data.generationId as string });
  if (error) throw new Error(error.message);
  return cardMusicState(context.userId, data.sessionKey);
});
// Activation is service-only and remains off until background completion,
// verified cleanup and exact delivered-file recovery are finished.
export const requestCardMusic = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(d => orderInput.extend({ requestKey: z.string().uuid(), expectedPrice: z.number().int().nonnegative(), brief: musicBriefSchema }).parse(d)).handler(async ({ data, context }) => {
  const { ownMusicOrder, beginMusic } = await import("./operations.server");
  const order = await ownMusicOrder(context.userId, data.sessionKey);
  return { operationId: await beginMusic(context.userId, "customer", order.id, data.requestKey, data.brief, data.expectedPrice) };
});
export const getAdminMusicOperations = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).handler(async ({ context }) => {
  const { data: permitted } = await context.supabase.rpc("staff_section", { _section: "music", _user_id: context.userId });
  if (permitted !== true) throw new Error("forbidden");
  const { readMusicHistory, musicRuntime } = await import("./operations.server");
  return { history: await readMusicHistory({ origin: "admin" }), runtime: await musicRuntime() };
});
export const requestAdminSong = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(d => z.object({ requestKey: z.string().uuid(), brief: musicBriefSchema }).parse(d)).handler(async ({ data, context }) => {
  const { data: permitted } = await context.supabase.rpc("staff_section", { _section: "music", _user_id: context.userId });
  if (permitted !== true) throw new Error("forbidden");
  const { beginMusic } = await import("./operations.server");
  return { operationId: await beginMusic(context.userId, "admin", null, data.requestKey, data.brief, null) };
});
export const getOrderMusicHistory = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(d => z.object({ ownerId: z.string().uuid(), sessionKey: z.string().min(1).max(64) }).parse(d)).handler(async ({ data, context }) => {
  const { assertCanRecoverCards } = await import("@/lib/admin/deleted-cards.server");
  await assertCanRecoverCards(context.userId);
  const { ownMusicOrder, readMusicHistory } = await import("./operations.server");
  const order = await ownMusicOrder(data.ownerId, data.sessionKey);
  return readMusicHistory({ orderId: order.id, ownerId: data.ownerId, origin: "customer" });
});
export const getMusicTariffsAdmin = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).handler(async ({ context }) => {
  const [admin, superAdmin] = await Promise.all([context.supabase.rpc("has_role", { _user_id: context.userId, _role: "admin" }), context.supabase.rpc("has_role", { _user_id: context.userId, _role: "super_admin" })]);
  if (admin.data !== true && superAdmin.data !== true) throw new Error("forbidden");
  const { readMusicTariffs, musicRuntime } = await import("./operations.server");
  return { tariffs: await readMusicTariffs(), runtime: await musicRuntime() };
});
export const saveMusicTariff = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(d => z.object({ kind: z.enum(["instrumental", "vocal"]), price: z.number().int().nonnegative().nullable(), attempts: z.number().int().positive().nullable(), seconds: z.number().int().positive().max(3600).nullable(), enabled: z.boolean() }).parse(d)).handler(async ({ data, context }) => {
  const { error } = await context.supabase.rpc("admin_save_music_tariffs", { _kind: data.kind, _price: data.price as number, _attempts: data.attempts as number, _seconds: data.seconds as number, _enabled: data.enabled });
  if (error) throw new Error(error.message);
  const { readMusicTariffs } = await import("./operations.server");
  return readMusicTariffs();
});
