import { useI18n } from '@/lib/i18n';
import { photoCopy } from '@/lib/greeting-card/photos-i18n';
import { cardPhotoSettings, type CardPhotoSettings } from '@/lib/greeting-card/photo-settings';
export function CardPhotoModelControls({ modelKey, label, value, disabled, onChange }: { modelKey: string; label: string; value: CardPhotoSettings | undefined; disabled: boolean; onChange: (value: CardPhotoSettings) => void }) {
  const { lang } = useI18n(); const c = (key: Parameters<typeof photoCopy>[0]) => photoCopy(key,lang);
  const settings = cardPhotoSettings(modelKey,value,value?.adapterLimit); const supported = (value?.adapterLimit ?? cardPhotoSettings(modelKey).adapterLimit ?? 0)>0;
  return <fieldset disabled={disabled} className="space-y-2 rounded-xl border border-border p-3"><legend className="px-1 text-sm font-semibold">{label}</legend>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={settings.references} disabled={disabled||!supported} onChange={e=>onChange({...settings,references:e.target.checked})} />{c('referenceSupport')}</label>
    {!supported && <p className="text-xs text-muted-foreground">{c('unavailable')}</p>}
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={settings.withoutPhotos} onChange={e=>onChange({...settings,withoutPhotos:e.target.checked})} />{c('withoutPhotos')}</label>
    <div className="flex flex-wrap gap-3">{(['maxPhotos','maxFaces'] as const).map(field=><label key={field} className="flex items-center gap-2 text-sm">{c(field)}<input type="number" min={1} max={field==='maxPhotos'?(value?.adapterLimit ?? 8):50} disabled={disabled||!supported} value={settings[field]} className="w-20 rounded-md border border-border bg-background px-2 py-1" onChange={e=>onChange(cardPhotoSettings(modelKey,{...settings,[field]:Number(e.target.value)},value?.adapterLimit))} /></label>)}</div>
  </fieldset>;
}
