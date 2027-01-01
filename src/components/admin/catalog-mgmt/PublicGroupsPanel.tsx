import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAdminRole } from '@/lib/admin/role';
import { LANGS, useI18n } from '@/lib/i18n';
import { groupText } from '@/lib/catalog/group-i18n';
import { parsePublicTaxonomy, publicName, type PublicGroup, type PublicOccasion } from '@/lib/catalog/public-groups';
import { Section } from './shared';

const inputClass = 'w-full rounded border border-border/60 bg-background px-2 py-1 text-sm outline-none focus:border-primary/60';
export function PublicGroupsPanel() {
  const { role, email } = useAdminRole();
  const { lang } = useI18n();
  const client = useQueryClient();
  const query = useQuery({ queryKey: ['admin-catalog-public-taxonomy', email], enabled: role === 'super_admin', queryFn: async () => {
    const { data, error } = await supabase.rpc('catalog_public_taxonomy', { _admin: true });
    if (error) throw error;
    return parsePublicTaxonomy(data);
  }});
  const refresh = async () => {
    await Promise.all(['admin-catalog-public-taxonomy','public-catalog-taxonomy','public-catalog-cards'].map((key) => client.invalidateQueries({ queryKey: [key] })));
  };
  const visibility = useMutation({ mutationFn: async ({ id, visible }: { id: string; visible: boolean }) => {
    const { error } = await supabase.rpc('admin_set_catalog_occasion_visibility', { _id: id, _visible: visible });
    if (error) throw error;
  }, onSuccess: refresh, onError: () => toast.error(groupText('error', lang)) });
  if (role !== 'super_admin') return null;
  return <Section title={groupText('title', lang)} description={groupText('description', lang)}>
    {query.isLoading && <p>{groupText('loading', lang)}</p>}
    {query.isError && <p role="alert">{groupText('loadError', lang)}</p>}
    <div className="space-y-2">{query.data?.groups.map((group) => <GroupEditor key={JSON.stringify(group)} group={group} occasions={query.data?.occasions ?? []} onSaved={refresh} />)}</div>
    <details className="mt-4 rounded-lg border border-border p-3">
      <summary className="cursor-pointer text-sm font-medium">{groupText('occasions', lang)}</summary>
      <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{query.data?.occasions.map((o) => <label key={o.id} className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={o.visible} disabled={visibility.isPending} onChange={(e) => visibility.mutate({ id: o.id, visible: e.target.checked })} />
        <span>{publicName(o, lang)} <span className="text-xs text-muted-foreground">({o.slug})</span></span>
      </label>)}</div>
    </details>
  </Section>;
}
function GroupEditor({ group, occasions, onSaved }: { group: PublicGroup; occasions: PublicOccasion[]; onSaved: () => Promise<void> }) {
  const { lang } = useI18n();
  const [draft, setDraft] = useState(group);
  const save = useMutation({ mutationFn: async () => {
    const { error } = await supabase.rpc('admin_save_catalog_public_group', { _id: draft.id, _names: draft.names, _members: draft.members, _active: draft.active, _order: draft.order });
    if (error) throw error;
  }, onSuccess: async () => { toast.success(groupText('saved', lang)); await onSaved(); }, onError: () => toast.error(groupText('error', lang)) });
  return <details className="rounded-lg border border-border p-3">
    <summary className="cursor-pointer text-sm font-medium">{publicName(group, lang)}</summary>
    <fieldset disabled={save.isPending} className="mt-3 space-y-3">
      <div className="grid gap-2 sm:grid-cols-3">{LANGS.map((l) => <label key={l.code} className="text-xs">{l.code.toUpperCase()}<input className={inputClass} value={draft.names[l.code] ?? ''} onChange={(e) => setDraft({ ...draft, names: { ...draft.names, [l.code]: e.target.value } })} /></label>)}</div>
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" checked={draft.active} onChange={(e) => setDraft({ ...draft, active: e.target.checked })} />{groupText('visible', lang)}</label>
        <label>{groupText('order', lang)}<input className={inputClass} type="number" min={0} max={10000} step={1} value={draft.order} onChange={(e) => setDraft({ ...draft, order: Number(e.target.value) })} /></label>
      </div>
      <p className="text-sm font-medium">{groupText('members', lang)}</p>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{occasions.map((o) => <label key={o.id} className="flex items-center gap-2 text-xs"><input type="checkbox" checked={draft.members.includes(o.slug)} onChange={(e) => setDraft({ ...draft, members: e.target.checked ? [...draft.members, o.slug] : draft.members.filter((m) => m !== o.slug) })} />{publicName(o, lang)} ({o.slug})</label>)}</div>
      <button type="button" onClick={() => save.mutate()} className="rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground">{groupText(save.isPending ? 'loading' : 'save', lang)}</button>
    </fieldset>
  </details>;
}
