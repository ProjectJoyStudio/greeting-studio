// ---------------------------------------------------------------------------
// Live Cards animation engines served by the official Runware API.
//
// All three engines run in image-to-video mode and never generate their own
// sound: the animation of a live greeting card is silent by design.
// ---------------------------------------------------------------------------

import type { RunwareVideoProfile } from "@/lib/admin/generators/runware-video";
import { RUNWARE_VIDEO_MODELS } from "@/lib/runware/catalog";
import {
  GeneratorError,
  type VideoGenerator,
  type VideoProgress,
  type VideoRequest,
} from "./contracts.server";

/** The only animation lengths the Live Cards section offers. */
const DURATIONS = [3, 5, 7];

function metricsFor(key: string): { quality: number; cost: number; speed: number } {
  if (key === "rw_kling3_standard") return { quality: 9, cost: 6, speed: 5 };
  if (key === "rw_pixverse_v6") return { quality: 8, cost: 5, speed: 7 };
  return { quality: 8, cost: 3, speed: 8 };
}

function makeGenerator(key: string): VideoGenerator {
  const model = RUNWARE_VIDEO_MODELS[key]!;
  return {
    key,
    model: model.air,
    metrics: metricsFor(key),
    durations: () => [...DURATIONS],
    isAvailable: () => Boolean(process.env["RUNWARE_API_KEY"]),
    async start(request: VideoRequest) {
      const { runwareStartVideo, RunwareError } = await import("@/lib/runware/runware.server");
      try {
        const taskUUID = await runwareStartVideo({
          generatorKey: key,
          prompt: request.prompt,
          imageUrl: request.imageUrl,
          durationSeconds: request.durationSeconds,
          aspectRatio: request.aspectRatio,
          ...(request.submissionId ? { taskUUID: request.submissionId } : {}),
        });
        return { jobId: taskUUID };
      } catch (err) {
        const code = err instanceof RunwareError ? err.code : "generation_failed";
        throw new GeneratorError(
          code,
          err instanceof Error ? err.message : "The animation could not be started.",
          key,
          err instanceof RunwareError && err.definitelyRejected,
        );
      }
    },
    progress: runwareVideoProgress,
  };
}

/**
 * Reads one Runware animation by the task identifier recorded before it was
 * sent. It needs nothing from the model's settings, so an accepted animation
 * is followed to its end whatever happens to the model afterwards.
 */
export async function runwareVideoProgress(jobId: string): Promise<VideoProgress> {
  const { runwareProgress } = await import("@/lib/runware/runware.server");
  const state = await runwareProgress(jobId);
  if (state.state === "processing") return { state: "processing" };
  if (state.state === "failed") {
    return {
      state: "failed",
      errorCode: state.errorCode,
      errorMessage: state.errorMessage,
    };
  }
  return {
    state: "succeeded",
    url: state.url,
    contentType: "video/mp4",
    fileExtension: "mp4",
  };
}

/**
 * An administrator-added Runware animation model. Its task is built only from
 * the stored profile — what a Super Admin stated from the model's
 * documentation — so the chosen length, the card's shape and silence are sent
 * exactly as recorded, or the request is refused before anything is sent.
 */
export function profiledRunwareVideo(key: string, air: string, profile: RunwareVideoProfile): VideoGenerator {
  return {
    key,
    model: air,
    metrics: { quality: 5, cost: 5, speed: 5 },
    durations: () => [...DURATIONS],
    isAvailable: () => Boolean(process.env["RUNWARE_API_KEY"]),
    async start(request: VideoRequest) {
      const { runwareVideoTask } = await import("@/lib/admin/generators/runware-video");
      const taskUUID = request.submissionId ?? crypto.randomUUID();
      const built = runwareVideoTask(air, profile, request, taskUUID);
      if (!built.ok) {
        // Nothing is sent: the model does not offer the length or shape the person chose.
        throw new GeneratorError(built.code, "This engine does not offer the chosen length or shape.", key, true);
      }
      const { runwareTasks, RunwareError } = await import("@/lib/runware/runware.server");
      try {
        await runwareTasks([built.task]);
        return { jobId: taskUUID };
      } catch (err) {
        const known = err instanceof RunwareError ? err : null;
        const failure = new GeneratorError(
          known?.code ?? "generation_failed",
          err instanceof Error ? err.message : "The animation could not be started.",
          key,
          known?.definitelyRejected === true,
        );
        // The provider's status number keeps the failure visible to generator monitoring.
        throw known?.httpStatus != null ? Object.assign(failure, { status: known.httpStatus }) : failure;
      }
    },
    progress: runwareVideoProgress,
  };
}

export const runwareWanFlashGenerator = makeGenerator("rw_wan26_flash");
export const runwarePixverseGenerator = makeGenerator("rw_pixverse_v6");
export const runwareKlingStandardGenerator = makeGenerator("rw_kling3_standard");

export const RUNWARE_VIDEO_GENERATORS: VideoGenerator[] = [
  runwareWanFlashGenerator,
  runwarePixverseGenerator,
  runwareKlingStandardGenerator,
];