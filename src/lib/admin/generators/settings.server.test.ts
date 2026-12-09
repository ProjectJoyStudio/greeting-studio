import { afterEach, describe, expect, it, vi } from "vitest";
import { checkGeneratorConnection, type SettingsDb } from "./settings.server";
import { defaultGeneratorSettings } from "./settings";

function settingsDb(key: string, enabled: boolean): SettingsDb {
  const value = defaultGeneratorSettings();
  value.generators[key] = { enabled, parallel: "auto", reserve: 0, archived: false, removed: false };
  return { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { value }, error: null }) }) }), upsert: async () => ({ error: null }) }) };
}
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
describe("music metadata-only server checks", () => {
  it("reads persisted disabled state without contacting any provider", async () => {
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
    const result = await checkGeneratorConnection("music_rp_minimax26", settingsDb("music_rp_minimax26", false));
    expect(result.state).toBe("disabled");
    expect(fetch).not.toHaveBeenCalled();
  });
  it("separates Replicate authentication rejection from model lookup", async () => {
    vi.stubEnv("REPLICATE_API_TOKEN", "isolated-test-token");
    const fetch = vi.fn(async () => new Response("Authentication failed", { status: 401 })); vi.stubGlobal("fetch", fetch);
    const result = await checkGeneratorConnection("music_rp_minimax26", settingsDb("music_rp_minimax26", true));
    expect(result.code).toBe("credential_rejected");
    expect(fetch.mock.calls).toHaveLength(1);
  });
  it("treats empty Runware modelSearch as unknown without generating audio", async () => {
    vi.stubEnv("RUNWARE_API_KEY", "isolated-test-token");
    const requests: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: unknown, init?: RequestInit) => { requests.push(JSON.parse(String(init?.body))); return Response.json({ data: [{ results: [] }] }); }));
    const result = await checkGeneratorConnection("music_rw_minimax26", settingsDb("music_rw_minimax26", true));
    expect(result.state).toBe("unknown");
    expect(requests).toEqual([[expect.objectContaining({ taskType: "modelSearch", search: "minimax:music@2.6" })]]);
  });
});