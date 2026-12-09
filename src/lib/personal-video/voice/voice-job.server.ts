// Server-only: the greeting voice of a personal video greeting as a job of the
// shared generation queue. The existing voice code runs unchanged — the same
// routing for library, personal and cloned voices, the same storage of the
// finished audio in the order's own voice record.
import type { JobOutcome, JobRun, JobView } from "@/lib/generation-queue/queue.server";
import { isQueueSignal, submissionEvidence } from "@/lib/admin/generators/failover";
import type { PvgVoiceover } from "./catalog";

export const VOICE_FUNCTION = "personal_video.voice";

export interface VoiceJobInput {
  projectId: string;
  text: string;
  voiceId: string;
  language: string;
}

export async function voiceJob(run: JobRun): Promise<JobOutcome> {
  const input = run.input as VoiceJobInput;
  const { isSuperseded } = await import("@/lib/generation-queue/queue.server");
  // A newer voice request of the same order replaces this one: an older job
  // that only now gets its turn never overwrites the newer greeting voice.
  if (await isSuperseded(run.jobId)) return { status: "failed", code: "voice_superseded" };

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin
    .from("pvg_projects")
    .select("user_id, deleted_at, delivered_at")
    .eq("id", input.projectId)
    .maybeSingle();
  const project = data as { user_id: string; deleted_at: string | null; delivered_at: string | null } | null;
  // A removed or already delivered greeting is read-only: nothing is spoken for it.
  if (!project || project.user_id !== run.ownerId || project.deleted_at || project.delivered_at) {
    return { status: "failed", code: "voice_project_unavailable" };
  }

  try {
    const { generateVoiceover } = await import("./voice.server");
    const made = await generateVoiceover({
      projectId: input.projectId,
      userId: run.ownerId,
      text: input.text,
      voiceId: input.voiceId,
      language: input.language,
      // Checked again right before the audio is stored.
      keep: async () => !(await isSuperseded(run.jobId)),
    });
    // "Completed" only after the audio and its record were stored.
    return { status: "completed", result: { generatedAt: made.generatedAt } };
  } catch (err) {
    // Waiting for a studio, or not sent at all: the queue decides what follows.
    if (isQueueSignal(err) || submissionEvidence(err) === "not_sent") throw err;
    const code = err instanceof Error && err.message ? err.message : "voice_failed";
    return { status: "failed", code: code.slice(0, 80) };
  }
}

/**
 * The customer's answer for a stored voice job. A finished job is answered
 * from the saved voice of the order — nothing is spoken again.
 */
export async function voiceoverFromJob(
  view: JobView,
  projectId: string,
): Promise<{ voiceover: PvgVoiceover | null; queued?: { jobId: string } }> {
  if (view.status === "waiting" || view.status === "submitting") {
    return { voiceover: null, queued: { jobId: view.jobId } };
  }
  if (view.status !== "completed") throw new Error(view.code || "voice_service_unavailable");
  const { readVoiceover } = await import("./voice.server");
  return { voiceover: await readVoiceover(projectId) };
}
