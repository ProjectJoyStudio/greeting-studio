import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { MUSIC_PRODUCTS } from "./dispatch";

const productInput = z.object({ product: z.enum(MUSIC_PRODUCTS) });
const limitsSchema = z.object({ music_batch: z.number().int().min(3).max(24), replicate_concurrency: z.number().int().min(1).max(16), runware_concurrency: z.number().int().min(1).max(16), mp4_concurrency: z.number().int().min(1).max(8), submissions_per_day: z.number().int().min(1).max(10000), provider_cost_cap_usd: z.number().positive().nullable() });
async function authorize(client: SupabaseClient<Database>, userId: string) {
  const results = await Promise.all([client.rpc("has_role", { _user_id: userId, _role: "admin" }), client.rpc("has_role", { _user_id: userId, _role: "super_admin" })]);
  if (!results.some(result => !result.error && result.data === true)) throw new Error("forbidden");
}
export const getProductMusicAdministration = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(d => productInput.parse(d)).handler(async ({ data, context }) => {
  await authorize(context.supabase, context.userId);
  const { musicDb, readMusicHistory, readMusicTariffs, musicRuntime } = await import("./operations.server");
  const { musicLimits } = await import("./queue.server");
  const db = await musicDb();
  const [history, tariffs, runtime, limits, signal, providers, mp4] = await Promise.all([
    readMusicHistory({ product: data.product }), readMusicTariffs(data.product), musicRuntime(), musicLimits(),
    db.from("music_queue_signal").select("*").eq("id", true).single(), db.from("music_provider_capacity").select("*"),
    data.product === "create_card" ? db.from("create_card_mp4_jobs").select("id,order_id,owner_user_id,status,error_code,next_attempt_at,provider_job_id").order("created_at", { ascending: false }).limit(100) : Promise.resolve({ data: [], error: null }),
  ]);
  if (signal.error || providers.error || mp4.error) throw new Error("music_administration_unavailable");
  return { history, tariffs, runtime, limits, signal: signal.data, providers: providers.data, mp4: mp4.data };
});
export const saveMusicProcessingLimits = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(d => limitsSchema.parse(d)).handler(async ({ data, context }) => {
  await authorize(context.supabase, context.userId);
  const { error } = await context.supabase.rpc("admin_save_music_limits", { _limits: data });
  if (error) throw new Error(error.message);
  return { ok: true };
});
export const clearMusicProviderPause = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(d => z.object({ provider: z.enum(["Replicate", "Runware"]) }).parse(d)).handler(async ({ data, context }) => {
  await authorize(context.supabase, context.userId);
  const { error } = await context.supabase.rpc("admin_resume_music_provider", { _provider: data.provider });
  if (error) throw new Error(error.message);
  return { ok: true };
});
export const saveProductMusicTariff = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(d => productInput.extend({ kind: z.enum(["instrumental", "vocal"]), price: z.number().int().nonnegative().nullable(), attempts: z.number().int().positive().nullable(), seconds: z.number().int().positive().max(3600).nullable(), enabled: z.boolean() }).parse(d)).handler(async ({ data, context }) => {
  await authorize(context.supabase, context.userId);
  const { error } = await context.supabase.rpc("admin_save_product_music_tariffs", { _product: data.product, _kind: data.kind, _price: data.price as number, _attempts: data.attempts as number, _seconds: data.seconds as number, _enabled: data.enabled });
  if (error) throw new Error(error.message);
  return { ok: true };
});