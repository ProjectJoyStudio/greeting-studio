// Server-only: the personal video greeting texts as jobs of the shared
// generation queue. Both run the existing writing code unchanged.
import type { JobOutcome, JobView } from "@/lib/generation-queue/queue.server";

/** Writes, shortens or expands the greeting for the chosen film length. */
export async function greetingTextJob(input: unknown): Promise<JobOutcome> {
  const { writeGreeting } = await import("./video-setup.server");
  const text = await writeGreeting(input as Parameters<typeof writeGreeting>[0]);
  return { status: "completed", result: { text } };
}

/** Shortens a greeting so it can be spoken inside the available time. */
export async function greetingShortenJob(input: unknown): Promise<JobOutcome> {
  const { shortenToBudget } = await import("./voice/fit.server");
  const args = input as { text: string; budgetSeconds: number; language: string };
  return { status: "completed", result: { text: await shortenToBudget(args.text, args.budgetSeconds, args.language) } };
}

/**
 * The customer's answer for a stored text job, or null when the job ended
 * without a text — the caller then uses its ordinary direct path.
 */
export function textFromJob(view: JobView): { text: string; queued?: { jobId: string }; jobId?: string } | null {
  if (view.status === "waiting" || view.status === "submitting") return { text: "", queued: { jobId: view.jobId } };
  const text = (view.result as { text?: unknown } | null)?.text;
  return typeof text === "string" && text ? { text, jobId: view.jobId } : null;
}
