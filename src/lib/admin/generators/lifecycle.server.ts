// Global model lifecycle: archive / restore of still-usable models and the
// removal of models a provider discontinued for good. Reached only after the
// Super Admin check in generators.functions.ts. Nothing here touches orders,
// customer files, payments, provider job IDs or credentials.

import { generatorsWith } from "./custom";
import { readCustomGenerators } from "./custom.server";
import { readGeneratorSettings, writeGeneratorSettings } from "./settings.server";
import { assignmentsOf, type GeneratorControlSettings } from "./settings";

export class LifecycleError extends Error {
  code: string;
  constructor(code: string) { super(code); this.name = "LifecycleError"; this.code = code; }
}

type Db = {
  from: (table: string) => any; // eslint-disable-line @typescript-eslint/no-explicit-any
  rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
};

async function service(): Promise<Db> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as Db;
}

async function audit(db: Db, actor: string, action: string, key: string, previous: unknown, next: unknown): Promise<void> {
  const { error } = await db.from("admin_audit_log").insert({
    actor_user_id: actor, action: `generator.${action}`, entity_type: "generator_model", entity_id: key,
    previous_data: previous ?? null, new_data: next ?? null,
  });
  if (error) console.error("Generator lifecycle audit entry was not written:", error);
}

/**
 * Archives or restores a model. Archiving is refused while the model is still
 * assigned to a function, so the active routing never changes as a side effect;
 * restoring neither assigns the model nor ticks any checkbox.
 */
export async function setGeneratorArchived(key: string, archived: boolean, actor: string): Promise<GeneratorControlSettings> {
  const settings = await readGeneratorSettings();
  const entry = settings.generators[key];
  if (!entry) throw new LifecycleError("not_found");
  if (entry.removed) throw new LifecycleError("removed");
  if (entry.archived === archived) return settings;
  if (archived && assignmentsOf(settings, key).length) throw new LifecycleError("assigned");
  const saved = await writeGeneratorSettings(
    { ...settings, generators: { ...settings.generators, [key]: { ...entry, archived } } },
    actor,
  );
  await audit(await service(), actor, archived ? "model_archived" : "model_restored", key, { archived: entry.archived }, { archived });
  return saved;
}

export interface Discontinuation {
  status: "deprecated" | "retired";
  note: string | null;
}

/** What the stored provider listings say about discontinued models. Reads only. */
export async function readDiscontinuations(): Promise<Record<string, Discontinuation>> {
  const db = await service();
  const { data, error } = await db.from("generator_catalog_models")
    .select("provider,model_id,provider_status,provider_status_note")
    .in("provider_status", ["deprecated", "retired"]);
  if (error) throw new LifecycleError("storage_unavailable");
  const rows = (data ?? []) as Array<{ provider: string; model_id: string; provider_status: string; provider_status_note: string | null }>;
  const result: Record<string, Discontinuation> = {};
  for (const gen of generatorsWith(await readCustomGenerators())) {
    const row = rows.find((r) => r.provider === gen.provider && r.model_id === gen.model);
    if (row) result[gen.key] = { status: row.provider_status as Discontinuation["status"], note: row.provider_status_note };
  }
  return result;
}

/**
 * Takes a permanently discontinued model out of operation.
 *
 * Evidence is either the provider's own listing marking it retired, or the
 * Super Admin's written statement of where the provider confirmed it; absence
 * from a listing, a deprecation notice or an error is never enough. Refused
 * while the model is assigned anywhere or any unfinished or unresolved job
 * still depends on it. What remains is a non-operational record that keeps
 * the model's name for past orders and stops it from being registered again.
 */
export async function removeDiscontinuedGenerator(key: string, statement: string, actor: string): Promise<GeneratorControlSettings> {
  const settings = await readGeneratorSettings();
  const entry = settings.generators[key];
  if (!entry) throw new LifecycleError("not_found");
  if (entry.removed) return settings;
  if (assignmentsOf(settings, key).length) throw new LifecycleError("assigned");

  const db = await service();
  const open = await db.rpc("generator_open_jobs", { p_key: key });
  if (open.error || typeof open.data !== "number") throw new LifecycleError("storage_unavailable");
  if (open.data > 0) throw new LifecycleError("jobs_open");

  const listed = (await readDiscontinuations())[key];
  const note = statement.trim().slice(0, 300);
  const evidence = listed?.status === "retired" ? "provider_listing" : note.length >= 10 ? "super_admin_statement" : null;
  if (!evidence) throw new LifecycleError("no_confirmation");
  const removedNote = [listed?.status === "retired" ? `Provider listing: retired${listed.note ? ` (${listed.note})` : ""}` : "", note]
    .filter(Boolean).join(" · ").slice(0, 300);

  const added = (await readCustomGenerators()).find((r) => r.key === key);
  if (added) {
    const now = new Date().toISOString();
    const { error } = await db.from("generator_custom_models").update({
      active: false, retired_at: now, removed_at: now, removed_note: removedNote,
      functions: [], profile: null, updated_by: actor, updated_at: now,
    }).eq("key", key);
    if (error) throw new LifecycleError("storage_unavailable");
  }
  const saved = await writeGeneratorSettings(
    { ...settings, generators: { ...settings.generators, [key]: { ...entry, enabled: false, archived: false, removed: true, removedNote } } },
    actor,
  );
  await audit(db, actor, "model_removed", key, { enabled: entry.enabled, archived: entry.archived }, { removed: true, evidence, note: removedNote });
  return saved;
}
