// Server-only storage and health checks of the generator control centre.

import {
  GENERATOR_SETTINGS_KEY,
  generatorChanges,
  mergeGeneratorSettings,
  type GeneratorControlSettings,
} from "./settings";
import { holds, type GeneratorRights } from "./permissions";
import { type CheckKind } from "./registry";
import { generatorsWith } from "./custom";
import { readCustomGenerators } from "./custom.server";
import { runwareLookupResult, safeGeneratorDiagnostic } from "./diagnostics";
import { musicGenerator } from "@/lib/music/generators";

/**
 * Minimal database surface used here. The admin panel passes the client of the
 * signed-in administrator, so persistence never depends on a server-only key.
 */
export interface SettingsDb {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (
        column: string,
        value: string,
      ) => {
        maybeSingle: () => Promise<{ data: { value: unknown } | null; error: unknown }>;
      };
    };
    upsert: (
      values: Record<string, unknown>,
      options: { onConflict: string },
    ) => Promise<{ error: unknown }>;
  };
}

async function admin(): Promise<SettingsDb> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SettingsDb;
}

function messageOf(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) {
    return String((error as { message: unknown }).message);
  }
  return "unknown database error";
}

/**
 * The stored configuration is the single source of truth. Code defaults only
 * fill gaps for engines that were never configured.
 */
export async function readGeneratorSettings(db?: SettingsDb): Promise<GeneratorControlSettings> {
  const client = db ?? (await admin());
  const { data, error } = await client
    .from("app_settings")
    .select("value")
    .eq("key", GENERATOR_SETTINGS_KEY)
    .maybeSingle();
  if (error) throw new Error(`Could not read generator settings: ${messageOf(error)}`);
  // Added models are part of the same configuration: without them a selected
  // model would look "unknown" and be dropped, so an unreadable list fails.
  const custom = await readCustomGenerators(db);
  const { applyCardPhotoCapabilities } = await import('@/lib/greeting-card/photo-capabilities.server');
  return applyCardPhotoCapabilities(mergeGeneratorSettings(data?.value ?? null, custom), custom, data?.value ?? null);
}

/** Used by background routing, where no administrator session exists. */
export async function readGeneratorSettingsSafe(): Promise<GeneratorControlSettings> {
  try {
    return await readGeneratorSettings();
  } catch (err) {
    console.error("Generator settings could not be read; using defaults for this job.", err);
    return mergeGeneratorSettings(null);
  }
}

/** Saves and then re-reads, so the caller always receives what was stored. */
export async function writeGeneratorSettings(
  next: unknown,
  actorUserId: string,
  db?: SettingsDb,
): Promise<GeneratorControlSettings> {
  const client = db ?? (await admin());
  const custom = await readCustomGenerators(db);
  const { applyCardPhotoCapabilities } = await import('@/lib/greeting-card/photo-capabilities.server');
  const merged = await applyCardPhotoCapabilities(mergeGeneratorSettings(next, custom), custom, next);
  const { error } = await client
    .from("app_settings")
    .upsert(
      { key: GENERATOR_SETTINGS_KEY, value: merged, updated_by: actorUserId },
      { onConflict: "key" },
    );
  if (error) throw new Error(`Generator settings were not saved: ${messageOf(error)}`);
  return readGeneratorSettings(client);
}

// --- lightweight connection check -----------------------------------------

export type ConnectionState = "working" | "error" | "disabled" | "unknown";

export interface ConnectionResult {
  state: ConnectionState;
  code?: string;
  httpStatus?: number;
  /** Short, non-secret explanation. Never contains a key. */
  detail: string;
}

async function checkReplicate(model: string): Promise<ConnectionResult> {
  const token = process.env["REPLICATE_API_TOKEN"] || process.env["PVG_IMAGE_API_TOKEN"];
  if (!token) return { state: "error", code: "credential_missing", detail: "No Replicate credential configured." };
  const res = await fetch(`https://api.replicate.com/v1/models/${model}`, {
    headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000),
  });
  if (res.ok) return { state: "working", code: "metadata_available", detail: "Provider and model metadata reachable. Paid generation and account balance are not verified." };
  if (res.status === 401 || res.status === 403) {
    return { state: "error", code: res.status === 401 ? "credential_rejected" : "access_denied", httpStatus: res.status, detail: res.status === 401 ? "HTTP 401: Replicate rejected authentication." : "HTTP 403: Replicate denied metadata access; permissions or provider policy need checking." };
  }
  if (res.status === 404) return { state: "unknown", code: "metadata_not_found", httpStatus: 404, detail: "HTTP 404: model metadata not found. No music generation request was made." };
  return { state: "error", code: "provider_http_error", httpStatus: res.status, detail: `Metadata request responded HTTP ${res.status}: ${safeGeneratorDiagnostic(await res.text(), [token])}` };
}

async function checkElevenLabs(): Promise<ConnectionResult> {
  const key = process.env["ELEVENLABS_API_KEY"];
  if (!key) return { state: "error", detail: "No credential configured." };
  const res = await fetch("https://api.elevenlabs.io/v1/models", {
    headers: { "xi-api-key": key },
  });
  if (res.ok) return { state: "working", detail: "Voice studio reachable." };
  return { state: "error", detail: `Voice studio responded ${res.status}.` };
}

const GATEWAY = "https://ai.gateway.lovable.dev/v1";

function gatewayKey(): string | null {
  return process.env["LOVABLE_API_KEY"] || null;
}

/** Short, non-secret summary of a provider error body. */
async function providerDetail(res: Response): Promise<string> {
  const raw = await res.text().catch(() => "");
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const err = parsed["error"] as { message?: unknown } | undefined;
    const message = err?.message ?? parsed["message"] ?? parsed["title"];
    if (typeof message === "string" && message.trim()) {
      return `[${res.status}] ${message.slice(0, 200)}`;
    }
  } catch {
    // fall through to the raw text
  }
  return `[${res.status}] ${raw.slice(0, 200) || "no details returned"}`;
}

/**
 * Real chat request against the exact model the application uses, kept to a
 * single token so the check stays cheap.
 */
async function checkLovableChat(model: string): Promise<ConnectionResult> {
  const key = gatewayKey();
  if (!key) return { state: "error", detail: "No credential configured." };
  const res = await fetch(`${GATEWAY}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      messages: [{ role: "user", content: "ping" }],
      max_tokens: 1,
    }),
  });
  if (res.ok) return { state: "working", detail: "Model answered a real request." };
  return { state: "error", detail: await providerDetail(res) };
}

/** A one-second silent WAV, used to exercise the real listening endpoint. */
function silentWav(): ArrayBuffer {
  const samples = 8000;
  const dataBytes = samples * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
  };
  ascii(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  ascii(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16000, true);
  view.setUint32(28, 32000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, dataBytes, true);
  return buffer;
}

/** Sends a real, tiny sample through the same endpoint the product uses. */
async function checkLovableTranscribe(model: string): Promise<ConnectionResult> {
  const key = gatewayKey();
  if (!key) return { state: "error", detail: "No credential configured." };
  const form = new FormData();
  form.append("model", model);
  form.append("file", new Blob([silentWav()], { type: "audio/wav" }), "check.wav");
  const res = await fetch(`${GATEWAY}/audio/transcriptions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}` },
    body: form,
  });
  if (res.ok) return { state: "working", detail: "Listening model accepted a real sample." };
  return { state: "error", detail: await providerDetail(res) };
}

async function checkDeepl(): Promise<ConnectionResult> {
  const key = process.env["DEEPL_API_KEY"];
  if (!key) return { state: "error", detail: "No credential configured." };
  const free = key.endsWith(":fx");
  const res = await fetch(
    free ? "https://api-free.deepl.com/v2/usage" : "https://api.deepl.com/v2/usage",
    { headers: { Authorization: `DeepL-Auth-Key ${key}` } },
  );
  if (res.ok) return { state: "working", detail: "Translation service reachable." };
  return { state: "error", detail: `Translation service responded ${res.status}.` };
}

/**
 * Runware is checked against its own API with a non-generative model lookup,
 * so the credential and the exact model are verified without paying for a
 * render.
 */
async function checkRunware(air: string): Promise<ConnectionResult> {
  if (!process.env["RUNWARE_API_KEY"]) {
    return { state: "error", detail: "No credential configured." };
  }
  const { checkRunwareModel } = await import("@/lib/runware/runware.server");
  const result = await checkRunwareModel(air);
  return { state: result.ok ? "working" : "error", detail: result.detail };
}

async function runCheck(kind: CheckKind, model: string): Promise<ConnectionResult> {
  switch (kind) {
    case "replicate":
      return checkReplicate(model);
    case "runware":
      return checkRunware(model);
    case "elevenlabs":
      return checkElevenLabs();
    case "lovable_ai":
    case "lovable_chat":
      return checkLovableChat(model);
    case "lovable_transcribe":
      return checkLovableTranscribe(model);
    case "deepl":
      return checkDeepl();
    default:
      return { state: "unknown", detail: "No lightweight check available." };
  }
}

/** Verifies one engine without running a paid customer generation. */
export async function checkGeneratorConnection(
  key: string,
  db?: SettingsDb,
): Promise<ConnectionResult> {
  let settings: GeneratorControlSettings;
  let generator: ReturnType<typeof generatorsWith>[number] | undefined;
  try {
    settings = await readGeneratorSettings(db);
    generator = generatorsWith(await readCustomGenerators(db)).find((g) => g.key === key);
  }
  catch (err) { return { state: "error", code: "settings_unavailable", detail: safeGeneratorDiagnostic(err) }; }
  if (!generator) return { state: "error", detail: "Unknown generator." };
  if (generator.custom && generator.check === "none") {
    return { state: "unknown", code: "adapter_missing", detail: "No adapter can run this model yet, so there is nothing to check." };
  }
  // An added model may be looked up before it is switched on: that is how a
  // replacement is confirmed first. Built-in engines keep their behaviour.
  if (!generator.custom && settings.generators[key]?.enabled === false) {
    return { state: "disabled", detail: "Switched off for new jobs." };
  }
  try {
    if (musicGenerator(key) && generator.check === "runware") {
      const credential = process.env["RUNWARE_API_KEY"];
      if (!credential) return { state: "error", code: "credential_missing", detail: "No Runware credential configured." };
      const { runwareTasks } = await import("@/lib/runware/runware.server");
      const rows = await runwareTasks([{ taskType: "modelSearch", taskUUID: crypto.randomUUID(), search: generator.model, limit: 5 }]);
      return runwareLookupResult(generator.model, rows);
    }
    return await runCheck(generator.check, generator.model);
  } catch (err) {
    const providerCode = err && typeof err === "object" && "code" in err ? String(err.code) : "";
    const code = providerCode === "invalid_token" ? "provider_auth_or_access_rejected"
      : providerCode === "insufficient_credit" ? "provider_billing_restriction"
      : providerCode === "rate_limited" ? "metadata_check_rate_limited" : "check_request_failed";
    return {
      state: "error",
      code,
      detail: `${generator.check === "runware" ? "Model metadata check: " : ""}${safeGeneratorDiagnostic(err, [process.env["REPLICATE_API_TOKEN"] ?? "", process.env["RUNWARE_API_KEY"] ?? ""])}`,
    };
  }
}


// --- the one checked save of the generator configuration --------------------

/**
 * Stores a configuration on behalf of one staff member: archive and removal
 * flags are kept as stored, every change must be covered by a permission the
 * caller holds, and each change is written to the audit log. Every page that
 * changes generator routing saves through here, so the rules cannot differ.
 */
export async function saveGeneratorSettingsAs(
  input: unknown,
  actorUserId: string,
  rights: GeneratorRights,
): Promise<GeneratorControlSettings> {
  const { invalidateGeneratorSettings } = await import("./runtime.server");
  // Read and written with the server's own access: the browser session can
  // no longer write this record, so the checks below cannot be bypassed.
  const before = await readGeneratorSettings();
  const custom = await readCustomGenerators();
  const { applyCardPhotoCapabilities } = await import('@/lib/greeting-card/photo-capabilities.server');
  const wanted = await applyCardPhotoCapabilities(mergeGeneratorSettings(input, custom),custom,input);
  // Archive and removal have their own confirmed actions; an ordinary save
  // can neither set nor clear them.
  for (const [key, entry] of Object.entries(wanted.generators)) {
    const kept = before.generators[key];
    entry.archived = kept?.archived === true;
    entry.removed = kept?.removed === true;
    if (kept?.removedNote) entry.removedNote = kept.removedNote; else delete entry.removedNote;
  }
  for (const fn of Object.values(wanted.functions)) {
    for (const key of [fn.primary, fn.backup, ...fn.additional]) {
      if (key && (wanted.generators[key]?.archived || wanted.generators[key]?.removed)) {
        throw new Error("An archived or removed model cannot be assigned. Restore it from the archive first.");
      }
    }
  }
  const promptChanged = generatorChanges(before, wanted).some(c => c.action === "card_prompt");
  if (promptChanged) {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const full = await supabaseAdmin.rpc("is_full_admin", { _user_id: actorUserId });
    if (full.error || full.data !== true) throw new Error("forbidden");
  }
  const needed = [...new Set(generatorChanges(before, wanted).map((c) => c.permission))];
  if (needed.length) {
    const missing = needed.filter((permission) => !holds(rights, permission));
    if (missing.length) {
      throw new Error(`Missing generator permission: ${missing.join(", ")}. A Super Admin can grant it.`);
    }
  }
  const saved = await writeGeneratorSettings(wanted, actorUserId);
  invalidateGeneratorSettings();
  const changes = generatorChanges(before, saved);
  if (changes.length) {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { error } = await supabaseAdmin.from("admin_audit_log").insert(
        changes.map((c) => ({
          actor_user_id: actorUserId,
          action: `generator.pool_${c.action}`,
          entity_type: c.action === "enable" || c.action === "disable" || c.action === "capacity" || c.action === "song_languages" || c.action === "card_photos" || c.action === "live_photos" ? "generator_model" : c.action === "provider_limit" ? "generator_provider" : "generator_function",
          entity_id: c.target,
          previous_data: (c.previous ?? null) as never,
          new_data: (c.next ?? null) as never,
        })),
      );
      if (error) console.error("Generator audit entries were not written:", error);
    } catch (err) {
      console.error("Generator audit entries were not written:", err);
    }
  }
  return saved;
}
