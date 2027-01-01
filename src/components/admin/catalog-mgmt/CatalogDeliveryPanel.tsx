import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAdminRole } from '@/lib/admin/role';
import { useI18n } from '@/lib/i18n';
import { catalogDeliveryText as text } from '@/lib/catalog/delivery-i18n';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';
import { Section } from './shared';
const modes = ['without_advertising','with_advertising','disabled'] as const;
export function CatalogDeliveryPanel() {
 const { role, email } = useAdminRole();
 const { lang } = useI18n();
 const client = useQueryClient();
 const query = useQuery({ queryKey: ['catalog-delivery-settings',email], enabled: role === 'super_admin', queryFn: async () => {
   const { data, error } = await supabase.from('catalog_delivery_settings').select('mode,version').eq('scope','global').single();
   if (error) throw error;
   return data;
 }});
 const save = useMutation({ mutationFn: async (mode: string) => {
   if (!query.data) throw new Error('settings_unavailable');
   const { data, error } = await supabase.rpc('admin_save_catalog_delivery_mode',{ _mode: mode, _version: query.data.version });
   if (error) throw error;
   client.setQueryData(['catalog-delivery-settings',email],{mode,version:data});
 }, onSuccess: () => toast.success(text('saved',lang)), onError: () => { toast.error(text('failed',lang)); void query.refetch(); } });
 if (role !== 'super_admin') return null;
 return <Section title={text('title',lang)} description={text('hint',lang)}>
   {query.isError ? <p role="alert">{text('failed',lang)}</p> : <Select value={query.data?.mode ?? ''} disabled={!query.data || save.isPending} onValueChange={(value) => save.mutate(value)}>
     <SelectTrigger className="max-w-sm" aria-label={text('title',lang)}><SelectValue placeholder={text('preparing',lang)} /></SelectTrigger>
     <SelectContent>{modes.map((mode) => <SelectItem key={mode} value={mode}>{text(mode,lang)}</SelectItem>)}</SelectContent>
   </Select>}
 </Section>;
}
