// Server-only storage of administrator-added models. Reads work with the
// signed-in administrator's client; every write uses the service client and is
// reached only after the caller's Super Admin check in generators.functions.ts.

import {
  CUSTOM_CAPABILITIES,
  CUSTOM_PROVIDERS,
  contractFor,
  DRAFT_PROVIDERS,
  modelIdProblem,
  type CustomCapability,
  type CustomGeneratorRecord,
  type CustomProvider,
} from "./custom";
import { ALL_FUNCTIONS } from "./registry";

const TABLE = "generator_custom_models";
const COLUMNS = "key,provider,model_id,display_name,capability,contract,functions,active,provider_cost_usd,retired_at";

type Row = {
  key: string; provider: string; model_id: string; display_name: string; capability: string;
  contract: string | null; functions: string[] | null; active: boolean;
  provider_cost_usd: number | string | null; retired_at: string | null;
};

/** Loose view of a Supabase client; only what this module calls. */
type Db = { from: (table: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

async function service(): Promise<Db> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as Db;
}

function toRecord(row: Row): CustomGeneratorRecord {
  const cost = row.provider_cost_usd === null ? null : Number(row.provider_cost_usd);
  return {
    key: row.key,
    provider: row.provider as CustomProvider,
    model: row.model_id,
    displayName: row.display_name,
    capability: row.capability as CustomCapability,
    contract: row.contract,
    functions: row.functions ?? [],
    active: row.active === true && !row.retired_at,
    retired: Boolean(row.retired_at),
    costUsd: cost !== null && Number.isFinite(cost) ? cost : null,
  };
}

/** Fails loudly: a caller must never mistake an unreadable list for an empty one. */
export async function readCustomGenerators(db?: unknown): Promise<CustomGeneratorRecord[]> {
  const client = (db as Db | undefined) ?? (await service());
  const result = await client.from(TABLE).select(COLUMNS);
  if (result?.error) {
    const message = typeof result.error === "object" && result.error && "message" in result.error
      ? String(result.error.message) : "unknown database error";
    throw new Error(`Could not read added generators: ${message}`);
  }
  return Array.isArray(result?.data) ? (result.data as Row[]).map(toRecord) : [];
}

export class CustomGeneratorError extends Error {
  code: string;
  constructor(code: string) { super(code); this.name = "CustomGeneratorError"; this.code = code; }
}

export interface CustomGeneratorInput {
  /** Present when an existing model is edited. */
  key?: string | undefined;
  provider: string;
  model: string;
  displayName: string;
  capability: string;
  functions: string[];
  costUsd: number | null;
}

async function audit(db: Db, actor: string, action: string, key: string, previous: unknown, next: unknown) {
  const { error } = await db.from("admin_audit_log").insert({
    actor_user_id: actor, action: `generator.${action}`, entity_type: "generator_model",
    entity_id: key, previous_data: previous ?? null, new_data: next ?? null,
  });
  if (error) console.error("Generator audit entry was not written:", error);
}

async function rowOf(db: Db, key: string): Promise<Row | null> {
  const { data, error } = await db.from(TABLE).select(COLUMNS).eq("key", key).maybeSingle();
  if (error) throw new CustomGeneratorError("storage_unavailable");
  return (data as Row | null) ?? null;
}

/**
 * Adds or edits one model. A saved model is never switched on here, and an
 * edit that changes what is sent to the provider switches it off again, so a
 * paid customer job only ever reaches a configuration a Super Admin activated.
 */
export async function saveCustomGenerator(input: CustomGeneratorInput, actor: string): Promise<CustomGeneratorRecord> {
  const provider = input.provider as CustomProvider;
  const capability = input.capability as CustomCapability;
  if (!CUSTOM_PROVIDERS.includes(provider)) throw new CustomGeneratorError("provider_unsupported");
  if (!CUSTOM_CAPABILITIES.includes(capability)) throw new CustomGeneratorError("capability_unsupported");
  const contract = contractFor(provider, capability);
  if (!contract && !DRAFT_PROVIDERS[capability].includes(provider)) throw new CustomGeneratorError("provider_capability_mismatch");
  const model = input.model.trim();
  const problem = modelIdProblem(provider, model);
  if (problem) throw new CustomGeneratorError(problem);
  const displayName = input.displayName.trim().slice(0, 120);
  if (!displayName) throw new CustomGeneratorError("name_required");
  const functions = [...new Set(input.functions)];
  if (!contract && functions.length) throw new CustomGeneratorError("adapter_missing");
  for (const id of functions) {
    if (!ALL_FUNCTIONS.some((f) => f.id === id) || !contract?.functions.includes(id)) {
      throw new CustomGeneratorError("function_incompatible");
    }
  }
  const cost = input.costUsd === null ? null : Number(input.costUsd);
  if (cost !== null && (!Number.isFinite(cost) || cost < 0 || cost > 100000)) throw new CustomGeneratorError("cost_invalid");

  const db = await service();
  const values = {
    provider, model_id: model, display_name: displayName, capability,
    contract: contract?.id ?? null, functions, provider_cost_usd: cost,
    updated_by: actor, updated_at: new Date().toISOString(),
  };

  if (input.key) {
    const before = await rowOf(db, input.key);
    if (!before) throw new CustomGeneratorError("not_found");
    if (before.retired_at) throw new CustomGeneratorError("retired");
    const requestChanged = before.provider !== provider || before.model_id !== model || before.capability !== capability;
    const { error } = await db.from(TABLE)
      .update({ ...values, ...(requestChanged || !contract ? { active: false } : {}) })
      .eq("key", input.key);
    if (error) throw new CustomGeneratorError("storage_unavailable");
    const after = await rowOf(db, input.key);
    await audit(db, actor, "model_updated", input.key, before, after);
    return toRecord(after!);
  }

  const { data: twins, error: twinError } = await db.from(TABLE).select("key")
    .eq("provider", provider).eq("model_id", model).eq("capability", capability).is("retired_at", null);
  if (twinError) throw new CustomGeneratorError("storage_unavailable");
  if (Array.isArray(twins) && twins.length) throw new CustomGeneratorError("duplicate");

  const key = `cx_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const { error } = await db.from(TABLE).insert({ key, ...values, active: false, created_by: actor });
  if (error) throw new CustomGeneratorError("storage_unavailable");
  const created = await rowOf(db, key);
  await audit(db, actor, "model_added", key, null, created);
  return toRecord(created!);
}

/** Explicit activation / deactivation for NEW jobs. Running jobs are untouched. */
export async function setCustomGeneratorActive(key: string, active: boolean, actor: string): Promise<CustomGeneratorRecord> {
  const db = await service();
  const before = await rowOf(db, key);
  if (!before) throw new CustomGeneratorError("not_found");
  if (active) {
    if (before.retired_at) throw new CustomGeneratorError("retired");
    if (!before.contract || !contractFor(before.provider, before.capability)) throw new CustomGeneratorError("adapter_missing");
    if (!(before.functions ?? []).length) throw new CustomGeneratorError("no_function_assigned");
  }
  const { error } = await db.from(TABLE)
    .update({ active, updated_by: actor, updated_at: new Date().toISOString() }).eq("key", key);
  if (error) throw new CustomGeneratorError("storage_unavailable");
  const after = await rowOf(db, key);
  await audit(db, actor, active ? "model_activated" : "model_deactivated", key, before, after);
  return toRecord(after!);
}

/**
 * Retires a model: off for new jobs and removed from every function. The row
 * and its key stay, so order history keeps naming the model that was used.
 */
export async function retireCustomGenerator(key: string, actor: string): Promise<CustomGeneratorRecord> {
  const db = await service();
  const before = await rowOf(db, key);
  if (!before) throw new CustomGeneratorError("not_found");
  const now = new Date().toISOString();
  const { error } = await db.from(TABLE)
    .update({ active: false, retired_at: before.retired_at ?? now, updated_by: actor, updated_at: now }).eq("key", key);
  if (error) throw new CustomGeneratorError("storage_unavailable");
  const after = await rowOf(db, key);
  await audit(db, actor, "model_retired", key, before, after);
  return toRecord(after!);
}
