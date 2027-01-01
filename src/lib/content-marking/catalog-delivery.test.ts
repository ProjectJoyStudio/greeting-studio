import { describe, it, expect, vi } from 'vitest';
const { rpc, from } = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));
vi.mock('@tanstack/react-start', () => ({ createServerFn: () => {
  const chain = { middleware: () => chain, inputValidator: () => chain, handler: (fn: unknown) => fn };
  return chain;
} }));
vi.mock('@/integrations/supabase/auth-middleware', () => ({ requireSupabaseAuth: {} }));
vi.mock('@/integrations/supabase/client.server', () => ({ supabaseAdmin: { rpc, from } }));
import { getCatalogPictureExport } from './release.functions';
describe('free catalog delivery server protection', () => {
  it.each(['permission','advertisement','disabled'])('holds %s before reading or signing media', async (reason) => {
    rpc.mockResolvedValueOnce({ data: { allowed: false, reason }, error: null });
    from.mockClear();
    const result = await getCatalogPictureExport({ data: { cardId: '00000000-0000-4000-8000-000000000001', action: 'download', lang: 'en' } });
    expect(result).toEqual({ mode: 'held', hold: null, reason });
    expect(from).not.toHaveBeenCalled();
  });
  it('checks sharing as a separate server permission', async () => {
    rpc.mockResolvedValueOnce({ data: { allowed: false, reason: 'permission' }, error: null });
    await getCatalogPictureExport({ data: { cardId: '00000000-0000-4000-8000-000000000001', action: 'share', lang: 'fr' } });
    expect(rpc).toHaveBeenLastCalledWith('catalog_delivery_permission', { _card: '00000000-0000-4000-8000-000000000001', _action: 'share' });
  });
});
