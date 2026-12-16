// Customer support, stage 8: server functions of the statistics and settings pages.
// Statistics, monitoring, performance, satisfaction and alerts need the individual
// "view statistics" permission (administrators hold it); the action history and the
// settings are for Admin and Super Admin. Changes run as the administrator, so the
// database checks the role again and writes the change to the administrative audit log.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supCodeOf, type SupResult } from "./admin-model";
import type { SupportNeed } from "./admin.server";
import {
  ACTION_SOURCES, ALERT_SWITCHES, RATING_COMMENT_MAX, RETENTION_CATEGORIES, RETENTION_DAYS_MAX, SETTING_LIMITS, STAT_RANGES, statWindow,
  type ActionsPage, type AlertsPage, type MonitorPage, type OperatorPerfPage, type PerformancePage, type Satisfaction, type SettingsPage, type StatsPage,
} from "./stats-model";

const lib = () => import("./stats.server");
type Lib = Awaited<ReturnType<typeof lib>>;
const id = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const period = z.object({ range: z.enum(STAT_RANGES), from: day.optional(), to: day.optional() });
const page = z.number().int().min(1).max(4000);
type Period = z.infer<typeof period>;
const windowOf = (p: Period) => statWindow({ range: p.range, ...(p.from ? { from: p.from } : {}), ...(p.to ? { to: p.to } : {}) });

async function read<T>(userId: string, need: SupportNeed, run: (stats: Lib) => Promise<T>): Promise<SupResult<T>> {
  try {
    await (await import("./admin.server")).requireSupport(userId, need);
    return { ok: true, data: await run(await lib()) };
  } catch (err) {
    return { ok: false, code: supCodeOf(err instanceof Error ? err.message : "") };
  }
}

export const loadSupportStatsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => period.parse(input))
  .handler(async ({ data, context }): Promise<SupResult<StatsPage>> => read(context.userId, "stats", (s) => s.loadStats(windowOf(data))));

export const loadSupportMonitorFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<SupResult<MonitorPage>> => read(context.userId, "stats", (s) => s.loadMonitor()));

export const loadSupportPerformanceFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => period.parse(input))
  .handler(async ({ data, context }): Promise<SupResult<PerformancePage>> => read(context.userId, "stats", async (s) => {
    const window = windowOf(data);
    return { window, operators: await s.loadPerformance(window, null) };
  }));

export const loadSupportOperatorPerfFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => period.extend({ userId: id, page }).parse(input))
  .handler(async ({ data, context }): Promise<SupResult<OperatorPerfPage>> => read(context.userId, "stats", async (s) => {
    const window = windowOf(data);
    const [operators, feedback] = await Promise.all([s.loadPerformance(window, data.userId), s.loadSatisfaction(window, data.userId, data.page)]);
    return { window, operator: operators[0] ?? null, feedback };
  }));

export const loadSupportSatisfactionFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => period.extend({ page }).parse(input))
  .handler(async ({ data, context }): Promise<SupResult<Satisfaction>> => read(context.userId, "stats", (s) => s.loadSatisfaction(windowOf(data), null, data.page)));

export const loadSupportAlertsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<SupResult<AlertsPage>> => read(context.userId, "stats", (s) => s.loadAlerts()));

export const loadSupportActionsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ source: z.enum(ACTION_SOURCES), page }).parse(input))
  .handler(async ({ data, context }): Promise<SupResult<ActionsPage>> => read(context.userId, "admin", (s) => s.loadActions(data.source, data.page)));

export const loadSupportSettingsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<SupResult<SettingsPage>> => read(context.userId, "admin", (s) => s.loadSettingsPage()));

const within = (range: readonly [number, number]) => z.number().int().min(range[0]).max(range[1]);
const days = z.number().int().min(0).max(RETENTION_DAYS_MAX).nullable();

/** `confirmShorter` must be true when a retention period becomes shorter; the database refuses the change otherwise. */
export const saveSupportSettingsStage8Fn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    settings: z.object({
      overdueMinutes: within(SETTING_LIMITS.overdueMinutes), workloadThreshold: within(SETTING_LIMITS.workloadThreshold),
      spendWarnPercent: within(SETTING_LIMITS.spendWarnPercent), cleanupBatch: within(SETTING_LIMITS.cleanupBatch),
      emailTo: z.string().trim().max(200).email().nullable(),
      ...Object.fromEntries(ALERT_SWITCHES.map((key) => [key, z.boolean()])) as Record<(typeof ALERT_SWITCHES)[number], z.ZodBoolean>,
    }),
    retention: z.object(Object.fromEntries(RETENTION_CATEGORIES.map((c) => [c, days])) as Record<(typeof RETENTION_CATEGORIES)[number], typeof days>),
    confirmShorter: z.boolean(),
  }).parse(input))
  .handler(async ({ data, context }): Promise<SupResult<{ saved: true }>> => {
    try {
      await (await import("./admin.server")).requireSupport(context.userId, "admin");
      const s = data.settings;
      const result = await context.supabase.rpc("support_stage8_settings_save", {
        _settings: {
          overdue_minutes: s.overdueMinutes, workload_threshold: s.workloadThreshold, spend_warn_percent: s.spendWarnPercent, cleanup_batch: s.cleanupBatch,
          email_to: s.emailTo, alert_unanswered: s.alertUnanswered, alert_no_operators: s.alertNoOperators, alert_workload: s.alertWorkload,
          alert_failures: s.alertFailures, alert_spending: s.alertSpending, alert_errors: s.alertErrors,
        },
        _retention: data.retention, _confirm: data.confirmShorter,
      });
      if (result.error) throw new Error(result.error.message);
      return { ok: true, data: { saved: true } };
    } catch (err) {
      return { ok: false, code: supCodeOf(err instanceof Error ? err.message : "") };
    }
  });

/** Protects one request (with everything recorded for it) from cleanup, or removes the protection. */
export const setSupportRetentionHoldFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ requestId: id, hold: z.boolean() }).parse(input))
  .handler(async ({ data, context }): Promise<SupResult<{ hold: boolean }>> => {
    try {
      await (await import("./admin.server")).requireSupport(context.userId, "admin");
      const result = await context.supabase.rpc("support_retention_hold", { _request: data.requestId, _hold: data.hold });
      if (result.error) throw new Error(result.error.message);
      return { ok: true, data: { hold: data.hold } };
    } catch (err) {
      return { ok: false, code: supCodeOf(err instanceof Error ? err.message : "") };
    }
  });

/** The customer's own rating of an own completed request. The database checks the owner and the status. */
export const rateSupportRequestFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ requestId: id, rating: z.number().int().min(1).max(5), comment: z.string().trim().max(RATING_COMMENT_MAX) }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: boolean }> => {
    const result = await context.supabase.rpc("support_rate_request", { _request: data.requestId, _rating: data.rating, _comment: data.comment });
    return { ok: !result.error };
  });
