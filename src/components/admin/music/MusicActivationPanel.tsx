import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useI18n } from "@/lib/i18n";
import { musicCopy } from "@/lib/music/ui-copy";
import { MUSIC_RUNTIME_FLAGS } from "@/lib/music/readiness";
import { musicGenerator } from "@/lib/music/generators";
import { setMusicRuntimeFlag, type getProductMusicAdministration } from "@/lib/music/processing-admin.functions";
import { safeGeneratorDiagnostic } from "@/lib/admin/generators/diagnostics";

type Admin = Awaited<ReturnType<typeof getProductMusicAdministration>>;
const RU = {
  title: "Активация музыки «Открытки»", on: "включено", off: "выключено", configured: "настроено", missing: "не настроено",
  dispatch_enabled: "Обработка новых заданий", generation_enabled: "Создание новых композиций", customer_enabled: "Доступ клиентов к музыке",
  confirm: "Это общие переключатели музыкальной системы. Они влияют на продукты с включёнными музыкальными тарифами. Разрешить эту возможность и связанные платные операции?",
  owner: "Активация доступна только Super Admin.", primary: "Основной", backup: "Резервный", credentials: "Ключи сервисов", unchecked: "Наличие ключей проверено; доступ провайдеров и создание MP4 не проверялись.",
  background: "Фоновая обработка Preview", backgroundMissing: "Нет подтверждённого запуска. Требуется защищённый внешний вызов Preview; текущее расписание обращается к неопубликованному сайту.",
  previewKey: "Ключ внешнего расписания Preview", previewTarget: "Адрес внешнего вызова",
  storage: "Настройки R2/B2", tariffs: "Тарифы и длительность", incomplete: "Задайте первую и повторную цену, длительность и доступность в полях выше.",
  music_background_unavailable: "Фоновая обработка недоступна", music_storage_not_configured: "Не настроены R2/B2", music_no_eligible_generator: "Не выбран подходящий основной генератор",
  music_primary_disabled: "Основной генератор выключен", music_provider_not_configured: "Отсутствует ключ выбранного сервиса", card_mp4_service_not_configured: "Не настроен сервис MP4 или ключ RunPod",
  music_dispatch_not_activated: "Обработка заданий выключена", music_tariffs_not_configured: "Не заданы тарифы и длительность", music_processing_not_activated: "Сначала разрешите обработку, генерацию и MP4", music_customer_not_activated: "Доступ клиентов выключен",
};
const EN: typeof RU = {
  title: "Create Card music activation", on: "enabled", off: "disabled", configured: "configured", missing: "not configured",
  dispatch_enabled: "Processing new jobs", generation_enabled: "Creating new compositions", customer_enabled: "Customer music access",
  confirm: "These are shared music-system switches. They affect products with enabled music tariffs. Allow this capability and its related paid operations?",
  owner: "Only Super Admin can activate music.", primary: "Primary", backup: "Backup", credentials: "Provider keys", unchecked: "Key presence checked; provider access and MP4 creation have not been tested.",
  background: "Preview background processing", backgroundMissing: "No confirmed callback. An authenticated external Preview callback is required; the current schedule targets the unpublished site.",
  previewKey: "External Preview schedule key", previewTarget: "External callback path",
  storage: "R2/B2 configuration", tariffs: "Prices and duration", incomplete: "Set first and repeat prices, duration and availability in the fields above.",
  music_background_unavailable: "Background processing unavailable", music_storage_not_configured: "R2/B2 not configured", music_no_eligible_generator: "No suitable Primary selected",
  music_primary_disabled: "Primary disabled", music_provider_not_configured: "Selected provider key missing", card_mp4_service_not_configured: "MP4 endpoint or RunPod key missing",
  music_dispatch_not_activated: "Job processing disabled", music_tariffs_not_configured: "Prices and duration missing", music_processing_not_activated: "Allow processing, generation and MP4 first", music_customer_not_activated: "Customer access disabled",
};
export function MusicActivationPanel({ data, onSaved }: { data: Admin; onSaved: () => Promise<unknown> }) {
  const { lang } = useI18n(); const c = musicCopy(lang); const t = lang === "ru" ? RU : EN;
  const setFlag = useServerFn(setMusicRuntimeFlag);
  const [busy, setBusy] = useState(false);
  const readiness = data.readiness;
  if (!readiness) return null;
  const label = (code: string) => t[code as keyof typeof t] ?? code;
  const modelLabel = (key: string | null) => { const model = key ? musicGenerator(key) : undefined; return model ? `${model.provider} · ${model.model}` : c.notSet; };
  return <section className="space-y-3 border-t border-border pt-4 text-sm">
    <h3 className="font-medium">{t.title}</h3>
    <p className="break-words">{t.primary}: {modelLabel(readiness.primary)} · {t.backup}: {modelLabel(readiness.backup)}</p>
    <p>{t.credentials}: Replicate {readiness.credentials.Replicate ? t.configured : t.missing} · Runware {readiness.credentials.Runware ? t.configured : t.missing}</p>
    <p>{t.storage}: {readiness.storageConfigured ? t.configured : t.missing}</p>
    <p>{t.background}: {readiness.background ? t.configured : t.missing}</p>
    <p>{t.previewKey}: {readiness.previewCallbackConfigured ? t.configured : t.missing} <span className="text-xs text-muted-foreground">MUSIC_PREVIEW_CALLBACK_SECRET</span></p>
    <p className="break-all text-xs text-muted-foreground">{t.previewTarget}: /api/public/music-preview-process</p>
    {!readiness.background && <p role="status" className="text-destructive">{t.backgroundMissing}</p>}
    <p className="text-xs text-muted-foreground">{t.unchecked}</p>
    <div className="space-y-2">
      {(["instrumental", "vocal"] as const).map(kind => <p key={kind}>{c[kind]} — {t.tariffs}: {readiness.tariffs[kind] ? t.configured : t.missing}{!readiness.tariffs[kind] && <span className="block text-xs text-muted-foreground">{t.incomplete}</span>}</p>)}
    </div>
    {!data.canActivate && <p className="text-muted-foreground">{t.owner}</p>}
    {MUSIC_RUNTIME_FLAGS.map(flag => <div key={flag} className="space-y-1 border-b border-border pb-2">
      <label className="flex items-center justify-between gap-3"><span>{t[flag]}: <b>{data.runtime[flag] ? t.on : t.off}</b></span>
        <Switch aria-label={t[flag]} checked={data.runtime[flag]} disabled={busy || !data.canActivate || (!data.runtime[flag] && readiness.enable[flag].length > 0)} onCheckedChange={async enabled => {
          if (enabled && !window.confirm(t.confirm)) return;
          setBusy(true);
          try { await setFlag({ data: { flag, enabled, expectedUpdatedAt: data.runtime.updated_at } }); await onSaved(); }
          catch (error) { toast.error(safeGeneratorDiagnostic(error)); await onSaved(); }
          finally { setBusy(false); }
        }} />
      </label>
      {!data.runtime[flag] && readiness.enable[flag].length > 0 && <p className="text-xs text-muted-foreground">{readiness.enable[flag].map(label).join(" · ")}</p>}
    </div>)}
    <Button size="sm" variant="outline" disabled={busy} onClick={() => void onSaved()}>{c.retry}</Button>
  </section>;
}