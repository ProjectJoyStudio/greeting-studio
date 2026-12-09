import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const input = z.object({
  base64: z.string().min(16).max(16_000_000),
  mimeType: z.string().min(3).max(80),
  language: z.string().max(8).nullable().optional(),
  /** One id per recording check; a network retry of the same check repeats it. */
  attemptId: z.string().uuid().optional(),
});

const job = z.object({ jobId: z.string().uuid() });

/**
 * Writes down what was said in a short enrollment sample. When every listening
 * engine is busy the check is stored and `queued` is returned instead.
 */
export const hearVoiceSample = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => input.parse(data))
  .handler(async ({ data, context }): Promise<{ text: string | null; queued?: { jobId: string } }> => {
    const { hearSample } = await import("./transcribe-job.server");
    try {
      return await hearSample(context.userId, { ...data, attemptId: data.attemptId ?? crypto.randomUUID() });
    } catch {
      return { text: null };
    }
  });

/** The words a stored listening check heard, once it has finished. */
export const heardVoiceSample = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => job.parse(data))
  .handler(async ({ data, context }) => {
    const { heardText } = await import("./transcribe-job.server");
    return heardText(context.userId, data.jobId);
  });

/** The person stopped waiting for a stored listening check. */
export const dropVoiceSampleCheck = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => job.parse(data))
  .handler(async ({ data, context }) => {
    const { dropSampleCheck } = await import("./transcribe-job.server");
    return dropSampleCheck(context.userId, data.jobId);
  });
