import { readGeneratorSettings } from "@/lib/admin/generators/settings.server";
import { readCustomGenerators } from "@/lib/admin/generators/custom.server";
import { assessCardMusicReadiness, musicBackgroundAvailable } from "./readiness";
import { musicDb, musicRuntime, readMusicTariffs } from "./operations.server";

/** Configuration checks only: no music provider or RunPod request. */
export async function cardMusicReadiness() {
  const [settings, custom, tariffs, runtime, signal] = await Promise.all([
    readGeneratorSettings(), readCustomGenerators(), readMusicTariffs(), musicRuntime(),
    (await musicDb()).from("music_queue_signal").select("last_callback_at,last_callback_result,schedule_interval_seconds").eq("id", true).single(),
  ]);
  if (signal.error) throw new Error("music_background_status_unavailable");
  const readiness = assessCardMusicReadiness({ settings, custom, tariffs, runtime,
    credentials: { Replicate: Boolean(process.env["REPLICATE_API_TOKEN"]), Runware: Boolean(process.env["RUNWARE_API_KEY"]) },
    background: musicBackgroundAvailable(signal.data.last_callback_at, signal.data.schedule_interval_seconds ?? 120, Date.now(), signal.data.last_callback_result),
    endpointConfigured: /^[a-zA-Z0-9_-]{1,100}$/.test(process.env["CREATE_CARD_MP4_ENDPOINT_ID"] ?? ""),
    runpodKeyConfigured: Boolean(process.env["RUNPOD_API_KEY"]),
    storageConfigured: ["R2_ENDPOINT", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET_NAME", "B2_ENDPOINT", "B2_KEY_ID", "B2_APPLICATION_KEY", "B2_BUCKET_NAME"].every(key => Boolean(process.env[key])),
  });
  return { ...readiness, previewCallbackConfigured: (process.env["MUSIC_PREVIEW_CALLBACK_SECRET"]?.length ?? 0) >= 32 };
}