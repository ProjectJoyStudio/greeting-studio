import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import { clampDuration, videoCredits } from "./video-setup";
import type { PvsVideoSetup } from "./video-setup";
import { normalizeMusicSettings, type PvgMusicSettings } from "@/lib/music/types";
import { writeGreeting, type GreetingTask } from "./video-setup.server";

/** Stores the settings of the preparation page — no credits are ever moved. */
export const savePvgVideoSetup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (
      input: {
        projectId: string;
        music?: PvgMusicSettings | undefined;
        actionDescription?: string | undefined;
      } & Partial<PvsVideoSetup>,
    ) => input,
  )
  .handler(async ({ data, context }) => {
    // Music belongs to the whole video and never changes the credit cost.
    const music = normalizeMusicSettings(data.music);
    const seconds = clampDuration(data.durationSeconds);
    const { error } = await context.supabase
      .from("pvg_projects")
      .update({
        video_duration_seconds: seconds,
        greeting_mode: data.greetingMode === "keywords" ? "keywords" : "manual",
        greeting_text: data.greetingText ?? "",
        greeting_keywords: data.greetingKeywords ?? "",
        scene_sounds: false,
        ...(data.actionDescription === undefined
          ? {}
          : { action_description: data.actionDescription.slice(0, 2000) }),
        ...(data.music ? { music_settings: music as unknown as Record<string, never> } : {}),
        workflow_step: "video",
        order_cost: videoCredits(seconds, (await (await import("@/lib/pricing/products.server")).productPrices()).pvg.final_per_second),
      })
      .eq("id", data.projectId)
      .is("deleted_at", null);
    if (error) throw new Error(error.message);
    const { recordVersion } = await import("./order.server");
    const version = await recordVersion(data.projectId);
    return { saved: true as const, version, savedAt: new Date().toISOString() };
  });

/** Project Joy writes, shortens or expands the greeting for the chosen length. */
export const composePvgGreeting = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: {
      task: GreetingTask;
      text?: string | undefined;
      keywords?: string | undefined;
      recipientName?: string | undefined;
      occasion?: string | undefined;
      durationSeconds: number;
      language?: string | undefined;
      /** One id per click; a network retry of the same click repeats it. */
      attemptId?: string | undefined;
      /** The order the text is written for, so a finished text finds its way back. */
      projectId?: string | undefined;
    }) => input,
  )
  .handler(async ({ data, context }): Promise<{ text: string; queued?: { jobId: string }; jobId?: string }> => {
    const args = {
      task: data.task,
      text: data.text ?? "",
      keywords: data.keywords ?? "",
      recipientName: data.recipientName ?? "",
      occasion: data.occasion ?? "",
      durationSeconds: data.durationSeconds,
      language: data.language ?? "English",
    };
    try {
      const { runQueuedJob } = await import("@/lib/generation-queue/queue.server");
      const { textFromJob } = await import("./text-jobs.server");
      const view = await runQueuedJob({
        functionId: "personal_video.greeting_text",
        ownerId: context.userId,
        product: "pvg",
        subject: /^[0-9a-f-]{36}$/i.test(data.projectId ?? "") ? data.projectId! : null,
        attemptId: /^[0-9a-f-]{36}$/i.test(data.attemptId ?? "") ? data.attemptId! : crypto.randomUUID(),
        input: args,
      });
      const answer = textFromJob(view);
      if (answer) return answer;
    } catch {
      /* the queue could not store the request: write it directly, as before */
    }
    return { text: await writeGreeting(args) };
  });
