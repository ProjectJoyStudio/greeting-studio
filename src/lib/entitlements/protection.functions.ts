import { createServerFn } from '@tanstack/react-start';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { protectionSettingsSchema, protectionStatusSchema } from './protection';

export const getFirstFreeProtection = createServerFn({ method: 'GET' })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase.rpc('admin_first_free_protection');
    if (error) throw new Error(error.message);
    const { captchaKeysReady, ipSourceReady } = await import('./protection.server');
    return { ...protectionStatusSchema.parse(data), captchaReady: captchaKeysReady(), ipReady: ipSourceReady() };
  });

export const saveFirstFreeProtection = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => protectionSettingsSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { saveProtection } = await import('./protection.server');
    await saveProtection(context.userId, data);
    return { saved: true };
  });

/** Whether the signed-in customer must pass the robot check before a free card, and the public site key. */
export const getFirstFreeCaptcha = createServerFn({ method: 'GET' })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    const { customerCaptcha } = await import('./protection.server');
    return customerCaptcha();
  });
