// Administrative Notifications page, server side: reads the real notification records through
// two read-only database functions (server rights; the page's caller is checked before).
import { NOTIF_PAGE_SIZE, notifPayloadIsFinancial, type NotifList, type NotifRow, type NotifStats } from "./notifications";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;
type Row = Record<string, unknown>;
async function service(): Promise<Loose> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}
const text = (value: unknown): string | null => (typeof value === "string" && value ? value : null);

export interface NotifFilters { status: string | null; channel: string | null; type: string | null; q: string | null; from: string | null; to: string | null }

/** `full` = the viewer is an Admin or the Super Admin; an Editor never gets financial details. */
export async function listNotifications(filters: NotifFilters, page: number, full: boolean): Promise<NotifList> {
  const db = await service();
  const { data, error } = await db.rpc("admin_notifications_list", {
    p_status: filters.status, p_channel: filters.channel, p_type: filters.type, p_from: filters.from, p_to: filters.to, p_search: filters.q,
    p_limit: NOTIF_PAGE_SIZE, p_offset: (page - 1) * NOTIF_PAGE_SIZE,
  });
  if (error || !data) throw new Error("unavailable");
  const rows = ((Array.isArray(data.rows) ? data.rows : []) as Row[]).map((r): NotifRow => {
    const type = String(r["notification_type"] ?? "");
    const hidden = !full && notifPayloadIsFinancial(type);
    const payload = r["payload"] && typeof r["payload"] === "object" && Object.keys(r["payload"] as object).length > 0 ? JSON.stringify(r["payload"], null, 2) : null;
    return {
      id: String(r["id"]), userId: String(r["user_id"]), email: text(r["email"]), type, channel: String(r["channel"] ?? ""), status: String(r["status"] ?? ""),
      createdAt: String(r["created_at"]), scheduledFor: text(r["scheduled_for"]), sentAt: text(r["sent_at"]), readAt: text(r["read_at"]),
      attempts: Number(r["attempts"] ?? 0), lastError: text(r["last_error"]),
      payload: hidden ? null : payload, payloadHidden: hidden && payload !== null,
    };
  });
  return { rows, total: Number(data.total ?? 0), page, pageSize: NOTIF_PAGE_SIZE };
}

export async function notificationStats(from: string | null, to: string | null): Promise<NotifStats> {
  const db = await service();
  const { data, error } = await db.rpc("admin_notifications_stats", { p_from: from, p_to: to });
  if (error || !data) throw new Error("unavailable");
  const counts = (value: unknown): Record<string, number> =>
    Object.fromEntries(Object.entries((value && typeof value === "object" ? value : {}) as Row).map(([k, v]) => [k, Number(v ?? 0)]));
  return {
    total: Number(data.total ?? 0), read: Number(data.read ?? 0), unreadInApp: Number(data.unread_in_app ?? 0),
    byStatus: counts(data.by_status), byChannel: counts(data.by_channel),
    byType: ((Array.isArray(data.by_type) ? data.by_type : []) as Row[]).map((t) => ({ type: String(t["type"] ?? ""), count: Number(t["count"] ?? 0) })),
  };
}
