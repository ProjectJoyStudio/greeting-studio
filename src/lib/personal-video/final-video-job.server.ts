// Server-only: the final film of a personal video greeting as a job of the
// shared generation queue.
//
// The paid film record (pvg_videos) stays the single life of the film; the
// queue only decides WHEN it is sent. Everything needed to send it later, with
// no customer request, is in the film's immutable request snapshot as durable
// file references — signed addresses are made afresh at the moment of sending.
//
// submission_state of a pending film:
//   paid        — bought, not yet in the queue;
//   queued      — waits for a generator; nothing was sent (this file);
//   dispatching — a place is held and the request is going out;
//   accepted / uncertain — at the provider, followed by reconcileVideo.

import type { JobOutcome, JobRun } from "@/lib/generation-queue/queue.server";
import { isQueueSignal, submissionEvidence } from "@/lib/admin/generators/failover";
import { activeJob } from "@/lib/generation-queue/context.server";

export const FINAL_VIDEO_FUNCTION = "personal_video.final_video";
const AUDIO_BUCKET = "generated-audio";

export interface FileRef {
  bucket: string;
  path: string;
}

/** A durable, unsigned pointer to a stored file. Never a signed address. */
export const storedRef = (file: FileRef) => `stored://${file.bucket}/${file.path}`;

const fileRef = (value: unknown): FileRef | null => {
  const v = value as { bucket?: unknown; path?: unknown } | null;
  return v && typeof v.bucket === "string" && v.bucket && typeof v.path === "string" && v.path
    ? { bucket: v.bucket, path: v.path }
    : null;
};

/**
 * The sound one film is built from, kept as the film's own file: the greeting
 * exactly as it was spoken, followed by silence up to the chosen length. A
 * film that waits in the queue therefore keeps its sound even when the
 * customer makes a new greeting voice meanwhile. Null when it cannot be kept.
 */
export async function prepareRenderAudio(args: {
  projectId: string;
  userId: string;
  spokenSeconds: number;
  duration: number;
}): Promise<FileRef | null> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await supabaseAdmin
      .from("pvg_voiceovers")
      .select("storage_bucket, storage_path, mime_type")
      .eq("project_id", args.projectId)
      .maybeSingle();
    const voice = data as { storage_bucket: string | null; storage_path: string | null; mime_type: string | null } | null;
    if (!voice?.storage_path) return null;
    const bucket = voice.storage_bucket ?? AUDIO_BUCKET;
    const { pvgSignedUrl, readPvgFile, storePvgFile } = await import("./storage.server");

    let bytes: Uint8Array | null = null;
    let mimeType = voice.mime_type || "audio/mpeg";
    let extension = voice.storage_path.split(".").pop()?.toLowerCase() || "mp3";
    if (args.duration > args.spokenSeconds + 0.25) {
      const url = await pvgSignedUrl(bucket, voice.storage_path, 600, { userId: args.userId, projectId: args.projectId });
      if (url) {
        const { padAudioToDuration } = await import("./generator/audio-tail.server");
        const padded = await padAudioToDuration(url, args.spokenSeconds, args.duration);
        if (padded) {
          bytes = padded.bytes;
          mimeType = padded.mimeType;
          extension = padded.extension;
        }
      }
    }
    // Nothing to add (or the file cannot be extended safely): the greeting as it is.
    bytes ??= await readPvgFile(bucket, voice.storage_path);
    if (!bytes || bytes.byteLength === 0) return null;
    if (!/^[a-z0-9]{2,5}$/.test(extension)) extension = "mp3";
    const id = crypto.randomUUID().slice(0, 12);
    return await storePvgFile({
      projectId: args.projectId, userId: args.userId, stage: "working",
      fileName: `render-audio-${id}.${extension}`, bytes, contentType: mimeType,
      legacyBucket: AUDIO_BUCKET, legacyPath: `${args.userId}/${args.projectId}/render-${id}.${extension}`,
    });
  } catch (err) {
    console.error("The sound of a film could not be prepared; nothing was charged.", err);
    return null;
  }
}

interface FilmRecord {
  id: string;
  project_id: string;
  user_id: string;
  status: string;
  submission_state: string | null;
  credits_charged: number;
  error_code: string | null;
  request_snapshot: unknown;
}

/** Sends one queued film to exactly one generator, or leaves it in line. */
export async function finalVideoJob(run: JobRun): Promise<JobOutcome> {
  const videoId = String((run.input as { videoId?: unknown } | null)?.videoId ?? "");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { VIDEO_COLUMNS, refundVideo } = await import("./video-render.server");
  type VideoRow = import("./video-render.server").VideoRow;
  const { data } = await supabaseAdmin
    .from("pvg_videos")
    .select(`${VIDEO_COLUMNS}, request_snapshot`)
    .eq("id", videoId)
    .maybeSingle();
  const row = data as unknown as (FilmRecord & VideoRow) | null;
  if (!row || row.user_id !== run.ownerId) return { status: "failed", code: "not_found" };

  // From here on the film's own record answers: it is followed by reconcileVideo.
  const tracked = (state: string): JobOutcome => ({ status: "completed", result: { videoId, state } });
  if (row.status === "failed") return { status: "failed", code: row.error_code ?? "failed", result: { videoId } };
  if (row.status !== "pending") return tracked(row.status);
  // Only a film nobody has started to send is taken — never a second request.
  if (row.submission_state !== "queued") return tracked(row.submission_state ?? "tracked");

  /** Nothing reached a provider: the film ends and its credits go back, as before. */
  const closeUnsent = async (code: string, message: string): Promise<JobOutcome> => {
    await supabaseAdmin
      .from("pvg_videos")
      .update({ status: "failed", submission_state: "rejected", error_code: code, error_message: message.slice(0, 300) } as never)
      .eq("id", row.id)
      .eq("status", "pending");
    try {
      await refundVideo(row, code);
    } catch {
      /* left charged and visible; the reconcile pass returns it */
    }
    return { status: "failed", code, result: { videoId } };
  };

  const snap = (row.request_snapshot ?? {}) as Record<string, unknown>;
  const image = fileRef(snap["image"]);
  const audio = fileRef(snap["audio"]);
  const prompt = typeof snap["prompt"] === "string" ? snap["prompt"] : "";
  const audioSeconds = Number(snap["audioSeconds"] ?? 0);
  if (!image || !audio || !prompt || !(audioSeconds > 0)) {
    return closeUnsent("source_unavailable", "The saved film request cannot be read; nothing was sent.");
  }
  // Fresh, short-lived addresses for this very send.
  const { pvgSignedUrl } = await import("./storage.server");
  const { pvgSignedUrlTtl } = await import("./env.server");
  const owner = { userId: row.user_id, projectId: row.project_id };
  const imageUrl = await pvgSignedUrl(image.bucket, image.path, pvgSignedUrlTtl(), owner);
  const audioUrl = await pvgSignedUrl(audio.bucket, audio.path, pvgSignedUrlTtl(), owner);
  if (!imageUrl || !audioUrl) {
    return closeUnsent("source_unavailable", "A source file of the film is no longer available; nothing was sent.");
  }

  const { data: dispatchCfg } = await supabaseAdmin
    .from("pvg_dispatch_config")
    .select("callback_base_url")
    .eq("id", true)
    .maybeSingle();
  const base = (dispatchCfg as { callback_base_url: string | null } | null)?.callback_base_url;
  const webhookUrl = base ? `${base.replace(/\/$/, "")}/api/public/pvg-provider-callback?op=${row.id}` : null;

  const { startFinalVideo, PvgSubmissionUncertain, PvgStageError } = await import("./generator/pipeline.server");
  let claimed = false;
  try {
    const started = await startFinalVideo({
      jobId: row.id,
      prompt,
      imageUrl,
      audioUrl,
      audioSeconds,
      ...(typeof snap["seed"] === "number" ? { seed: snap["seed"] } : {}),
      route: snap["route"] === "scene" ? "scene" : "person",
      webhookUrl,
      beforeSubmit: async (attempt) => {
        // The durable checkpoint: taken once from "queued"; a further engine
        // follows only after the previous one certainly refused the film.
        const { data: marked, error } = await supabaseAdmin
          .from("pvg_videos")
          .update({
            submission_state: "dispatching",
            video_generator_key: attempt.engineKey,
            video_generator_model: attempt.model,
            video_prediction_id: attempt.predictionId,
            dispatch_fingerprint: attempt.fingerprint,
            dispatched_at: new Date().toISOString(),
            // An added model's provider, exact version and adapter settings are on
            // record before anything is sent (model and setting names only).
            ...(attempt.adapter ? { video_generator_adapter: attempt.adapter } : {}),
          } as never)
          .eq("id", row.id)
          .eq("status", "pending")
          .eq("submission_state", claimed ? "dispatching" : "queued")
          .select("id")
          .maybeSingle();
        if (error || !marked) {
          throw Object.assign(new Error("submission_checkpoint_failed"), { notSent: true, code: "checkpoint_failed" });
        }
        claimed = true;
      },
    });
    const accepted = await supabaseAdmin
      .from("pvg_videos")
      .update({
        submission_state: "accepted",
        status: "processing",
        prediction_id: started.predictionId,
        generator_key: started.engineKey,
        generator_model: started.model,
        video_prediction_id: started.predictionId,
        video_generator_key: started.engineKey,
        video_generator_model: started.model,
      } as never)
      .eq("id", row.id)
      .eq("status", "pending");
    if (accepted.error) throw new Error("accepted_checkpoint_failed");
    return tracked("accepted");
  } catch (err) {
    const uncertain = err instanceof PvgSubmissionUncertain;
    // Waiting for a generator (or simply not sent while the job may still
    // wait): the film goes back in line with its original turn. A queue signal
    // is raised only before a request leaves, and an earlier engine of this
    // run can only have refused the film outright — so nothing is in flight.
    const mayWait = isQueueSignal(err) || (submissionEvidence(err) === "not_sent" && Boolean(activeJob()?.holdSeconds));
    if (!uncertain && mayWait) {
      if (claimed) {
        await supabaseAdmin
          .from("pvg_videos")
          .update({
            submission_state: "queued",
            video_generator_key: null,
            video_generator_model: null,
            video_prediction_id: null,
            dispatch_fingerprint: null,
            dispatched_at: null,
          })
          .eq("id", row.id)
          .eq("status", "pending")
          .eq("submission_state", "dispatching");
      }
      throw err;
    }
    if (uncertain || (claimed && !(err instanceof PvgStageError))) {
      // The provider may have the film: never sent again, never refunded here.
      await supabaseAdmin
        .from("pvg_videos")
        .update({ submission_state: "uncertain", error_code: "submission_uncertain" })
        .eq("id", row.id)
        .eq("status", "pending");
      return tracked("uncertain");
    }
    return closeUnsent("engine_error", err instanceof Error ? err.message : "The engine refused the request.");
  }
}
