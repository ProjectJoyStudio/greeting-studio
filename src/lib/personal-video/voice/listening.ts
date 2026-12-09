// Client-safe shapes of a voice-sample listening check.

export type ListeningStatus = "waiting" | "processing" | "completed" | "unavailable" | "cancelled" | "needs_review";

/** What the customer's screen may know about one listening check. */
export interface ListeningCheck {
  attemptId: string;
  status: ListeningStatus;
  text: string | null;
  language: string | null;
  promptKey: string;
}

export interface HeardSample {
  text: string | null;
  attemptId?: string;
  status?: ListeningStatus;
  /** Set when every listening engine was busy: the check is stored and waits. */
  queued?: { jobId: string };
}

export const listeningOpen = (status: ListeningStatus) => status === "waiting" || status === "processing";
