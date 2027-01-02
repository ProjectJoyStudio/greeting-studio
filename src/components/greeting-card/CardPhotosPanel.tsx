import { useEffect, useRef, useState } from 'react';
import { useServerFn } from '@tanstack/react-start';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/lib/auth/AuthContext';
import { useI18n } from '@/lib/i18n';
import { getCardPhotos, getCardReferencePhotos, reserveCardPhoto, finishCardPhoto } from '@/lib/greeting-card/photos.functions';
import { prepareCardPhoto } from '@/lib/greeting-card/local-photo';
import { prepareCreateCardPhoto } from '@/lib/greeting-card/create-card-local-photo';
import { photoDeadline } from '@/lib/greeting-card/photo-deadline';
import { photoCopy } from '@/lib/greeting-card/photos-i18n';
import { photoErrorCode, photoErrorCopy, type PhotoUploadStage } from '@/lib/greeting-card/photo-errors';
import { independentCardText } from '@/lib/greeting-card/independent-copy';
import type { PhotoProduct } from '@/lib/greeting-card/photo-scope';
/** Shared by Create Card (default) and the Live Cards starting picture; each product keeps its own photographs. */
export function CardPhotosPanel({ sessionKey, disabled, onChange, product = 'create_card', onEmptied, cardId }: { sessionKey: string; cardId?: string | undefined; disabled: boolean; onChange: (ids: string[], busy: boolean) => void; product?: PhotoProduct; /** Called after the customer removed the last photograph of the project. */ onEmptied?: () => void }) {
  const { user } = useAuth(); const { lang } = useI18n(); const c = (key: Parameters<typeof photoCopy>[0]) => photoCopy(key,lang);
  const load = useServerFn(getCardPhotos), reserve = useServerFn(reserveCardPhoto), finish = useServerFn(finishCardPhoto);
  const loadReferences = useServerFn(getCardReferencePhotos);
  const references = useQuery({ queryKey:['card-reference-photos',user?.id,cardId], queryFn:()=>photoDeadline(loadReferences({data:{cardId:cardId!}})), enabled:Boolean(user && cardId && product === 'create_card'), retry:false });
  const qc = useQueryClient(); const key = [product === 'live_card' ? 'live-card-photos' : 'create-card-photos',user?.id,sessionKey];
  const data = useQuery({ queryKey: key, queryFn: () => product==='create_card' ? photoDeadline(load({ data: { sessionKey,product } })) : load({ data: { sessionKey,product } }), enabled: Boolean(user && sessionKey), retry: false });
  const input = useRef<HTMLInputElement>(null); const lock = useRef(false); const [busy,setBusy] = useState(false);
  const [progress, setProgress] = useState<"preparing" | "detecting" | "verifying">("preparing");
  const active = useRef(true); useEffect(() => { active.current=true; return () => { active.current=false; }; },[]);
  const operation = useRef<AbortController | null>(null);
  const scope = `${user?.id ?? ''}:${product}:${sessionKey}:${cardId ?? ''}`;
  const scopeRef=useRef(scope);scopeRef.current=scope;
  useEffect(()=>{
    if(product!=='create_card') return;
    operation.current?.abort();operation.current=null;lock.current=false;setBusy(false);
    return ()=>{operation.current?.abort();};
  },[scope,product]);
  const photos = data.data?.photos ?? [];
  const ids = photos.filter(p=>p.ready).map(p=>p.id).join(',');
  useEffect(() => { onChange(ids ? ids.split(',') : [], busy || data.isPending || data.isError || photos.some(p=>!p.ready)); },[ids,busy,data.isPending,data.isError,photos,onChange]);
  async function add(file: File) {
    if (lock.current || disabled || !user || !data.data || data.data.closed) return;
    lock.current=true; setBusy(true); let id: string | null = null; let stage: PhotoUploadStage = 'prepare';
    const controller=new AbortController();if(product==='create_card') operation.current=controller;
    const current=()=>active.current && (product!=='create_card' || scopeRef.current===scope && operation.current===controller && !controller.signal.aborted);
    try {
      const prepared = product==='create_card'
        ? await photoDeadline(prepareCreateCardPhoto(file,step=>{if(current()) setProgress(step==='detect'?'detecting':'preparing');},controller.signal))
        : await prepareCardPhoto(file);
      if(product==='create_card' && !current()) return;
      stage='upload';
      if (photos.length>=data.data.maxPhotos || product==='live_card' && photos.reduce((n,p)=>n+p.faces,0)+prepared.faces>data.data.maxFaces) throw new Error('photo_limits');
      id=crypto.randomUUID();
      const reservation=reserve({ data: { sessionKey,product,id,faces:prepared.faces,detectionMethod:'browser_face_detector' } });
      const ticket = await (product==='create_card' ? photoDeadline(reservation) : reservation);
      if(product==='create_card' && !current()) throw new Error('photo_processing_timeout');
      const upload = await fetch(ticket.url, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, body: prepared.blob, ...(product==='create_card' ? {signal:AbortSignal.any([controller.signal,AbortSignal.timeout(30000)])} : {}) });
      if (!upload.ok) throw new Error('photo_upload_failed');
      stage='finish'; if(current() && product === 'create_card') setProgress('verifying');
      const verification=finish({ data: { id, ready:true, product } });
      const confirmed=await (product==='create_card' ? photoDeadline(verification) : verification);
      await qc.invalidateQueries({ queryKey:key });
      if(product==='create_card' && current() && confirmed.faces!==null && confirmed.faces!==prepared.faces) toast.info(c('confirmedDifference').replace('{local}',String(prepared.faces)).replace('{confirmed}',String(confirmed.faces)));
    } catch(e) {
      const code = photoErrorCode(e);
      // A timed-out server operation is uncertain: retain its record for explicit retry/removal.
      if (id && !(product==='create_card' && code==='photo_processing_timeout')) {
        const removal=finish({ data:{ id,ready:false,product } });
        await (product==='create_card' ? photoDeadline(removal) : removal).catch(()=>undefined);
      }
      await qc.invalidateQueries({ queryKey:key });
      // Step and fixed code only; no file, account or address details.
      console.error(`[card-photo] ${JSON.stringify({ stage, code: code ?? 'unclassified', product })}`);
      // Live Cards keeps its existing messages.
      if (current() && product === 'create_card') toast.error(c(photoErrorCopy(stage, code)));
      else if (active.current && product==='live_card') { const message = e instanceof Error ? e.message : ''; toast.error(c(message.includes('photo_count_unverified')?'unknown':message.includes('photo_no_faces')?'noFaces':message.includes('photo_limits')?'limitError':'error')); }
    } finally { if(product!=='create_card' || operation.current===controller) {lock.current=false; if(current()) setBusy(false);}controller.abort(); }
  }
  async function remove(id: string) {
    if(lock.current || disabled) return; lock.current=true;setBusy(true);
    const controller=new AbortController();if(product==='create_card') operation.current=controller;
    const current=()=>active.current && (product!=='create_card' || scopeRef.current===scope && operation.current===controller && !controller.signal.aborted);
    try { const removal=finish({ data:{id,ready:false,product} });await (product==='create_card' ? photoDeadline(removal) : removal); await qc.invalidateQueries({queryKey:key}); if (current() && !photos.some(p=>p.id!==id)) onEmptied?.(); }
    catch(e) { if(current()) toast.error(c(product==='create_card' ? photoErrorCopy('finish',photoErrorCode(e)) : 'error')); }
    finally { if(product!=='create_card' || operation.current===controller) {lock.current=false;if(current())setBusy(false);}controller.abort(); }
  }
  async function retryVerification(id: string) {
    if(product!=='create_card' || lock.current || disabled || data.data?.closed) return;
    const controller=new AbortController();operation.current=controller;lock.current=true;setBusy(true);setProgress('verifying');
    const current=()=>active.current && scopeRef.current===scope && operation.current===controller && !controller.signal.aborted;
    try {await photoDeadline(finish({data:{id,ready:true,product}}));}
    catch(e) {if(current()) toast.error(c(photoErrorCopy('finish',photoErrorCode(e))));}
    finally {await qc.invalidateQueries({queryKey:key});if(operation.current===controller) {lock.current=false;if(current()) setBusy(false);}controller.abort();}
  }
  if (!user) return null;
  return <section className="space-y-3"><h2 className="font-display text-lg font-semibold">{c('title')}</h2><p className="text-xs text-muted-foreground">{c('disclosure')}</p>
    {product==='create_card' && <p className="text-xs text-muted-foreground">{c('uploadPeopleOnly')}</p>}
    {product === 'create_card' && cardId && <div className="space-y-2">
      <p className="text-xs text-muted-foreground">{independentCardText('references',lang)}</p>
      {references.isError && <Button variant="outline" onClick={()=>void references.refetch()}>{independentCardText('retry',lang)}</Button>}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{(references.data ?? []).map(p=><div key={p.id} className="rounded-xl border border-border p-2">{p.url && <img src={p.url} alt={c('title')} className="h-28 w-full object-contain"/>}<p className="text-xs">{c('faces')}: {p.faces}</p></div>)}</div>
    </div>}
    {product === 'create_card' && data.isPending && <p role="status" className="text-sm">{independentCardText('loadingPhotos',lang)}</p>}
    {data.isError && <div role="alert" className="space-y-2"><p className="text-sm">{product === 'create_card' ? independentCardText('photoLoadError',lang) : c('error')}</p><Button variant="outline" onClick={()=>void data.refetch()}>{product === 'create_card' ? independentCardText('retry',lang) : c('error')}</Button></div>}
    {data.data && <><p className="text-sm">{c('limits')}: {data.data.maxPhotos} / {data.data.maxFaces} · {c(product==='create_card'?'confirmedFaces':'faces')}: {photos.reduce((n,p)=>n+(product==='create_card' && !p.ready ? 0 : p.faces),0)}</p>
      {!data.data.maxPhotos && <p role="status" className="text-sm text-muted-foreground">{c('unavailable')}</p>}
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" aria-label={c('add')} onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file) void add(file);}} />
      <Button variant="outline" disabled={disabled||busy||data.data.closed||!data.data.maxPhotos||photos.length>=data.data.maxPhotos} onClick={()=>input.current?.click()}>{c('add')}</Button>
      {busy && <p role="status" className="text-sm">{product === 'create_card' ? independentCardText(progress,lang) : c('detecting')}</p>}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{photos.map(p=><div key={p.id} className="space-y-2 rounded-xl border border-border p-2">{p.url && <img src={p.url} alt={c('title')} className="h-28 w-full object-contain" />}<p className="text-xs">{c(product==='create_card'?'confirmedFaces':'faces')}: {product==='create_card' && !p.ready ? '—' : p.faces}</p>{!p.ready && !busy && <p role="status" className="text-xs text-muted-foreground">{c('unknown')}</p>}{product==='create_card' && !p.ready && <Button size="sm" variant="outline" disabled={disabled||busy||data.data.closed} onClick={()=>void retryVerification(p.id)}>{independentCardText('retry',lang)}</Button>}<Button size="sm" variant="outline" disabled={disabled||busy||data.data.closed} onClick={()=>void remove(p.id)}>{c('remove')}</Button></div>)}</div>
    </>}
  </section>;
}
