// The saved administrative configuration of AI content marking (order 31): one row per section in
// content_marking_admin_config, written only by content_marking_admin_config_save (full
// administrators, permitted ranges, version check, history and audit record in one transaction).
// A missing row means the built-in defaults. Service rights only.
import { enginesSchema, type ConfigSection, type Saved } from "./admin-model";
import { applyEngineSelection } from "./engine-selection";
import type { MarkingEngine } from "./engines";
import { MARKING_ENGINES } from "./registry";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;
async function service(): Promise<Loose> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

/** One saved section as it is stored; null when nothing was ever saved. Throws when it cannot be read. */
export async function readSavedConfig(section: ConfigSection): Promise<Saved<unknown> | null> {
  const db = await service();
  const { data, error } = await db.from("content_marking_admin_config")
    .select("value, version, updated_at, rule_version").eq("section", section).maybeSingle();
  if (error) throw new Error("content_marking_config_unavailable");
  if (!data) return null;
  return { value: data.value, version: Number(data.version), updatedAt: data.updated_at ?? null, ruleVersion: data.rule_version ?? null };
}

// The registered engines in the order an administrator chose. Anything unreadable or unknown
// falls back to the built-in order: a configuration problem never stops or skips a marking.
export async function configuredEngines(): Promise<readonly MarkingEngine[]> {
  try {
    const saved = await readSavedConfig("engines");
    if (!saved) return MARKING_ENGINES;
    const parsed = enginesSchema.safeParse(saved.value);
    return parsed.success ? applyEngineSelection(MARKING_ENGINES, parsed.data) : MARKING_ENGINES;
  } catch {
    return MARKING_ENGINES;
  }
}
