import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
export const getLiveRetentionSettings = createServerFn({ method: 'GET' }).middleware([requireSupabaseAuth]).handler(async ({ context }) => {
  const [a,s] = await Promise.all([context.supabase.rpc('has_role', { _user_id: context.userId, _role: 'admin' }),context.supabase.rpc('has_role', { _user_id: context.userId, _role: 'super_admin' })]);
  if (a.data !== true && s.data !== true) throw new Error('forbidden');
  const { readLiveRetentionHours } = await import('@/lib/live-cards/retention.server');
  const completed=await readLiveRetentionHours('completed');
  return { completed: completed || 720, completedEnabled:completed>0, deleted: await readLiveRetentionHours('deleted') };
});
export const setLiveRetentionSetting = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).inputValidator(d => z.object({ kind: z.enum(['completed','deleted']), hours: z.number().int().min(1).max(876000), confirmShorten: z.boolean().default(false) }).parse(d)).handler(async ({ context, data }) => {
  const [a,s] = await Promise.all([context.supabase.rpc('has_role', { _user_id: context.userId, _role: 'admin' }),context.supabase.rpc('has_role', { _user_id: context.userId, _role: 'super_admin' })]);
  if (a.data !== true && s.data !== true) throw new Error('forbidden');
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const r = await supabaseAdmin.rpc('admin_save_live_retention', { _actor: context.userId, _kind: data.kind, _hours: data.hours, _confirm: data.confirmShorten });
  if (r.error) throw new Error(r.error.message);
  return r.data as { ok: boolean; needsConfirm?: boolean; affected: number; wouldExpire: number };
});
