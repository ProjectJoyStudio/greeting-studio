import { describe, expect, it } from 'vitest';
import { protectionSettingsSchema, atomicClaimResultSchema } from './protection';

const settings = { dailyLimit: 100, ipLimit: 0, ipWindowMinutes: 60, captchaEnabled: false, reason: 'Owner approved daily allowance' };
// Prepared, not run: the owner has not authorized tests.
describe('Order 74 configuration', () => {
  it('accepts the owner-selected 100-claim daily allowance', () => {
    expect(protectionSettingsSchema.parse(settings).dailyLimit).toBe(100);
  });
  it('does not allow CAPTCHA activation while integration is unconfigured', () => {
    expect(protectionSettingsSchema.safeParse({ ...settings, captchaEnabled: true }).success).toBe(false);
  });
  it('requires an Activity Log reason for settings changes', () => {
    expect(protectionSettingsSchema.safeParse({ ...settings, reason: '' }).success).toBe(false);
  });
  it('never presents a rejected claim as a granted attempt', () => {
    expect(atomicClaimResultSchema.parse({ ok: false, errorCode: 'email_not_verified' })).toEqual({ ok: false, errorCode: 'email_not_verified' });
    expect(atomicClaimResultSchema.safeParse({ ok: true, errorCode: 'email_not_verified' }).success).toBe(false);
  });
});
