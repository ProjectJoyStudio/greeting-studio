import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useI18n } from "@/lib/i18n";
import { musicCopy } from "@/lib/music/ui-copy";
import { MUSIC_RUNTIME_FLAGS } from "@/lib/music/readiness";
import { setMusicRuntimeFlag, type getProductMusicAdministration } from "@/lib/music/processing-admin.functions";
import { safeGeneratorDiagnostic } from "@/lib/admin/generators/diagnostics";

type Admin = Awaited<ReturnType<typeof getProductMusicAdministration>>;
const RU = {
  library_enabled: "Музыка из библиотеки для открыток", confirmLibrary: "Клиенты смогут бесплатно добавлять музыку из библиотеки к открыткам. Платное создание музыки при этом не включается. Разрешить?", libraryNote: "Не зависит от генераторов, ключей сервисов и платной музыки. Требуются фоновая обработка, хранилище и сервис MP4.", card_mp4_disabled: "Выдача MP4 выключена", music_library_not_activated: "Музыка из библиотеки выключена",
  title: "Активация музыки «Открытки»", on: "включено", off: "выключено", configured: "настроено", missing: "не настроено",
  dispatch_enabled: "Обработка новых заданий", generation_enabled: "Создание новых композиций", customer_enabled: "Доступ клиентов к музыке",
  confirm: "Это общие переключатели музыкальной системы. Они влияют на продукты с включёнными музыкальными тарифами. Разрешить эту возможность и связанные платные операции?",
  owner: "Активация доступна только Super Admin.", primary: "Основной", backup: "Резервный", credentials: "Ключи сервисов", unchecked: "Наличие ключей проверено; доступ провайдеров и создание MP4 не проверялись.",
  background: "Фоновая обработка Preview", backgroundMissing: "Нет подтверждённого запуска. Требуется защищённый внешний вызов Preview; текущее расписание обращается к неопубликованному сайту.",
  previewKey: "Ключ внешнего расписания Preview", previewTarget: "Адрес внешнего вызова",
  storage: "Настройки R2/B2", tariffs: "Тарифы и длительность", incomplete: "Задайте первую и повторную цену, длительность и доступность в полях выше.",
  music_background_unavailable: "Фоновая обработка недоступна", music_storage_not_configured: "Не настроены R2/B2", music_no_eligible_generator: "Не выбран подходящий основной генератор",
  music_primary_disabled: "Основной генератор выключен", music_provider_not_configured: "Отсутствует ключ выбранного сервиса", card_mp4_service_not_configured: "Не настроен сервис MP4 или ключ RunPod",
  music_dispatch_not_activated: "Обработка заданий выключена", music_tariffs_not_configured: "Не заданы тарифы и длительность", music_processing_not_activated: "Сначала разрешите обработку и генерацию", music_customer_not_activated: "Доступ клиентов выключен",
};
const EN: typeof RU = {
  library_enabled: "Library music for greeting cards", confirmLibrary: "Customers will be able to attach free library music to greeting cards. Paid music creation is not turned on by this. Allow?", libraryNote: "Independent of generators, provider keys and paid music. Requires background processing, storage and the MP4 service.", card_mp4_disabled: "MP4 delivery disabled", music_library_not_activated: "Library music disabled",
  title: "Create Card music activation", on: "enabled", off: "disabled", configured: "configured", missing: "not configured",
  dispatch_enabled: "Processing new jobs", generation_enabled: "Creating new compositions", customer_enabled: "Customer music access",
  confirm: "These are shared music-system switches. They affect products with enabled music tariffs. Allow this capability and its related paid operations?",
  owner: "Only Super Admin can activate music.", primary: "Primary", backup: "Backup", credentials: "Provider keys", unchecked: "Key presence checked; provider access and MP4 creation have not been tested.",
  background: "Preview background processing", backgroundMissing: "No confirmed callback. An authenticated external Preview callback is required; the current schedule targets the unpublished site.",
  previewKey: "External Preview schedule key", previewTarget: "External callback path",
  storage: "R2/B2 configuration", tariffs: "Prices and duration", incomplete: "Set first and repeat prices, duration and availability in the fields above.",
  music_background_unavailable: "Background processing unavailable", music_storage_not_configured: "R2/B2 not configured", music_no_eligible_generator: "No suitable Primary selected",
  music_primary_disabled: "Primary disabled", music_provider_not_configured: "Selected provider key missing", card_mp4_service_not_configured: "MP4 endpoint or RunPod key missing",
  music_dispatch_not_activated: "Job processing disabled", music_tariffs_not_configured: "Prices and duration missing", music_processing_not_activated: "Allow processing and generation first", music_customer_not_activated: "Customer access disabled",
};
const UK: typeof RU = {
  library_enabled: "Музика з бібліотеки для листівок", confirmLibrary: "Клієнти зможуть безкоштовно додавати музику з бібліотеки до листівок. Платне створення музики при цьому не вмикається. Дозволити?", libraryNote: "Не залежить від генераторів, ключів сервісів і платної музики. Потрібні фонова обробка, сховище та сервіс MP4.", card_mp4_disabled: "Видачу MP4 вимкнено", music_library_not_activated: "Музику з бібліотеки вимкнено",
  title: "Активація музики «Листівки»", on: "увімкнено", off: "вимкнено", configured: "налаштовано", missing: "не налаштовано",
  dispatch_enabled: "Обробка нових завдань", generation_enabled: "Створення нових композицій", customer_enabled: "Доступ клієнтів до музики",
  confirm: "Це спільні перемикачі музичної системи. Вони впливають на продукти з увімкненими музичними тарифами. Дозволити цю можливість і пов’язані платні операції?",
  owner: "Активація доступна лише Super Admin.", primary: "Основний", backup: "Резервний", credentials: "Ключі сервісів", unchecked: "Наявність ключів перевірено; доступ провайдерів і створення MP4 не перевірялися.",
  background: "Фонова обробка Preview", backgroundMissing: "Немає підтвердженого запуску. Потрібен захищений зовнішній виклик Preview; поточний розклад звертається до неопублікованого сайту.",
  previewKey: "Ключ зовнішнього розкладу Preview", previewTarget: "Адреса зовнішнього виклику",
  storage: "Налаштування R2/B2", tariffs: "Тарифи й тривалість", incomplete: "Задайте першу й повторну ціну, тривалість і доступність у полях вище.",
  music_background_unavailable: "Фонова обробка недоступна", music_storage_not_configured: "Не налаштовано R2/B2", music_no_eligible_generator: "Не вибрано відповідний основний генератор",
  music_primary_disabled: "Основний генератор вимкнено", music_provider_not_configured: "Відсутній ключ вибраного сервісу", card_mp4_service_not_configured: "Не налаштовано сервіс MP4 або ключ RunPod",
  music_dispatch_not_activated: "Обробку завдань вимкнено", music_tariffs_not_configured: "Не задано тарифи й тривалість", music_processing_not_activated: "Спочатку дозвольте обробку та генерацію", music_customer_not_activated: "Доступ клієнтів вимкнено",
};
const PL: typeof RU = {
  library_enabled: "Muzyka z biblioteki do kartek", confirmLibrary: "Klienci będą mogli bezpłatnie dodawać muzykę z biblioteki do kartek. Płatne tworzenie muzyki nie zostanie przez to włączone. Zezwolić?", libraryNote: "Niezależne od generatorów, kluczy usług i płatnej muzyki. Wymaga przetwarzania w tle, magazynu i usługi MP4.", card_mp4_disabled: "Dostarczanie MP4 wyłączone", music_library_not_activated: "Muzyka z biblioteki wyłączona",
  title: "Aktywacja muzyki w Create Card", on: "włączone", off: "wyłączone", configured: "skonfigurowano", missing: "nie skonfigurowano",
  dispatch_enabled: "Przetwarzanie nowych zadań", generation_enabled: "Tworzenie nowych utworów", customer_enabled: "Dostęp klientów do muzyki",
  confirm: "To wspólne przełączniki systemu muzycznego. Wpływają na produkty z włączonymi taryfami muzycznymi. Zezwolić na tę funkcję i powiązane płatne operacje?",
  owner: "Aktywować może tylko Super Admin.", primary: "Główny", backup: "Zapasowy", credentials: "Klucze usług", unchecked: "Sprawdzono obecność kluczy; dostęp do dostawców i tworzenie MP4 nie były testowane.",
  background: "Przetwarzanie w tle (Preview)", backgroundMissing: "Brak potwierdzonego uruchomienia. Wymagane jest uwierzytelnione zewnętrzne wywołanie Preview; obecny harmonogram kieruje do nieopublikowanej strony.",
  previewKey: "Klucz zewnętrznego harmonogramu Preview", previewTarget: "Adres zewnętrznego wywołania",
  storage: "Konfiguracja R2/B2", tariffs: "Ceny i długość", incomplete: "Ustaw pierwszą i ponowną cenę, długość oraz dostępność w polach powyżej.",
  music_background_unavailable: "Przetwarzanie w tle niedostępne", music_storage_not_configured: "R2/B2 nie są skonfigurowane", music_no_eligible_generator: "Nie wybrano odpowiedniego generatora głównego",
  music_primary_disabled: "Generator główny wyłączony", music_provider_not_configured: "Brak klucza wybranej usługi", card_mp4_service_not_configured: "Brak usługi MP4 lub klucza RunPod",
  music_dispatch_not_activated: "Przetwarzanie zadań wyłączone", music_tariffs_not_configured: "Nie ustawiono cen i długości", music_processing_not_activated: "Najpierw zezwól na przetwarzanie i generowanie", music_customer_not_activated: "Dostęp klientów wyłączony",
};
const DE: typeof RU = {
  library_enabled: "Bibliotheksmusik für Grußkarten", confirmLibrary: "Kunden können kostenlose Musik aus der Bibliothek zu Grußkarten hinzufügen. Die kostenpflichtige Musikerstellung wird dadurch nicht aktiviert. Erlauben?", libraryNote: "Unabhängig von Generatoren, Dienstschlüsseln und kostenpflichtiger Musik. Erfordert Hintergrundverarbeitung, Speicher und den MP4-Dienst.", card_mp4_disabled: "MP4-Ausgabe deaktiviert", music_library_not_activated: "Bibliotheksmusik deaktiviert",
  title: "Musikaktivierung für Create Card", on: "aktiviert", off: "deaktiviert", configured: "eingerichtet", missing: "nicht eingerichtet",
  dispatch_enabled: "Verarbeitung neuer Aufträge", generation_enabled: "Erstellung neuer Kompositionen", customer_enabled: "Musikzugang für Kunden",
  confirm: "Dies sind gemeinsame Schalter des Musiksystems. Sie betreffen Produkte mit aktivierten Musiktarifen. Diese Funktion und die zugehörigen kostenpflichtigen Vorgänge erlauben?",
  owner: "Nur der Super Admin kann Musik aktivieren.", primary: "Primär", backup: "Ersatz", credentials: "Dienstschlüssel", unchecked: "Vorhandensein der Schlüssel geprüft; Anbieterzugang und MP4-Erstellung wurden nicht getestet.",
  background: "Hintergrundverarbeitung (Preview)", backgroundMissing: "Kein bestätigter Aufruf. Ein authentifizierter externer Preview-Aufruf ist erforderlich; der aktuelle Zeitplan zielt auf die unveröffentlichte Website.",
  previewKey: "Schlüssel des externen Preview-Zeitplans", previewTarget: "Adresse des externen Aufrufs",
  storage: "R2/B2-Konfiguration", tariffs: "Preise und Dauer", incomplete: "Legen Sie in den Feldern oben den ersten und den Wiederholungspreis, die Dauer und die Verfügbarkeit fest.",
  music_background_unavailable: "Hintergrundverarbeitung nicht verfügbar", music_storage_not_configured: "R2/B2 nicht eingerichtet", music_no_eligible_generator: "Kein geeigneter Primärgenerator ausgewählt",
  music_primary_disabled: "Primärgenerator deaktiviert", music_provider_not_configured: "Schlüssel des gewählten Dienstes fehlt", card_mp4_service_not_configured: "MP4-Dienst oder RunPod-Schlüssel fehlt",
  music_dispatch_not_activated: "Auftragsverarbeitung deaktiviert", music_tariffs_not_configured: "Preise und Dauer fehlen", music_processing_not_activated: "Erlauben Sie zuerst Verarbeitung und Erstellung", music_customer_not_activated: "Kundenzugang deaktiviert",
};
const FR: typeof RU = {
  library_enabled: "Musique de la bibliothèque pour les cartes", confirmLibrary: "Les clients pourront ajouter gratuitement de la musique de la bibliothèque aux cartes. La création musicale payante n'est pas activée pour autant. Autoriser ?", libraryNote: "Indépendant des générateurs, des clés de service et de la musique payante. Nécessite le traitement en arrière-plan, le stockage et le service MP4.", card_mp4_disabled: "Livraison MP4 désactivée", music_library_not_activated: "Musique de la bibliothèque désactivée",
  title: "Activation de la musique Create Card", on: "activé", off: "désactivé", configured: "configuré", missing: "non configuré",
  dispatch_enabled: "Traitement des nouvelles tâches", generation_enabled: "Création de nouvelles compositions", customer_enabled: "Accès des clients à la musique",
  confirm: "Ce sont des interrupteurs communs du système musical. Ils concernent les produits dont les tarifs musicaux sont activés. Autoriser cette fonction et les opérations payantes associées ?",
  owner: "Seul le Super Admin peut activer la musique.", primary: "Principal", backup: "Secours", credentials: "Clés des services", unchecked: "Présence des clés vérifiée ; l'accès aux fournisseurs et la création de MP4 n'ont pas été testés.",
  background: "Traitement en arrière-plan (Preview)", backgroundMissing: "Aucun appel confirmé. Un appel externe authentifié vers Preview est requis ; la planification actuelle vise le site non publié.",
  previewKey: "Clé de la planification externe Preview", previewTarget: "Adresse de l'appel externe",
  storage: "Configuration R2/B2", tariffs: "Prix et durée", incomplete: "Définissez le premier prix, le prix de répétition, la durée et la disponibilité dans les champs ci-dessus.",
  music_background_unavailable: "Traitement en arrière-plan indisponible", music_storage_not_configured: "R2/B2 non configurés", music_no_eligible_generator: "Aucun générateur principal adapté sélectionné",
  music_primary_disabled: "Générateur principal désactivé", music_provider_not_configured: "Clé du service sélectionné manquante", card_mp4_service_not_configured: "Service MP4 ou clé RunPod manquant",
  music_dispatch_not_activated: "Traitement des tâches désactivé", music_tariffs_not_configured: "Prix et durée manquants", music_processing_not_activated: "Autorisez d'abord le traitement et la création", music_customer_not_activated: "Accès des clients désactivé",
};
const ACTIVATION: Record<string, typeof RU> = { ru: RU, en: EN, uk: UK, pl: PL, de: DE, fr: FR };
export function MusicActivationPanel({ data, onSaved }: { data: Admin; onSaved: () => Promise<unknown> }) {
  const { lang } = useI18n(); const c = musicCopy(lang); const t = ACTIVATION[lang] ?? EN;
  const setFlag = useServerFn(setMusicRuntimeFlag);
  const [busy, setBusy] = useState(false);
  const readiness = data.readiness;
  if (!readiness) return null;
  const label = (code: string) => t[code as keyof typeof t] ?? code;
  const modelLabel = (label: string | null) => label ?? c.notSet;
  return <section className="space-y-3 border-t border-border pt-4 text-sm">
    <h3 className="font-medium">{t.title}</h3>
    <p className="break-words">{t.primary}: {modelLabel(readiness.labels.primary)} · {t.backup}: {modelLabel(readiness.labels.backup)}</p>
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
          if (enabled && !window.confirm(flag === "library_enabled" ? t.confirmLibrary : t.confirm)) return;
          setBusy(true);
          try { await setFlag({ data: { flag, enabled, expectedUpdatedAt: data.runtime.updated_at } }); await onSaved(); }
          catch (error) { toast.error(safeGeneratorDiagnostic(error)); await onSaved(); }
          finally { setBusy(false); }
        }} />
      </label>
      {flag === "library_enabled" && <p className="text-xs text-muted-foreground">{t.libraryNote}</p>}
      {!data.runtime[flag] && readiness.enable[flag].length > 0 && <p className="text-xs text-muted-foreground">{readiness.enable[flag].map(label).join(" · ")}</p>}
    </div>)}
    <Button size="sm" variant="outline" disabled={busy} onClick={() => void onSaved()}>{c.retry}</Button>
  </section>;
}