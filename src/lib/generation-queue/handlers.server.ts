// Which product code runs a queued job of each function. Every entry calls the
// product's own existing workflow — its reservations, storage and credit rules
// stay where they are; the queue only decides WHEN the job runs.
//
// A function listed here is a partition of the shared queue. To add one: make
// the product code callable with (input, owner) and no request, let queue
// signals (failover.ts isQueueSignal) pass through its error handling
// untouched, and register it below.
import type { JobHandler, JobOutcome } from "./queue.server";

type Loader = () => Promise<JobHandler>;

const fromDto = (result: { ok: boolean; error?: string }): JobOutcome =>
  result.ok
    ? { status: "completed", result }
    : { status: "failed", code: result.error ?? "failed", result };

const memoryBook: Loader = async () => async (run) => {
  const kind = (run.input as { kind?: unknown } | null)?.kind;
  if (kind === "improve") {
    const { memoryBookImproveJob } = await import("@/lib/memory-book/improve.functions");
    return fromDto(await memoryBookImproveJob(run));
  }
  const { memoryBookDesignJob } = await import("@/lib/memory-book/designs.functions");
  return fromDto(await memoryBookDesignJob(run));
};

const LOADERS: Record<string, Loader> = {
  "greeting_cards.image": async () => {
    const { cardImageJob } = await import("@/lib/greeting-card/card-image.server");
    return (run) => cardImageJob(run.input, run.ownerId);
  },
  // Create Card and Live Cards share this writer; the job records which product asked.
  "greeting_cards.greeting_text": async () => {
    const { composeGreetingJob } = await import("@/lib/greeting-card/greeting-compose.server");
    return (run) => composeGreetingJob(run.input, run.ownerId);
  },
  "live_cards.start_image": async () => {
    const { liveImageJob } = await import("@/lib/live-cards/live-image.server");
    return (run) => liveImageJob(run.input, run.ownerId);
  },
  "personal_video.greeting_text": async () => {
    const { greetingTextJob } = await import("@/lib/personal-video/text-jobs.server");
    return (run) => greetingTextJob(run.input);
  },
  "personal_video.greeting_shorten": async () => {
    const { greetingShortenJob } = await import("@/lib/personal-video/text-jobs.server");
    return (run) => greetingShortenJob(run.input);
  },
  // The paid film: its own record stays its single life; the job only sends it.
  "personal_video.final_video": async () => {
    const { finalVideoJob } = await import("@/lib/personal-video/final-video-job.server");
    return finalVideoJob;
  },
  "personal_video.voice": async () => {
    const { voiceJob } = await import("@/lib/personal-video/voice/voice-job.server");
    return voiceJob;
  },
  "personal_video.transcription": async () => {
    const { transcriptionJob } = await import("@/lib/personal-video/voice/transcribe-job.server");
    return transcriptionJob;
  },
  "memory_book.cover": memoryBook,
  "memory_book.leaf_design": memoryBook,
};

/** The functions served by the shared queue. */
export const QUEUED_FUNCTIONS = Object.keys(LOADERS);

export async function handlerFor(functionId: string): Promise<JobHandler | null> {
  const load = LOADERS[functionId];
  return load ? load() : null;
}
