import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { HeardSample, ListeningCheck } from "./listening";

const promptKey = z.enum(["sample1", "sample2"]);

const input = z.object({
  base64: z.string().min(16).max(16_000_000),
  mimeType: z.string().min(3).max(80),
  language: z.string().max(8).nullable().optional(),
  /** One id per recording check; a network retry of the same check repeats it. */
  attemptId: z.string().uuid().optional(),
  /** The order the recording is made in, when it is made inside one. */
  projectId: z.string().uuid().nullable().optional(),
  /** Which sentence was read aloud. */
  promptKey: promptKey.optional(),
});

const lookup = z.union([
  z.object({ attemptId: z.string().uuid() }),
  z.object({ projectId: z.string().uuid().nullable(), promptKey }),
]);

const attempt = z.object({ attemptId: z.string().uuid() });

/**
 * Writes down what was said in a short enrollment sample. When every listening
 * engine is busy the check is stored and `queued` is returned instead.
 */
export const hearVoiceSample = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => input.parse(data))
  .handler(async ({ data, context }): Promise<HeardSample> => {
    const { hearSample } = await import("./transcribe-job.server");
    try {
      return await hearSample(context.userId, { ...data, attemptId: data.attemptId ?? crypto.randomUUID() });
    } catch {
      return { text: null };
    }
  });

/**
 * Where a listening check stands: one named check, or the newest one of this
 * order and sentence that the customer has not been shown yet. Nothing is
 * listened to again.
 */
export const getVoiceSampleCheck = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => lookup.parse(data))
  .handler(async ({ data, context }): Promise<{ check: ListeningCheck | null }> => {
    const { listeningCheck } = await import("./transcribe-job.server");
    try {
      return { check: await listeningCheck(context.userId, data) };
    } catch {
      return { check: null };
    }
  });

/** The person stopped waiting for a stored listening check. */
export const dropVoiceSampleCheck = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => attempt.parse(data))
  .handler(async ({ data, context }) => {
    const { dropSampleCheck } = await import("./transcribe-job.server");
    return dropSampleCheck(context.userId, data.attemptId);
  });

/** The screen has shown the outcome of a listening check. */
export const acknowledgeVoiceSampleCheck = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => attempt.parse(data))
  .handler(async ({ data, context }) => {
    const { acknowledgeCheck } = await import("./transcribe-job.server");
    await acknowledgeCheck(context.userId, data.attemptId);
    return { ok: true as const };
  });
