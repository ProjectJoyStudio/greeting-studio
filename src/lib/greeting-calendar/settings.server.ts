// Greeting Calendar settings (order 19), server side: reading the saved settings for
// the admin page. Saving is not here: it runs as the administrator through the
// database function greeting_calendar_save_settings, which checks the role, the
// ranges and the conflicts and writes the audit record.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { ackSecret } from "./ack-token.server";
import { reminderEmailProvider } from "./email-provider.server";
import { SETTING_FLAGS, SETTING_NUMBER_KEYS, type CalendarSettings, type CalendarSettingsView } from "./settings-model";

export async function loadCalendarSettings(): Promise<CalendarSettingsView> {
  const [config, state] = await Promise.all([
    supabaseAdmin.from("greeting_calendar_reminder_config").select("*").eq("id", true).maybeSingle(),
    supabaseAdmin.from("greeting_calendar_reminder_state").select("last_run_at, last_cleanup_at, last_cleanup_removed").eq("id", true).maybeSingle(),
  ]);
  if (config.error || !config.data || state.error) throw new Error("unavailable");
  const row = config.data;
  const settings = { history_retention_months: row.history_retention_months } as CalendarSettings;
  for (const key of SETTING_NUMBER_KEYS) settings[key] = row[key];
  for (const key of SETTING_FLAGS) settings[key] = row[key];
  return {
    settings,
    version: row.version,
    updatedAt: row.updated_at,
    emailProvider: row.email_provider,
    providerReady: reminderEmailProvider(row.email_provider) !== null,
    ackSecretReady: ackSecret() !== null,
    lastRunAt: state.data?.last_run_at ?? null,
    lastCleanupAt: state.data?.last_cleanup_at ?? null,
    lastCleanupRemoved: state.data?.last_cleanup_removed ?? 0,
  };
}
