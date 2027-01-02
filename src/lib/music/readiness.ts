import type { GeneratorControlSettings } from "@/lib/admin/generators/settings";
import type { CustomGeneratorRecord } from "@/lib/admin/generators/custom";
import { findMusicModel } from "./generators";
import type { MusicTariffs, MusicTariff } from "./operations";

// library_enabled (Create Card free library music) is independent of paid generation.
export const MUSIC_RUNTIME_FLAGS = ["dispatch_enabled", "generation_enabled", "customer_enabled", "library_enabled"] as const;
export type MusicRuntimeFlag = (typeof MUSIC_RUNTIME_FLAGS)[number];
export type RuntimeSwitches = Record<MusicRuntimeFlag | "mp4_enabled", boolean>;
export function musicBackgroundAvailable(last: string | null, intervalSeconds = 120, now = Date.now(), result: string | null = "idle") {
  if (!last || !result || result.includes("error")) return false;
  const timestamp = Date.parse(last);
  return Number.isFinite(timestamp) && timestamp <= now + 30_000 && now - timestamp <= intervalSeconds * 3000;
}
export function musicTariffConfigured(tariff: MusicTariff) {
  return tariff.enabled && tariff.price !== null && tariff.repeatPrice !== null && tariff.seconds !== null && tariff.seconds > 0;
}
export function assessCardMusicReadiness(input: {
  settings: GeneratorControlSettings; credentials: { Replicate: boolean; Runware: boolean };
  tariffs: MusicTariffs; runtime: RuntimeSwitches; background: boolean;
  endpointConfigured: boolean; runpodKeyConfigured: boolean; storageConfigured: boolean;
  /** Administrator-added models, so an added music model is recognised as a real choice. */
  custom?: readonly CustomGeneratorRecord[];
}) {
  const route = input.settings.functions["shared_music.composition"];
  const primary = findMusicModel(route?.primary, input.custom);
  const backup = findMusicModel(route?.backup, input.custom);
  const label = (model: typeof primary) => model ? `${model.provider} · ${model.model}` : null;
  const entry = primary ? input.settings.generators[primary.key] : undefined;
  const provider: string[] = [];
  if (!primary) provider.push("music_no_eligible_generator");
  else {
    if (entry?.enabled !== true) provider.push("music_primary_disabled");
    if (!input.credentials[primary.provider]) provider.push("music_provider_not_configured");
  }
  const tariffs = {
    instrumental: musicTariffConfigured(input.tariffs.instrumental) && Boolean(primary?.instrumental),
    vocal: musicTariffConfigured(input.tariffs.vocal) && Boolean(primary?.lyrics) && Boolean(entry?.songLanguages?.length),
  };
  const common = [...(!input.background ? ["music_background_unavailable"] : []), ...(!input.storageConfigured ? ["music_storage_not_configured"] : [])];
  const mp4 = [...common, ...(!input.endpointConfigured || !input.runpodKeyConfigured ? ["card_mp4_service_not_configured"] : [])];
  // Creating audio needs processing, a provider and a price; assembling the MP4 is a separate,
  // later step and never blocks song generation.
  const generation = [...common, ...provider, ...(!tariffs.instrumental && !tariffs.vocal ? ["music_tariffs_not_configured"] : [])];
  const enable: Record<MusicRuntimeFlag, string[]> = {
    dispatch_enabled: common,
    generation_enabled: [...common, ...provider, ...(!input.runtime.dispatch_enabled ? ["music_dispatch_not_activated"] : [])],
    customer_enabled: [...generation, ...(!input.runtime.generation_enabled || !input.runtime.dispatch_enabled ? ["music_processing_not_activated"] : [])],
    // Library music never needs a generator, a provider key, a price or the paid switches.
    library_enabled: [...mp4, ...(!input.runtime.dispatch_enabled ? ["music_dispatch_not_activated"] : []), ...(!input.runtime.mp4_enabled ? ["card_mp4_disabled"] : [])],
  };
  const libraryBlockers = [...new Set([...enable.library_enabled, ...(!input.runtime.library_enabled ? ["music_library_not_activated"] : [])])];
  const switches = [
    ...(!input.runtime.generation_enabled ? ["music_generation_disabled"] : []),
    ...(!input.runtime.dispatch_enabled ? ["music_dispatch_not_activated"] : []),
    ...(!input.runtime.customer_enabled ? ["music_customer_not_activated"] : []),
  ];
  const generationBlockers = [...new Set([...switches, ...generation])];
  return { primary: route?.primary ?? null, backup: route?.backup ?? null, labels: { primary: label(primary), backup: label(backup) }, autoFailover: route?.autoFailover === true, credentials: input.credentials, background: input.background, storageConfigured: input.storageConfigured, tariffs, enable,
    generationReady: generationBlockers.length === 0,
    deliveryReady: mp4.length === 0 && input.runtime.customer_enabled && input.runtime.mp4_enabled && input.runtime.dispatch_enabled,
    generationBlockers,
    libraryReady: libraryBlockers.length === 0,
    libraryBlockers,
    deliveryBlockers: [...new Set([...mp4, ...(!input.runtime.mp4_enabled ? ["card_mp4_disabled"] : [])])],
    blockers: generationBlockers,
  };
}
