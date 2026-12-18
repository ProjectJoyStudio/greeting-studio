// Written with order 29; not run by the owner's request.
import { describe, expect, it } from "vitest";
import { decodeCbor, inspectCredentials } from "./c2pa";
import { engineOrder, type MarkingEngine } from "./engines";
import { mediaOfFormat, sniffFormat } from "./formats";
import { assessProviderMarking, markingRequestParams, providerMarkingProfile } from "./providers";
import { engineStatus } from "./registry";
import { drawIcon, flattenPath } from "./visible-image";

const credentials = (state: "valid" | "missing" | "invalid" | "unverifiable", softBindings: string[] = []) => ({
  state, reasons: [], indicatesAi: state === "valid", digitalSourceTypes: [], softBindings, signer: null, claimGenerator: null, signatureAlg: null, manifests: 1, trust: "not_evaluated" as const,
});

describe("formats", () => {
  it("recognizes a file from its own bytes", () => {
    expect(sniffFormat(Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0))).toBe("jpeg");
    expect(sniffFormat(Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 0))).toBe("png");
    expect(sniffFormat(new Uint8Array(16))).toBe("unknown");
    expect(mediaOfFormat("mp4")).toBe("video");
  });
});

describe("content credentials", () => {
  it("reads CBOR", () => {
    expect(decodeCbor(Uint8Array.of(0xa1, 0x61, 0x61, 0x82, 0x01, 0x20))).toEqual(new Map([["a", [1, -1]]]));
  });
  it("reports a file without a manifest as missing, never as valid", async () => {
    const png = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0, 0, 0, 0);
    expect((await inspectCredentials(png, "png")).state).toBe("missing");
    expect((await inspectCredentials(new Uint8Array(32), "flac")).state).toBe("unverifiable");
  });
});

describe("provider marking", () => {
  const runware = providerMarkingProfile("Runware", "runware:400@1", "png");
  it("never calls an undetected watermark verified", () => {
    const a = assessProviderMarking(runware, credentials("valid", ["com.adobe.trustmark.Q"]));
    expect(a).toMatchObject({ state: "partial", credentials: "verified", watermark: "attested", route: ["watermark"] });
    expect(a.existing.watermark?.status).toBe("claimed");
  });
  it("tells missing, invalid and unverifiable apart", () => {
    expect(assessProviderMarking(runware, credentials("missing")).state).toBe("unverifiable");
    expect(assessProviderMarking(runware, credentials("invalid")).credentials).toBe("invalid");
    expect(assessProviderMarking(runware, credentials("valid")).watermark).toBe("missing");
    expect(assessProviderMarking(providerMarkingProfile("Runware", null, "svg"), credentials("valid")).state).toBe("complete");
  });
  it("sends only parameters the model supports", () => {
    const profile = { ...providerMarkingProfile("Replicate", "example/model", "png"), params: { add_watermark: true } };
    expect(markingRequestParams(profile, ["prompt"])).toEqual({});
    expect(markingRequestParams(profile, ["prompt", "add_watermark"])).toEqual({ add_watermark: true });
    expect(providerMarkingProfile("Replicate", "black-forest-labs/flux-schnell", "png").activation).toBe("none_declared");
  });
});

describe("engines", () => {
  const engine = (id: string, more: Partial<MarkingEngine>): MarkingEngine => ({
    id, source: "project_joy", channel: "watermark", media: ["image"], formats: ["png"], alters: true,
    availability: () => ({ available: true }), apply: async (file) => ({ file }), verify: async () => ({ verified: false }), ...more,
  });
  it("orders the generator's provider, then primary, then backup", () => {
    const order = engineOrder([engine("backup", { role: "backup" }), engine("primary", {}), engine("own", { source: "provider", provider: "Runware" })], "watermark", "image", "Runware");
    expect(order.map((e) => e.id)).toEqual(["own", "primary", "backup"]);
  });
  it("reports worker engines as unavailable until the worker is configured", () => {
    const status = engineStatus();
    expect(status.find((s) => s.id === "pj.visible.eu-icon.image")?.available).toBe(true);
    const worker = status.filter((s) => s.id.startsWith("pj.worker."));
    expect(worker.map((s) => s.channel).sort()).toEqual(["credentials", "credentials", "credentials", "visible", "visible", "watermark", "watermark", "watermark"]);
    expect(worker.every((s) => !s.available && s.reason === "worker_not_configured")).toBe(true);
  });
});

describe("visible icon", () => {
  it("flattens a closed outline", () => {
    expect(flattenPath("M0,0h10v10h-10Z")).toEqual([[0, 0, 10, 0, 10, 10, 0, 10]]);
  });
  it("draws inside the bottom-right box only", () => {
    const width = 400, height = 300;
    const rgba = new Uint8Array(width * height * 4).fill(255);
    const { tone, box } = drawIcon(rgba, width, height);
    expect(tone).toBe("black");
    // A point in the disc above the letters.
    const disc = ((box.y + Math.floor(box.size * 0.15)) * width + box.x + Math.floor(box.size / 2)) * 4;
    expect(rgba[disc]).toBeLessThan(255);
    expect(rgba[0]).toBe(255);
    expect(rgba[((box.y - 1) * width + box.x) * 4]).toBe(255);
  });
  it("puts the icon in the corner the viewer sees for a turned photo", () => {
    // Stored 300x400, shown turned (orientation 6) as 400x300: the viewer's bottom-right is the stored bottom-left.
    const width = 300, height = 400;
    const rgba = new Uint8Array(width * height * 4).fill(255);
    const { box, at } = drawIcon(rgba, width, height, 6);
    expect(at(399, 299)).toBe(((height - 1 - 399) * width + 299) * 4);
    expect(rgba[at(box.x + Math.floor(box.size / 2), box.y + Math.floor(box.size * 0.15))]).toBeLessThan(255);
    expect(rgba[at(0, 0)]).toBe(255);
  });
});
