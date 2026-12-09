import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { QueuedJobStatus } from "./client";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * How one of the signed-in customer's own queued generations is doing. While
 * the page is open this also lets the job run as soon as it is its turn.
 */
export const getGenerationJob = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { jobId: string }) => {
    const jobId = String(input?.jobId ?? "");
    if (!UUID.test(jobId)) throw new Error("invalid_job");
    return { jobId };
  })
  .handler(async ({ data, context }): Promise<QueuedJobStatus> => {
    const { jobForOwner } = await import("./queue.server");
    const view = await jobForOwner(context.userId, data.jobId);
    if (!view) return { jobId: data.jobId, status: "failed", code: "not_found" };
    return {
      jobId: view.jobId,
      status: view.status === "submitting" ? "processing" : view.status === "cancelled" ? "failed" : view.status,
      code: view.code,
    };
  });

/** The customer's generations that are still waiting or being made, so a reopened page can pick them up. */
export const listOpenGenerationJobs = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { functionIds: string[]; subject?: string }) => ({
    functionIds: (Array.isArray(input?.functionIds) ? input.functionIds : [])
      .filter((id): id is string => typeof id === "string" && /^[a-z_]+\.[a-z_]+$/.test(id))
      .slice(0, 10),
    subject: typeof input?.subject === "string" && input.subject ? input.subject.slice(0, 80) : null,
  }))
  .handler(async ({ data, context }) => {
    const { openJobsOfOwner } = await import("./queue.server");
    return { jobs: await openJobsOfOwner(context.userId, data.functionIds, data.subject) };
  });

/**
 * A generated text of one order that finished while the customer was away and
 * has not been shown yet, or the request that is still waiting for it.
 */
export const getPendingGeneratedText = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { functionIds: string[]; subject: string }) => ({
    functionIds: (Array.isArray(input?.functionIds) ? input.functionIds : [])
      .filter((id): id is string => typeof id === "string" && /^[a-z_]+\.[a-z_]+$/.test(id))
      .slice(0, 5),
    subject: typeof input?.subject === "string" ? input.subject.slice(0, 80) : "",
  }))
  .handler(async ({ data, context }) => {
    const { pendingTextOf } = await import("./queue.server");
    return pendingTextOf(context.userId, data.functionIds, data.subject);
  });

/** The customer's screen confirms that it has shown a generated result. */
export const acknowledgeGeneratedText = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { jobId: string }) => {
    const jobId = String(input?.jobId ?? "");
    if (!UUID.test(jobId)) throw new Error("invalid_job");
    return { jobId };
  })
  .handler(async ({ data, context }) => {
    const { markDelivered } = await import("./queue.server");
    await markDelivered(context.userId, data.jobId);
    return { ok: true as const };
  });
