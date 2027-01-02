import { createServerFn } from '@tanstack/react-start';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { cardPromptSettings } from './prompt';
/** Customer DTO: limits only, never provider configuration or administrator evidence. */
export const getCardPromptSettings = createServerFn({ method: 'GET' })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    const { readGeneratorSettings } = await import('@/lib/admin/generators/settings.server');
    return cardPromptSettings((await readGeneratorSettings()).createCardPrompt);
  });
