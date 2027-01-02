import { describe, expect, it } from "vitest";
import { defaultGeneratorSettings } from "@/lib/admin/generators/settings";
import { assessCardMusicReadiness, musicBackgroundAvailable, musicTariffConfigured } from "./readiness";

describe("owner-controlled music activation", () => {
  it("refuses a missing first price", () => {
    expect(musicTariffConfigured({ price: null, repeatPrice: 0, seconds: 60, enabled: true })).toBe(false);
  });
  it("refuses a missing repeat price", () => {
    expect(musicTariffConfigured({ price: 0, repeatPrice: null, seconds: 60, enabled: true })).toBe(false);
  });
  it("refuses a missing duration", () => {
    expect(musicTariffConfigured({ price: 0, repeatPrice: 0, seconds: null, enabled: true })).toBe(false);
  });
  it("does not infer processing availability from registered configuration", () => {
    expect(musicBackgroundAvailable(null)).toBe(false);
  });
  it("rejects stale callbacks", () => {
    expect(musicBackgroundAvailable("2026-12-06T00:00:00Z", 120, Date.parse("2026-12-06T00:07:00Z"))).toBe(false);
  });
  it("does not call a failed processor available", () => {
    expect(musicBackgroundAvailable("2026-12-06T00:00:00Z", 120, Date.parse("2026-12-06T00:01:00Z"), "preview:error")).toBe(false);
  });
  it("cannot enable paid generation when Preview has no background processor", () => {
    const settings = defaultGeneratorSettings();
    settings.functions["shared_music.composition"] = { primary: "music_rp_minimax26", backup: "music_rw_minimax26", autoFailover: true, loadDistribution: false, additional: [], participating: [] };
    settings.generators["music_rp_minimax26"] = { enabled: true, parallel: "auto", reserve: 0, archived: false, removed: false, songLanguages: ["ru"] };
    const result = assessCardMusicReadiness({ settings, credentials: { Replicate: true, Runware: true }, tariffs: { instrumental: { price: 0, repeatPrice: 0, seconds: 60, enabled: true }, vocal: { price: 0, repeatPrice: 0, seconds: 60, enabled: true } }, runtime: { generation_enabled: true, customer_enabled: true, library_enabled: false, dispatch_enabled: true, mp4_enabled: true }, background: false, endpointConfigured: true, runpodKeyConfigured: true, storageConfigured: true });
    expect(result.primary).toBe("music_rp_minimax26");
    expect(result.backup).toBe("music_rw_minimax26");
    expect(result.generationReady).toBe(false);
    expect(result.deliveryReady).toBe(false);
    expect(result.enable.customer_enabled).toContain("music_background_unavailable");
  });
  it("lets song generation start while the MP4 service is not configured", () => {
    const settings = defaultGeneratorSettings();
    settings.functions["shared_music.composition"] = { primary: "music_rp_minimax26", backup: null, autoFailover: false, loadDistribution: false, additional: [], participating: [] };
    settings.generators["music_rp_minimax26"] = { enabled: true, parallel: "auto", reserve: 0, archived: false, removed: false, songLanguages: ["ru"] };
    const result = assessCardMusicReadiness({ settings, credentials: { Replicate: true, Runware: false }, tariffs: { instrumental: { price: 2, repeatPrice: 1, seconds: 30, enabled: true }, vocal: { price: 3, repeatPrice: 1, seconds: 120, enabled: true } }, runtime: { generation_enabled: true, customer_enabled: true, library_enabled: false, dispatch_enabled: true, mp4_enabled: false }, background: true, endpointConfigured: false, runpodKeyConfigured: false, storageConfigured: true });
    expect(result.generationReady).toBe(true);
    expect(result.deliveryReady).toBe(false);
  });
  it("names a disabled customer switch instead of a generic error", () => {
    const settings = defaultGeneratorSettings();
    const result = assessCardMusicReadiness({ settings, credentials: { Replicate: true, Runware: true }, tariffs: { instrumental: { price: 2, repeatPrice: 1, seconds: 30, enabled: true }, vocal: { price: 3, repeatPrice: 1, seconds: 120, enabled: true } }, runtime: { generation_enabled: true, customer_enabled: false, library_enabled: false, dispatch_enabled: true, mp4_enabled: true }, background: true, endpointConfigured: true, runpodKeyConfigured: true, storageConfigured: true });
    expect(result.generationBlockers).toContain("music_customer_not_activated");
  });
  const tariffsOff = { instrumental: { price: null, repeatPrice: null, seconds: null, enabled: false }, vocal: { price: null, repeatPrice: null, seconds: null, enabled: false } };
  it("allows library music without a generator, provider keys, prices or paid switches", () => {
    const result = assessCardMusicReadiness({ settings: defaultGeneratorSettings(), credentials: { Replicate: false, Runware: false }, tariffs: tariffsOff, runtime: { generation_enabled: false, customer_enabled: false, library_enabled: true, dispatch_enabled: true, mp4_enabled: true }, background: true, endpointConfigured: true, runpodKeyConfigured: true, storageConfigured: true });
    expect(result.enable.library_enabled).toEqual([]);
    expect(result.libraryReady).toBe(true);
    expect(result.generationReady).toBe(false);
    expect(result.deliveryReady).toBe(false);
  });
  it("keeps library music off while its own switch is off", () => {
    const result = assessCardMusicReadiness({ settings: defaultGeneratorSettings(), credentials: { Replicate: true, Runware: true }, tariffs: tariffsOff, runtime: { generation_enabled: true, customer_enabled: true, library_enabled: false, dispatch_enabled: true, mp4_enabled: true }, background: true, endpointConfigured: true, runpodKeyConfigured: true, storageConfigured: true });
    expect(result.libraryReady).toBe(false);
    expect(result.libraryBlockers).toEqual(["music_library_not_activated"]);
  });
  it("still requires background processing, storage and the MP4 service for library music", () => {
    const base = { settings: defaultGeneratorSettings(), credentials: { Replicate: false, Runware: false }, tariffs: tariffsOff, runtime: { generation_enabled: false, customer_enabled: false, library_enabled: true, dispatch_enabled: true, mp4_enabled: true }, background: true, endpointConfigured: true, runpodKeyConfigured: true, storageConfigured: true };
    expect(assessCardMusicReadiness({ ...base, background: false }).enable.library_enabled).toContain("music_background_unavailable");
    expect(assessCardMusicReadiness({ ...base, storageConfigured: false }).enable.library_enabled).toContain("music_storage_not_configured");
    expect(assessCardMusicReadiness({ ...base, runpodKeyConfigured: false }).enable.library_enabled).toContain("card_mp4_service_not_configured");
    expect(assessCardMusicReadiness({ ...base, runtime: { ...base.runtime, mp4_enabled: false } }).libraryReady).toBe(false);
    expect(assessCardMusicReadiness({ ...base, runtime: { ...base.runtime, dispatch_enabled: false } }).libraryReady).toBe(false);
  });
});