import { atomicClaimResultSchema, captchaProblem, CAPTCHA_TOKEN_MAX, singleIpAddress, trustedIpHeaderName, type CaptchaProblem, type ProtectionSettings } from './protection';

const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

/** Read inside handlers only. The secret never leaves this module. */
function captchaKeys() {
  const siteKey = process.env['TURNSTILE_SITE_KEY']?.trim() || null;
  const secret = process.env['TURNSTILE_SECRET_KEY']?.trim() || null;
  return { siteKey, secret };
}
export function captchaKeysReady(): boolean {
  const keys = captchaKeys();
  return Boolean(keys.siteKey && keys.secret);
}

/**
 * The visitor address is read only from the one header the hosting infrastructure
 * is configured to write (FIRST_FREE_TRUSTED_IP_HEADER). Without that setting no
 * address is used at all; forwarded-for style headers are never accepted.
 */
export function ipSourceReady(): boolean {
  return trustedIpHeaderName(process.env['FIRST_FREE_TRUSTED_IP_HEADER']) !== null;
}
async function trustedRequestIp(): Promise<string | null> {
  const header = trustedIpHeaderName(process.env['FIRST_FREE_TRUSTED_IP_HEADER']);
  if (!header) return null;
  try {
    const { getRequest } = await import('@tanstack/react-start/server');
    return singleIpAddress(getRequest().headers.get(header));
  } catch {
    return null;
  }
}

async function captchaEnabled(): Promise<boolean> {
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const { data, error } = await supabaseAdmin.from('first_free_protection_config').select('captcha_enabled').maybeSingle();
  // Unknown state is treated as protected: the database gate decides.
  if (error || !data) return true;
  return data.captcha_enabled === true;
}

/** What the signed-in customer's page needs; the site key is public by design. */
export async function customerCaptcha(): Promise<{ required: boolean; siteKey: string | null }> {
  if (!(await captchaEnabled())) return { required: false, siteKey: null };
  const keys = captchaKeys();
  return { required: true, siteKey: keys.secret ? keys.siteKey : null };
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

/** Verifies one token with Cloudflare and records a single-use pass for this customer. */
async function passCaptcha(userId: string, token: string): Promise<CaptchaProblem | null> {
  const keys = captchaKeys();
  if (!keys.siteKey || !keys.secret) return 'captcha_not_configured';
  if (!token || token.length > CAPTCHA_TOKEN_MAX) return 'captcha_invalid';
  let answer: unknown;
  try {
    const body = new URLSearchParams({ secret: keys.secret, response: token });
    const response = await fetch(VERIFY_URL, { method: 'POST', body, signal: AbortSignal.timeout(8000) });
    answer = await response.json();
  } catch {
    return 'captcha_unavailable';
  }
  const problem = captchaProblem(answer as Parameters<typeof captchaProblem>[0]);
  if (problem) {
    if (problem === 'captcha_not_configured' || problem === 'captcha_unavailable') console.error('[first-free] Turnstile verification unavailable');
    return problem;
  }
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const { data, error } = await supabaseAdmin.rpc('record_first_free_captcha_pass', { _user_id: userId, _token_hash: await sha256Hex(token) });
  if (error) return 'captcha_unavailable';
  // false = this token was already recorded once.
  return data === true ? null : 'captcha_expired';
}

/** Caller identity is supplied only by authenticated server middleware, never request data. */
export async function claimFreeCard(userId: string, input: {
  sessionKey: string; language?: string; title?: string;
  recipientData?: Record<string, string | null>; message?: string; captchaToken?: string;
}) {
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  // No external request is made while the check is off. Without a token the
  // database gate still decides: it grants only a repeat of an already granted session.
  if (input.captchaToken && (await captchaEnabled())) {
    const problem = await passCaptcha(userId, input.captchaToken);
    if (problem) return { ok: false as const, errorCode: problem };
  }
  // The database counts and restricts by address while the switch is on; a missing address is refused there.
  const ip = await trustedRequestIp();
  const { data, error } = await supabaseAdmin.rpc('claim_first_free_card_checked', {
    _user_id: userId, _session_key: input.sessionKey, _language: input.language ?? 'en',
    ...(input.title !== undefined ? { _title: input.title } : {}),
    ...(input.recipientData !== undefined ? { _recipient_data: input.recipientData } : {}),
    ...(input.message !== undefined ? { _customer_text: input.message } : {}),
    ...(ip ? { _ip: ip } : {}),
  });
  if (error) throw new Error('claim_failed');
  return atomicClaimResultSchema.parse(data);
}

/** Super Admin save; the database re-checks the actor and refuses activation without keys or a trusted address source. */
export async function saveProtection(actorId: string, settings: ProtectionSettings): Promise<void> {
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const { error } = await supabaseAdmin.rpc('admin_save_first_free_protection_checked', {
    _actor: actorId, _daily_limit: settings.dailyLimit as number,
    _ip_enabled: settings.ipEnabled, _ip_limit: settings.ipLimit, _ip_window_minutes: settings.ipWindowMinutes,
    _ip_block_minutes: settings.ipBlockMinutes, _ip_source_ready: ipSourceReady(),
    _captcha_enabled: settings.captchaEnabled, _captcha_keys_ready: captchaKeysReady(), _reason: settings.reason,
  });
  if (error) throw new Error(error.message);
}
