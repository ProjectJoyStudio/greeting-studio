import { describe, expect, it } from "vitest";

import { assess, deriveReplicateVideoProfile, type CatalogModel } from "./catalog";

const base: CatalogModel = {
  provider: "Replicate", model: "owner/video", name: "video", description: null,
  capabilities: ["animation"], capabilitySource: "replicate_collection:image-to-video",
  inputFields: {
    image: { type: "string", format: "uri" },
    prompt: { type: "string" },
    duration: { type: "integer", min: 2, max: 10 },
  },
  outputKind: "uri", limits: { version: "abc" }, pricing: null, origin: "listing",
  providerStatus: "listed", providerStatusNote: null,
  firstSeenAt: "2026-01-01T00:00:00Z", lastSeenAt: "2026-01-01T00:00:00Z",
};

describe("catalog compatibility", () => {
  it("is ready only when the published schema covers picture, prompt and every sold length", () => {
    expect(assess(base, "live_cards.animation")?.state).toBe("ready");
    const short = { ...base, inputFields: { ...base.inputFields!, duration: { type: "integer", enum: [5, 10] } } };
    expect(assess(short, "live_cards.animation")).toMatchObject({ state: "needs_adapter", reason: "duration_range" });
  });

  it("does not offer a model for a function it cannot serve", () => {
    expect(assess(base, "greeting_cards.image")).toBeNull();
    expect(assess({ ...base, capabilities: ["image"] }, "live_cards.animation")).toBeNull();
  });

  it("never calls a model ready without provider metadata", () => {
    expect(assess({ ...base, inputFields: null }, "live_cards.animation")?.state).toBe("unverified");
    expect(assess({ ...base, capabilities: [] }, "live_cards.animation")?.state).toBe("unverified");
    expect(deriveReplicateVideoProfile({ ...base, limits: null }).ok).toBe(false);
  });

  it("reports a provider-confirmed retirement as unavailable", () => {
    expect(assess({ ...base, providerStatus: "deprecated" }, "live_cards.animation")?.state).toBe("unavailable");
  });
});
