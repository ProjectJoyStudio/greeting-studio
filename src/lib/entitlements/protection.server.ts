import { atomicClaimResultSchema } from './protection';

/** Caller identity is supplied only by authenticated server middleware, never request data. */
export async function claimFreeCard(userId: string, input: {
  sessionKey: string; language?: string; title?: string;
  recipientData?: Record<string, string | null>; message?: string;
}) {
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const { data, error } = await supabaseAdmin.rpc('claim_first_free_card_atomic', {
    _user_id: userId, _session_key: input.sessionKey, _language: input.language ?? 'en',
    ...(input.title !== undefined ? { _title: input.title } : {}),
    ...(input.recipientData !== undefined ? { _recipient_data: input.recipientData } : {}),
    ...(input.message !== undefined ? { _customer_text: input.message } : {}),
  });
  if (error) throw new Error('claim_failed');
  return atomicClaimResultSchema.parse(data);
}
