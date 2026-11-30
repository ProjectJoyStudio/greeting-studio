// READ-ONLY: evaluates active-rights facts for real items; never calls the engine.
import { serverDeps } from "@/lib/cleanup/cleanup.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
const db = supabaseAdmin as any;
const deps = await serverDeps();
const out: Record<string, Record<string, number>> = {};
const tally = (t: string, r: string | null) => { out[t] ??= {}; out[t][r ?? "none"] = (out[t][r ?? "none"] ?? 0) + 1; };
for (const [type, table] of [["card","user_greeting_cards"],["live_card","live_greeting_cards"],["live_animation","live_card_animations"],["pvg_project","pvg_projects"]] as const) {
  const { data } = await db.from(table).select("id").limit(300);
  for (const r of data ?? []) tally(type, await deps.activeRightsBlock!(type, r.id));
}
const { data: acc } = await db.from("pvg_projects").select("id").gt("access_expires_at", new Date().toISOString());
for (const r of acc ?? []) tally("pvg_active_access", await deps.activeRightsBlock!("pvg_project", r.id));
const { data: r2 } = await db.from("pvg_projects").select("id").eq("storage_routing", "r2");
for (const r of r2 ?? []) tally("pvg_r2", await deps.activeRightsBlock!("pvg_project", r.id));
tally("missing_item", await deps.activeRightsBlock!("card", crypto.randomUUID()));
console.log(JSON.stringify(out, null, 1));
