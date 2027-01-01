import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { useI18n } from '@/lib/i18n';
import { catalogOperationText } from './operation-i18n';
/** One action owner: pending controls, caught failures and preserved drafts. */
export function useCatalogAction() {
 const { lang } = useI18n(); const lock = useRef(false); const [pending, setPending] = useState(false);
 const run = async (action: () => Promise<unknown>) => {
   if (lock.current) return;
   lock.current = true; setPending(true);
   try { await action(); } catch (error) {
     toast.error(catalogOperationText(error instanceof Error && error.message === 'catalog_busy' ? 'busy' : 'failed', lang));
   } finally { lock.current = false; setPending(false); }
 };
 return { run, pending, savingText: catalogOperationText('saving', lang) };
}
