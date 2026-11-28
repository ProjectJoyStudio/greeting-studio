import { useState } from 'react';
import { useQuery,useQueryClient } from '@tanstack/react-query';
import { useServerFn } from '@tanstack/react-start';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n';
import { getRecoveryCustomer,restoreMemoryBook } from '@/lib/memory-book/recovery.functions';
import { getStorageOffers } from '@/lib/memory-book/storage-offers.functions';
import { restorationAvailable } from '@/lib/memory-book/recovery';
import { useCreditBalance } from '@/lib/credits/useCreditBalance';
export function RecoveryReservePanel(){
 const {t,lang}=useI18n(),read=useServerFn(getRecoveryCustomer),offersFn=useServerFn(getStorageOffers),restore=useServerFn(restoreMemoryBook),client=useQueryClient(),{refresh}=useCreditBalance();
 const q=useQuery({queryKey:['book-recovery'],queryFn:()=>read()}),offers=useQuery({queryKey:['memory-book-storage-offers'],queryFn:()=>offersFn()});
 const [selected,setSelected]=useState<string|null>(null),[code,setCode]=useState(''),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[note,setNote]=useState('');
 const offer=offers.data?.offers.find(o=>o.code===code),settings=q.data?.settings;
 const available=Boolean(settings && offer && restorationAvailable(settings.restoration_enabled,settings.restoration_credits,offer));
 const date=(s:string|null)=>s?new Date(s).toLocaleString(lang):'—';
 async function purchase(bookId:string){
  if(busy || !offer || !settings?.restoration_credits)return;
  setBusy(true);setNote('');
  try{const r=await restore({data:{bookId,requestKey:crypto.randomUUID(),offerCode:offer.code,fee:settings.restoration_credits,storagePrice:offer.credits ?? 0,confirmed}});setNote(t(r.ok?'mbr_success':`mbr_${r.error ?? 'failed'}`));if(r.ok){setSelected(null);await Promise.all([client.invalidateQueries({queryKey:['book-recovery']}),client.invalidateQueries({queryKey:['my-memory-books']}),client.invalidateQueries({queryKey:['storage-notifications']}),refresh()]);}}
  catch{setNote(t('mbr_failed'));}finally{setBusy(false);}
 }
 if(q.isError)return <p role="alert" className="text-destructive">{t('mbr_failed')}</p>;
 if(!q.data?.books.length)return null;
 return <section className="my-8 space-y-4 border-t border-border pt-6"><h2 className="font-display text-xl font-semibold">{t('mbr_title')}</h2>{note && <p role="status">{note}</p>}
 <ul className="grid min-w-0 gap-4 lg:grid-cols-2">{q.data.books.map(b=><li key={b.book_id} className="min-w-0 rounded-lg border border-border p-4"><p className="font-medium">{t('mbr_reserve')}</p><p className="break-all text-xs text-muted-foreground">{b.book_id}</p><p className="mt-2 text-sm">{t('mbr_expiry')}: {date(b.effective_expires_at)}</p><p className="text-sm">{t('mbr_reserve_end')}: {date(b.reserve_until)}</p>
 {selected!==b.book_id?<Button variant="outline" className="mt-3 h-auto min-h-11 whitespace-normal" disabled={!settings?.restoration_enabled || Date.parse(b.reserve_until ?? '')<=Date.now()} onClick={()=>{setSelected(b.book_id);setConfirmed(false);setCode('');}}>{settings?.restoration_enabled?t('mbr_restore'):t('mbr_unavailable')}</Button>:<div className="mt-3 space-y-3">
 <label className="block text-sm">{t('mbr_offer')}<select value={code} disabled={busy} onChange={e=>{setCode(e.target.value);setConfirmed(false);}} className="mt-1 w-full rounded-md border border-border bg-background p-2"><option value="">—</option>{offers.data?.offers.filter(o=>o.service==='completed' && o.enabled && o.credits!==null).map(o=><option key={o.code} value={o.code}>{o.durationMonths} {t('mbar_months')} · {o.credits}</option>)}</select></label>
 <p className="text-sm">{t('mbr_fee')}: {settings?.restoration_credits ?? '—'} · {t('mbr_total')}: {offer?.credits && settings?.restoration_credits?offer.credits+settings.restoration_credits:'—'}</p>
 <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 shrink-0" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)} /><span>{t('mbr_consent')}</span></label>
 <Button disabled={busy || !confirmed || !available} className="h-auto min-h-11 whitespace-normal" onClick={()=>void purchase(b.book_id)}>{busy?t('mb_admin_loading'):t('mbr_restore')}</Button>
 </div>}</li>)}</ul></section>;
}
