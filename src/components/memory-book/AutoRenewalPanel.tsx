import { useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useServerFn } from '@tanstack/react-start';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { useI18n } from '@/lib/i18n';
import { getAutoRenewal, getAutoRenewalAdmin, saveAutoRenewal } from '@/lib/memory-book/auto-renewal.functions';
import { nextRenewalAt, renewalOfferAvailable, type AutoRenewal, type RenewalEvent } from '@/lib/memory-book/auto-renewal';
import type { StorageOffer } from '@/lib/memory-book/storage-offers';
function fill(s:string, vars:Record<string,string|number>) {return Object.entries(vars).reduce((s,[k,v])=>s.replaceAll(`{${k}}`,String(v)),s);}
export function AutoRenewalPanel({bookId,expiry,offers,onChanged}:{bookId:string;expiry:string|null;offers:StorageOffer[];onChanged:()=>Promise<unknown>}) {
 const {t,lang}=useI18n();const client=useQueryClient();const read=useServerFn(getAutoRenewal);const save=useServerFn(saveAutoRenewal);
 const query=useQuery({queryKey:['book-auto-renewal',bookId],queryFn:()=>read({data:{bookId}}),refetchInterval:60000});
 const [open,setOpen]=useState(false),[selected,setSelected]=useState(''),[agreed,setAgreed]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState<string|null>(null);
 const lock=useRef(false),version=useRef('');
 const r=query.data?.renewal;const periods=offers.filter(o=>o.service==='completed' && [6,12].includes(o.durationMonths));
 const offer=periods.find(o=>o.code===selected);
 const currentOffer=periods.find(o=>o.code===r?.offer_code) ?? periods.find(renewalOfferAvailable);
 const label=(o:StorageOffer)=>t(o.durationMonths===6?'mba_period_half_year':'mba_period_year');
 const date=(s:string|null|undefined)=>s?new Date(s).toLocaleString(lang):'—';
 async function submit(enabled:boolean) {
  if(lock.current || (enabled && (!offer || !agreed))) return;
  lock.current=true;setBusy(true);setMessage(null);
  try {
   const result=await save({data:{bookId,enabled,offerCode:offer?.code ?? r?.offer_code ?? '',price:offer?.credits ?? 0,confirmed:enabled && agreed,version:version.current || crypto.randomUUID()}});
   if(result.ok) {setMessage(t('mbar_saved'));setOpen(false);await Promise.all([client.invalidateQueries({queryKey:['book-auto-renewal',bookId]}),client.invalidateQueries({queryKey:['storage-notifications']}),onChanged()]);}
   else {setMessage(fill(t(`mbar_${result.error ?? 'failed'}`),{price:offer?.credits ?? '—',balance:query.data?.balance ?? '—'}));if(result.error==='price_changed') await client.invalidateQueries({queryKey:['memory-book-storage-offers']});}
  } catch {setMessage(t('mbar_failed'));} finally {lock.current=false;setBusy(false);}
 }
 return <section className="mt-4 min-w-0 border-t border-border pt-4" aria-label={t('mbar_title')}>
  <h3 className="flex items-center gap-2 text-sm font-semibold"><RefreshCw className="h-4 w-4 shrink-0"/>{t('mbar_title')} <span className="ml-auto text-primary">{t(r?.enabled?'mbar_on':'mbar_off')}</span></h3>
  {query.isError?<div role="alert"><p className="text-sm text-destructive">{t('mbar_failed')}</p><Button variant="outline" onClick={()=>void query.refetch()}>{t('mbd_retry')}</Button></div>:query.isLoading?<p className="text-sm text-muted-foreground">{t('mb_admin_loading')}</p>:<>
   <dl className="mt-3 grid min-w-0 grid-cols-1 gap-2 text-sm sm:grid-cols-2">
    {[[t('mbar_expiry'),date(expiry)],[t('mbar_remaining'),expiry?Math.max(0,Math.ceil((Date.parse(expiry)-Date.now())/86400000)):'—'],[t('mbar_period'),currentOffer?label(currentOffer):'—'],[t('mbar_price'),currentOffer?.credits ?? '—'],[t('mbar_maximum'),r?.max_price ?? '—'],[t('mbar_balance'),query.data?.balance ?? '—'],[t('mbar_next'),r?.enabled && expiry?date(nextRenewalAt(expiry)):'—']].map(([key,value])=><div key={String(key)} className="min-w-0"><dt className="text-xs text-muted-foreground">{key}</dt><dd className="break-words">{value}</dd></div>)}
   </dl>
   {r?.last_error && <p role="status" className="mt-3 text-sm text-destructive">{fill(t(`mbar_${r.last_error}`),{price:offers.find(o=>o.code===r.offer_code)?.credits ?? '—',balance:query.data?.balance ?? '—'})}</p>}
   <div className="mt-3 flex flex-wrap gap-2">
    <Button size="sm" className="h-auto min-h-11 whitespace-normal" disabled={busy || !query.data?.eligible || !periods.some(renewalOfferAvailable)} onClick={()=>{const initial=periods.find(o=>o.code===r?.offer_code && renewalOfferAvailable(o)) ?? periods.find(renewalOfferAvailable);setSelected(initial?.code ?? '');setAgreed(false);version.current=crypto.randomUUID();setOpen(true);setMessage(null);}}>{t(r?.enabled?'mbar_change':'mbar_enable')}</Button>
    {r?.enabled && <Button variant="outline" size="sm" className="h-auto min-h-11 whitespace-normal" disabled={busy} onClick={()=>void submit(false)}>{t('mbar_disable')}</Button>}
    <Button asChild variant="outline" size="sm" className="min-h-11"><Link to="/dashboard/credits">{t('mbar_balance')}</Link></Button>
   </div>
   {!query.data?.eligible && <p className="mt-2 text-sm text-muted-foreground">{t(expiry && Date.parse(expiry)<=Date.now()?'mbar_expired':'mbar_paid_storage_required')}</p>}
  </>}
  {message && <p role="status" className="mt-3 text-sm text-primary">{message}</p>}
  <Dialog open={open} onOpenChange={v=>{if(!busy)setOpen(v);}}><DialogContent className="max-h-[85dvh] max-w-[calc(100vw-2rem)] overflow-y-auto sm:max-w-lg">
   <DialogHeader><DialogTitle>{t('mbar_confirm_title')}</DialogTitle><DialogDescription>{t('mbar_title')}</DialogDescription></DialogHeader>
   <label className="text-sm" htmlFor={`renew-period-${bookId}`}>{t('mbar_period')}</label>
   <Select value={selected} onValueChange={v=>{setSelected(v);setAgreed(false);version.current=crypto.randomUUID();}} disabled={busy}><SelectTrigger id={`renew-period-${bookId}`} className="min-h-11"><SelectValue/></SelectTrigger><SelectContent>{periods.map(o=><SelectItem key={o.code} value={o.code} disabled={!renewalOfferAvailable(o)}>{label(o)} · {o.credits ?? '—'}</SelectItem>)}</SelectContent></Select>
   <p className="text-sm">{t('mbar_price')}: {offer?.credits ?? '—'} · {t('mbar_balance')}: {query.data?.balance ?? '—'}</p>
   <div className="flex items-start gap-3"><Checkbox id={`renew-consent-${bookId}`} checked={agreed} disabled={busy} onCheckedChange={v=>setAgreed(v===true)} className="mt-1 shrink-0"/><label htmlFor={`renew-consent-${bookId}`} className="text-sm leading-relaxed">{fill(t('mbar_consent'),{price:offer?.credits ?? '—',period:offer?label(offer):'—'})}</label></div>
   {message && <p role="alert" className="text-sm text-destructive">{message}</p>}
   <DialogFooter className="gap-2"><Button variant="outline" disabled={busy} onClick={()=>setOpen(false)}>{t('mbx_cancel')}</Button><Button className="h-auto min-h-11 whitespace-normal" disabled={busy || !agreed || !offer || !renewalOfferAvailable(offer)} onClick={()=>void submit(true)}>{t(busy?'mbd_working':'mbar_confirm')}</Button></DialogFooter>
  </DialogContent></Dialog>
 </section>;
}
export function AutoRenewalAdminPanel({bookId,expiry}:{bookId:string;expiry:string|null}) {
 const {t,lang}=useI18n();const read=useServerFn(getAutoRenewalAdmin);
 const q=useQuery({queryKey:['admin-book-renewal',bookId],queryFn:()=>read({data:{bookId}})});
 return <section className="min-w-0 border-b border-border pb-4"><h4 className="font-semibold">{t('mbar_title')}</h4>{q.isError?<p role="alert">{t('mbar_failed')}</p>:q.isLoading?<p>{t('mb_admin_loading')}</p>:<RenewalHistory renewal={q.data?.renewal ?? null} events={q.data?.events ?? []} expiry={expiry} lang={lang} t={t}/>}</section>;
}
function RenewalHistory({renewal:r,events,expiry,lang,t}:{renewal:AutoRenewal|null;events:RenewalEvent[];expiry:string|null;lang:string;t:(key:string)=>string}) {
 const date=(s:string|null|undefined)=>s?new Date(s).toLocaleString(lang):'—';
 return <><dl className="mt-2 grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">{[[t('mbar_title'),t(r?.enabled?'mbar_on':'mbar_off')],[t('mbar_period'),r?.offer_code?t(r.offer_code==='completed_half_year'?'mba_period_half_year':'mba_period_year'):'—'],[t('mbar_expiry'),date(expiry)],[t('mbar_next'),r?.enabled && expiry?date(nextRenewalAt(expiry)):'—'],[t('mbar_maximum'),r?.max_price ?? '—'],[t('mbar_last_attempt'),date(r?.last_attempt_at)],[t('mbar_last_success'),date(r?.last_success_at)],[t('mbar_last_error'),r?.last_error?fill(t(`mbar_${r.last_error}`),{price:r.max_price ?? '—',balance:'—'}):'—'],[t('mbar_charged'),r?.last_charged ?? '—']].map(([k,v])=><div key={String(k)}><dt className="text-xs text-muted-foreground">{k}</dt><dd className="break-words">{v}</dd></div>)}</dl><h5 className="mt-3 text-sm font-semibold">{t('mbar_history')}</h5><ul className="mt-2 max-h-60 space-y-2 overflow-auto text-sm">{events.map(e=>{
  const detail=(e.details ?? {}) as Record<string,unknown>;
  const summary=fill(t(e.kind==='consent'?'mbar_consent_event':`mbar_${e.kind}`),{price:String(detail['price'] ?? detail['credits'] ?? detail['quoted_price'] ?? '—'),balance:String(detail['balance'] ?? '—')});
  return <li key={e.id}>{date(e.created_at)} · {summary}
   {detail['credits'] !== undefined && <p className="text-xs text-muted-foreground">{t('mbar_charged')}: {String(detail['credits'])}</p>}
   {detail['max_price'] !== undefined && <p className="text-xs text-muted-foreground">{t('mbar_maximum')}: {String(detail['max_price'])}</p>}
   {typeof detail['expires_at'] === 'string' && <p className="text-xs text-muted-foreground">{t('mbar_expiry')}: {date(detail['expires_at'])}</p>}
  </li>;
 })}</ul></>;
}
