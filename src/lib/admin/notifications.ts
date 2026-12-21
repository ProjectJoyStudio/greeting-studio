// Administrative Notifications page: the browser-safe shape of the real notification records
// (notification_jobs with their delivery log). The page only reads what the site has written;
// it creates, sends and deletes nothing.

export const NOTIF_STATUSES = ["pending", "sent", "delivered", "failed", "cancelled"] as const;
export type NotifStatus = (typeof NOTIF_STATUSES)[number];
export const NOTIF_CHANNELS = ["in_app", "email", "sms", "push"] as const;
export type NotifChannel = (typeof NOTIF_CHANNELS)[number];

export const STATUS_TONE: Record<NotifStatus, string> = {
  pending:   "bg-amber-500/15 text-amber-800 dark:text-amber-200 border-amber-500/30",
  sent:      "bg-emerald-500/15 text-emerald-800 dark:text-emerald-200 border-emerald-500/30",
  delivered: "bg-green-600/15 text-green-800 dark:text-green-200 border-green-600/30",
  failed:    "bg-rose-500/15 text-rose-800 dark:text-rose-200 border-rose-500/30",
  cancelled: "bg-zinc-500/15 text-zinc-700 dark:text-zinc-200 border-zinc-500/30",
};

export const NOTIF_PAGE_SIZE = 25;

export interface NotifRow {
  id: string;
  userId: string;
  // The recipient's account address; null when the account no longer exists.
  email: string | null;
  type: string;
  channel: string;
  status: string;
  createdAt: string;
  scheduledFor: string | null;
  sentAt: string | null;
  readAt: string | null;
  // Recorded delivery attempts and the last recorded error, from the delivery log.
  attempts: number;
  lastError: string | null;
  // The stored details of the notification as text; null when the viewer may not see them.
  payload: string | null;
  payloadHidden: boolean;
}

export interface NotifList { rows: NotifRow[]; total: number; page: number; pageSize: number }

export interface NotifStats {
  total: number; read: number; unreadInApp: number;
  byStatus: Record<string, number>; byChannel: Record<string, number>;
  byType: Array<{ type: string; count: number }>;
}

export type NotifResult<T> = { ok: true; data: T } | { ok: false; code: "forbidden" | "unavailable" };

// ---- URL state of the page (every field optional) ----
export type NotifSearch = { tab?: "stats"; status?: string; channel?: string; type?: string; q?: string; from?: string; to?: string; page?: number };

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TYPE = /^[\w.:-]{1,80}$/;

export function readNotifSearch(search: Record<string, unknown>): NotifSearch {
  const out: NotifSearch = {};
  const text = (key: string): string | undefined => {
    const value = search[key];
    return typeof value === "string" && value !== "" ? value : undefined;
  };
  if (text("tab") === "stats") out.tab = "stats";
  const status = text("status");
  if (status && (NOTIF_STATUSES as readonly string[]).includes(status)) out.status = status;
  const channel = text("channel");
  if (channel && (NOTIF_CHANNELS as readonly string[]).includes(channel)) out.channel = channel;
  const type = text("type");
  if (type && TYPE.test(type)) out.type = type;
  const q = text("q");
  if (q) out.q = q.slice(0, 120);
  const from = text("from");
  if (from && DATE.test(from)) out.from = from;
  const to = text("to");
  if (to && DATE.test(to)) out.to = to;
  const page = Number(search["page"]);
  if (Number.isInteger(page) && page > 1 && page <= 100000) out.page = page;
  return out;
}

/** The start of a day and the start of the day after it, in UTC, for a date range filter. */
export function notifRange(from: string | undefined, to: string | undefined): { from: string | null; to: string | null } {
  const start = from && DATE.test(from) ? `${from}T00:00:00.000Z` : null;
  let end: string | null = null;
  if (to && DATE.test(to)) {
    const next = new Date(`${to}T00:00:00.000Z`);
    if (!Number.isNaN(next.getTime())) {
      next.setUTCDate(next.getUTCDate() + 1);
      end = next.toISOString();
    }
  }
  return { from: start, to: end };
}

/**
 * Whether the stored details of a notification are financial (marking expense warnings carry
 * amounts): those are shown to Admins and the Super Admin only, never to an Editor.
 */
export const notifPayloadIsFinancial = (type: string): boolean => type.startsWith("content_marking.") || type.startsWith("provider_finance.") || type.startsWith("accounting.");
