import { describe, expect, it } from "vitest";
import { replicateCapabilities, requestSupport, runwareCapabilities, unknownCapabilities } from "./capabilities";
import { GENERATION_ASPECTS, classifyDesignAsset, type GenerationAspect } from "./model";

const general = Object.fromEntries(GENERATION_ASPECTS.map((a) => [a, { width: 1024, height: 1024 }])) as Record<GenerationAspect, { width: number; height: number }>;

describe("model-aware generation options", () => {
  it("takes shapes and formats only from the provider's published description", () => {
    const cap = replicateCapabilities("m", { aspect_ratio: { enum: ["1:1", "16:9"] }, output_format: { enum: ["jpg", "png"] } });
    expect(requestSupport(cap, { aspect: "1:1", format: "png", resolution: null }).state).toBe("supported");
    expect(requestSupport(cap, { aspect: "9:16", format: "png", resolution: null }).state).toBe("unsupported");
    expect(requestSupport(cap, { aspect: "1:1", format: "webp", resolution: null }).state).toBe("unsupported");
  });
  it("does not promise a file format the model cannot be asked for", () => {
    const cap = replicateCapabilities("m", { aspect_ratio: { enum: ["1:1"] } });
    expect(requestSupport(cap, { aspect: "1:1", format: "png", resolution: null }).unsupported).toEqual(["format_fixed"]);
    expect(requestSupport(cap, { aspect: "1:1", format: "native", resolution: null }).state).toBe("supported");
  });
  it("refuses a resolution the provider does not publish", () => {
    const cap = replicateCapabilities("m", { aspect_ratio: { enum: ["1:1"] }, resolution: { enum: ["1K", "2K"] } });
    expect(requestSupport(cap, { aspect: "1:1", format: "native", resolution: "2K" }).state).toBe("supported");
    expect(requestSupport(cap, { aspect: "1:1", format: "native", resolution: "8K" }).state).toBe("unsupported");
  });
  it("never assumes support when nothing is recorded", () => {
    expect(requestSupport(unknownCapabilities("m"), { aspect: "1:1", format: "png", resolution: null }).state).toBe("unverified");
  });
  it("a model that accepts only its own sizes cannot be asked for another shape", () => {
    const cap = runwareCapabilities("m", { own: { "3:4": { width: 928, height: 1152 } }, ownOnly: true, general, generalConfirmed: false });
    expect(requestSupport(cap, { aspect: "3:4", format: "jpg", resolution: null }).state).toBe("supported");
    expect(requestSupport(cap, { aspect: "1:1", format: "jpg", resolution: null }).state).toBe("unsupported");
  });
});

describe("temporary studio files", () => {
  const now = Date.parse("2027-03-01T00:00:00Z");
  const old = "2026-12-01T00:00:00Z";
  it("only an unreferenced, settled and old enough file is a cleanup candidate", () => {
    expect(classifyDesignAsset({ kind: "generated", status: "discarded", settledAt: old, referenced: false }, now)).toBe("candidate");
    expect(classifyDesignAsset({ kind: "generated", status: "saved", settledAt: old, referenced: false }, now)).toBe("candidate");
    expect(classifyDesignAsset({ kind: "generated", status: "discarded", settledAt: "2027-02-20T00:00:00Z", referenced: false }, now)).toBe("waiting");
  });
  it("age alone never makes a protected file temporary", () => {
    expect(classifyDesignAsset({ kind: "generated", status: "pending", settledAt: old, referenced: false }, now)).toBe("awaiting_decision");
    expect(classifyDesignAsset({ kind: "background", status: "ready", settledAt: old, referenced: false }, now)).toBe("listed");
    expect(classifyDesignAsset({ kind: "background", status: "discarded", settledAt: old, referenced: true }, now)).toBe("referenced");
  });
});
