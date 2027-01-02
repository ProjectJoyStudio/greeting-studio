import { z } from 'zod';

export const protectionSettingsSchema = z.object({
  dailyLimit: z.number().int().min(0).max(1_000_000).nullable(),
  ipLimit: z.number().int().min(0).max(10_000),
  ipWindowMinutes: z.number().int().min(1).max(1440),
  /** Activation is additionally refused on the server while the Turnstile keys are missing. */
  captchaEnabled: z.boolean(),
  reason: z.string().trim().min(3).max(500),
});
export type ProtectionSettings = z.infer<typeof protectionSettingsSchema>;
export const protectionStatusSchema = z.object({
  dailyLimit: z.number().nullable(), captchaEnabled: z.boolean(), captchaReady: z.boolean(),
  ipLimit: z.number(), ipWindowMinutes: z.number(), ipEnforced: z.boolean(),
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
