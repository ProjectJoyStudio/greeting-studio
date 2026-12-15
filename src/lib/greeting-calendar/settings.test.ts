import { describe, expect, it } from "vitest";
import { settingsConflict, type CalendarSettings } from "./settings-model";

const base: CalendarSettings = {
  max_events: 500, message_max: 500, schedule_batch: 500, claim_batch: 20, send_concurrency: 5, run_budget_ms: 4000, rate_per_minute: 60,
  max_attempts: 4, retry_base_seconds: 60, lease_seconds: 120, critical_delay_minutes: 10, alert_idle_minutes: 10, alert_delay_minutes: 5,
  alert_queue_size: 500, alert_failures: 5, scheduler_enabled: false, delivery_enabled: false, activations_enabled: true, history_retention_months: null,
};

describe("calendar settings conflicts", () => {
  it("accepts the default values", () => {
    expect(settingsConflict(base, false)).toBeNull();
  });
  it("refuses email delivery while no email service is connected", () => {
    expect(settingsConflict({ ...base, scheduler_enabled: true, delivery_enabled: true }, false)).toBe("provider_missing");
  });
  it("refuses email delivery without the scheduler", () => {
    expect(settingsConflict({ ...base, delivery_enabled: true }, true)).toBe("delivery_needs_scheduler");
  });
  it("refuses more parallel sends than one batch holds", () => {
    expect(settingsConflict({ ...base, send_concurrency: 21 }, true)).toBe("concurrency_over_batch");
  });
  it("refuses a reservation shorter than one run plus thirty seconds", () => {
    expect(settingsConflict({ ...base, lease_seconds: 33 }, true)).toBe("lease_too_short");
  });
  it("refuses a warning delay above the critical delay", () => {
    expect(settingsConflict({ ...base, alert_delay_minutes: 11 }, true)).toBe("delay_order");
  });
});
