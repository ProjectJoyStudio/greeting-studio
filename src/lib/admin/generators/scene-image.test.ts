import { describe, expect, it } from "vitest";
import { assess, type CatalogModel } from "./catalog";
import { contractFor, servedFunctions, type CustomGeneratorRecord } from "./custom";
import {
  EMPTY_RUNWARE_SCENE_CONFIG,
  deriveReplicateSceneProfile,
  replicateSceneInput,
  runwareSceneConfigOf,
  runwareSceneProfile,
  runwareSceneTask,
  sceneModelExcluded,
  type RunwareSceneConfig,
} from "./scene-image";

const FN = "personal_video.start_scene";
const TASK = "11111111-1111-4111-8111-111111111111";
const PORTRAIT = "https://files.example/portrait.jpg";

function replicate(fields: CatalogModel["inputFields"], patch: Partial<CatalogModel> = {}): CatalogModel {
  return {
    provider: "Replicate", model: "acme/scene-maker", name: "scene-maker", description: null,
    capabilities: ["image_edit"], capabilitySource: "collection", inputFields: fields, outputKind: "uri",
    limits: { version: "abc123" }, pricing: null, origin: "listing", providerStatus: "listed", providerStatusNote: null,
    firstSeenAt: "2026-01-01T00:00:00Z", lastSeenAt: "2026-01-01T00:00:00Z", ...patch,
  };
}

const FIELDS = {
  prompt: { type: "string", required: true },
  input_images: { type: "array" },
  aspect_ratio: { type: "string", enum: ["match_input_image", "1:1", "16:9"] },
  output_format: { type: "string", enum: ["webp", "jpg", "png"] },
  seed: { type: "integer" },
};

describe("added Replicate starting-scene models", () => {
  it("maps the request from the published description of one exact version", () => {
    const derived = deriveReplicateSceneProfile(replicate(FIELDS));
    expect(derived).toEqual({
      ok: true,
      profile: {
        v: 1, kind: "replicate_scene", version: "abc123", prompt: "prompt",
        reference: { field: "input_images", many: true },
        aspect: { field: "aspect_ratio", value: "16:9" },
        format: { field: "output_format", value: "jpg" },
        output: "uri",
      },
    });
  });

  it("names exactly what keeps a model unavailable", () => {
    const missing = (fields: CatalogModel["inputFields"], patch?: Partial<CatalogModel>) => {
      const result = deriveReplicateSceneProfile(replicate(fields, patch));
      return result.ok ? null : result.missing;
    };
    expect(missing(null)).toBe("details_not_loaded");
    expect(missing(FIELDS, { limits: null })).toBe("details_not_loaded");
    expect(missing(FIELDS, { outputKind: "text" })).toBe("scene_output");
    expect(missing({ ...FIELDS, prompt: { type: "integer" } })).toBe("scene_prompt");
    // No reference input: the face of an uploaded portrait could not be kept.
    const { input_images: _none, ...withoutReference } = FIELDS;
    void _none;
    expect(missing(withoutReference)).toBe("scene_reference");
    // A plain "image" input is not taken for a reference input.
    expect(missing({ ...withoutReference, image: { type: "string" } })).toBe("scene_reference");
    // A photograph must stay optional.
    expect(missing({ ...FIELDS, input_images: { type: "array", required: true } })).toBe("scene_reference_required");
    expect(missing({ ...FIELDS, aspect_ratio: { type: "string", enum: ["1:1", "4:3"] } })).toBe("scene_ratio");
    expect(missing({ ...FIELDS, output_format: { type: "string", enum: ["webp", "png"] } })).toBe("scene_format");
    expect(missing({ ...FIELDS, mask: { type: "string", required: true } })).toBe("scene_required_input");
  });

  it("sends only what the profile names, with and without a portrait", () => {
    const derived = deriveReplicateSceneProfile(replicate(FIELDS));
    if (!derived.ok) throw new Error("fixture");
    expect(replicateSceneInput(derived.profile, { prompt: "A birthday table", referenceUrls: [] })).toEqual({
      ok: true, value: { prompt: "A birthday table", aspect_ratio: "16:9", output_format: "jpg" },
    });
    expect(replicateSceneInput(derived.profile, { prompt: "A birthday table", referenceUrls: [PORTRAIT] })).toEqual({
      ok: true, value: { prompt: "A birthday table", aspect_ratio: "16:9", output_format: "jpg", input_images: [PORTRAIT] },
    });
  });

  it("never drops a portrait to fit a single-picture input", () => {
    const { input_images: _none, ...rest } = FIELDS;
    void _none;
    const derived = deriveReplicateSceneProfile(replicate({ ...rest, input_image: { type: "string", format: "uri" } }));
    if (!derived.ok) throw new Error("fixture");
    expect(replicateSceneInput(derived.profile, { prompt: "p", referenceUrls: [PORTRAIT] })).toEqual({
      ok: true, value: { prompt: "p", aspect_ratio: "16:9", output_format: "jpg", input_image: PORTRAIT },
    });
    expect(replicateSceneInput(derived.profile, { prompt: "p", referenceUrls: [PORTRAIT, PORTRAIT] })).toEqual({ ok: false, code: "too_many_references" });
  });

  it("is offered in the catalog only with a suitable description", () => {
    expect(assess(replicate(FIELDS), FN)?.state).toBe("ready");
    expect(assess(replicate(null), FN)).toMatchObject({ state: "unverified", reason: "details_not_loaded" });
    expect(assess(replicate({ ...FIELDS, aspect_ratio: { type: "string", enum: ["1:1"] } }), FN)).toMatchObject({ state: "needs_adapter", reason: "scene_ratio" });
  });
});

const config: RunwareSceneConfig = { textOnly: true, jpg: true, reference: "inputs", maxReferences: 4, width: 1344, height: 768 };

describe("added Runware starting-scene models", () => {
  it("keeps a model a draft until every needed statement is made", () => {
    expect(runwareSceneProfile(EMPTY_RUNWARE_SCENE_CONFIG)).toEqual({ ok: false, missing: "scene_text_only" });
    expect(runwareSceneProfile({ ...config, jpg: false })).toEqual({ ok: false, missing: "scene_format" });
    expect(runwareSceneProfile({ ...config, reference: "unset" })).toEqual({ ok: false, missing: "scene_reference" });
    expect(runwareSceneProfile({ ...config, reference: "ipAdapters" })).toEqual({ ok: false, missing: "scene_reference" });
    expect(runwareSceneProfile({ ...config, maxReferences: null })).toEqual({ ok: false, missing: "scene_reference_max" });
    expect(runwareSceneProfile({ ...config, width: 1024, height: 1024 })).toEqual({ ok: false, missing: "scene_size" });
    expect(runwareSceneProfile({ ...config, width: Number.NaN })).toEqual({ ok: false, missing: "scene_size" });
  });

  it("round-trips the entered settings", () => {
    const built = runwareSceneProfile(config);
    if (!built.ok) throw new Error("fixture");
    expect(runwareSceneConfigOf(built.profile)).toEqual(config);
  });

  it("builds a 16:9 JPG task and sends a reference only when there is a portrait", () => {
    const built = runwareSceneProfile(config);
    if (!built.ok) throw new Error("fixture");
    const base = {
      taskType: "imageInference", taskUUID: TASK, model: "acme:scene@1", positivePrompt: "A birthday table",
      width: 1344, height: 768, numberResults: 1, outputType: "URL", outputFormat: "JPG", deliveryMethod: "async", includeCost: true,
    };
    expect(runwareSceneTask("acme:scene@1", built.profile, { prompt: "A birthday table", referenceUrls: [] }, TASK)).toEqual({ ok: true, value: base });
    expect(runwareSceneTask("acme:scene@1", built.profile, { prompt: "A birthday table", referenceUrls: [PORTRAIT] }, TASK))
      .toEqual({ ok: true, value: { ...base, inputs: { referenceImages: [PORTRAIT] } } });
    const root = runwareSceneProfile({ ...config, reference: "root", maxReferences: 1 });
    if (!root.ok) throw new Error("fixture");
    expect(runwareSceneTask("acme:scene@1", root.profile, { prompt: "A birthday table", referenceUrls: [PORTRAIT] }, TASK))
      .toEqual({ ok: true, value: { ...base, referenceImages: [PORTRAIT] } });
    expect(runwareSceneTask("acme:scene@1", root.profile, { prompt: "p", referenceUrls: [PORTRAIT, PORTRAIT] }, TASK))
      .toEqual({ ok: false, code: "too_many_references" });
  });

  it("keeps the models ruled out for starting scenes ruled out", () => {
    expect(sceneModelExcluded("Runware", "runware:z-image@turbo")).toBe(true);
    expect(sceneModelExcluded("Runware", "krea:krea@2-medium-turbo")).toBe(true);
    expect(sceneModelExcluded("Runware", "BFL:5@1")).toBe(true);
    expect(sceneModelExcluded("Runware", "runware:400@1")).toBe(false);
    expect(sceneModelExcluded("Replicate", "bfl:5@1")).toBe(false);
  });
});

describe("starting-scene contracts", () => {
  it("serve only the starting scene and only with a matching stored profile", () => {
    expect(contractFor("Replicate", "scene_image")?.functions).toEqual([FN]);
    expect(contractFor("Runware", "scene_image")?.functions).toEqual([FN]);
    const built = runwareSceneProfile(config);
    if (!built.ok) throw new Error("fixture");
    const record: CustomGeneratorRecord = {
      key: "cx_0123456789abcdef", provider: "Runware", model: "acme:scene@1", displayName: "Scene", capability: "scene_image",
      contract: "runware_scene", functions: [FN], active: false, retired: false, costUsd: null, source: "manual", profile: built.profile,
    };
    expect(servedFunctions(record)).toEqual([FN]);
    expect(servedFunctions({ ...record, profile: null })).toEqual([]);
  });
});
