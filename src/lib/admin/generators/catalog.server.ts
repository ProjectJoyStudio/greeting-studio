// Server-only provider catalog: metadata requests to the providers' official
// listing APIs, and the stored snapshot. Nothing here generates content,
// registers a model or switches one on.

import {
  CATALOG_PROVIDERS,
  type CatalogLimits,
  type CatalogModel,
  type CatalogProvider,
  type CatalogSyncState,
  type InputField,
} from "./catalog";

const MODELS = "generator_catalog_models";
const SYNC = "generator_catalog_sync";
const CONFIG = "generator_catalog_config";
const COLUMNS =
  "provider,model_id,name,description,capabilities,capability_source,input_fields,output_kind,limits,pricing,origin,provider_status,provider_status_note,first_seen_at,last_seen_at";

/** Loose view of a Supabase client; only what this module calls. */
type Db = { from: (table: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

async function service(): Promise<Db> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as Db;
}

export class CatalogError extends Error {
  code: string;
  constructor(code: string, detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = "CatalogError";
    this.code = code;
  }
}

type Row = Record<string, unknown>;

function toModel(row: Row): CatalogModel {
  return {
    provider: row["provider"] as CatalogProvider,
    model: String(row["model_id"]),
    name: String(row["name"] ?? ""),
    description: (row["description"] as string | null) ?? null,
    capabilities: (row["capabilities"] as string[] | null) ?? [],
    capabilitySource: (row["capability_source"] as string | null) ?? null,
    inputFields: (row["input_fields"] as Record<string, InputField> | null) ?? null,
    outputKind: (row["output_kind"] as string | null) ?? null,
    limits: (row["limits"] as CatalogLimits | null) ?? null,
    pricing: (row["pricing"] as CatalogModel["pricing"]) ?? null,
    origin: row["origin"] === "search" ? "search" : "listing",
    providerStatus: (row["provider_status"] as CatalogModel["providerStatus"]) ?? "listed",
    providerStatusNote: (row["provider_status_note"] as string | null) ?? null,
    firstSeenAt: String(row["first_seen_at"]),
    lastSeenAt: String(row["last_seen_at"]),
  };
}

export async function readCatalog(db?: unknown): Promise<{ models: CatalogModel[]; sync: CatalogSyncState[] }> {
  const client = (db as Db | undefined) ?? (await service());
  const [models, sync] = await Promise.all([
    client.from(MODELS).select(COLUMNS).order("model_id").limit(3000),
    client.from(SYNC).select("provider,last_attempt_at,last_success_at,baseline_at,last_error,model_count"),
  ]);
  if (models?.error || sync?.error) throw new CatalogError("storage_unavailable");
  return {
    models: ((models.data ?? []) as Row[]).map(toModel),
    sync: ((sync.data ?? []) as Row[]).map((row) => ({
      provider: row["provider"] as CatalogProvider,
      lastAttemptAt: (row["last_attempt_at"] as string | null) ?? null,
      lastSuccessAt: (row["last_success_at"] as string | null) ?? null,
      baselineAt: (row["baseline_at"] as string | null) ?? null,
      lastError: (row["last_error"] as string | null) ?? null,
      modelCount: Number(row["model_count"] ?? 0),
    })),
  };
}

export async function readCatalogModel(provider: string, model: string): Promise<CatalogModel | null> {
  const db = await service();
  const { data, error } = await db.from(MODELS).select(COLUMNS).eq("provider", provider).eq("model_id", model).maybeSingle();
  if (error) throw new CatalogError("storage_unavailable");
  return data ? toModel(data as Row) : null;
}

// --- what a fetched model looks like before it is stored -------------------

interface Found {
  model_id: string;
  name: string;
  description: string | null;
  capabilities: string[];
  capability_source: string | null;
  input_fields?: Record<string, InputField> | null;
  output_kind?: string | null;
  limits?: CatalogLimits | null;
  provider_status?: "listed" | "deprecated" | "retired";
  provider_status_note?: string | null;
}

const clip = (value: unknown, max: number): string => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

// --- Replicate: official collections, model lookup and search --------------

const REPLICATE_API = "https://api.replicate.com/v1";

/**
 * Replicate's own curated collections; the collection a model is listed in is
 * the provider's statement of what the model does. A slug Replicate no longer
 * has is reported, never replaced by a guess.
 */
const REPLICATE_COLLECTIONS: Record<string, string> = {
  "text-to-image": "image",
  "image-editing": "image_edit",
  "image-to-video": "animation",
  "lipsync": "talking_video",
  "language-models": "text",
  "speech-to-text": "transcription",
  "text-to-speech": "speech",
  "ai-music-generation": "music",
};

function replicateHeaders(): Record<string, string> {
  const token = process.env["REPLICATE_API_TOKEN"];
  if (!token) throw new CatalogError("credential_missing");
  return { Authorization: `Bearer ${token}` };
}

type Schema = Record<string, unknown>;

function resolveRef(schema: Schema, all: Record<string, Schema>): Schema {
  const direct = typeof schema["$ref"] === "string" ? [schema] : Array.isArray(schema["allOf"]) ? (schema["allOf"] as Schema[]) : [];
  let merged: Schema = { ...schema };
  for (const part of direct) {
    const ref = typeof part["$ref"] === "string" ? (part["$ref"] as string).split("/").pop() : null;
    if (ref && all[ref]) merged = { ...all[ref], ...merged };
  }
  return merged;
}

/** A bounded summary of the published input schema — names, types and limits only. */
function summarizeInputs(openapi: unknown): { fields: Record<string, InputField> | null; output: string | null } {
  const schemas = (openapi as { components?: { schemas?: Record<string, Schema> } } | null)?.components?.schemas;
  if (!schemas) return { fields: null, output: null };
  const input = schemas["Input"];
  const properties = (input?.["properties"] ?? null) as Record<string, Schema> | null;
  let fields: Record<string, InputField> | null = null;
  if (properties) {
    const required = Array.isArray(input?.["required"]) ? (input!["required"] as unknown[]) : [];
    fields = {};
    for (const [name, raw] of Object.entries(properties).slice(0, 60)) {
      if (!/^[A-Za-z0-9_]{1,60}$/.test(name)) continue;
      const prop = resolveRef(raw, schemas);
      const field: InputField = {};
      if (typeof prop["type"] === "string") field.type = prop["type"] as string;
      if (typeof prop["format"] === "string") field.format = prop["format"] as string;
      if (Array.isArray(prop["enum"])) {
        field.enum = (prop["enum"] as unknown[])
          .filter((v): v is string | number => typeof v === "string" || typeof v === "number")
          .slice(0, 24)
          .map((v) => (typeof v === "string" ? v.slice(0, 40) : v));
      }
      if (typeof prop["minimum"] === "number") field.min = prop["minimum"] as number;
      if (typeof prop["maximum"] === "number") field.max = prop["maximum"] as number;
      if (typeof prop["maxLength"] === "number") field.maxLength = prop["maxLength"] as number;
      if (typeof prop["maxItems"] === "number") field.maxItems = prop["maxItems"] as number;
      if (typeof prop["minItems"] === "number") field.minItems = prop["minItems"] as number;
      const items = prop["items"] as Schema | undefined;
      if (typeof items?.["format"] === "string") field.itemFormat = items["format"] as string;
      if (prop["default"] === null || ['string','number','boolean'].includes(typeof prop["default"])) field.default = prop["default"] as string | number | boolean | null;
      if (required.includes(name)) field.required = true;
      fields[name] = field;
    }
  }
  const out = schemas["Output"];
  let output: string | null = null;
  if (out) {
    const items = (out["items"] ?? null) as Schema | null;
    if (out["type"] === "string") output = out["format"] === "uri" ? "uri" : "text";
    else if (out["type"] === "array" && items?.["type"] === "string") output = items["format"] === "uri" ? "uri_list" : "text";
    else output = "other";
  }
  return { fields, output };
}

function replicateFound(raw: Record<string, unknown>, capability: string | null, source: string | null): Found | null {
  const owner = clip(raw["owner"], 90);
  const name = clip(raw["name"], 110);
  if (!owner || !name) return null;
  const latest = (raw["latest_version"] ?? null) as { id?: unknown; openapi_schema?: unknown } | null;
  const summary = summarizeInputs(latest?.openapi_schema);
  const version = typeof latest?.id === "string" ? latest.id : null;
  return {
    model_id: `${owner}/${name}`,
    name,
    description: clip(raw["description"], 600) || null,
    capabilities: capability ? [capability] : [],
    capability_source: source,
    input_fields: summary.fields,
    output_kind: summary.output,
    limits: version ? { version } : null,
  };
}

async function fetchReplicate(): Promise<{ found: Found[]; complete: boolean; note: string | null }> {
  const headers = replicateHeaders();
  const merged = new Map<string, Found>();
  const failed: string[] = [];
  for (const [slug, capability] of Object.entries(REPLICATE_COLLECTIONS)) {
    const res = await fetch(`${REPLICATE_API}/collections/${slug}`, { headers });
    if (res.status === 401 || res.status === 403) throw new CatalogError("credential_rejected", String(res.status));
    if (!res.ok) { failed.push(`${slug} [${res.status}]`); continue; }
    const body = (await res.json()) as { models?: Array<Record<string, unknown>> };
    for (const raw of body.models ?? []) {
      const item = replicateFound(raw, capability, `replicate_collection:${slug}`);
      if (!item) continue;
      const existing = merged.get(item.model_id);
      if (existing) existing.capabilities = [...new Set([...existing.capabilities, capability])];
      else merged.set(item.model_id, item);
    }
  }
  if (merged.size === 0) throw new CatalogError("provider_unavailable", failed.join(", "));
  return {
    found: [...merged.values()],
    complete: failed.length === 0,
    note: failed.length ? `Collections not returned: ${failed.join(", ")}` : null,
  };
}

/** One model's current metadata, used to load the input schema of a named ID. */
export async function fetchReplicateModel(model: string): Promise<Found | null> {
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}\/[A-Za-z0-9][A-Za-z0-9_.-]{0,100}$/.test(model)) throw new CatalogError("model_id_invalid");
  const res = await fetch(`${REPLICATE_API}/models/${model}`, { headers: replicateHeaders() });
  if (res.status === 404) return null;
  if (!res.ok) throw new CatalogError("provider_unavailable", String(res.status));
  return replicateFound((await res.json()) as Record<string, unknown>, null, null);
}

async function searchReplicate(query: string): Promise<Found[]> {
  // Replicate's documented model search: QUERY /v1/models with a plain-text body.
  const res = await fetch(`${REPLICATE_API}/models`, {
    method: "QUERY",
    headers: { ...replicateHeaders(), "Content-Type": "text/plain" },
    body: query,
  });
  if (!res.ok) throw new CatalogError("provider_unavailable", String(res.status));
  const body = (await res.json()) as { results?: Array<Record<string, unknown>> };
  return (body.results ?? []).slice(0, 50)
    .map((raw) => replicateFound(raw, null, null))
    .filter((item): item is Found => Boolean(item));
}

// --- Runware: name search only ---------------------------------------------

/**
 * Runware exposes a model search, not a complete list, and its results describe
 * picture checkpoints. Other Runware models are entered by ID.
 */
async function searchRunware(query: string): Promise<Found[]> {
  const { runwareTasks } = await import("@/lib/runware/runware.server");
  const rows = await runwareTasks([
    { taskType: "modelSearch", taskUUID: crypto.randomUUID(), search: query, limit: 50 },
  ]);
  const results = (rows[0]?.["results"] ?? []) as Array<Record<string, unknown>>;
  const found: Found[] = [];
  for (const raw of results) {
    const air = clip(raw["air"], 200);
    if (!air) continue;
    const category = clip(raw["category"], 40).toLowerCase();
    const type = clip(raw["type"], 40).toLowerCase();
    // Only a base checkpoint renders a picture by itself; add-ons are skipped.
    if (category && category !== "checkpoint") continue;
    found.push({
      model_id: air,
      name: clip(raw["name"], 200) || air,
      description: clip(raw["comment"], 600) || null,
      capabilities: category === "checkpoint" && (!type || type === "base") ? ["image"] : [],
      capability_source: category ? `runware_category:${category}` : null,
      limits: raw["architecture"] ? { architecture: clip(raw["architecture"], 60) } : null,
    });
  }
  return found;
}

// --- Lovable AI Gateway ----------------------------------------------------

const SURFACE_CAPABILITY: Record<string, string> = {
  "chat-completions": "text",
  responses: "text",
  messages: "text",
  interactions: "text",
  "image-generation": "image",
  "image-edit": "image_edit",
  speech: "speech",
  transcription: "transcription",
  music: "music",
  videos: "video",
};

async function fetchGateway(): Promise<{ found: Found[]; complete: boolean; note: string | null }> {
  const { listModels } = await import("@lovable.dev/ai-gateway");
  const list = await listModels();
  if (list.workspace_models !== "included") {
    // A public-only answer says nothing about what this workspace may call.
    throw new CatalogError("workspace_listing_unavailable", String(list.workspace_models ?? "not stated"));
  }
  const found: Found[] = list.data.map((model) => {
    const surfaces = model.supported_surfaces.map(String);
    return {
      model_id: clip(model.id, 200),
      name: clip(model.id.split("/").pop(), 200),
      description: null,
      capabilities: [...new Set(surfaces.map((s) => SURFACE_CAPABILITY[s]).filter((c): c is string => Boolean(c)))],
      capability_source: "gateway_surfaces",
      limits: { surfaces },
      provider_status: model.deprecated ? "deprecated" : "listed",
      provider_status_note: model.deprecated && model.replaced_by ? `Replaced by ${clip(model.replaced_by, 120)}` : null,
    };
  });
  for (const retired of list.retired_models ?? []) {
    found.push({
      model_id: clip(retired.id, 200),
      name: clip(retired.id.split("/").pop(), 200),
      description: null,
      capabilities: [],
      capability_source: "gateway_retired",
      provider_status: "retired",
      provider_status_note: retired.replaced_by ? `Requests are answered by ${clip(retired.replaced_by, 120)}` : "The gateway rejects this model",
    });
  }
  return { found: found.filter((f) => f.model_id.length > 1), complete: true, note: null };
}

// --- ElevenLabs ------------------------------------------------------------

async function fetchElevenLabs(): Promise<{ found: Found[]; complete: boolean; note: string | null }> {
  const key = process.env["ELEVENLABS_API_KEY"];
  if (!key) throw new CatalogError("credential_missing");
  const res = await fetch("https://api.elevenlabs.io/v1/models", { headers: { "xi-api-key": key } });
  if (res.status === 401 || res.status === 403) throw new CatalogError("credential_rejected", String(res.status));
  if (!res.ok) throw new CatalogError("provider_unavailable", String(res.status));
  const list = (await res.json()) as Array<Record<string, unknown>>;
  const found: Found[] = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const id = clip(raw["model_id"], 100);
    if (!id) continue;
    const rates = (raw["model_rates"] ?? null) as { character_cost_multiplier?: unknown } | null;
    const multiplier = typeof rates?.character_cost_multiplier === "number" ? rates.character_cost_multiplier : null;
    const limits: CatalogLimits = {};
    if (typeof raw["maximum_text_length_per_request"] === "number") limits.maxCharacters = raw["maximum_text_length_per_request"];
    if (Array.isArray(raw["languages"])) limits.languages = (raw["languages"] as unknown[]).length;
    if (multiplier !== null) limits.creditMultiplier = multiplier;
    found.push({
      model_id: id,
      name: clip(raw["name"], 200) || id,
      description: clip(raw["description"], 600) || null,
      capabilities: raw["can_do_text_to_speech"] === true ? ["speech"] : raw["can_do_voice_conversion"] === true ? ["voice_conversion"] : [],
      capability_source: "elevenlabs_model_flags",
      limits: Object.keys(limits).length ? limits : null,
    });
  }
  if (!found.length) throw new CatalogError("provider_unavailable", "empty list");
  return { found, complete: true, note: null };
}

// --- storing a snapshot ----------------------------------------------------

function rowOf(provider: CatalogProvider, item: Found, origin: "listing" | "search", now: string): Row {
  return {
    provider,
    model_id: item.model_id,
    name: item.name,
    description: item.description,
    capabilities: item.capabilities,
    capability_source: item.capability_source,
    // A listing that carries no schema must not erase details loaded earlier.
    ...(item.input_fields || provider !== "Replicate"
      ? { input_fields: item.input_fields ?? null, output_kind: item.output_kind ?? null, limits: item.limits ?? null }
      : {}),
    origin,
    provider_status: item.provider_status ?? "listed",
    provider_status_note: item.provider_status_note ?? null,
    last_seen_at: now,
    ...(item.input_fields ? { details_at: now } : {}),
  };
}

const LISTED: CatalogProvider[] = ["Replicate", "Lovable AI", "ElevenLabs"];

/**
 * Refreshes one provider's snapshot from its listing API. A failure keeps the
 * previous snapshot untouched and records the error; a model missing from a
 * complete listing is only marked "not in the last listing" — that alone is
 * not proof the provider discontinued it.
 */
export async function syncProvider(provider: CatalogProvider, actor: string | null): Promise<CatalogSyncState> {
  if (!LISTED.includes(provider)) throw new CatalogError("listing_not_supported");
  const db = await service();
  const started = new Date().toISOString();
  const { data: before } = await db.from(SYNC).select("baseline_at").eq("provider", provider).maybeSingle();
  try {
    const result = provider === "Replicate" ? await fetchReplicate()
      : provider === "Lovable AI" ? await fetchGateway()
      : await fetchElevenLabs();
    const rows = result.found.map((item) => rowOf(provider, item, "listing", started));
    // Rows of one request must share their columns, so the two shapes go separately.
    for (const group of [rows.filter((r) => "input_fields" in r), rows.filter((r) => !("input_fields" in r))]) {
      for (let i = 0; i < group.length; i += 100) {
        const { error } = await db.from(MODELS).upsert(group.slice(i, i + 100), { onConflict: "provider,model_id" });
        if (error) throw new CatalogError("storage_unavailable");
      }
    }
    if (result.complete) {
      await db.from(MODELS).update({ provider_status: "not_listed", provider_status_note: null })
        .eq("provider", provider).eq("origin", "listing").eq("provider_status", "listed").lt("last_seen_at", started);
    }
    const state = {
      provider, last_attempt_at: started, last_success_at: started,
      baseline_at: (before as { baseline_at?: string | null } | null)?.baseline_at ?? started,
      last_error: result.note ? result.note.slice(0, 500) : null, model_count: rows.length, updated_by: actor,
    };
    const { error } = await db.from(SYNC).upsert(state, { onConflict: "provider" });
    if (error) throw new CatalogError("storage_unavailable");
  } catch (err) {
    const message = err instanceof Error ? err.message : "unknown error";
    console.error(`Generator catalog refresh failed for ${provider}:`, err);
    await db.from(SYNC).upsert(
      { provider, last_attempt_at: started, last_error: message.slice(0, 500), updated_by: actor },
      { onConflict: "provider" },
    );
  }
  const { sync } = await readCatalog(db);
  return sync.find((s) => s.provider === provider)
    ?? { provider, lastAttemptAt: started, lastSuccessAt: null, baselineAt: null, lastError: "storage_unavailable", modelCount: 0 };
}

/** Provider-side name search; new finds are stored, known models are left as they are. */
export async function searchProvider(provider: CatalogProvider, query: string): Promise<number> {
  const text = query.trim().slice(0, 80);
  if (text.length < 2) throw new CatalogError("query_too_short");
  const found = provider === "Replicate" ? await searchReplicate(text)
    : provider === "Runware" ? await searchRunware(text)
    : null;
  if (!found) throw new CatalogError("search_not_supported");
  if (!found.length) return 0;
  const db = await service();
  const now = new Date().toISOString();
  const rows = found.map((item) => rowOf(provider, item, "search", now));
  for (const group of [rows.filter((r) => "input_fields" in r), rows.filter((r) => !("input_fields" in r))]) {
    if (!group.length) continue;
    const { error } = await db.from(MODELS).upsert(group, { onConflict: "provider,model_id", ignoreDuplicates: true });
    if (error) throw new CatalogError("storage_unavailable");
  }
  return found.length;
}

/**
 * Loads (or reloads) the published input schema of one Replicate model, so a
 * manually entered ID can be checked against the adapter the same way a
 * catalog model is. Capabilities the provider already stated are kept.
 */
export async function loadReplicateDetails(model: string): Promise<CatalogModel | null> {
  const fresh = await fetchReplicateModel(model);
  if (!fresh) return null;
  const db = await service();
  const now = new Date().toISOString();
  const existing = await readCatalogModel("Replicate", fresh.model_id);
  const details = {
    name: fresh.name, description: fresh.description, input_fields: fresh.input_fields ?? null,
    output_kind: fresh.output_kind ?? null, limits: fresh.limits ?? null, last_seen_at: now, details_at: now,
  };
  const { error } = existing
    ? await db.from(MODELS).update(details).eq("provider", "Replicate").eq("model_id", fresh.model_id)
    : await db.from(MODELS).insert(rowOf("Replicate", fresh, "search", now));
  if (error) throw new CatalogError("storage_unavailable");
  return readCatalogModel("Replicate", fresh.model_id);
}

// --- automatic refresh -----------------------------------------------------

export interface CatalogSchedule { enabled: boolean; intervalHours: number; secretSet: boolean }

export async function readCatalogSchedule(): Promise<CatalogSchedule> {
  const db = await service();
  const { data, error } = await db.from(CONFIG).select("enabled,interval_hours,secret").eq("id", true).maybeSingle();
  if (error) throw new CatalogError("storage_unavailable");
  const row = data as { enabled?: boolean; interval_hours?: number; secret?: string | null } | null;
  return { enabled: row?.enabled === true, intervalHours: Number(row?.interval_hours ?? 24), secretSet: Boolean(row?.secret) };
}

export async function saveCatalogSchedule(enabled: boolean, intervalHours: number, actor: string): Promise<CatalogSchedule> {
  const hours = Math.round(intervalHours);
  if (!Number.isFinite(hours) || hours < 6 || hours > 720) throw new CatalogError("interval_invalid");
  const db = await service();
  const before = await readCatalogSchedule();
  const { error } = await db.from(CONFIG)
    .update({ enabled, interval_hours: hours, updated_by: actor, updated_at: new Date().toISOString() }).eq("id", true);
  if (error) throw new CatalogError("storage_unavailable");
  await db.from("admin_audit_log").insert({
    actor_user_id: actor, action: "generator.catalog_schedule_changed", entity_type: "generator_catalog",
    entity_id: "schedule", previous_data: { enabled: before.enabled, intervalHours: before.intervalHours },
    new_data: { enabled, intervalHours: hours },
  });
  return readCatalogSchedule();
}

/** One scheduled pass: refreshes only the listings older than the interval. */
export async function runScheduledCatalogSync(): Promise<{ refreshed: string[]; skipped: string[] }> {
  const schedule = await readCatalogSchedule();
  const { sync } = await readCatalog();
  const refreshed: string[] = [];
  const skipped: string[] = [];
  for (const provider of CATALOG_PROVIDERS.filter((p) => LISTED.includes(p))) {
    const last = sync.find((s) => s.provider === provider)?.lastAttemptAt;
    if (last && Date.now() - Date.parse(last) < schedule.intervalHours * 3_600_000) { skipped.push(provider); continue; }
    await syncProvider(provider, null);
    refreshed.push(provider);
  }
  return { refreshed, skipped };
}
