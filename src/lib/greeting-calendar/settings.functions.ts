// Greeting Calendar settings (order 19): the "Calendar Settings" admin page. Admin and
// Super Admin only, checked on the server for reading and again by the database for saving.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { CalResult } from "./admin-model";
import {
  RETENTION_MONTHS, SETTING_NUMBERS, settingsConflict,
  type CalendarSettingsView, type SettingNumber, type SettingsConflict, type SettingsSaveResult,
} from "./settings-model";

const num = (key: SettingNumber) => z.number().int().min(SETTING_NUMBERS[key][0]).max(SETTING_NUMBERS[key][1]);
const settings = z.object({
  max_events: num("max_events"), message_max: num("message_max"), schedule_batch: num("schedule_batch"), claim_batch: num("claim_batch"),
  send_concurrency: num("send_concurrency"), run_budget_ms: num("run_budget_ms"), rate_per_minute: num("rate_per_minute"),
  max_attempts: num("max_attempts"), retry_base_seconds: num("retry_base_seconds"), lease_seconds: num("lease_seconds"),
  critical_delay_minutes: num("critical_delay_minutes"), alert_idle_minutes: num("alert_idle_minutes"),
  alert_delay_minutes: num("alert_delay_minutes"), alert_queue_size: num("alert_queue_size"), alert_failures: num("alert_failures"),
  scheduler_enabled: z.boolean(), delivery_enabled: z.boolean(), activations_enabled: z.boolean(),
  history_retention_months: z.number().int().min(RETENTION_MONTHS[0]).max(RETENTION_MONTHS[1]).nullable(),
});

export const loadCalendarSettingsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<CalResult<CalendarSettingsView>> => {
    try {
      await (await import("./access.server")).requireAccessAdmin(context.userId);
      return { ok: true, data: await (await import("./settings.server")).loadCalendarSettings() };
    } catch (err) {
      return { ok: false, code: err instanceof Error && err.message === "forbidden" ? "forbidden" : "unavailable" };
    }
  });

const CONFLICTS: readonly SettingsConflict[] = ["provider_missing", "delivery_needs_scheduler", "concurrency_over_batch", "lease_too_short", "delay_order"];

/** Saves the settings as the administrator: the database checks the role, validates and writes the audit record. */
export const saveCalendarSettingsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ settings, version: z.number().int().min(1) }).parse(input))
  .handler(async ({ data, context }): Promise<SettingsSaveResult> => {
    try {
      await (await import("./access.server")).requireAccessAdmin(context.userId);
      // Email delivery cannot be switched on while no email service is connected.
      const current = await (await import("./settings.server")).loadCalendarSettings();
      const conflict = settingsConflict(data.settings, current.providerReady);
      if (conflict) return { ok: false, code: conflict };
      const { data: saved, error } = await context.supabase.rpc("greeting_calendar_save_settings", { _settings: data.settings, _version: data.version });
      if (error) return { ok: false, code: error.code === "42501" ? "forbidden" : "failed" };
      const result = saved as { ok?: boolean; error?: string; field?: string; changed?: number } | null;
      if (result?.ok) return { ok: true, changed: result.changed ?? 0 };
      if (result?.error === "stale") return { ok: false, code: "stale" };
      if (result?.error === "invalid") return { ok: false, code: "invalid", field: result.field };
      const known = CONFLICTS.find((c) => c === result?.error);
      return { ok: false, code: known ?? "failed" };
    } catch (err) {
      return { ok: false, code: err instanceof Error && err.message === "forbidden" ? "forbidden" : "failed" };
    }
  });
