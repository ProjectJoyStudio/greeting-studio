// What a customer is told when a finished file may not leave yet because a required AI marking
// is not there (order 30.2). Client-safe: the server sends only the kind, the page shows the
// translated message and the recovery actions. A held file never costs credits and never needs
// to be made again: the original stays stored and its marking is completed on the server.
//   preparing — the marking is being made now, or is about to be
//   delayed   — it could not be made yet and will be tried again (or waits for the service)
//   failed    — it could not be made; the administration has to look at it
export const HOLD_KINDS = ["preparing", "delayed", "failed"] as const;
export type HoldKind = (typeof HOLD_KINDS)[number];

const PREFIX = "marking_hold:";
export const holdCode = (kind: HoldKind): string => `${PREFIX}${kind}`;

// Finds a hold in an error thrown by a server function, an error code or a plain kind.
export function holdKindOf(value: unknown): HoldKind | null {
  const text = value instanceof Error ? value.message : typeof value === "string" ? value : "";
  const at = text.indexOf(PREFIX);
  const kind = at >= 0 ? text.slice(at + PREFIX.length).split(/[^a-z]/)[0] : text;
  return (HOLD_KINDS as readonly string[]).includes(kind ?? "") ? (kind as HoldKind) : null;
}

export interface HoldFacts {
  // The reason the release check gave.
  reason: string;
  // The marking record has used up its attempts.
  exhausted: boolean;
  // The background job of the file, when there is one.
  job: { status: string; waitsForApproval: boolean } | null;
}

const IN_PROGRESS = new Set(["no_decision", "pending", "processing", "marked_file_missing"]);

export function classifyHold(facts: HoldFacts): HoldKind {
  // A person has to decide, or every attempt is used up: waiting alone changes nothing.
  if (facts.reason === "needs_review" || facts.exhausted) return "failed";
  if (facts.job && (facts.job.status === "failed" || facts.job.status === "cancelled")) return "failed";
  // Earlier files wait until the administration approves their processing.
  if (facts.job?.waitsForApproval) return "delayed";
  if (IN_PROGRESS.has(facts.reason)) return "preparing";
  // A failed attempt that will be repeated, an unavailable service, an origin record still to be restored.
  return "delayed";
}
