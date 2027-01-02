import { z } from 'zod';

const protectionFields = z.object({
  dailyLimit: z.number().int().min(0).max(1_000_000).nullable(),
  ipLimit: z.number().int().min(0).max(10_000),
  /** Activation is additionally refused on the server while no trusted address source is configured. */
  ipEnabled: z.boolean(),
  ipWindowMinutes: z.number().int().min(1).max(1440),
  ipBlockMinutes: z.number().int().min(1).max(1440),
  /** Activation is additionally refused on the server while the Turnstile keys are missing. */
  captchaEnabled: z.boolean(),
  reason: z.string().trim().min(3).max(500),
});
export const protectionSettingsSchema = protectionFields.refine(value => !value.ipEnabled || value.ipLimit >= 1, { path: ['ipLimit'] });
export type ProtectionSettings = z.infer<typeof protectionSettingsSchema>;
export const protectionStatusSchema = z.object({
  dailyLimit: z.number().nullable(), captchaEnabled: z.boolean(), captchaReady: z.boolean(),
  ipLimit: z.number(), ipWindowMinutes: z.number(), ipBlockMinutes: z.number(), ipEnforced: z.boolean(), ipReady: z.boolean(), ipRestricted: z.number(),
  day: z.string(), accepted: z.number(), rejected: z.number(), remaining: z.number().nullable(),
});
export const atomicClaimResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(false), errorCode: z.string() }),
  z.object({ ok: z.literal(true), orderId: z.string().nullable(), orderNumber: z.string().optional(), usedAt: z.string().optional(),
    attemptsUsed: z.number(), extraPacks: z.number(), paidAttempts: z.number(), paidCredits: z.number() }),
]);

/** The widget and the server verification must agree on this action name. */
export const CAPTCHA_ACTION = 'first_free_claim';
export const CAPTCHA_TOKEN_MAX = 2048;
export type CaptchaProblem = 'captcha_required' | 'captcha_invalid' | 'captcha_expired' | 'captcha_unavailable' | 'captcha_not_configured';

/** Maps a Turnstile siteverify answer to a customer-facing reason; null only for a confirmed pass. */
export function captchaProblem(answer: { success?: unknown; action?: unknown; 'error-codes'?: unknown } | null): CaptchaProblem | null {
  if (!answer || typeof answer !== 'object') return 'captcha_unavailable';
  if (answer.success === true) return answer.action === CAPTCHA_ACTION ? null : 'captcha_invalid';
  const codes = Array.isArray(answer['error-codes']) ? answer['error-codes'].map(String) : [];
  if (codes.includes('timeout-or-duplicate')) return 'captcha_expired';
  if (codes.includes('missing-input-response')) return 'captcha_required';
  if (codes.includes('invalid-input-response')) return 'captcha_invalid';
  if (codes.includes('missing-input-secret') || codes.includes('invalid-input-secret')) return 'captcha_not_configured';
  return 'captcha_unavailable';
}

/** Headers a visitor can set or extend themselves are never accepted as the trusted address source. */
const UNTRUSTED_IP_HEADERS = ['x-forwarded-for', 'forwarded', 'x-client-ip', 'client-ip', 'x-forwarded', 'via'];

/** Validates the configured name of the infrastructure-written address header; null when unusable. */
export function trustedIpHeaderName(value: string | undefined | null): string | null {
  const name = (value ?? '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{1,63}$/.test(name) || UNTRUSTED_IP_HEADERS.includes(name)) return null;
  return name;
}

/** Accepts exactly one plain IPv4 or IPv6 address; lists, ports and masks are refused. */
export function singleIpAddress(value: string | undefined | null): string | null {
  const text = (value ?? '').trim();
  if (!/^[0-9A-Fa-f:.]{2,45}$/.test(text)) return null;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  if (v4) return v4.slice(1).every(part => Number(part) <= 255) ? text : null;
  return text.includes(':') ? text : null;
}
