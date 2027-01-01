import { useState } from 'react';
import { toast } from 'sonner';
import { useAdminRole } from '@/lib/admin/role';
import { useI18n } from '@/lib/i18n';
import { useCatalogMgmt } from '@/lib/admin/catalog-mgmt/store';
import { useCatalogAction } from '@/lib/admin/catalog-mgmt/useCatalogAction';
import { catalogOperationText } from '@/lib/admin/catalog-mgmt/operation-i18n';
import { prepareMissingCatalogThumbnails } from '@/lib/admin/catalog-mgmt/thumbnail';
export function CatalogThumbnailPanel() {
 const { role } = useAdminRole(); const { lang } = useI18n(); const { refresh } = useCatalogMgmt();
 const { run, pending } = useCatalogAction(); const [completed, setCompleted] = useState(0);
 if (role !== 'super_admin') return null;
 return <section className="rounded-lg border border-border bg-card p-3 text-sm">
   <p className="mb-2 text-muted-foreground">{catalogOperationText('thumbHint', lang)}</p>
   <button type="button" disabled={pending} className="rounded border border-primary px-3 py-2 disabled:opacity-50" onClick={() => run(async () => {
     setCompleted(0);
     try {
       const count = await prepareMissingCatalogThumbnails(setCompleted);
       toast.success(count ? catalogOperationText('prepared',lang).replace('{n}',String(count)) : catalogOperationText('none',lang));
     } finally { await refresh(); }
   })}>{catalogOperationText(pending ? 'preparing' : 'thumbs', lang)}</button>
   {completed > 0 && <p role="status">{catalogOperationText('prepared',lang).replace('{n}',String(completed))}</p>}
 </section>;
}
