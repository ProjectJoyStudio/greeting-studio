// Explicit retirement, never creation/rejection. No manual early override.
export const DRAFT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export function draftRetentionReached(deletedAt: string | null, purgeAfter: string | null, now: Date): boolean {
  if (!deletedAt || !purgeAfter) return false;
  const start = Date.parse(deletedAt);
  const end = Date.parse(purgeAfter);
  return Number.isFinite(start) && Number.isFinite(end) && end === start + DRAFT_RETENTION_MS && end <= now.getTime();
}