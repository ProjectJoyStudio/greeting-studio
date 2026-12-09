// How long a generation request may wait for a free generator BEFORE it is
// handed to a provider. This is never a limit on the generation itself: a
// request a generator has taken runs to its end however long that takes.
//
// The durations are owner-approved and stored per function in
// generator_queue_config.wait_seconds; the values below are the approved
// defaults and the list of functions a Super Admin may adjust.

const HOUR = 60 * 60;

export const MIN_WAIT_SECONDS = 5 * 60;
export const MAX_WAIT_SECONDS = 7 * 24 * HOUR;

export interface WaitLimitDef {
  functionId: string;
  /** The owner-approved duration. */
  approvedSeconds: number;
  /** Saved for later: the function is not served by the shared queue yet. */
  futureOnly?: boolean;
}

export const WAIT_LIMITS: WaitLimitDef[] = [
  { functionId: "greeting_cards.image", approvedSeconds: 6 * HOUR },
  // Create Card and Live Cards share this writer.
  { functionId: "greeting_cards.greeting_text", approvedSeconds: 1 * HOUR },
  { functionId: "live_cards.start_image", approvedSeconds: 6 * HOUR },
  { functionId: "live_cards.animation", approvedSeconds: 6 * HOUR },
  { functionId: "personal_video.start_scene", approvedSeconds: 6 * HOUR },
  { functionId: "personal_video.final_video", approvedSeconds: 6 * HOUR },
  { functionId: "personal_video.voice", approvedSeconds: 2 * HOUR },
  { functionId: "personal_video.transcription", approvedSeconds: 2 * HOUR },
  { functionId: "personal_video.greeting_text", approvedSeconds: 1 * HOUR },
  { functionId: "personal_video.greeting_shorten", approvedSeconds: 1 * HOUR },
  // Page enhancement runs as a job of these two functions.
  { functionId: "memory_book.cover", approvedSeconds: 6 * HOUR },
  { functionId: "memory_book.leaf_design", approvedSeconds: 6 * HOUR },
  { functionId: "shared_music.composition", approvedSeconds: 6 * HOUR, futureOnly: true },
  { functionId: "shared_music.lyrics", approvedSeconds: 6 * HOUR, futureOnly: true },
];

export const isWaitLimitFunction = (id: string): boolean => WAIT_LIMITS.some((d) => d.functionId === id);

/** A whole number of seconds inside the allowed range, or null. */
export function validWaitSeconds(value: unknown): number | null {
  const n = typeof value === "number" ? value : Number.NaN;
  return Number.isInteger(n) && n >= MIN_WAIT_SECONDS && n <= MAX_WAIT_SECONDS ? n : null;
}

export interface WaitLimitRow {
  functionId: string;
  seconds: number;
  approvedSeconds: number;
  futureOnly: boolean;
}

/** The stored durations, with the approved value wherever nothing valid is stored. */
export function waitLimitRows(stored: unknown): WaitLimitRow[] {
  const map = stored && typeof stored === "object" ? (stored as Record<string, unknown>) : {};
  return WAIT_LIMITS.map((def) => ({
    functionId: def.functionId,
    seconds: validWaitSeconds(map[def.functionId]) ?? def.approvedSeconds,
    approvedSeconds: def.approvedSeconds,
    futureOnly: def.futureOnly === true,
  }));
}
