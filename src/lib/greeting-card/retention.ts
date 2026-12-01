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
