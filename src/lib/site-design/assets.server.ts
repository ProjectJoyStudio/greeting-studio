// Website design files that are not library decorations: theme backgrounds and
// the results of the administrative AI generator. A generator result is only a
// candidate ("pending") until an administrator saves or discards it; nothing
// here publishes anything, and no stored file is ever deleted.
import { audit, service } from "./access.server";
import { inspectImage, pngAlphaContent, readStoredFile, signFiles, storageStates, storeSystemFile } from "./files.server";
import { addDecoration } from "./library.server";
import type { ModelCapabilities } from "./capabilities";
import { BACKGROUND_MAX_BYTES, GENERATION_PROMPT_MAX, SITE_DESIGN_FUNCTION, type DesignAsset } from "./model";
import { planGeneration, taskRequirements, validateResult, type EnginePlan, type GenerationTask, type TaskInput, type TaskRequirements } from "./routing";

type Row = {
  id: string; kind: string; status: string; name: string; bucket: string; path: string; mime_type: string;
  width: number | null; height: number | null; byte_size: number | null; has_alpha: boolean | null; origin: string;
  generation: unknown; provider_cost_usd: number | string | null; created_at: string; removal_state: string | null;
};
const COLUMNS = "id, kind, status, name, bucket, path, mime_type, width, height, byte_size, has_alpha, origin, generation, provider_cost_usd, created_at, removal_state";

/** The request a generator result was made for, as far as it was recorded. */
function generationOf(value: unknown): NonNullable<DesignAsset["generation"]> | null {
  const g = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  if (!g) return null;
  const transparency = g["transparency"];
  return {
    type: String(g["type"] ?? ""), prompt: String(g["prompt"] ?? ""), generator: String(g["generator"] ?? ""),
    aspect: String(g["aspect"] ?? ""), setId: typeof g["setId"] === "string" ? g["setId"] : null,
    format: typeof g["format"] === "string" ? g["format"] : null,
    resolution: typeof g["resolution"] === "string" ? g["resolution"] : null,
    task: typeof g["task"] === "string" ? g["task"] : null,
    transparency: transparency === "none" || transparency === "native" || transparency === "local" ? transparency : null,
    problems: Array.isArray(g["problems"]) ? g["problems"].map(String) : [],
  };
}

export async function listAssets(kind: "background" | "generated"): Promise<DesignAsset[]> {
  const db = await service();
  const { data, error } = await db.from("site_design_assets").select(COLUMNS).eq("kind", kind)
    .eq("status", kind === "background" ? "ready" : "pending").order("created_at", { ascending: false }).limit(60);
  if (error) throw new Error("unavailable");
  const rows = (data ?? []) as Row[];
  const [urls, states] = await Promise.all([signFiles(rows, 60 * 60 * 6), storageStates(rows)]);
  return rows.map((r, i) => {
    const cost = r.provider_cost_usd === null ? null : Number(r.provider_cost_usd);
    return {
      id: r.id, kind: r.kind === "background" ? "background" : "generated",
      status: (["pending", "ready", "saved", "discarded"] as const).find((s) => s === r.status) ?? "ready",
      name: r.name, mimeType: r.mime_type, width: r.width, height: r.height, bytes: r.byte_size, hasAlpha: r.has_alpha,
      origin: r.origin === "ai" ? "ai" : "upload", url: urls[i] ?? null, storage: states[i] ?? { primary: "unknown", backup: "none" },
      removal: r.removal_state === "deleting" || r.removal_state === "partial" ? r.removal_state : null,
      generation: generationOf(r.generation),
      costUsd: cost !== null && Number.isFinite(cost) ? cost : null,
      createdAt: r.created_at,
    };
  });
}

async function insertAsset(input: {
  actor: string; kind: "background" | "generated"; status: "ready" | "pending"; name: string; bytes: Uint8Array;
  origin: "upload" | "ai"; folder: "backgrounds" | "generated"; generation?: Record<string, unknown>; costUsd?: number | null;
  /** The provider's own file may be larger than an upload; its cost record must not be lost to a size limit. */
  maxBytes?: number;
}): Promise<string> {
  if (input.bytes.byteLength > (input.maxBytes ?? BACKGROUND_MAX_BYTES)) throw new Error("too_large");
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
  // Origin record for AI content marking: made by the generator, or uploaded (origin unknown).
  {
    const marking = await import("@/lib/content-marking/library.server");
    const { contentKeys } = await import("@/lib/content-marking/products.server");
    const generator = input.generation?.["generatorKey"];
    await marking.noteLibraryItem(contentKeys.siteAsset(id), {
      how: input.origin === "ai" ? "ai" : "upload", operationKey: `site_design:asset:${id}`, media: "image", actor: input.actor,
      ...(typeof generator === "string" ? { generator } : {}),
    });
  }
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
  // A background under permanent removal is finished there, not here.
  if (row.removal_state !== null) throw new Error("conflict");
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

/**
 * A result whose returned file misses a mandatory technical requirement is
 * not saved as it is; and a decoration that was asked to be transparent is
 * saved only when the picture being saved really has see-through pixels.
 */
async function assertSavable(row: Row, bytes: Uint8Array, edited: boolean, as: "decoration" | "background"): Promise<void> {
  const g = generationOf(row.generation);
  if (!g) return;
  if (g.problems.length && !edited) throw new Error("result_mismatch");
  if (as !== "decoration" || !g.transparency || g.transparency === "none") return;
  if (!inspectImage(bytes)?.hasAlpha) throw new Error("transparency_missing");
  // An alpha channel alone proves nothing: a picture saved from the editor always has one.
  if ((await pngAlphaContent(bytes)) === "opaque") throw new Error("transparency_missing");
}

/** Explicit save of a generator result into the shared library. `edited` = the picture after the editor, when it was opened there. */
export async function saveGeneratedToLibrary(actor: string, id: string, input: { name: string; category: string; tags: string[]; edited: Uint8Array | null }): Promise<string> {
  const row = await assetRow(id, "generated", "pending");
  const bytes = input.edited ?? await readStoredFile(row.bucket, row.path).catch(() => null);
  if (!bytes) throw new Error("assets_missing");
  await assertSavable(row, bytes, input.edited !== null, "decoration");
  const decoration = await addDecoration({ actor, name: input.name || row.name, category: input.category, tags: input.tags, bytes, origin: "ai" });
  await settle(id, "pending", "saved");
  return decoration;
}

/** Explicit save of a generator result as a theme background. It is only added to the list of backgrounds. */
export async function saveGeneratedAsBackground(actor: string, id: string, name: string): Promise<string> {
  const row = await assetRow(id, "generated", "pending");
  const bytes = await readStoredFile(row.bucket, row.path).catch(() => null);
  if (!bytes) throw new Error("assets_missing");
  await assertSavable(row, bytes, false, "background");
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
// The administrator names the task; routing.ts turns it into requirements and
// picks, among the registered image models of website design, only models that
// are CONFIRMED to accept them. The proposal is shown first; this function runs
// only after an explicit approval and recomputes the same proposal — when it
// differs from what was approved, nothing is sent. The central generator
// settings are read, never changed, and no customer credits are involved.

const TASK_RULES: Record<GenerationTask, string> = {
  background: "Decorative website background, soft and calm, low contrast, even composition without a central subject, edge to edge.",
  element: "One single decorative element, centered, the whole object visible with free space around it.",
  frame: "One decorative frame or border with an empty middle, centered, the whole frame visible.",
  set: "One single decorative element, centered, the whole object visible with free space around it.",
};
const NO_TEXT = "No text, no letters, no numbers, no watermark, no signature, no logo.";
const ON_WHITE = "Isolated on a plain, perfectly uniform pure white background, no shadow, no floor, no scene, no extra objects.";
const ON_TRANSPARENT = "Isolated on a fully transparent background (alpha channel), no shadow, no floor, no scene, no extra objects.";

function fullPrompt(input: GenerationInput, req: TaskRequirements): string {
  const set = input.setTotal > 1 ? ` Part ${input.setIndex} of a matching set of ${input.setTotal} decorations in one consistent style and palette.` : "";
  const isolation = req.imageType === "full_frame" ? "" : ` ${req.transparency === "native" ? ON_TRANSPARENT : ON_WHITE}`;
  return `${input.prompt.trim().slice(0, GENERATION_PROMPT_MAX)}\n\n${TASK_RULES[req.task]}${isolation}${set} ${NO_TEXT}`;
}

export interface GenerationInput {
  prompt: string;
  task: TaskInput;
  /** auto = the routing picks; manual = the administrator named one model (needs the central generator permission). */
  mode: "auto" | "manual";
  manualKey: string | null;
  /** The proposal the administrator approved. A different proposal now means nothing is sent. */
  approvedPrimary: string;
  approvedFallbacks: string[];
  /** The administrator accepted the model's default output size instead of the asked one. */
  acceptAlternative: boolean;
  /** Manual choice only: the administrator accepted parts that are not confirmed for the model. */
  confirmUnverified: boolean;
  setId: string | null; setIndex: number; setTotal: number; attemptId: string;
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

/** Sends exactly the planned, model-valid parameters — nothing is guessed here. */
async function render(provider: string, model: string, cap: ModelCapabilities, plan: EnginePlan, prompt: string): Promise<{ url: string; costUsd: number | null }> {
  if (provider === "Runware") {
    const size = cap.sizes[plan.aspect];
    if (!size) throw new Error("unsupported_request");
    const { runwareTasks } = await import("@/lib/runware/runware.server");
    const rows = await runwareTasks([{
      taskType: "imageInference", taskUUID: crypto.randomUUID(), model, positivePrompt: prompt,
      width: size.width, height: size.height, numberResults: 1, outputType: "URL",
      // Runware's own default is JPG; "native" keeps it.
      outputFormat: plan.format === "native" ? "JPG" : cap.formatValues[plan.format] ?? "JPG", includeCost: true,
    }]);
    const url = typeof rows[0]?.["imageURL"] === "string" ? (rows[0]["imageURL"] as string) : null;
    if (!url) throw new Error("The engine returned no picture.");
    const cost = Number(rows[0]?.["cost"]);
    return { url, costUsd: Number.isFinite(cost) && cost > 0 ? cost : null };
  }
  const { runReplicate } = await import("@/lib/replicate/run.server");
  const request: Record<string, unknown> = { prompt };
  // An option is sent only when the model publishes it, or when nothing is published and the administrator accepted that.
  if (cap.aspects[plan.aspect] !== "unsupported") request["aspect_ratio"] = plan.aspect;
  if (plan.format !== "native") request["output_format"] = cap.formatValues[plan.format] ?? plan.format;
  if (plan.resolution !== null) request["resolution"] = plan.resolution;
  const url = firstUrl(await runReplicate(model, request));
  if (!url) throw new Error("The engine returned no picture.");
  // Replicate does not state the price of one run in its answer.
  return { url, costUsd: null };
}

/** A provider's file may be larger than an uploaded background. */
const GENERATED_MAX_BYTES = 40 * 1024 * 1024;

/**
 * Creates ONE picture for the studio after an explicit approval. A fallback
 * follows only when the model before it certainly did not take the work, and
 * only a fallback that passed the same requirements. The returned file is
 * checked technically; a mismatch is recorded with the result, never hidden.
 */
export async function generateDesignImage(actor: string, input: GenerationInput): Promise<string> {
  if (!input.prompt.trim()) throw new Error("bad_request");
  const built = taskRequirements(input.task);
  if ("clarify" in built) throw new Error("clarification_needed");
  const req = built.requirements;
  const config = await import("./generator-config.server");
  const info = await config.generatorInfo(actor);
  if (input.mode === "manual" && !info.canAssign) {
    await audit(actor, "access_denied", "site_design_settings", null, null, { attempted: "generator_manual_choice", result: "refused" });
    throw new Error("generator_forbidden");
  }
  const plan = planGeneration(req, info.candidates, {
    mayUseUnassigned: info.canAssign, manualKey: input.mode === "manual" ? input.manualKey ?? "" : null, acceptUnverified: input.confirmUnverified,
  });
  const refuse = async (reason: string): Promise<never> => {
    await audit(actor, "generation.refused", "site_design_asset", null, null, {
      task: req.task, reason, blocker: plan.blocker, aspect: req.aspect, formats: req.formatOrder, transparency: req.transparency, mode: input.mode,
    });
    throw new Error(reason);
  };
  if (!plan.primary) {
    return refuse(plan.blocker === "no_models" ? "no_generator" : plan.blocker === "manual_unverified" ? "unverified_request" : "unsupported_request");
  }
  // What runs is exactly what the administrator saw and approved.
  if (plan.primary.key !== input.approvedPrimary) return refuse("plan_changed");
  if (plan.needsAcceptance && !input.acceptAlternative) return refuse("alternative_not_accepted");
  const order = [plan.primary, ...plan.fallbacks.filter((f) => input.approvedFallbacks.includes(f.key))];

  const runtime = await import("@/lib/admin/generators/runtime.server");
  const { attemptJobKey, mayFailover } = await import("@/lib/admin/generators/failover");
  const engines = await config.siteDesignEngines();
  const jobKey = attemptJobKey(SITE_DESIGN_FUNCTION, input.attemptId);
  const prompt = fullPrompt(input, req);
  let result: { url: string; costUsd: number | null; plan: EnginePlan } | null = null;
  let failure: unknown = null;
  for (const step of order) {
    const engine = engines[step.key];
    const cap = info.candidates.find((c) => c.key === step.key)?.capabilities;
    if (!engine || !cap) continue;
    try {
      const out = await runtime.withGeneratorSlot(step.key, () => render(engine.provider, engine.model, cap, step, prompt), { functionId: SITE_DESIGN_FUNCTION, jobKey });
      result = { ...out, plan: step };
      break;
    } catch (err) {
      failure = err;
      if (!mayFailover(err)) break;
    }
  }
  if (!result) {
    const busy = failure instanceof runtime.GeneratorBusyError;
    await audit(actor, "generation.failed", "site_design_asset", null, null, { task: req.task, generator: plan.primary.key, reason: busy ? "generator_busy" : "generation_failed" });
    console.error("Website design generation failed:", failure);
    throw new Error(busy ? "generator_busy" : "generation_failed");
  }

  const made = result;
  // From here a provider was paid: every failure keeps the generator and its stated cost in the audit trail.
  const lost = async (reason: string): Promise<never> => {
    await audit(actor, "generation.failed", "site_design_asset", null, null, { task: req.task, generator: made.plan.key, reason, costUsd: made.costUsd });
    throw new Error("generation_failed");
  };
  let bytes: Uint8Array;
  try {
    const res = await fetch(made.url);
    if (!res.ok) throw new Error(String(res.status));
    bytes = new Uint8Array(await res.arrayBuffer());
  } catch {
    return lost("download_failed");
  }
  const file = inspectImage(bytes);
  if (!file) return lost("not_an_image");
  const problems = validateResult({ aspect: made.plan.aspect, format: made.plan.format, formatMandatory: req.formatMandatory, alphaMandatory: req.alphaMandatory }, file);
  let id: string;
  try {
    id = await insertAsset({
      actor, kind: "generated", status: "pending", name: input.prompt.trim().slice(0, 80), bytes, origin: "ai", folder: "generated",
      costUsd: made.costUsd, maxBytes: GENERATED_MAX_BYTES,
      generation: {
        type: req.generationType, task: req.task, prompt: input.prompt.trim().slice(0, GENERATION_PROMPT_MAX), generator: made.plan.label,
        generatorKey: made.plan.key, aspect: made.plan.aspect, setId: input.setId,
        format: made.plan.format === "native" ? null : made.plan.format, formatMandatory: req.formatMandatory,
        resolution: made.plan.resolution, transparency: req.transparency, quality: req.quality, size: req.size, mode: input.mode, problems,
      },
    });
  } catch (err) {
    return lost(err instanceof Error ? `not_stored:${err.message}` : "not_stored");
  }
  await audit(actor, "generation.created", "site_design_asset", id, null, {
    task: req.task, generator: made.plan.key, usedFallback: made.plan.key !== plan.primary.key, costUsd: made.costUsd, setId: input.setId,
    mode: input.mode, problems,
  });
  return id;
}
