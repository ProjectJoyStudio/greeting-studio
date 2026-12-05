import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { musicBriefSchema } from "./operations";

export const productMusicInput = z.object({ product: z.enum(["live_cards", "memory_book"]), contextId: z.string().uuid() });
const editable = musicBriefSchema.extend({ seconds: z.number().int().min(0).max(3600), prompt: z.string().trim().max(1200) });
export const getProductMusic = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(d => productMusicInput.parse(d)).handler(async ({ data, context }) => {
  const { productMusicState } = await import("./product-music.server");
  return productMusicState(context.userId, data.product, data.contextId);
});
export const requestProductMusic = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(d => productMusicInput.extend({ requestKey: z.string().uuid(), expectedPrice: z.number().int().nonnegative(), brief: musicBriefSchema }).parse(d)).handler(async ({ data, context }) => {
  const { beginProductMusic } = await import("./product-music.server");
  return { operationId: await beginProductMusic(context.userId, data.product, data.contextId, data.requestKey, data.brief, data.expectedPrice) };
});
export const saveProductMusicBrief = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(d => productMusicInput.extend({ brief: editable }).parse(d)).handler(async ({ data, context }) => {
  const { ownProductMusicOrder } = await import("./product-music.server");
  const { musicDb } = await import("./operations.server");
  const order = await ownProductMusicOrder(context.userId, data.product, data.contextId);
  if (order.closed) throw new Error("order_not_open");
  const { error } = await (await musicDb()).rpc("save_product_music_brief", { _user: context.userId, _product: data.product, _order: order.id, _kind: data.brief.kind, _brief: data.brief });
  if (error) throw new Error(error.message);
  return { ok: true };
});
export const prepareProductMusicLyrics = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(d => productMusicInput.extend({ brief: editable }).parse(d)).handler(async ({ data, context }) => {
  const { ownProductMusicOrder } = await import("./product-music.server");
  if ((await ownProductMusicOrder(context.userId, data.product, data.contextId)).closed) throw new Error("order_not_open");
  const { prepareLyrics } = await import("./lyrics.server");
  return { lyrics: await prepareLyrics(data.brief) };
});
export const selectProductMusic = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(d => productMusicInput.extend({ operationId: z.string().uuid() }).parse(d)).handler(async ({ data, context }) => {
  const { ownProductMusicOrder, productMusicState } = await import("./product-music.server");
  const { musicDb } = await import("./operations.server");
  const order = await ownProductMusicOrder(context.userId, data.product, data.contextId);
  if (order.closed) throw new Error("order_not_open");
  const { error } = await (await musicDb()).rpc("select_product_music_generation", { _user: context.userId, _product: data.product, _order: order.id, _operation: data.operationId });
  if (error) throw new Error(error.message);
  return productMusicState(context.userId, data.product, data.contextId);
});