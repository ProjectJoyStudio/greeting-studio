// Greeting Calendar settings (order 19): browser-safe types, allowed ranges and the
// rules for conflicting values. The database function greeting_calendar_save_settings
// applies the same ranges and rules; these copies only give the form immediate feedback.

/** Whole-number settings and their allowed range. */
export const SETTING_NUMBERS = {
  max_events: [1, 5000],
  message_max: [20, 500],
  schedule_batch: [1, 5000],
  claim_batch: [1, 200],
  send_concurrency: [1, 50],
  // The scheduler stops waiting for one run after five seconds.
  run_budget_ms: [500, 4500],
  rate_per_minute: [1, 10000],
  max_attempts: [1, 10],
  retry_base_seconds: [5, 3600],
  lease_seconds: [30, 3600],
  critical_delay_minutes: [1, 1440],
  alert_idle_minutes: [2, 1440],
  alert_delay_minutes: [1, 1440],
  alert_queue_size: [1, 1000000],
  alert_failures: [1, 100000],
} as const;
export type SettingNumber = keyof typeof SETTING_NUMBERS;
export const SETTING_NUMBER_KEYS = Object.keys(SETTING_NUMBERS) as SettingNumber[];
export const SETTING_FLAGS = ["scheduler_enabled", "delivery_enabled", "activations_enabled"] as const;
export type SettingFlag = (typeof SETTING_FLAGS)[number];
/** Notification history retention in months; null keeps the history without a time limit. */
export const RETENTION_MONTHS = [6, 240] as const;

export type CalendarSettings = Record<SettingNumber, number> & Record<SettingFlag, boolean> & { history_retention_months: number | null };

export type SettingsConflict = "provider_missing" | "delivery_needs_scheduler" | "concurrency_over_batch" | "lease_too_short" | "delay_order";

/** The first combination of values that cannot work together, or null. */
export function settingsConflict(s: CalendarSettings, providerReady: boolean): SettingsConflict | null {
  if (s.delivery_enabled && !providerReady) return "provider_missing";
  if (s.delivery_enabled && !s.scheduler_enabled) return "delivery_needs_scheduler";
  if (s.send_concurrency > s.claim_batch) return "concurrency_over_batch";
  // A reminder must stay reserved for longer than one run can last, or it would be taken twice.
  if (s.lease_seconds * 1000 < s.run_budget_ms + 30000) return "lease_too_short";
  if (s.alert_delay_minutes > s.critical_delay_minutes) return "delay_order";
  return null;
}

export type CalendarSettingsView = {
  settings: CalendarSettings;
  version: number;
  updatedAt: string;
  emailProvider: string;
  /** An email service is connected for reminders. */
  providerReady: boolean;
  ackSecretReady: boolean;
  lastRunAt: string | null;
  lastCleanupAt: string | null;
  lastCleanupRemoved: number;
};
export type SettingsSaveCode = SettingsConflict | "forbidden" | "stale" | "invalid" | "failed";
export type SettingsSaveResult = { ok: true; changed: number } | { ok: false; code: SettingsSaveCode; field?: string | undefined };
