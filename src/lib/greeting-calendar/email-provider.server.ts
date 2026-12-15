// Transactional email interface for calendar reminders. The queue knows only this
// contract; a provider is one adapter registered below and chosen by
// greeting_calendar_reminder_config.email_provider. No adapter is registered yet:
// the project has no email domain, and the sign-in (password reset) mail service
// must never be used for reminders.
export type ReminderEmail = {
  to: string;
  subject: string;
  html: string;
  text: string;
  language: string;
  /** Stable per notification, so a provider that supports it can drop a duplicate submission. */
  idempotencyKey: string;
};

export type ReminderSendResult =
  /** The provider accepted the message. Acceptance is not proof of delivery or reading. */
  | { outcome: "submitted"; messageId: string | null }
  /** temporary / rate_limited are retried; permanent is not; unknown may have been accepted and is never sent again. */
  | { outcome: "temporary" | "rate_limited" | "permanent" | "unknown"; errorKind: string; error: string };

export interface ReminderEmailProvider {
  readonly id: string;
  send(email: ReminderEmail): Promise<ReminderSendResult>;
}

const PROVIDERS: Record<string, () => ReminderEmailProvider> = {};

/** The configured adapter, or null while none is connected ("none" or an unknown name). */
export function reminderEmailProvider(id: string): ReminderEmailProvider | null {
  const make = Object.hasOwn(PROVIDERS, id) ? PROVIDERS[id] : undefined;
  return make ? make() : null;
}
