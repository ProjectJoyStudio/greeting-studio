// Administrator read-only view of the verified automatic cleanup history.
// Opening it never triggers or retries any deletion.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export interface CleanupOperationRow {
  id: string;
  entityType: string;
  entityId: string;
  ownerUserId: string | null;
  status: string;
  attempts: number;
  total: number;
  verified: number;
  absent: number;
  protected: number;
  unresolved: number;
  lastRunAt: string | null;
  nextAttemptAt: string | null;
  lastError: string | null;
  isTest: boolean;
  purgeAfter: string | null;
  triggerKind: "automatic" | "manual";
  initiatedBy: string | null;
  initiatedByName: string | null;
  reason: string;
  createdAt: string | null;
}
export interface CleanupSummary {
  completed: number;
  review: number;
  total: number;
  pending: number;
  failed: number;
  notVerified: number;
  lastRunAt: string | null;
  nextRetryAt: string | null;
}
export interface CleanupObjectRow {
  id: string;
  bucket: string;
  keyTail: string;
  role: string;
  status: string;
  attempt: number;
  apiResult: string | null;
  verification: string | null;
  error: string | null;
  lastAttemptAt: string | null;
  nextAttemptAt: string | null;
  history: Array<{ attempt: number; at: string; status: string; apiResult: string | null; verification: string | null; error: string | null }>;
}

type Loose = { from: (t: string) => any; rpc: (f: string, a: Record<string, unknown>) => any };

async function assertAdmin(context: { supabase: unknown; userId: string }) {
  const sb = context.supabase as Loose;
  const { data } = await sb.rpc("is_full_admin", { _user_id: context.userId });
  if (data !== true) throw new Error("forbidden");
}

const STATUS = z.enum(["all", "open", "PENDING", "IN_PROGRESS", "COMPLETED", "FAILED", "NOT_VERIFIED", "RETRY_REQUIRED", "CANCELLED", "review"]);
const filtersSchema = z.object({
  status: STATUS.default("all"),
  page: z.number().int().min(1).max(1000000).default(1),
  query: z.string().trim().max(100).default("").refine(q => q === "" || z.string().uuid().safeParse(q).success, { message: "invalid_search_id" }),
  product: z.enum(["all", "card", "card_draft", "card_order_media", "live_order_music", "live_order", "live_card", "live_animation", "pvg_project", "showcase_file", "template_file"]).default("all"),
  trigger: z.enum(["all", "automatic", "manual"]).default("all"),
  dateFrom: z.string().regex(/^$|^\d{4}-\d{2}-\d{2}$/).default(""),
  dateTo: z.string().regex(/^$|^\d{4}-\d{2}-\d{2}$/).default(""),
  includeTests: z.boolean().default(false),
}).refine(d => [d.dateFrom, d.dateTo].every(date => !date || (Number.isFinite(Date.parse(date + "T00:00:00Z")) && new Date(date + "T00:00:00Z").toISOString().slice(0, 10) === date)), { message: "invalid_date" }).refine(d => !d.dateFrom || !d.dateTo || d.dateFrom <= d.dateTo, { message: "invalid_date_range" });

export const listCleanupOperations = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => filtersSchema.parse(d ?? {}))
  .handler(async ({ context, data }): Promise<{ rows: CleanupOperationRow[]; summary: CleanupSummary | null; total: number; page: number }> => {
    await assertAdmin(context);
    const sb = context.supabase as Loose;
    // Every read uses the caller's session and existing administrator RLS.
    const apply = (q: any, real = false) => {
      if (real || !data.includeTests) q = q.eq("is_test", false);
      // The combined filter excludes PENDING, which has its own dedicated option.
      if (data.status === "open") q = q.in("status", ["IN_PROGRESS", "RETRY_REQUIRED"]);
      else if (data.status === "review") q = q.like("last_error", "needs\\_admin\\_review:%");
      else if (data.status !== "all") q = q.eq("status", data.status);
      if (data.product !== "all") q = q.eq("entity_type", data.product);
      if (data.trigger !== "all") q = q.eq("trigger_kind", data.trigger);
      if (data.dateFrom) q = q.gte("created_at", new Date(data.dateFrom + "T00:00:00Z").toISOString());
      if (data.dateTo) q = q.lt("created_at", new Date(new Date(data.dateTo + "T00:00:00Z").getTime() + 86400000).toISOString());
      if (data.query) {
        // UUID equality avoids unsafe PostgREST expressions and arbitrary wildcard input.
        q = q.or(`id.eq.${data.query},entity_id.eq.${data.query},owner_user_id.eq.${data.query}`);
      }
      return q;
    };
    const counted = await apply(sb.from("cleanup_operations").select("id", { count: "exact", head: true }));
    if (counted.error || counted.count === null) throw new Error("cleanup_count_unavailable");
    const total = Number(counted.count);
    const page = Math.min(data.page, Math.max(1, Math.ceil(total / 20)));
    const offset = (page - 1) * 20;
    const rows: Record<string, unknown>[] = [];
    // Fill only this page even if the service imposes a lower response cap.
    while (rows.length < 20 && offset + rows.length < total) {
      const res = await apply(sb.from("cleanup_operations").select("*")
        .order("created_at", { ascending: false }).order("id", { ascending: false })
        .range(offset + rows.length, offset + 19));
      if (res.error) throw new Error("cleanup_history_unavailable");
      if (!res.data?.length) break;
      rows.push(...res.data);
    }
    const count = async (statuses?: string[], review = false) => {
      let q = apply(sb.from("cleanup_operations").select("id", { count: "exact", head: true }), true);
      if (statuses) q = q.in("status", statuses);
      if (review) q = q.like("last_error", "needs\\_admin\\_review:%");
      const res = await q;
      if (res.error || res.count === null) throw new Error("cleanup_statistics_unavailable");
      return Number(res.count);
    };
    // Exact operation counts, not a truncated history reduced in browser/server memory.
    // Separate requests are deliberately bounded; no fabricated zero on read failure.
    let summary: CleanupSummary | null = null;
    try {
      const [realTotal, pending, failed, notVerified, completed, review] = await Promise.all([
        count(), count(["PENDING", "IN_PROGRESS", "RETRY_REQUIRED"]), count(["FAILED"]),
        count(["NOT_VERIFIED"]), count(["COMPLETED"]), count(undefined, true),
      ]);
      const last = await apply(sb.from("cleanup_operations").select("last_run_at").not("last_run_at", "is", null).order("last_run_at", { ascending: false }).limit(1), true);
      const next = await apply(sb.from("cleanup_operations").select("next_attempt_at").in("status", ["PENDING", "IN_PROGRESS", "RETRY_REQUIRED"]).not("next_attempt_at", "is", null).order("next_attempt_at").limit(1), true);
      if (last.error || next.error) throw new Error("cleanup_statistics_unavailable");
      summary = { total: realTotal, pending, failed, notVerified, completed, review,
        lastRunAt: last.data?.[0]?.last_run_at ?? null, nextRetryAt: next.data?.[0]?.next_attempt_at ?? null };
    } catch { /* The page remains usable; statistics are explicitly unavailable. */ }
    const actorIds = [...new Set(rows.map((r) => r["initiated_by"]).filter((x): x is string => typeof x === "string"))];
    const names = new Map<string, string>();
    if (actorIds.length > 0) {
      const { data: profs } = await sb.from("profiles").select("id, display_name").in("id", actorIds);
      for (const p of (profs ?? []) as Array<{ id: string; display_name: string | null }>) if (p.display_name) names.set(p.id, p.display_name);
    }
    return {
      rows: rows.map((r) => ({
        triggerKind: r["trigger_kind"] === "manual" ? ("manual" as const) : ("automatic" as const),
        initiatedBy: (r["initiated_by"] as string | null) ?? null,
        initiatedByName: typeof r["initiated_by"] === "string" ? (names.get(r["initiated_by"]) ?? null) : null,
        reason: String(r["reason"] ?? ""),
        createdAt: (r["created_at"] as string | null) ?? null,
        id: String(r["id"]),
        entityType: String(r["entity_type"]),
        entityId: String(r["entity_id"]),
        ownerUserId: (r["owner_user_id"] as string | null) ?? null,
        status: String(r["status"]),
        attempts: Number(r["attempts"] ?? 0),
        total: Number(r["objects_total"] ?? 0),
        verified: Number(r["objects_verified"] ?? 0),
        absent: Number(r["objects_absent"] ?? 0),
        protected: Number(r["objects_protected"] ?? 0),
        unresolved: Number(r["objects_unresolved"] ?? 0),
        lastRunAt: (r["last_run_at"] as string | null) ?? null,
        nextAttemptAt: (r["next_attempt_at"] as string | null) ?? null,
        lastError: (r["last_error"] as string | null) ?? null,
        isTest: r["is_test"] === true,
        purgeAfter: (r["purge_after_snapshot"] as string | null) ?? null,
      })),
      summary,
      total,
      page,
    };
  });

export const listCleanupObjects = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ operationId: z.string().uuid() }).parse(d))
  .handler(async ({ context, data }): Promise<CleanupObjectRow[]> => {
    await assertAdmin(context);
    const sb = context.supabase as Loose;
    const [{ data: objs, error }, { data: hist, error: historyError }] = await Promise.all([
      sb.from("cleanup_object_audit").select("*").eq("operation_id", data.operationId).order("created_at"),
      sb.from("cleanup_object_attempts").select("*").eq("operation_id", data.operationId).order("id"),
    ]);
    if (error || historyError) throw new Error("cleanup_details_unavailable");
    const h = (hist ?? []) as Record<string, unknown>[];
    return ((objs ?? []) as Record<string, unknown>[]).map((r) => {
      const key = String(r["object_key"]);
      return {
        id: String(r["id"]),
        bucket: String(r["bucket"]),
        // Owner folder is hidden; only the file name is shown.
        keyTail: key.split("/").slice(-1)[0] ?? "",
        role: String(r["role"]),
        status: String(r["status"]),
        attempt: Number(r["attempt"] ?? 0),
        apiResult: (r["api_result"] as string | null) ?? null,
        verification: (r["verification"] as string | null) ?? null,
        error: (r["error"] as string | null) ?? null,
        lastAttemptAt: (r["last_attempt_at"] as string | null) ?? null,
        nextAttemptAt: (r["next_attempt_at"] as string | null) ?? null,
        history: h
          .filter((x) => x["object_id"] === r["id"])
          .map((x) => ({
            attempt: Number(x["attempt"]),
            at: String(x["executed_at"]),
            status: String(x["status"]),
            apiResult: (x["api_result"] as string | null) ?? null,
            verification: (x["verification"] as string | null) ?? null,
            error: (x["error"] as string | null) ?? null,
          })),
      };
    });
  });
