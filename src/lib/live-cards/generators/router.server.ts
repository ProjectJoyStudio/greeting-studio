// The single internal routing layer. Everything in the application asks this
// module for a picture; it decides which engine runs, in which order, and
// silently moves to the next one when an engine is unavailable or fails.

import {
  configuredImageGenerators,
  configuredVideoGenerators,
  disabledGenerators,
  routingStrategy,
} from "../env.server";
import {
  GeneratorError,
  isTerminal,
  type ImageGenerator,
  type ImageRequest,
  type VideoGenerator,
  type VideoProgress,
  type VideoRequest,
} from "./contracts.server";
import { fluxProGenerator, fluxUltraGenerator } from "./replicate-image.server";
import { wanImageToVideoGenerator } from "./replicate-video.server";
import { RUNWARE_VIDEO_GENERATORS } from "./runware-video.server";

/**
 * Applies the administrator's Generator Control Centre settings to one new
 * request: engines switched off are skipped, the chosen primary leads and a
 * backup only follows when automatic failover is on.
 */
async function orderByAdmin<T extends { key: string }>(
  functionId: string,
  engines: T[],
): Promise<T[]> {
  try {
    const { generatorOrder } = await import("@/lib/admin/generators/runtime.server");
    const order = await generatorOrder(
      functionId,
      engines.map((e) => e.key),
    );
    return order.map((key) => engines.find((e) => e.key === key)).filter((e): e is T => Boolean(e));
  } catch {
    // The saved configuration is the source of truth. If it cannot be read,
    // nothing is started implicitly.
    return [];
  }
}

/** The durable identity of one job and how long it may wait for a generator. */
export type JobSlot = {
  functionId: string;
  jobKey: string;
  waitMs?: number;
  holdSeconds?: number;
};

/**
 * Runs the request inside a shared place of the engine. Nothing is sent
 * without the place: if the limiter itself cannot be loaded, the job is
 * refused before the provider is contacted.
 */
async function withSlot<T>(key: string, slot: JobSlot, run: () => Promise<T>): Promise<T> {
  let limiter: typeof import("@/lib/admin/generators/runtime.server").withGeneratorSlot;
  try {
    limiter = (await import("@/lib/admin/generators/runtime.server")).withGeneratorSlot;
  } catch {
    throw new GeneratorError("capacity_unavailable", "Generator capacity could not be coordinated.", key, true);
  }
  return limiter(key, run, slot);
}

/** Registered image engines. Add, remove or replace entries here only. */
const IMAGE_GENERATORS: ImageGenerator[] = [fluxUltraGenerator, fluxProGenerator];

/** Registered animation engines. Add, remove or replace entries here only. */
const VIDEO_GENERATORS: VideoGenerator[] = [
  wanImageToVideoGenerator,
  ...RUNWARE_VIDEO_GENERATORS,
];

/** Builds the engine of one administrator-added animation model, if it has a usable profile. */
async function addedVideoEngine(
  record: import("@/lib/admin/generators/custom").CustomGeneratorRecord,
): Promise<VideoGenerator | null> {
  const profile = record.profile;
  if (record.contract === "runware_video" && profile?.kind === "runware_video" && profile.v === 1) {
    const { profiledRunwareVideo } = await import("./runware-video.server");
    return profiledRunwareVideo(record.key, record.model, profile);
  }
  if (record.contract !== "replicate_video" || profile?.kind !== "replicate_video" || profile.v !== 1) return null;
  const { profiledReplicateVideo } = await import("./replicate-video.server");
  return profiledReplicateVideo(record.key, record.model, profile);
}

/** Built-in engines plus the added models a Super Admin switched on for animation. */
export async function resolveVideoEngines(): Promise<VideoGenerator[]> {
  const builtIn = resolveVideoGenerators();
  try {
    const { customGeneratorsFor } = await import("@/lib/admin/generators/runtime.server");
    const added = await Promise.all((await customGeneratorsFor("live_cards.animation")).map(addedVideoEngine));
    const disabled = disabledGenerators();
    return [
      ...builtIn,
      ...added.filter((g): g is VideoGenerator => Boolean(g) && !disabled.includes(g!.key) && g!.isAvailable()),
    ];
  } catch {
    return builtIn;
  }
}

export function listVideoGenerators(): VideoGenerator[] {
  return VIDEO_GENERATORS.filter((g) => !disabledGenerators().includes(g.key) && g.isAvailable());
}

function rankVideo(a: VideoGenerator, b: VideoGenerator, strategy: string): number {
  if (strategy === "cost") return a.metrics.cost - b.metrics.cost;
  if (strategy === "speed") return b.metrics.speed - a.metrics.speed;
  return b.metrics.quality - a.metrics.quality;
}

/** Ordered list of animation engines this environment may use for one request. */
export function resolveVideoGenerators(): VideoGenerator[] {
  const available = listVideoGenerators();
  const configured = configuredVideoGenerators();
  const strategy = routingStrategy();
  if (configured.length) {
    const ordered = configured
      .map((key) => available.find((g) => g.key === key))
      .filter((g): g is VideoGenerator => Boolean(g));
    if (ordered.length) return ordered;
  }
  if (strategy === "configured") return available;
  return [...available].sort((a, b) => rankVideo(a, b, strategy));
}

/** Animation lengths the active engine offers — the interface never hardcodes them. */
export function availableDurations(): number[] {
  const engine = resolveVideoGenerators()[0];
  return engine ? engine.durations() : [];
}

export type RoutedAnimation = {
  jobId: string;
  generatorKey: string;
  generatorModel: string;
};

/** Recorded before an engine is contacted; a failure here means nothing is sent. */
export type VideoSubmissionCheckpoint = (attempt: {
  generatorKey: string;
  generatorModel: string;
  submissionId: string;
}) => Promise<void>;

/**
 * Hands the animation to the best available engine. The next engine is tried
 * only after a confirmed rejection; an uncertain outcome (timeout, lost
 * response, 5xx) stops immediately so paid work is never duplicated.
 *
 * `job` carries the animation's own record id. When every permitted engine is
 * busy and the job may wait (holdSeconds), a GeneratorError "generator_queued"
 * is raised: nothing was sent and the job keeps its turn in the shared queue.
 */
export async function startVideoRequest(
  request: VideoRequest,
  checkpoint: VideoSubmissionCheckpoint | undefined,
  job: { id: string; waitMs?: number; holdSeconds?: number },
): Promise<RoutedAnimation> {
  const slot: JobSlot = {
    functionId: "live_cards.animation",
    jobKey: `live_cards.animation:${job.id}`,
    ...(job.waitMs !== undefined ? { waitMs: job.waitMs } : {}),
    ...(job.holdSeconds !== undefined ? { holdSeconds: job.holdSeconds } : {}),
  };
  const engines = await orderByAdmin("live_cards.animation", await resolveVideoEngines());
  if (!engines.length) {
    throw new GeneratorError("no_generator", "No animation engine is available right now.", "-", true);
  }
  let lastError: GeneratorError | null = null;
  for (const engine of engines) {
    const submissionId = crypto.randomUUID();
    if (checkpoint) {
      await checkpoint({ generatorKey: engine.key, generatorModel: engine.model, submissionId });
    }
    try {
      const accepted = await withSlot(engine.key, slot, () => engine.start({ ...request, submissionId }));
      return { jobId: accepted.jobId, generatorKey: engine.key, generatorModel: engine.model };
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      const notSent = (err as { notSent?: boolean } | null)?.notSent === true;
      lastError =
        err instanceof GeneratorError
          ? err
          : new GeneratorError(
              notSent && code ? code : "unknown",
              err instanceof Error ? err.message : "Unexpected error.",
              engine.key,
              // A job refused for lack of a place was never sent to the provider.
              // "job_in_progress" is different: the job is being handled elsewhere,
              // so it is neither refused nor resent.
              code !== "job_in_progress" &&
                (code === "queue_full" || code === "queue_timeout" || notSent),
            );
      // A queued job waits for whichever permitted engine frees up first.
      if (lastError.code === "generator_queued" || lastError.code === "job_in_progress") break;
      if (!lastError.rejected || isTerminal(lastError.code)) break;
    }
  }
  throw (
    lastError ?? new GeneratorError("generation_failed", "The animation could not be started.", "-", true)
  );
}

/**
 * Reads the progress of an accepted animation from the engine that owns it.
 * `recordedModel` is the model identifier stored with the animation when it
 * was sent; it decides which provider is asked, not the model's settings now.
 */
export async function pollVideoRequest(
  generatorKey: string,
  jobId: string,
  recordedModel?: string | null,
): Promise<VideoProgress> {
  let engine: VideoGenerator | null = VIDEO_GENERATORS.find((g) => g.key === generatorKey) ?? null;
  if (!engine && generatorKey.startsWith("cx_")) {
    // An accepted animation is followed to its end even after its model was
    // switched off or retired for new jobs.
    const { customGenerator } = await import("@/lib/admin/generators/runtime.server");
    const record = await customGenerator(generatorKey).catch(() => null);
    const { modelIdProblem } = await import("@/lib/admin/generators/custom");
    if (modelIdProblem("Runware", recordedModel || record?.model || "") === null) {
      // A Runware animation is read by its recorded task alone, so editing the
      // model's settings or making it a draft cannot lose a paid animation.
      const { runwareVideoProgress } = await import("./runware-video.server");
      return runwareVideoProgress(jobId);
    }
    engine = record ? await addedVideoEngine(record) : null;
  }
  if (!engine) {
    return {
      state: "failed",
      errorCode: "no_generator",
      errorMessage: "The engine is no longer available.",
    };
  }
  return engine.progress(jobId);
}

function rank(a: ImageGenerator, b: ImageGenerator, strategy: string): number {
  if (strategy === "cost") return a.metrics.cost - b.metrics.cost;
  if (strategy === "speed") return b.metrics.speed - a.metrics.speed;
  return b.metrics.quality - a.metrics.quality;
}

/** Ordered list of engines this environment may use for one request. */
export function resolveImageGenerators(): ImageGenerator[] {
  const disabled = disabledGenerators();
  const available = IMAGE_GENERATORS.filter((g) => !disabled.includes(g.key) && g.isAvailable());
  const configured = configuredImageGenerators();
  const strategy = routingStrategy();

  if (configured.length) {
    const ordered = configured
      .map((key) => available.find((g) => g.key === key))
      .filter((g): g is ImageGenerator => Boolean(g));
    if (ordered.length) return ordered;
  }
  if (strategy === "configured") return available;
  return [...available].sort((a, b) => rank(a, b, strategy));
}

export type RoutedImage = {
  url: string;
  contentType: string;
  fileExtension: string;
  generatorKey: string;
  generatorModel: string;
};

/**
 * Runs the request through the best available engine. Another engine follows
 * only when the one before it certainly did not take the work.
 */
export async function routeImageRequest(request: ImageRequest, jobId: string): Promise<RoutedImage> {
  const { mayFailover } = await import("@/lib/admin/generators/failover");
  const slot: JobSlot = { functionId: "live_cards.start_image", jobKey: `live_cards.start_image:${jobId}` };
  const engines = await orderByAdmin("live_cards.start_image", resolveImageGenerators());
  if (!engines.length) {
    throw new GeneratorError("no_generator", "No image engine is available right now.", "-");
  }

  let lastError: GeneratorError | null = null;
  for (const engine of engines) {
    try {
      const output = await withSlot(engine.key, slot, () => engine.generate(request));
      return { ...output, generatorKey: engine.key, generatorModel: engine.model };
    } catch (err) {
      lastError =
        err instanceof GeneratorError
          ? err
          : new GeneratorError(
              "unknown",
              err instanceof Error ? err.message : "Unexpected error.",
              engine.key,
            );
      if (isTerminal(lastError.code) || !mayFailover(err)) break;
    }
  }
  throw (
    lastError ?? new GeneratorError("generation_failed", "The picture could not be created.", "-")
  );
}
