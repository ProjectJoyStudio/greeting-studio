import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { sectionPrefixes, type ActivityDetail, type ActivityPage, type ActivityRow } from "./activity-log";

// Access, the Editor's financial exclusion, search, totals and paging are all decided by the
// database functions admin_activity_*; they run as the signed-in employee.

const filtersSchema = z.object({
  employee: z.string().max(200).optional(),
  customer: z.string().max(80).optional(),
  action: z.string().max(200).optional(),
  section: z.string().max(60).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  page: z.number().int().min(1).max(1_000_000).optional(),
});

const fail = (error: { code?: string }): never => {
  throw new Error(error.code === "42501" ? "forbidden" : "activity_unavailable");
};

const text = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);

/** One page of 20 records, newest first, with the total of matching records. */
export const listAdminActivityPage = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => filtersSchema.parse(input ?? {}))
  .handler(async ({ data, context }): Promise<ActivityPage> => {
    const section = data.section ? sectionPrefixes(data.section) : null;
    if (data.section && !section) return { total: 0, full: false, rows: [] };
    const { data: result, error } = await context.supabase.rpc("admin_activity_page", {
      _page: data.page ?? 1,
      ...(data.employee ? { _employee: data.employee } : {}),
      ...(data.customer ? { _customer: data.customer } : {}),
      ...(data.action ? { _action: data.action } : {}),
      ...(section ? { _prefixes: section.prefixes, _exclude: section.exclude } : {}),
      ...(data.from ? { _from: data.from } : {}),
      ...(data.to ? { _to: data.to } : {}),
    });
    if (error) fail(error);
    const page = (result ?? {}) as { total?: unknown; full?: unknown; rows?: unknown };
    const rows = Array.isArray(page.rows) ? (page.rows as Record<string, unknown>[]) : [];
    return {
      total: Number(page.total ?? 0) || 0,
      full: page.full === true,
      rows: rows.map(
        (r): ActivityRow => ({
          id: String(r["id"]),
          created_at: String(r["created_at"]),
          action: String(r["action"] ?? ""),
          entity_type: String(r["entity_type"] ?? ""),
          entity_id: text(r["entity_id"]),
          actor_user_id: text(r["actor_user_id"]),
          actor_name: text(r["actor_name"]),
          actor_email: text(r["actor_email"]),
          affected_user_id: text(r["affected_user_id"]),
          affected_email: text(r["affected_email"]),
        }),
      ),
    };
  });

/** Action types present in the history the caller may see. */
export const listAdminActivityActions = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<string[]> => {
    const { data, error } = await context.supabase.rpc("admin_activity_actions");
    if (error) fail(error);
    return Array.isArray(data) ? data.map(String) : [];
  });

/** Previous and new values of one record; null when the record is not available to the caller. */
export const getAdminActivityDetail = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<ActivityDetail | null> => {
    const { data: result, error } = await context.supabase.rpc("admin_activity_detail", { _id: data.id });
    if (error) fail(error);
    if (!result || typeof result !== "object" || Array.isArray(result)) return null;
    const detail = result as { previous_data?: unknown; new_data?: unknown; redacted?: unknown };
    const show = (value: unknown): string | null => (value === null || value === undefined ? null : JSON.stringify(value, null, 2));
    return { previous_data: show(detail.previous_data), new_data: show(detail.new_data), redacted: detail.redacted === true };
  });
