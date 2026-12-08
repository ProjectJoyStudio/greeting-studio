import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
export const getLiveRetentionSettings = createServerFn({ method: 'GET' }).middleware([requireSupabaseAuth]).handler(async ({ context }) => {
  const [a,s] = await Promise.all([context.supabase.rpc('has_role', { _user_id: context.userId, _role: 'admin' }),context.supabase.rpc('has_role', { _user_id: context.userId, _role: 'super_admin' })]);
  if (a.data !== true && s.data !== true) throw new Error('forbidden');
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const { readLiveRetentionHours } = await import('@/lib/live-cards/retention.server');
  // Stored values plus what the cleanup itself reads (live_retention_hours): 0 means "no automatic expiry".
  const [stored, effectiveCompleted, deleted, delivered] = await Promise.all([
    supabaseAdmin.from('app_settings').select('value,updated_at').eq('key', 'live_card_completed_retention').maybeSingle(),
    readLiveRetentionHours('completed'),
    readLiveRetentionHours('deleted'),
    supabaseAdmin.from('live_card_attempt_sessions').select('id', { count: 'exact', head: true }).eq('lifecycle_version', 1).not('first_delivered_at', 'is', null).is('purge_started_at', null).is('permanently_deleted_at', null),
  ]);
  if (stored.error) throw new Error(stored.error.message);
  const value = (stored.data?.value ?? {}) as { hours?: number };
  const completed = Number.isInteger(value.hours) && (value.hours ?? 0) > 0 ? (value.hours as number) : 720;
  return { completed, completedEnabled: effectiveCompleted > 0, effectiveCompleted, deleted, deliveredOrders: delivered.count ?? 0, completedChangedAt: stored.data?.updated_at ?? null };
});
export const setLiveRetentionSetting = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).inputValidator(d => z.object({ kind: z.enum(['completed','deleted']), hours: z.number().int().min(1).max(876000), confirmShorten: z.boolean().default(false) }).parse(d)).handler(async ({ context, data }) => {
  const [a,s] = await Promise.all([context.supabase.rpc('has_role', { _user_id: context.userId, _role: 'admin' }),context.supabase.rpc('has_role', { _user_id: context.userId, _role: 'super_admin' })]);
  if (a.data !== true && s.data !== true) throw new Error('forbidden');
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const r = await supabaseAdmin.rpc('admin_save_live_retention', { _actor: context.userId, _kind: data.kind, _hours: data.hours, _confirm: data.confirmShorten });
  if (r.error) throw new Error(r.error.message);
  return r.data as { ok: boolean; needsConfirm?: boolean; recalculated?: boolean; affected: number; wouldExpire: number };
});
/** Explicit on/off switch for automatic deletion after delivery. Switching on always needs confirmation. */
export const setLiveExpiryEnabled = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).inputValidator(d => z.object({ enabled: z.boolean(), confirm: z.boolean().default(false) }).parse(d)).handler(async ({ context, data }) => {
  const [a,s] = await Promise.all([context.supabase.rpc('has_role', { _user_id: context.userId, _role: 'admin' }),context.supabase.rpc('has_role', { _user_id: context.userId, _role: 'super_admin' })]);
  if (a.data !== true && s.data !== true) throw new Error('forbidden');
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const r = await supabaseAdmin.rpc('admin_set_live_expiry', { _actor: context.userId, _enabled: data.enabled, _confirm: data.confirm });
  if (r.error) throw new Error(r.error.message);
  return r.data as { ok: boolean; needsConfirm?: boolean; changed?: boolean; enabled?: boolean; hours: number; affected: number; wouldExpire: number };
});
