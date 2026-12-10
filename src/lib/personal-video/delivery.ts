// Client-safe rules of the finished-film access window. The database
// (pvg_begin_download) is authoritative; these helpers only describe it.

/** Customer access to a finished film: exactly 7 days after the first download. */
export const PVG_ACCESS_DAYS = 7;
export const PVG_ACCESS_MS = PVG_ACCESS_DAYS * 24 * 60 * 60 * 1000;

export type PvgDeliveryStatus = "not_delivered" | "available" | "downloaded" | "access_expired";

export function pvgAccessExpiry(firstDownloadAt: string | Date): Date {
  return new Date(new Date(firstDownloadAt).getTime() + PVG_ACCESS_MS);
}

export function pvgAccessOpen(accessExpiresAt: string | null, now: Date = new Date()): boolean {
  return accessExpiresAt !== null && now.getTime() < new Date(accessExpiresAt).getTime();
}

/**
 * When the owner's access to a finished film really ends: the 7-day window,
 * or — only after an administrator gave the film back — the retention
 * deadline recorded at the first download, when that is later. Neither date
 * is moved by a restore.
 */
export function pvgAccessEnd(
  accessExpiresAt: string | null,
  accessRestoredAt: string | null,
  retentionDeadline: string | null,
): string | null {
  if (!accessExpiresAt) return null;
  if (accessRestoredAt && retentionDeadline && new Date(retentionDeadline).getTime() > new Date(accessExpiresAt).getTime()) {
    return retentionDeadline;
  }
  return accessExpiresAt;
}

/** Whole days left, rounded up ("5 more days"); 0 once expired. */
export function pvgDaysLeft(accessExpiresAt: string, now: Date = new Date()): number {
  const ms = new Date(accessExpiresAt).getTime() - now.getTime();
  return ms <= 0 ? 0 : Math.ceil(ms / (24 * 60 * 60 * 1000));
}

/** Delivery state of one film, as Storage Admin shows it. */
export function pvgDeliveryStatus(args: {
  videoId: string;
  videoStatus: string;
  videoDeliveredAt: string | null;
  deliveredVideoId: string | null;
  firstDownloadAt: string | null;
  accessExpiresAt: string | null;
  now?: Date;
}): PvgDeliveryStatus {
  const now = args.now ?? new Date();
  if (args.deliveredVideoId === args.videoId && args.firstDownloadAt) {
    return pvgAccessOpen(args.accessExpiresAt, now) ? "downloaded" : "access_expired";
  }
  if (args.videoDeliveredAt) return "downloaded";
  return args.videoStatus === "ready" ? "available" : "not_delivered";
}

/** Downloaded file name: always ends with ".mp4". */
export function pvgDownloadName(recipient: string | null | undefined): string {
  const base = (recipient ?? "")
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `project-joy-${base || "greeting"}.mp4`;
}
