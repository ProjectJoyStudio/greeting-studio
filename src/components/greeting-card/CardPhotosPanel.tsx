import { useEffect, useRef, useState } from 'react';
import { useServerFn } from '@tanstack/react-start';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/lib/auth/AuthContext';
import { useI18n } from '@/lib/i18n';
import { getCardPhotos, getCardReferencePhotos, reserveCardPhoto, finishCardPhoto } from '@/lib/greeting-card/photos.functions';
import { prepareCardPhoto } from '@/lib/greeting-card/local-photo';
import { photoCopy } from '@/lib/greeting-card/photos-i18n';
import { photoErrorCode, photoErrorCopy, type PhotoUploadStage } from '@/lib/greeting-card/photo-errors';
import { independentCardText } from '@/lib/greeting-card/independent-copy';
import type { PhotoProduct } from '@/lib/greeting-card/photo-scope';
/** Shared by Create Card (default) and the Live Cards starting picture; each product keeps its own photographs. */
export function CardPhotosPanel({ sessionKey, disabled, onChange, product = 'create_card', onEmptied, cardId }: { sessionKey: string; cardId?: string | undefined; disabled: boolean; onChange: (ids: string[], busy: boolean) => void; product?: PhotoProduct; /** Called after the customer removed the last photograph of the project. */ onEmptied?: () => void }) {
  const { user } = useAuth(); const { lang } = useI18n(); const c = (key: Parameters<typeof photoCopy>[0]) => photoCopy(key,lang);
  const load = useServerFn(getCardPhotos), reserve = useServerFn(reserveCardPhoto), finish = useServerFn(finishCardPhoto);
  const loadReferences = useServerFn(getCardReferencePhotos);
  const references = useQuery({ queryKey:['card-reference-photos',user?.id,cardId], queryFn:()=>loadReferences({data:{cardId:cardId!}}), enabled:Boolean(user && cardId && product === 'create_card'), retry:false });
  const qc = useQueryClient(); const key = [product === 'live_card' ? 'live-card-photos' : 'create-card-photos',user?.id,sessionKey];
  const data = useQuery({ queryKey: key, queryFn: () => load({ data: { sessionKey,product } }), enabled: Boolean(user && sessionKey), retry: false });
  const input = useRef<HTMLInputElement>(null); const lock = useRef(false); const [busy,setBusy] = useState(false);
  const [progress, setProgress] = useState<"preparing" | "detecting" | "verifying">("preparing");
  const active = useRef(true); useEffect(() => { active.current=true; return () => { active.current=false; }; },[]);
  const photos = data.data?.photos ?? [];
  const ids = photos.filter(p=>p.ready).map(p=>p.id).join(',');
  useEffect(() => { onChange(ids ? ids.split(',') : [], busy || data.isPending || data.isError || photos.some(p=>!p.ready)); },[ids,busy,data.isPending,data.isError,photos,onChange]);
  async function add(file: File) {
    if (lock.current || disabled || !user || !data.data || data.data.closed) return;
    lock.current=true; setBusy(true); let id: string | null = null; let stage: PhotoUploadStage = 'prepare';
    try {
      const prepared = await prepareCardPhoto(file, step => { if(active.current && product === "create_card") setProgress(step === "detect" ? "detecting" : "preparing"); });
      stage='upload';
      if (photos.length>=data.data.maxPhotos || photos.reduce((n,p)=>n+p.faces,0)+prepared.faces>data.data.maxFaces) throw new Error('photo_limits');
      id=crypto.randomUUID();
      const ticket = await reserve({ data: { sessionKey,product,id,faces:prepared.faces,detectionMethod:'browser_face_detector' } });
      const upload = await fetch(ticket.url, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, body: prepared.blob });
      if (!upload.ok) throw new Error('photo_upload_failed');
      stage='finish'; if(active.current && product === 'create_card') setProgress('verifying');
      await finish({ data: { id, ready:true, product } });
      await qc.invalidateQueries({ queryKey:key });
    } catch(e) {
      if (id) await finish({ data:{ id,ready:false,product } }).catch(()=>undefined);
      await qc.invalidateQueries({ queryKey:key });
      const code = photoErrorCode(e);
      // Step and fixed code only; no file, account or address details.
      console.error(`[card-photo] ${JSON.stringify({ stage, code: code ?? 'unclassified', product })}`);
      // Live Cards keeps its existing messages.
      if (active.current && product === 'create_card') toast.error(c(photoErrorCopy(stage, code)));
      else if (active.current) { const message = e instanceof Error ? e.message : ''; toast.error(c(message.includes('photo_count_unverified')?'unknown':message.includes('photo_no_faces')?'noFaces':message.includes('photo_limits')?'limitError':'error')); }
    } finally { lock.current=false; if(active.current) setBusy(false); }
  }
  async function remove(id: string) {
    if(lock.current || disabled) return; lock.current=true;setBusy(true);
    try { await finish({ data:{id,ready:false,product} }); await qc.invalidateQueries({queryKey:key}); if (active.current && !photos.some(p=>p.id!==id)) onEmptied?.(); }
    catch { if(active.current) toast.error(c('error')); }
    finally { lock.current=false;if(active.current)setBusy(false); }
  }
  if (!user) return null;
  return <section className="space-y-3"><h2 className="font-display text-lg font-semibold">{c('title')}</h2><p className="text-xs text-muted-foreground">{c('disclosure')}</p>
    {product === 'create_card' && cardId && <div className="space-y-2">
      <p className="text-xs text-muted-foreground">{independentCardText('references',lang)}</p>
      {references.isError && <Button variant="outline" onClick={()=>void references.refetch()}>{independentCardText('retry',lang)}</Button>}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{(references.data ?? []).map(p=><div key={p.id} className="rounded-xl border border-border p-2">{p.url && <img src={p.url} alt={c('title')} className="h-28 w-full object-contain"/>}<p className="text-xs">{c('faces')}: {p.faces}</p></div>)}</div>
    </div>}
    {product === 'create_card' && data.isPending && <p role="status" className="text-sm">{independentCardText('loadingPhotos',lang)}</p>}
    {data.isError && <div role="alert" className="space-y-2"><p className="text-sm">{product === 'create_card' ? independentCardText('photoLoadError',lang) : c('error')}</p><Button variant="outline" onClick={()=>void data.refetch()}>{product === 'create_card' ? independentCardText('retry',lang) : c('error')}</Button></div>}
    {data.data && <><p className="text-sm">{c('limits')}: {data.data.maxPhotos} / {data.data.maxFaces} · {c('faces')}: {photos.reduce((n,p)=>n+p.faces,0)}</p>
      {!data.data.maxPhotos && <p role="status" className="text-sm text-muted-foreground">{c('unavailable')}</p>}
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" aria-label={c('add')} onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file) void add(file);}} />
      <Button variant="outline" disabled={disabled||busy||data.data.closed||!data.data.maxPhotos||photos.length>=data.data.maxPhotos} onClick={()=>input.current?.click()}>{c('add')}</Button>
      {busy && <p role="status" className="text-sm">{product === 'create_card' ? independentCardText(progress,lang) : c('detecting')}</p>}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{photos.map(p=><div key={p.id} className="space-y-2 rounded-xl border border-border p-2">{p.url && <img src={p.url} alt={c('title')} className="h-28 w-full object-contain" />}<p className="text-xs">{c('faces')}: {p.faces}</p>{!p.ready && !busy && <p role="status" className="text-xs text-muted-foreground">{c('unknown')}</p>}<Button size="sm" variant="outline" disabled={disabled||busy||data.data.closed} onClick={()=>void remove(p.id)}>{c('remove')}</Button></div>)}</div>
    </>}
  </section>;
}
