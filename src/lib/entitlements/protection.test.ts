import { describe, expect, it } from 'vitest';
import { protectionSettingsSchema, atomicClaimResultSchema, captchaProblem, CAPTCHA_ACTION, singleIpAddress, trustedIpHeaderName } from './protection';

const settings = { dailyLimit: 100, ipEnabled: false, ipLimit: 0, ipWindowMinutes: 60, ipBlockMinutes: 60, captchaEnabled: false, reason: 'Owner approved daily allowance' };
// Prepared, not run: the owner has not authorized tests.
describe('Order 74 configuration', () => {
  it('accepts the owner-selected 100-claim daily allowance', () => {
    expect(protectionSettingsSchema.parse(settings).dailyLimit).toBe(100);
  });
  it('accepts the CAPTCHA switch in both positions (the server refuses activation without keys)', () => {
    expect(protectionSettingsSchema.safeParse({ ...settings, captchaEnabled: true }).success).toBe(true);
    expect(protectionSettingsSchema.parse(settings).captchaEnabled).toBe(false);
  });
  it('requires an Activity Log reason for settings changes', () => {
    expect(protectionSettingsSchema.safeParse({ ...settings, reason: '' }).success).toBe(false);
  });
  it('never presents a rejected claim as a granted attempt', () => {
    expect(atomicClaimResultSchema.parse({ ok: false, errorCode: 'email_not_verified' })).toEqual({ ok: false, errorCode: 'email_not_verified' });
    expect(atomicClaimResultSchema.safeParse({ ok: true, errorCode: 'email_not_verified' }).success).toBe(false);
  });
});

// Prepared, not run: the owner has not authorized tests.
describe('Order 74.1 Turnstile answers', () => {
  it('passes only a confirmed answer for the free-card action', () => {
    expect(captchaProblem({ success: true, action: CAPTCHA_ACTION })).toBeNull();
    expect(captchaProblem({ success: true, action: 'login' })).toBe('captcha_invalid');
    expect(captchaProblem({ success: true })).toBe('captcha_invalid');
  });
  it('rejects missing, invalid, expired and reused tokens', () => {
    expect(captchaProblem({ success: false, 'error-codes': ['missing-input-response'] })).toBe('captcha_required');
    expect(captchaProblem({ success: false, 'error-codes': ['invalid-input-response'] })).toBe('captcha_invalid');
    expect(captchaProblem({ success: false, 'error-codes': ['timeout-or-duplicate'] })).toBe('captcha_expired');
  });
  it('fails closed on unreadable answers and key problems', () => {
    expect(captchaProblem(null)).toBe('captcha_unavailable');
    expect(captchaProblem({})).toBe('captcha_unavailable');
    expect(captchaProblem({ success: false, 'error-codes': ['invalid-input-secret'] })).toBe('captcha_not_configured');
  });
});

// Prepared, not run: the owner has not authorized tests.
describe('Order 74.2 address protection', () => {
  it('keeps the limit off by default and needs at least one allowed request when on', () => {
    expect(protectionSettingsSchema.parse(settings).ipEnabled).toBe(false);
    expect(protectionSettingsSchema.safeParse({ ...settings, ipEnabled: true, ipLimit: 0 }).success).toBe(false);
    expect(protectionSettingsSchema.safeParse({ ...settings, ipEnabled: true, ipLimit: 5 }).success).toBe(true);
  });
  it('keeps the temporary restriction between 1 minute and 1 day', () => {
    expect(protectionSettingsSchema.safeParse({ ...settings, ipBlockMinutes: 0 }).success).toBe(false);
    expect(protectionSettingsSchema.safeParse({ ...settings, ipBlockMinutes: 1441 }).success).toBe(false);
  });
  it('never accepts a visitor-controlled header as the address source', () => {
    expect(trustedIpHeaderName('X-Forwarded-For')).toBeNull();
    expect(trustedIpHeaderName('forwarded')).toBeNull();
    expect(trustedIpHeaderName('')).toBeNull();
    expect(trustedIpHeaderName(undefined)).toBeNull();
    expect(trustedIpHeaderName('CF-Connecting-IP')).toBe('cf-connecting-ip');
  });
  it('accepts one plain address only', () => {
    expect(singleIpAddress('203.0.113.7')).toBe('203.0.113.7');
    expect(singleIpAddress('2001:db8::1')).toBe('2001:db8::1');
    expect(singleIpAddress('203.0.113.7, 10.0.0.1')).toBeNull();
    expect(singleIpAddress('203.0.113.7/8')).toBeNull();
    expect(singleIpAddress('999.1.1.1')).toBeNull();
    expect(singleIpAddress(null)).toBeNull();
  });
});
