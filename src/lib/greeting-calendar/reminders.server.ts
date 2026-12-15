// Greeting Calendar reminders: one worker run and the email acknowledgement.
// All schedule decisions (which events are due, hourly slots, end of day, retries,
// rate limit, leases) are made by the database functions; this file only delivers
// what it was handed and reports the provider's answer. It runs with server rights
// and is reached only from the authenticated scheduler callback and from the
// token-checked acknowledgement functions.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { ackSecret, ackToken, readAckToken } from "./ack-token.server";
import { reminderEmailProvider, type ReminderEmailProvider, type ReminderSendResult } from "./email-provider.server";
import { buildReminderEmail } from "./reminder-email";

// The database arguments are nullable; the generated types call them plain strings.
const orNull = (value: string | null) => value as unknown as string;

type Tick = {
  enabled: boolean; delivery_enabled: boolean; provider: string; site_url: string;
  claim_batch: number; send_concurrency: number; run_budget_ms: number;
  skipped?: boolean; scheduled?: number; recovered?: number;
};
type Job = {
  id: string; lease: string; occurrence_id: string; email: string; language: string;
  recipient_name: string; occasion: string; occurrence_date: string; timezone: string;
  first_reminder_at: string; scheduled_for: string; slot: number; attempt: number;
};
export type ReminderRunSummary = {
  enabled: boolean; delivery: "off" | "no_provider" | "on";
  scheduled: number; recovered: number; claimed: number; submitted: number; failed: number; skipped: number;
};

async function deliver(job: Job, reminderText: string, provider: ReminderEmailProvider, siteUrl: string, secret: string): Promise<"submitted" | "failed" | "skipped"> {
  // Last check right before submission: acknowledged, edited, deleted or expired reminders stop here.
  const go = await supabaseAdmin.rpc("greeting_calendar_confirm_send", { _id: job.id, _lease: job.lease });
  if (go.error) throw new Error(go.error.message);
  if (go.data !== true) return "skipped";

  const message = buildReminderEmail({
    language: job.language,
    message: reminderText,
    occurrenceDate: job.occurrence_date,
    scheduledFor: job.scheduled_for,
    timezone: job.timezone,
    calendarUrl: `${siteUrl}/dashboard/calendar`,
    acknowledgeUrl: `${siteUrl}/calendar/acknowledge/${ackToken(job.occurrence_id, secret)}`,
  });
  let result: ReminderSendResult;
  try {
    result = await provider.send({ to: job.email, subject: message.subject, html: message.html, text: message.text, language: message.language, idempotencyKey: job.id });
  } catch (error) {
    // The request may have reached the provider: never sent again, recorded as unconfirmed.
    result = { outcome: "unknown", errorKind: "exception", error: error instanceof Error ? error.message : "send failed" };
  }
  const done = await supabaseAdmin.rpc("greeting_calendar_complete", {
    _id: job.id,
    _lease: job.lease,
    _outcome: result.outcome,
    _provider: provider.id,
    _message_id: orNull(result.outcome === "submitted" ? result.messageId : null),
    _error_kind: orNull(result.outcome === "submitted" ? null : result.errorKind),
    _error: orNull(result.outcome === "submitted" ? null : result.error),
  });
  if (done.error) throw new Error(done.error.message);
  return result.outcome === "submitted" ? "submitted" : "failed";
}

/** One scheduler callback: schedule due reminders, then deliver within the configured time budget. */
export async function runReminderCycle(workerId: string): Promise<ReminderRunSummary> {
  const started = Date.now();
  const summary: ReminderRunSummary = { enabled: false, delivery: "off", scheduled: 0, recovered: 0, claimed: 0, submitted: 0, failed: 0, skipped: 0 };
  const report = async (ok: boolean, error: string | null) => {
    await supabaseAdmin.rpc("greeting_calendar_run_result", { _ok: ok, _error: orNull(error), _stats: { claimed: summary.claimed, submitted: summary.submitted, failed: summary.failed, skipped: summary.skipped } });
  };
  try {
    // Consented automatic access renewals that are due; the database decides and charges at most once.
    const renewals = await supabaseAdmin.rpc("greeting_calendar_access_renew_due", { _limit: 50 });
    if (renewals.error) console.error("Greeting Calendar: automatic access renewals could not run.", renewals.error.message);
    const tick = await supabaseAdmin.rpc("greeting_calendar_tick", { _worker: workerId });
    if (tick.error) throw new Error(tick.error.message);
    const cfg = tick.data as unknown as Tick;
    summary.enabled = cfg.enabled;
    summary.scheduled = cfg.scheduled ?? 0;
    summary.recovered = cfg.recovered ?? 0;
    if (!cfg.enabled || !cfg.delivery_enabled) return summary;

    const provider = reminderEmailProvider(cfg.provider);
    const secret = ackSecret();
    if (!provider || !secret) {
      summary.delivery = "no_provider";
      await report(false, provider ? "acknowledgement_secret_missing" : "email_provider_not_configured");
      return summary;
    }
    summary.delivery = "on";
    const siteUrl = cfg.site_url.replace(/\/+$/, "");

    while (Date.now() - started < cfg.run_budget_ms) {
      const batch = await supabaseAdmin.rpc("greeting_calendar_claim", { _limit: cfg.claim_batch, _worker: workerId });
      if (batch.error) throw new Error(batch.error.message);
      const jobs = (batch.data as unknown as Job[] | null) ?? [];
      if (jobs.length === 0) break;
      summary.claimed += jobs.length;
      // The customer's reminder text as it is now, one read for the whole batch.
      const texts = await supabaseAdmin.from("greeting_calendar_events").select("current_occurrence_id, message")
        .in("current_occurrence_id", jobs.map((job) => job.occurrence_id));
      const messageOf = new Map((texts.data ?? []).map((row) => [row.current_occurrence_id, row.message]));
      let next = 0;
      const lane = async () => {
        while (next < jobs.length) {
          const job = jobs[next];
          next += 1;
          if (!job) continue;
          // One failed reminder must not stop the others; its lease expires and the scheduler recovers it.
          const message = messageOf.get(job.occurrence_id) ?? `${job.occasion} — ${job.recipient_name}`;
          const outcome = await deliver(job, message, provider, siteUrl, secret).catch(() => "failed" as const);
          summary[outcome] += 1;
        }
      };
      await Promise.all(Array.from({ length: Math.max(1, Math.min(cfg.send_concurrency, jobs.length)) }, lane));
    }
    if (summary.claimed > 0) await report(true, null);
    return summary;
  } catch (error) {
    await report(false, error instanceof Error ? error.message : "run failed").catch(() => undefined);
    throw error;
  }
}

export type AckView =
  | { state: "invalid" }
  | { state: "active" | "acknowledged" | "closed"; message: string; date: string };
export type AckResult = "acknowledged" | "already" | "closed" | "invalid";

/** What the acknowledgement page shows. Reading it changes nothing. */
export async function loadAcknowledgement(token: string): Promise<AckView> {
  const secret = ackSecret();
  const occurrenceId = secret ? readAckToken(token, secret) : null;
  if (!occurrenceId) return { state: "invalid" };
  const { data } = await supabaseAdmin.from("greeting_calendar_occurrences")
    .select("status, message, recipient_name, occasion, occurrence_date").eq("id", occurrenceId).maybeSingle();
  if (!data) return { state: "invalid" };
  const state = data.status === "active" ? "active" : data.status === "acknowledged" ? "acknowledged" : "closed";
  return { state, message: data.message ?? `${data.occasion} — ${data.recipient_name}`, date: data.occurrence_date };
}

/** The explicit confirmation from the page. Repeating it is harmless. */
export async function confirmAcknowledgement(token: string): Promise<AckResult> {
  const secret = ackSecret();
  const occurrenceId = secret ? readAckToken(token, secret) : null;
  if (!occurrenceId) return "invalid";
  const { data, error } = await supabaseAdmin.rpc("greeting_calendar_ack_occurrence", { _occ: occurrenceId, _via: "email" });
  if (error) throw new Error("acknowledgement_failed");
  return data === "acknowledged" || data === "already" || data === "closed" ? data : "invalid";
}
