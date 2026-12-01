// Create Card 7-day retention rules (pure, shared by server code and tests).
export const CARD_RETENTION_KEY = "create_card_retention_days";
export const DEFAULT_CARD_RETENTION_DAYS = 7;
const DAY = 86_400_000;

export type RetentionRow = {
  deleted_at: string | null;
  delivered_at: string | null;
  purge_after: string | null;
  retention_started_at: string | null;
};

/**
 * The countdown starts once — at download or deletion, whichever comes first —
 * and is never restarted by a later deletion or a recovery.
 */
export function startRetention(row: Pick<RetentionRow, "purge_after" | "retention_started_at">, now: Date, days: number) {
  if (row.retention_started_at && row.purge_after) {
    return { retention_started_at: row.retention_started_at, purge_after: row.purge_after };
  }
  return { retention_started_at: now.toISOString(), purge_after: new Date(now.getTime() + days * DAY).toISOString() };
}

export type RecoveryDecision = "ok" | "not_needed" | "expired" | "no_deadline";

/** A card can be recovered only while its deadline is still in the future. */
export function recoveryDecision(row: RetentionRow, now: Date): RecoveryDecision {
  if (!row.deleted_at && !row.delivered_at) return "not_needed";
  if (!row.purge_after) return "no_deadline";
  const t = Date.parse(row.purge_after);
  if (!Number.isFinite(t) || t <= now.getTime()) return "expired";
  return "ok";
}

// ---------------------------------------------------------------------------
// Global admin-configured periods (hours), one value for every customer.
// ---------------------------------------------------------------------------
export const COMPLETED_RETENTION_KEY = "create_card_completed_retention";
export const DELETED_RETENTION_KEY = "create_card_deleted_retention";
export const DEFAULT_RETENTION_HOURS = 7 * 24;
/** 100 years: long periods (10 years and more) are allowed on purpose. */
export const MAX_RETENTION_HOURS = 100 * 365 * 24;
const HOUR = 3_600_000;

export type RetentionKind = "completed" | "deleted";
export type RetentionUnit = "hours" | "days" | "months" | "years";
export const UNIT_HOURS: Record<RetentionUnit, number> = { hours: 1, days: 24, months: 30 * 24, years: 365 * 24 };

export function toHours(amount: number, unit: RetentionUnit): number {
  return Math.round(amount * UNIT_HOURS[unit]);
}

export function validRetentionHours(h: unknown): number | null {
  const n = Math.round(Number(h));
  return Number.isFinite(n) && n >= 1 && n <= MAX_RETENTION_HOURS ? n : null;
}

/** First download or share: starts once, never restarted by later ones. */
export function startCompletedRetention(row: Pick<RetentionRow, "purge_after" | "retention_started_at">, now: Date, hours: number) {
  if (row.retention_started_at && row.purge_after) {
    return { retention_started_at: row.retention_started_at, purge_after: row.purge_after };
  }
  return { retention_started_at: now.toISOString(), purge_after: new Date(now.getTime() + hours * HOUR).toISOString() };
}

/**
 * Deletion starts the trash period at deletion time. An earlier, shorter
 * deadline (from a download) is kept, so deletion never extends storage.
 */
export function startDeletedRetention(row: Pick<RetentionRow, "purge_after" | "retention_started_at">, now: Date, hours: number) {
  const fromDeletion = now.getTime() + hours * HOUR;
  const existing = row.purge_after ? Date.parse(row.purge_after) : NaN;
  const purge = Number.isFinite(existing) && existing < fromDeletion ? existing : fromDeletion;
  return { retention_started_at: row.retention_started_at ?? now.toISOString(), purge_after: new Date(purge).toISOString() };
}
