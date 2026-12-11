// Website design files that are not library decorations: theme backgrounds and
// the results of the administrative AI generator. A generator result is only a
// candidate ("pending") until an administrator saves or discards it; nothing
// here publishes anything, and no stored file is ever deleted.
import { audit, service } from "./access.server";
import { inspectImage, readStoredFile, signFiles, storageStates, storeSystemFile } from "./files.server";
import { addDecoration } from "./library.server";
import { requestSupport, type ModelCapabilities, type RequestedFormat } from "./capabilities";
import {
  BACKGROUND_MAX_BYTES, GENERATION_ASPECTS, GENERATION_PROMPT_MAX, GENERATION_TYPES, SITE_DESIGN_FUNCTION,
  type DesignAsset, type GenerationAspect, type GenerationType,
} from "./model";

type Row = {
  id: string; kind: string; status: string; name: string; bucket: string; path: string; mime_type: string;
  width: number | null; height: number | null; byte_size: number | null; has_alpha: boolean | null; origin: string;
  generation: unknown; provider_cost_usd: number | string | null; created_at: string;
};
const COLUMNS = "id, kind, status, name, bucket, path, mime_type, width, height, byte_size, has_alpha, origin, generation, provider_cost_usd, created_at";

export async function listAssets(kind: "background" | "generated"): Promise<DesignAsset[]> {
  const db = await service();
  const { data, error } = await db.from("site_design_assets").select(COLUMNS).eq("kind", kind)
    .eq("status", kind === "background" ? "ready" : "pending").order("created_at", { ascending: false }).limit(60);
  if (error) throw new Error("unavailable");
  const rows = (data ?? []) as Row[];
  const [urls, states] = await Promise.all([signFiles(rows, 60 * 60 * 6), storageStates(rows)]);
  return rows.map((r, i) => {
    const g = r.generation && typeof r.generation === "object" ? (r.generation as Record<string, unknown>) : null;
    const cost = r.provider_cost_usd === null ? null : Number(r.provider_cost_usd);
    return {
      id: r.id, kind: r.kind === "background" ? "background" : "generated",
      status: (["pending", "ready", "saved", "discarded"] as const).find((s) => s === r.status) ?? "ready",
      name: r.name, mimeType: r.mime_type, width: r.width, height: r.height, bytes: r.byte_size, hasAlpha: r.has_alpha,
      origin: r.origin === "ai" ? "ai" : "upload", url: urls[i] ?? null, storage: states[i] ?? { primary: "unknown", backup: "none" },
      generation: g ? {
        type: String(g["type"] ?? ""), prompt: String(g["prompt"] ?? ""), generator: String(g["generator"] ?? ""),
        aspect: String(g["aspect"] ?? ""), setId: typeof g["setId"] === "string" ? g["setId"] : null,
        format: typeof g["format"] === "string" ? g["format"] : null,
        resolution: typeof g["resolution"] === "string" ? g["resolution"] : null,
      } : null,
      costUsd: cost !== null && Number.isFinite(cost) ? cost : null,
      createdAt: r.created_at,
    };
  });
}

async function insertAsset(input: {
  actor: string; kind: "background" | "generated"; status: "ready" | "pending"; name: string; bytes: Uint8Array;
  origin: "upload" | "ai"; folder: "backgrounds" | "generated"; generation?: Record<string, unknown>; costUsd?: number | null;
}): Promise<string> {
  if (input.bytes.byteLength > BACKGROUND_MAX_BYTES) throw new Error("too_large");
  const info = inspectImage(input.bytes);
  if (!info) throw new Error("bad_image");
  const id = crypto.randomUUID();
  const key = `system/site-design/${input.folder}/${id}.${info.type === "jpeg" ? "jpg" : info.type}`;
  await storeSystemFile(key, input.bytes, info.mime);
  const db = await service();
  const { error } = await db.from("site_design_assets").insert({
    id, kind: input.kind, status: input.status, name: input.name.trim().slice(0, 120), bucket: "r2", path: key, mime_type: info.mime,
    width: info.width, height: info.height, byte_size: input.bytes.byteLength, has_alpha: info.hasAlpha, origin: input.origin,
    generation: input.generation ?? null, provider_cost_usd: input.costUsd ?? null, created_by: input.actor,
  });
  if (error) throw new Error("unavailable");
  return id;
}

export async function uploadBackground(actor: string, name: string, bytes: Uint8Array): Promise<string> {
  const id = await insertAsset({ actor, kind: "background", status: "ready", name, bytes, origin: "upload", folder: "backgrounds" });
  await audit(actor, "background.uploaded", "site_design_asset", id, null, { name: name.trim().slice(0, 120), bytes: bytes.byteLength });
  return id;
}

async function assetRow(id: string, kind: "background" | "generated", status: "ready" | "pending"): Promise<Row> {
  const db = await service();
  const { data, error } = await db.from("site_design_assets").select(COLUMNS).eq("id", id).eq("kind", kind).eq("status", status).maybeSingle();
  if (error) throw new Error("unavailable");
  if (!data) throw new Error("not_found");
  return data as Row;
}

/** Changes a status only from the one the caller saw, so a result is never saved twice. */
async function settle(id: string, from: "ready" | "pending", to: "saved" | "discarded"): Promise<void> {
  const db = await service();
  const { data, error } = await db.from("site_design_assets").update({ status: to }).eq("id", id).eq("status", from).select("id");
  if (error) throw new Error("unavailable");
  if (!data?.length) throw new Error("conflict");
}

/** Takes a background out of the list. Its file stays, so a published theme that uses it is unchanged. */
export async function removeBackground(actor: string, id: string): Promise<void> {
  const row = await assetRow(id, "background", "ready");
  await settle(id, "ready", "discarded");
  await audit(actor, "background.removed", "site_design_asset", id, { name: row.name, path: row.path }, { removed_from_list: true, file_kept: true });
}

/** The stored picture of one generator result, for the editor. */
export async function generatedBytes(id: string): Promise<{ bytes: Uint8Array; mime: string; name: string }> {
  const row = await assetRow(id, "generated", "pending");
  const bytes = await readStoredFile(row.bucket, row.path).catch(() => null);
  if (!bytes) throw new Error("assets_missing");
  return { bytes, mime: row.mime_type, name: row.name };
}

/** Explicit save of a generator result into the shared library. `edited` = the picture after the editor, when it was opened there. */
export async function saveGeneratedToLibrary(actor: string, id: string, input: { name: string; category: string; tags: string[]; edited: Uint8Array | null }): Promise<string> {
  const row = await assetRow(id, "generated", "pending");
  const bytes = input.edited ?? await readStoredFile(row.bucket, row.path).catch(() => null);
  if (!bytes) throw new Error("assets_missing");
  const decoration = await addDecoration({ actor, name: input.name || row.name, category: input.category, tags: input.tags, bytes, origin: "ai" });
  await settle(id, "pending", "saved");
  return decoration;
}

/** Explicit save of a generator result as a theme background. It is only added to the list of backgrounds. */
export async function saveGeneratedAsBackground(actor: string, id: string, name: string): Promise<string> {
  const row = await assetRow(id, "generated", "pending");
  const bytes = await readStoredFile(row.bucket, row.path).catch(() => null);
  if (!bytes) throw new Error("assets_missing");
  const background = await insertAsset({
    actor, kind: "background", status: "ready", name: name || row.name, bytes, origin: "ai", folder: "backgrounds",
    generation: (row.generation ?? undefined) as Record<string, unknown> | undefined,
  });
  await settle(id, "pending", "saved");
  await audit(actor, "background.added_from_generator", "site_design_asset", background, { generated: id }, { name: name || row.name });
  return background;
}

export async function discardGenerated(actor: string, id: string): Promise<void> {
  await assetRow(id, "generated", "pending");
  await settle(id, "pending", "discarded");
  await audit(actor, "generation.discarded", "site_design_asset", id, null, { discarded: true, file_kept: true });
}

// ---- The administrative generator -------------------------------------------
// The engine is never chosen here. The saved routing of the function
// "site_design.image" in Generators decides which model runs; it is separate
// from every product's routing, and nothing runs while it is not selected.

const TYPE_RULES: Record<GenerationType, string> = {
  background: "Decorative website background, soft and calm, low contrast, even composition without a central subject, edge to edge.",
  decoration: "One single decorative element, centered, the whole object visible with free space around it.",
  frame: "One decorative frame with an empty middle, centered, the whole frame visible.",
  ornament: "One holiday ornament, centered, the whole object visible with free space around it.",
  flowers: "One floral decorative element, centered, the whole object visible with free space around it.",
  snowflakes: "One decorative snowflake element, centered, the whole object visible with free space around it.",
  border: "One horizontal decorative border strip, centered, the whole strip visible.",
};
const NO_TEXT = "No text, no letters, no numbers, no watermark, no signature, no logo.";
const ISOLATED = "Isolated on a plain, perfectly uniform pure white background, no shadow, no floor, no scene, no extra objects.";

function fullPrompt(input: GenerationInput): string {
  const set = input.setTotal > 1 ? ` Part ${input.setIndex} of a matching set of ${input.setTotal} decorations in one consistent style and palette.` : "";
  return `${input.prompt.trim().slice(0, GENERATION_PROMPT_MAX)}\n\n${TYPE_RULES[input.type]}${input.type === "background" ? "" : ` ${ISOLATED}`}${set} ${NO_TEXT}`;
}

export interface GenerationInput {
  type: GenerationType; prompt: string; aspect: GenerationAspect; setId: string | null; setIndex: number; setTotal: number; attemptId: string;
  /** "native" = ask for no format; the model returns its own. */
  format: RequestedFormat;
  /** One of the resolution options the model's provider publishes, or null for the model's default. */
  resolution: string | null;
  /** The administrator accepted that parts of this request are not confirmed for the model. */
  confirmUnverified: boolean;
}

function firstUrl(output: unknown): string | null {
  if (typeof output === "string") return output;
  if (Array.isArray(output)) return (output.find((v) => typeof v === "string") as string | undefined) ?? null;
  if (output && typeof output === "object") {
    for (const key of ["url", "image", "output"]) {
      const value = (output as Record<string, unknown>)[key];
      if (typeof value === "string") return value;
    }
  }
  return null;
}

/** Sends exactly what the model is known (or was knowingly allowed) to accept — nothing is guessed here. */
async function render(provider: string, model: string, cap: ModelCapabilities, input: GenerationInput): Promise<{ url: string; costUsd: number | null }> {
  if (provider === "Runware") {
    const size = cap.sizes[input.aspect];
    if (!size) throw new Error("unsupported_request");
    const { runwareTasks } = await import("@/lib/runware/runware.server");
    const rows = await runwareTasks([{
      taskType: "imageInference", taskUUID: crypto.randomUUID(), model, positivePrompt: fullPrompt(input),
      width: size.width, height: size.height, numberResults: 1, outputType: "URL",
      // Runware's own default is JPG; "native" keeps it.
      outputFormat: input.format === "native" ? "JPG" : cap.formatValues[input.format] ?? "JPG", includeCost: true,
    }]);
    const url = typeof rows[0]?.["imageURL"] === "string" ? (rows[0]["imageURL"] as string) : null;
    if (!url) throw new Error("The engine returned no picture.");
    const cost = Number(rows[0]?.["cost"]);
    return { url, costUsd: Number.isFinite(cost) && cost > 0 ? cost : null };
  }
  const { runReplicate } = await import("@/lib/replicate/run.server");
  const request: Record<string, unknown> = { prompt: fullPrompt(input) };
  // An option is sent only when the model publishes it, or when nothing is published and the administrator accepted that.
  if (cap.aspects[input.aspect] !== "unsupported") request["aspect_ratio"] = input.aspect;
  if (input.format !== "native") request["output_format"] = cap.formatValues[input.format] ?? input.format;
  if (input.resolution !== null) request["resolution"] = input.resolution;
  const url = firstUrl(await runReplicate(model, request));
  if (!url) throw new Error("The engine returned no picture.");
  // Replicate does not state the price of one run in its answer.
  return { url, costUsd: null };
}

/**
 * Creates ONE picture for the studio through the engine selected for website
 * design. A reserve follows only when the first engine certainly did not take
 * the work. Customer credits are never involved; the provider's own charge is
 * recorded with the result when the provider states it.
 */
export async function generateDesignImage(actor: string, input: GenerationInput): Promise<string> {
  if (!GENERATION_TYPES.includes(input.type) || !GENERATION_ASPECTS.includes(input.aspect) || !input.prompt.trim()) throw new Error("bad_request");
  const runtime = await import("@/lib/admin/generators/runtime.server");
  const { findFunction } = await import("@/lib/admin/generators/registry");
  const { attemptJobKey, mayFailover } = await import("@/lib/admin/generators/failover");
  const added = await runtime.customGeneratorsFor(SITE_DESIGN_FUNCTION);
  const builtIn = findFunction(SITE_DESIGN_FUNCTION)?.candidates ?? [];
  const order = await runtime.generatorOrder(SITE_DESIGN_FUNCTION, [...builtIn.map((c) => c.key), ...added.map((r) => r.key)]).catch(() => [] as string[]);
  if (!order.length) throw new Error("no_generator");

  // Before any provider is contacted: the model that would take this request
  // must accept its shape, format and resolution. A request the model does not
  // accept is never sent; an unconfirmed one needs the administrator's explicit yes.
  const engines = order.map((key) => added.find((r) => r.key === key) ?? builtIn.find((c) => c.key === key)).filter((e): e is NonNullable<typeof e> => Boolean(e));
  const { capabilitiesFor } = await import("./generator-config.server");
  const capabilities = await capabilitiesFor(engines.map((e) => ({ key: e.key, provider: e.provider, model: e.model })));
  const fits = (key: string): "yes" | "unsupported_request" | "unverified_request" => {
    const cap = capabilities[key];
    const state = cap ? requestSupport(cap, input).state : "unsupported";
    return state === "supported" || (state === "unverified" && input.confirmUnverified) ? "yes" : state === "unverified" ? "unverified_request" : "unsupported_request";
  };
  const first = engines[0] ? fits(engines[0].key) : "unsupported_request";
  if (first !== "yes") {
    await audit(actor, "generation.refused", "site_design_asset", null, null, { type: input.type, generator: engines[0]?.key ?? null, reason: first, aspect: input.aspect, format: input.format, resolution: input.resolution });
    throw new Error(first);
  }

  const jobKey = attemptJobKey(SITE_DESIGN_FUNCTION, input.attemptId);
  let result: { url: string; costUsd: number | null; key: string; label: string } | null = null;
  let failure: unknown = null;
  for (const engine of engines) {
    const key = engine.key;
    const cap = capabilities[key];
    // A reserve that does not accept this request is passed over, never tried.
    if (!cap || fits(key) !== "yes") continue;
    try {
      const out = await runtime.withGeneratorSlot(key, () => render(engine.provider, engine.model, cap, input), { functionId: SITE_DESIGN_FUNCTION, jobKey });
      result = { ...out, key, label: `${engine.provider} · ${engine.model}` };
      break;
    } catch (err) {
      failure = err;
      if (!mayFailover(err)) break;
    }
  }
  if (!result) {
    const busy = failure instanceof runtime.GeneratorBusyError;
    await audit(actor, "generation.failed", "site_design_asset", null, null, { type: input.type, reason: busy ? "generator_busy" : "generation_failed" });
    console.error("Website design generation failed:", failure);
    throw new Error(busy ? "generator_busy" : "generation_failed");
  }

  let bytes: Uint8Array;
  try {
    const res = await fetch(result.url);
    if (!res.ok) throw new Error(String(res.status));
    bytes = new Uint8Array(await res.arrayBuffer());
  } catch {
    await audit(actor, "generation.failed", "site_design_asset", null, null, { type: input.type, generator: result.key, reason: "download_failed", costUsd: result.costUsd });
    throw new Error("generation_failed");
  }
  const id = await insertAsset({
    actor, kind: "generated", status: "pending", name: input.prompt.trim().slice(0, 80), bytes, origin: "ai", folder: "generated", costUsd: result.costUsd,
    generation: { type: input.type, prompt: input.prompt.trim().slice(0, GENERATION_PROMPT_MAX), generator: result.label, generatorKey: result.key, aspect: input.aspect, setId: input.setId, format: input.format === "native" ? null : input.format, resolution: input.resolution },
  });
  await audit(actor, "generation.created", "site_design_asset", id, null, { type: input.type, generator: result.key, costUsd: result.costUsd, setId: input.setId });
  return id;
}
