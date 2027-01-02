import { z } from 'zod';

export const protectionSettingsSchema = z.object({
  dailyLimit: z.number().int().min(0).max(1_000_000).nullable(),
  ipLimit: z.number().int().min(0).max(10_000),
  ipWindowMinutes: z.number().int().min(1).max(1440),
  captchaEnabled: z.literal(false),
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
