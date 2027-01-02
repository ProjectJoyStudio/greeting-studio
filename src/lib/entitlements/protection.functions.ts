import { createServerFn } from '@tanstack/react-start';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { protectionSettingsSchema, protectionStatusSchema } from './protection';

export const getFirstFreeProtection = createServerFn({ method: 'GET' })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase.rpc('admin_first_free_protection');
    if (error) throw new Error(error.message);
    return protectionStatusSchema.parse(data);
  });

export const saveFirstFreeProtection = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => protectionSettingsSchema.parse(input))
  .handler(async ({ data, context }) => {
    // Generated RPC arguments type nullable PostgreSQL integers as numbers; null means no cap.
    const { error } = await context.supabase.rpc('admin_save_first_free_protection', {
      _daily_limit: data.dailyLimit as number, _ip_limit: data.ipLimit,
      _ip_window_minutes: data.ipWindowMinutes, _captcha_enabled: data.captchaEnabled,
      _reason: data.reason,
    });
    if (error) throw new Error(error.message);
    return { saved: true };
  });
