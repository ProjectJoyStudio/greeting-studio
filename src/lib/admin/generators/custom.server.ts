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
  type GeneratorContract,
} from "./custom";
import type { AdapterProfile } from "./catalog";
import { ALL_FUNCTIONS } from "./registry";

const TABLE = "generator_custom_models";
const COLUMNS = "key,provider,model_id,display_name,capability,contract,functions,active,provider_cost_usd,retired_at,source,profile,removed_at,removed_note";

type Row = {
  key: string; provider: string; model_id: string; display_name: string; capability: string;
  contract: string | null; functions: string[] | null; active: boolean;
  provider_cost_usd: number | string | null; retired_at: string | null;
  source?: string | null; profile?: Record<string, unknown> | null;
  removed_at?: string | null; removed_note?: string | null;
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
    ...(row.removed_at ? { removed: true, removedNote: row.removed_note ?? null } : {}),
    costUsd: cost !== null && Number.isFinite(cost) ? cost : null,
    source: row.source === "catalog" ? "catalog" : "manual",
    profile: (row.profile as AdapterProfile | null | undefined) ?? null,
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
  /** True when the description was taken from the provider catalog. */
  fromCatalog?: boolean | undefined;
  /** Runware music only: the model's settings as stated in the provider's documentation. */
  musicSetup?: unknown;
  /** Runware animation only: the model's settings as stated in the provider's documentation. */
  videoSetup?: unknown;
  /** Runware starting scene only: the model's settings as stated in the provider's documentation. */
  sceneSetup?: unknown;
  /** Final film only: the statements (and, for Runware, the settings) from the provider's documentation. */
  finalSetup?: unknown;
  /** Runware speech only: the model's settings as stated in the provider's documentation. */
  speechSetup?: unknown;
}

/** Profiles a Super Admin states from documentation, and the input that carries each. */
const STATED: Partial<Record<NonNullable<GeneratorContract["profile"]>, "musicSetup" | "videoSetup" | "sceneSetup" | "finalSetup" | "speechSetup">> = {
  runware_music: "musicSetup", runware_video: "videoSetup", runware_scene: "sceneSetup",
  replicate_final: "finalSetup", runware_final: "finalSetup", runware_speech: "speechSetup",
};

/**
 * The adapter profile a contract needs, built only from provider metadata.
 * `problem` names what the metadata lacks; the model then stays a draft.
 */
async function profileFor(
  kind: NonNullable<GeneratorContract["profile"]>,
  provider: string,
  model: string,
  musicSetup?: unknown,
): Promise<{ profile: Record<string, unknown> | null; problem: string | null }> {
  if (kind === "runware_speech") {
    // No provider request: the profile is what the administrator stated, checked against the fixed choices.
    const { runwareSpeechProfile } = await import("./runware-speech");
    const built = runwareSpeechProfile(musicSetup);
    return built.ok
      ? { profile: built.profile as unknown as Record<string, unknown>, problem: null }
      : { profile: null, problem: `rw_${built.missing}` };
  }
  if (kind === "runware_final") {
    // No provider request: the profile is what the administrator stated, checked against the fixed choices.
    const { runwareFinalProfile } = await import("./final-video");
    const built = runwareFinalProfile(musicSetup);
    return built.ok
      ? { profile: built.profile as unknown as Record<string, unknown>, problem: null }
      : { profile: null, problem: `rw_${built.missing}` };
  }
  if (kind === "runware_scene") {
    // No provider request: the profile is what the administrator stated, checked against the fixed choices.
    const { runwareSceneProfile } = await import("./scene-image");
    const built = runwareSceneProfile(musicSetup);
    return built.ok
      ? { profile: built.profile as unknown as Record<string, unknown>, problem: null }
      : { profile: null, problem: `rw_${built.missing}` };
  }
  if (kind === "runware_video") {
    // No provider request: the profile is what the administrator stated, checked against the fixed choices.
    const { runwareVideoProfile } = await import("./runware-video");
    const built = runwareVideoProfile(musicSetup);
    return built.ok
      ? { profile: built.profile as unknown as Record<string, unknown>, problem: null }
      : { profile: null, problem: `rw_${built.missing}` };
  }
  if (kind === "runware_music") {
    // No provider request: the profile is what the administrator stated, checked against the fixed choices.
    const { runwareMusicProfile } = await import("./runware-music");
    const built = runwareMusicProfile(musicSetup);
    return built.ok
      ? { profile: built.profile as unknown as Record<string, unknown>, problem: null }
      : { profile: null, problem: `rw_${built.missing}` };
  }
  const catalog = await import("./catalog.server");
  if (kind === "elevenlabs_speech") {
    const known = await catalog.readCatalogModel(provider, model).catch(() => null);
    const multiplier = known?.limits?.creditMultiplier;
    return { profile: { v: 1, kind, creditMultiplier: typeof multiplier === "number" ? multiplier : null }, problem: null };
  }
  let known = await catalog.readCatalogModel(provider, model);
  if (!known?.inputFields) {
    // A metadata request only: the model's published input schema.
    known = await catalog.loadReplicateDetails(model).catch(() => known);
  }
  if (!known) return { profile: null, problem: "details_not_loaded" };
  if (kind === "replicate_final") {
    const { replicateFinalProfile } = await import("./final-video");
    const film = replicateFinalProfile(known, musicSetup);
    return film.ok
      ? { profile: film.profile as unknown as Record<string, unknown>, problem: null }
      // A missing statement is named like an entered setting; a gap in the published description by itself.
      : { profile: null, problem: film.stated ? `rw_${film.missing}` : film.missing };
  }
  if (kind === "replicate_scene") {
    const { deriveReplicateSceneProfile } = await import("./scene-image");
    const scene = deriveReplicateSceneProfile(known);
    return scene.ok
      ? { profile: scene.profile as unknown as Record<string, unknown>, problem: null }
      : { profile: null, problem: scene.missing };
  }
  if (kind === "replicate_music") {
    const { deriveReplicateMusicProfile } = await import("./catalog");
    const music = deriveReplicateMusicProfile(known);
    return music.ok
      ? { profile: music.profile as unknown as Record<string, unknown>, problem: null }
      : { profile: null, problem: music.missing };
  }
  const { deriveReplicateVideoProfile } = await import("./catalog");
  const { liveCardsDurations } = await import("@/lib/live-cards/env.server");
  const derived = deriveReplicateVideoProfile(known, liveCardsDurations());
  return derived.ok
    ? { profile: derived.profile as unknown as Record<string, unknown>, problem: null }
    : { profile: null, problem: derived.missing };
}

/** Key-order independent text of a stored profile (the database reorders keys). */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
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
  let contract = contractFor(provider, capability);
  if (!contract && !DRAFT_PROVIDERS[capability].includes(provider)) throw new CustomGeneratorError("provider_capability_mismatch");
  const model = input.model.trim();
  const problem = modelIdProblem(provider, model);
  if (problem) throw new CustomGeneratorError(problem);
  // A model ruled out for start scenes is not registered for them under another name.
  if (capability === "scene_image") {
    const { sceneModelExcluded } = await import("./scene-image");
    if (sceneModelExcluded(provider, model)) throw new CustomGeneratorError("scene_model_excluded");
  }
  // The same holds for the final film.
  if (capability === "final_video") {
    const { finalModelExcluded } = await import("./final-video");
    if (finalModelExcluded(provider, model)) throw new CustomGeneratorError("final_model_excluded");
  }
  let profile: Record<string, unknown> | null = null;
  if (contract?.profile) {
    // An edit that does not touch the entered Runware settings keeps the stored, already validated profile.
    const carrier = STATED[contract.profile];
    const entered = carrier ? input[carrier] : undefined;
    const stated = Boolean(carrier);
    const kept = stated && entered === undefined && input.key
      ? (await rowOf(await service(), input.key))?.profile : null;
    const built = kept?.["kind"] === contract.profile && kept["v"] === 1
      ? { profile: kept, problem: null }
      : await profileFor(contract.profile, provider, model, entered);
    profile = built.profile;
    if (!profile) {
      // Without a profile the adapter cannot run the model: a draft at most.
      if (input.functions.length) throw new CustomGeneratorError(`profile_${built.problem ?? "details_not_loaded"}`);
      contract = null;
    }
  }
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
    contract: contract?.id ?? null, functions, provider_cost_usd: cost, profile,
    ...(input.key ? {} : { source: input.fromCatalog ? "catalog" : "manual" }),
    updated_by: actor, updated_at: new Date().toISOString(),
  };

  if (input.key) {
    const before = await rowOf(db, input.key);
    if (!before) throw new CustomGeneratorError("not_found");
    if (before.retired_at) throw new CustomGeneratorError("retired");
    const requestChanged = before.provider !== provider || before.model_id !== model || before.capability !== capability
      || stable(before.profile ?? null) !== stable(profile);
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
  // A model removed as discontinued is not quietly registered again.
  const { data: tombstones, error: tombError } = await db.from(TABLE).select("key")
    .eq("provider", provider).eq("model_id", model).not("removed_at", "is", null);
  if (tombError) throw new CustomGeneratorError("storage_unavailable");
  if (Array.isArray(tombstones) && tombstones.length) throw new CustomGeneratorError("removed_model");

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
    const contract = contractFor(before.provider, before.capability);
    if (!before.contract || !contract) throw new CustomGeneratorError("adapter_missing");
    if (contract.profile && before.profile?.["kind"] !== contract.profile) throw new CustomGeneratorError("adapter_missing");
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
