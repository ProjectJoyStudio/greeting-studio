import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useServerFn } from '@tanstack/react-start';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n';
import { getRecoveryAdmin,saveRecoverySettings,protectRecoveryBook } from '@/lib/memory-book/recovery.functions';
export function MemoryBookRecoveryAdmin(){
 const {t,lang}=useI18n(),read=useServerFn(getRecoveryAdmin),save=useServerFn(saveRecoverySettings),protect=useServerFn(protectRecoveryBook);
 const q=useQuery({queryKey:['admin-book-recovery'],queryFn:()=>read()});
 const [busy,setBusy]=useState(false),[note,setNote]=useState(''),[selected,setSelected]=useState(''),[reason,setReason]=useState('');
 const [draft,setDraft]=useState<{fee:string;restoration:boolean;reserve:boolean;deletion:boolean;paused:boolean}|null>(null);
 const s=q.data?.settings;const d=draft ?? {fee:s?.restoration_credits?.toString() ?? '',restoration:s?.restoration_enabled ?? false,reserve:s?.reserve_enabled ?? false,deletion:s?.deletion_enabled ?? false,paused:s?.deletion_paused ?? true};
 const date=(value:string|null)=>value?new Date(value).toLocaleString(lang):'—';
 async function action(run:()=>Promise<unknown>){if(busy)return;setBusy(true);setNote('');try{await run();setNote(t('mb_admin_saved'));await q.refetch();setDraft(null);}catch{setNote(t('mbr_failed'));}finally{setBusy(false);}}
 if(q.isError)return <p role="alert" className="text-destructive">{t('mbr_failed')}</p>;
 if(!s)return <p>{t('mb_admin_loading')}</p>;
 const selectedBook=q.data?.books.find(b=>b.id===selected);
 return <div className="min-w-0 space-y-6"><h1 className="font-display text-2xl font-semibold">{t('mbr_title')}</h1>
 <section className="space-y-4 border-y border-border py-5"><p className="font-medium text-primary">{s.deletion_enabled && !s.deletion_paused?t('mbr_deletion_enabled'):t('mbr_dry_run')}</p>
 <label className="block max-w-xs space-y-1 text-sm"><span>{t('mbr_fee')}</span><input type="number" min={1} max={100000} value={d.fee} onChange={e=>setDraft({...d,fee:e.target.value})} className="w-full rounded-md border border-border bg-background p-2" /></label>
 <div className="grid gap-3 sm:grid-cols-2">{(['restoration','reserve','deletion','paused'] as const).map(k=><label key={k} className="flex items-start gap-2 text-sm"><input type="checkbox" checked={d[k]} disabled={busy} onChange={e=>setDraft({...d,[k]:e.target.checked})} /><span>{t(`mbr_${k==='reserve'?'reserve_enabled':k==='deletion'?'deletion_enabled':k}`)}</span></label>)}</div>
 <label className="block text-sm">{t('mbr_reason')}<input value={reason} onChange={e=>setReason(e.target.value)} maxLength={500} className="mt-1 w-full rounded-md border border-border bg-background p-2" /></label>
 <div className="flex flex-wrap gap-2"><Button disabled={busy || reason.trim().length<3 || (d.restoration && !d.fee)} onClick={()=>{const confirmation=d.deletion && !s.deletion_enabled?window.prompt('ACTIVATE COMPLETED BOOK DELETION') ?? '':'';if(d.deletion && !s.deletion_enabled && confirmation!=='ACTIVATE COMPLETED BOOK DELETION')return;void action(()=>save({data:{version:s.version,fee:d.fee?Number(d.fee):null,restoration:d.restoration,reserve:d.reserve,deletion:d.deletion,paused:d.paused,reason,confirmation}}));}}>{t('mbr_save')}</Button><Button variant="outline" disabled={busy} onClick={()=>void q.refetch()}>{t('mbr_refresh')}</Button></div>{note && <p role="status">{note}</p>}
 </section>
 <ul className="grid min-w-0 gap-4 lg:grid-cols-2">{q.data?.books.map(b=><li key={b.id} className="min-w-0 space-y-2 rounded-lg border border-border p-4"><p className="font-medium">{t(`mbr_${b.recovery?.state ?? 'active'}`)}{b.permanentlyProtected && ` · ${t('mbr_permanent_protection')}`}</p><p className="break-all text-xs">{t('mbr_book')}: {b.id}</p><p className="break-all text-xs text-muted-foreground">{t('mbr_owner')}: {b.user_id}</p><p className="text-sm">{t('mbr_expiry')}: {date(b.effective_expires_at)}</p><p className="text-sm">{t('mbr_reserve_start')}: {date(b.recovery?.reserve_started_at ?? null)}</p><p className="text-sm">{t('mbr_reserve_end')}: {date(b.recovery?.reserve_until ?? null)}</p><p className="text-sm">{t('mbr_protect')}: {t(b.permanentlyProtected || b.recovery?.protected?'mbar_on':'mbar_off')}</p>
 <p className="text-xs">{t('mbr_r2')}: {q.data.objects.filter(o=>o.book_id===b.id && o.provider==='r2' && o.state==='verified_absent').length} · {t('mbr_b2')}: {q.data.objects.filter(o=>o.book_id===b.id && o.provider==='b2' && o.state==='verified_absent').length} · {t('mbr_unverified')}</p>
 {b.recovery?.last_error && <p className="break-words text-sm text-destructive">{t('mbr_last_error')}: {b.recovery.last_error}</p>}
 <Button variant="outline" disabled={busy || b.permanentlyProtected} onClick={()=>setSelected(b.id)}>{t('mbr_protect')}</Button>
 </li>)}</ul>
 {selectedBook && <section className="space-y-3 border-y border-border py-4"><p className="break-all text-sm">{selectedBook.id}</p><div className="flex flex-wrap gap-2"><Button disabled={busy || reason.trim().length<3} onClick={()=>void action(()=>protect({data:{bookId:selected,protected:!selectedBook.recovery?.protected,approved:selectedBook.recovery?.deletion_approved ?? false,reason}}))}>{t('mbr_protect')}: {t(selectedBook.recovery?.protected?'mbar_off':'mbar_on')}</Button><Button variant="outline" disabled={busy || reason.trim().length<3 || selectedBook.storage_version!==2} onClick={()=>{if(!window.confirm(t('mbr_approved')))return;void action(()=>protect({data:{bookId:selected,protected:selectedBook.recovery?.protected ?? false,approved:true,reason}}));}}>{t('mbr_approved')}</Button></div></section>}
 <section className="space-y-3 border-t border-border pt-5"><h2 className="font-display text-lg font-semibold">{t('mbr_history')}</h2><ul className="space-y-2 text-xs">{q.data?.events.map(e=><li key={e.id} className="break-all border-b border-border py-2">{date(e.created_at)} · {t(`mbr_${e.kind}`)} · {e.book_id ?? e.actor_id}<details className="mt-1"><summary>{t('mba_details')}</summary><pre className="whitespace-pre-wrap break-all">{JSON.stringify(e.details,null,2)}</pre></details></li>)}</ul></section>
 </div>;
}
