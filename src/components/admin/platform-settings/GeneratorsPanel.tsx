import { cardPromptSettings } from "@/lib/greeting-card/prompt";
import { cardPromptText } from "@/lib/greeting-card/prompt-i18n";
import { photoCopy } from "@/lib/greeting-card/photos-i18n";
import { CardPhotoModelControls } from "./CardPhotoModelControls";
// ---------------------------------------------------------------------------
// Project Joy — Generator Control Centre.
//
// Shows the engines that really serve the product, grouped by the Project Joy
// feature that uses them, and lets the administrator choose the primary and
// backup engine, switch an engine off, allow automatic failover, spread jobs
// across engines, cap parallel jobs and check the connection.
// ---------------------------------------------------------------------------

import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { safeGeneratorDiagnostic } from "@/lib/admin/generators/diagnostics";
import { Archive, CheckCircle2, Loader2, Pencil, Plug, Plus, Power, RefreshCw, Save, XCircle } from "lucide-react";

import { useI18n } from "@/lib/i18n";
import type { Lang } from "@/lib/i18n/types";
import {
  featuresWith,
  generatorsWith,
  type CustomGeneratorRecord,
} from "@/lib/admin/generators/custom";
import { GeneratorPoolRows, type GeneratorOccupancyView } from "./GeneratorPoolRows";
import { GeneratorPermissionsSection } from "./GeneratorPermissionsSection";
import { GeneratorWaitLimitsSection } from "./GeneratorWaitLimitsSection";
import { NO_GENERATOR_RIGHTS, holds, type GeneratorRights } from "@/lib/admin/generators/permissions";
import { GeneratorArchiveSection, type DiscontinuationMap } from "./GeneratorArchiveSection";
import { gp } from "./generators-pool-i18n";
import { AddGeneratorForm, type AddGeneratorValues } from "./AddGeneratorForm";
import { FindGeneratorsSection } from "./FindGeneratorsSection";
import { gx, gxError } from "./generators-custom-i18n";
import { MUSIC_GENERATORS, SONG_LANGUAGES, customMusicModel, type MusicModel, type SongLanguage } from "@/lib/music/generators";
import { MusicModelFacts } from "./MusicModelFacts";
import { FinalModelFacts } from "./FinalVideoSetup";
import { SceneModelFacts } from "./RunwareSceneSetup";
import { SpeechModelFacts } from "./RunwareSpeechSetup";
import {
  assignmentsOf,
  defaultGeneratorSettings,
  type GeneratorControlSettings,
} from "@/lib/admin/generators/settings";
import {
  checkGenerator,
  loadCustomGenerators,
  loadGeneratorSettings,
  loadGeneratorDiscontinuations,
  loadGeneratorStatuses,
  removeDiscontinuedGeneratorModel,
  retireCustomGeneratorModel,
  setGeneratorArchivedState,
  saveCustomGeneratorModel,
  saveGeneratorSettings,
  setCustomGeneratorModelActive,
} from "@/lib/admin/generators/generators.functions";

const cardCls = "rounded-2xl border border-border/60 bg-card/80 p-5 shadow-sm backdrop-blur";
const btnBase =
  "inline-flex items-center gap-1.5 rounded-md border border-border/60 bg-background px-3 py-2 text-xs font-medium text-foreground hover:bg-muted/50 disabled:opacity-40";
const btnPrimary =
  "inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-2 text-xs font-medium text-primary-foreground shadow hover:bg-primary/90 disabled:opacity-40";
const selectCls =
  "w-full rounded-md border border-border/60 bg-background px-2 py-1.5 text-xs outline-none focus:border-primary/60";
const labelCls = "text-[11px] font-medium uppercase tracking-wide text-muted-foreground";

type Dict = Record<string, Record<Lang, string>>;

const T: Dict = {
  gc_feature_music: { en: "Shared music", ru: "Общая музыкальная система", de: "Gemeinsame Musik", uk: "Спільна музична система", fr: "Musique partagée", pl: "Wspólna muzyka" },
  gc_music_pending: { en: "Generation integration incomplete", ru: "Подключение генерации не завершено", de: "Generierungsintegration unvollständig", uk: "Підключення генерації не завершено", fr: "Intégration de génération incomplète", pl: "Integracja generowania nieukończona" },
  gc_fn_music_composition: { en: "Music and vocal songs", ru: "Музыка и песни с вокалом", de: "Musik und Gesang", uk: "Музика й пісні з вокалом", fr: "Musique et chansons", pl: "Muzyka i piosenki" },
  gc_song_languages: { en: "Eligible song languages", ru: "Разрешённые языки песни", de: "Zugelassene Liedsprachen", uk: "Дозволені мови пісні", fr: "Langues de chanson autorisées", pl: "Dozwolone języki piosenki" },
  gc_music_unverified: { en: "Pronunciation not verified", ru: "Произношение не проверено", de: "Aussprache nicht geprüft", uk: "Вимову не перевірено", fr: "Prononciation non vérifiée", pl: "Wymowa niesprawdzona" },
  gc_music_language_restricted: { en: "Officially supported languages only", ru: "Только официально поддерживаемые языки", de: "Nur offiziell unterstützte Sprachen", uk: "Лише офіційно підтримувані мови", fr: "Langues officiellement prises en charge uniquement", pl: "Tylko oficjalnie obsługiwane języki" },
  gc_title: {
    en: "Generator control centre",
    ru: "Центр управления генераторами",
    de: "Generator-Kontrollzentrum",
    uk: "Центр керування генераторами",
    fr: "Centre de contrôle des générateurs",
    pl: "Centrum sterowania generatorami",
  },
  gc_intro: {
    en: "Real providers and models currently used by Project Joy. Changes apply to new jobs only — running jobs are never interrupted.",
    ru: "Реальные провайдеры и модели, которые сейчас использует Project Joy. Изменения действуют только для новых задач — текущие не прерываются.",
    de: "Reale Anbieter und Modelle, die Project Joy derzeit nutzt. Änderungen gelten nur für neue Aufträge — laufende werden nie unterbrochen.",
    uk: "Реальні провайдери та моделі, які зараз використовує Project Joy. Зміни діють лише для нових завдань — поточні не перериваються.",
    fr: "Fournisseurs et modèles réellement utilisés par Project Joy. Les changements ne s'appliquent qu'aux nouvelles tâches.",
    pl: "Rzeczywiści dostawcy i modele używane przez Project Joy. Zmiany dotyczą tylko nowych zadań.",
  },
  gc_save: {
    en: "Save",
    ru: "Сохранить",
    de: "Speichern",
    uk: "Зберегти",
    fr: "Enregistrer",
    pl: "Zapisz",
  },
  gc_saved: {
    en: "Saved",
    ru: "Сохранено",
    de: "Gespeichert",
    uk: "Збережено",
    fr: "Enregistré",
    pl: "Zapisano",
  },
  gc_reload: {
    en: "Reload",
    ru: "Обновить",
    de: "Neu laden",
    uk: "Оновити",
    fr: "Recharger",
    pl: "Odśwież",
  },
  gc_primary: {
    en: "Primary generator",
    ru: "Основной генератор",
    de: "Primärer Generator",
    uk: "Основний генератор",
    fr: "Générateur principal",
    pl: "Generator główny",
  },
  gc_backup: {
    en: "Backup generator",
    ru: "Резервный генератор",
    de: "Ersatzgenerator",
    uk: "Резервний генератор",
    fr: "Générateur de secours",
    pl: "Generator zapasowy",
  },
  gc_not_selected: {
    en: "Not selected",
    ru: "Не выбран",
    de: "Nicht ausgewählt",
    uk: "Не вибрано",
    fr: "Non sélectionné",
    pl: "Nie wybrano",
  },
  gc_not_conn: {
    en: "Not connected",
    ru: "Не подключено",
    de: "Nicht verbunden",
    uk: "Не підключено",
    fr: "Non connecté",
    pl: "Niepodłączone",
  },
  gc_autofail: {
    en: "Automatically use backup generator",
    ru: "Автоматически использовать резервный генератор",
    de: "Ersatzgenerator automatisch verwenden",
    uk: "Автоматично використовувати резервний генератор",
    fr: "Utiliser automatiquement le générateur de secours",
    pl: "Automatycznie użyj generatora zapasowego",
  },
  gc_autofail_h: {
    en: "Only on a genuine technical failure or unavailable provider — never because a result is creatively unsatisfying.",
    ru: "Только при реальном техническом сбое или недоступности провайдера — никогда из-за неудачного по качеству результата.",
    de: "Nur bei echtem technischem Fehler oder nicht erreichbarem Anbieter — nie wegen eines kreativ unbefriedigenden Ergebnisses.",
    uk: "Лише за реального технічного збою або недоступності провайдера — ніколи через незадовільний результат.",
    fr: "Uniquement en cas de panne technique réelle ou de fournisseur indisponible.",
    pl: "Tylko przy rzeczywistej awarii technicznej lub niedostępności dostawcy.",
  },
  gc_load: {
    en: "Load distribution",
    ru: "Распределение нагрузки",
    de: "Lastverteilung",
    uk: "Розподіл навантаження",
    fr: "Répartition de charge",
    pl: "Rozkład obciążenia",
  },
  gc_load_h: {
    en: "Different customer jobs are spread across the enabled generators. One job is always processed by one generator only.",
    ru: "Разные заказы клиентов распределяются между включёнными генераторами. Одна задача всегда обрабатывается только одним генератором.",
    de: "Verschiedene Kundenaufträge werden auf die aktiven Generatoren verteilt. Ein Auftrag läuft immer nur auf einem Generator.",
    uk: "Різні замовлення клієнтів розподіляються між увімкненими генераторами. Одне завдання завжди обробляє лише один генератор.",
    fr: "Les tâches de clients différents sont réparties entre les générateurs actifs. Une tâche n'est traitée que par un seul générateur.",
    pl: "Zadania różnych klientów są rozdzielane między aktywne generatory. Jedno zadanie obsługuje tylko jeden generator.",
  },
  gc_used_in: {
    en: "Also used in",
    ru: "Также используется в",
    de: "Auch verwendet in",
    uk: "Також використовується в",
    fr: "Également utilisé dans",
    pl: "Używany także w",
  },
  gc_engines: {
    en: "Connected generators",
    ru: "Подключённые генераторы",
    de: "Verbundene Generatoren",
    uk: "Підключені генератори",
    fr: "Générateurs connectés",
    pl: "Podłączone generatory",
  },
  gc_enabled: {
    en: "Enabled",
    ru: "Включён",
    de: "Aktiv",
    uk: "Увімкнено",
    fr: "Activé",
    pl: "Włączony",
  },
  gc_disabled: {
    en: "Disabled",
    ru: "Выключен",
    de: "Deaktiviert",
    uk: "Вимкнено",
    fr: "Désactivé",
    pl: "Wyłączony",
  },
  gc_enable: {
    en: "Enable",
    ru: "Включить",
    de: "Aktivieren",
    uk: "Увімкнути",
    fr: "Activer",
    pl: "Włącz",
  },
  gc_disable: {
    en: "Disable",
    ru: "Выключить",
    de: "Deaktivieren",
    uk: "Вимкнути",
    fr: "Désactiver",
    pl: "Wyłącz",
  },
  gc_parallel: {
    en: "Parallel jobs",
    ru: "Параллельные задачи",
    de: "Parallele Aufträge",
    uk: "Паралельні завдання",
    fr: "Tâches parallèles",
    pl: "Zadania równoległe",
  },
  gc_auto: { en: "Auto", ru: "Авто", de: "Auto", uk: "Авто", fr: "Auto", pl: "Auto" },
  gc_manual: {
    en: "Manual limit",
    ru: "Ручной лимит",
    de: "Manuelles Limit",
    uk: "Ручний ліміт",
    fr: "Limite manuelle",
    pl: "Limit ręczny",
  },
  gc_check: {
    en: "Check connection",
    ru: "Проверить соединение",
    de: "Verbindung prüfen",
    uk: "Перевірити зʼєднання",
    fr: "Vérifier la connexion",
    pl: "Sprawdź połączenie",
  },
  gc_working: {
    en: "Working",
    ru: "Работает",
    de: "Funktioniert",
    uk: "Працює",
    fr: "Fonctionne",
    pl: "Działa",
  },
  gc_error: { en: "Error", ru: "Ошибка", de: "Fehler", uk: "Помилка", fr: "Erreur", pl: "Błąd" },
  gc_unknown: {
    en: "Not checked",
    ru: "Не проверено",
    de: "Nicht geprüft",
    uk: "Не перевірено",
    fr: "Non vérifié",
    pl: "Niesprawdzone",
  },
  gc_provider: {
    en: "Provider",
    ru: "Провайдер",
    de: "Anbieter",
    uk: "Провайдер",
    fr: "Fournisseur",
    pl: "Dostawca",
  },
  gc_model: { en: "Model", ru: "Модель", de: "Modell", uk: "Модель", fr: "Modèle", pl: "Model" },
  gc_disabled_note: {
    en: "Switching a generator off keeps its configuration and applies to new jobs only.",
    ru: "Выключение генератора сохраняет его настройки и действует только для новых задач.",
    de: "Das Deaktivieren behält die Konfiguration und gilt nur für neue Aufträge.",
    uk: "Вимкнення генератора зберігає його налаштування та діє лише для нових завдань.",
    fr: "Désactiver un générateur conserve sa configuration et ne concerne que les nouvelles tâches.",
    pl: "Wyłączenie generatora zachowuje konfigurację i dotyczy tylko nowych zadań.",
  },
  gc_unsaved: {
    en: "Unsaved changes — press Save to apply them to new jobs.",
    ru: "Есть несохранённые изменения — нажмите «Сохранить», чтобы они применились к новым задачам.",
    de: "Nicht gespeicherte Änderungen — bitte speichern, damit sie für neue Aufträge gelten.",
    uk: "Є незбережені зміни — натисніть «Зберегти», щоб вони діяли для нових завдань.",
    fr: "Modifications non enregistrées — cliquez sur Enregistrer pour les appliquer.",
    pl: "Niezapisane zmiany — kliknij Zapisz, aby je zastosować.",
  },
  // features
  gc_feature_cards: {
    en: "Greeting Cards",
    ru: "Открытки",
    de: "Grußkarten",
    uk: "Листівки",
    fr: "Cartes de vœux",
    pl: "Kartki",
  },
  gc_feature_live: {
    en: "Live Cards",
    ru: "Живые открытки",
    de: "Live-Karten",
    uk: "Живі листівки",
    fr: "Cartes animées",
    pl: "Żywe kartki",
  },
  gc_feature_pvg: {
    en: "Personal Video Greeting",
    ru: "Персональное видеопоздравление",
    de: "Persönlicher Video-Gruß",
    uk: "Персональне відеопривітання",
    fr: "Vidéo personnalisée",
    pl: "Osobiste wideo",
  },
  gc_feature_translation: {
    en: "Catalog & translations",
    ru: "Каталог и переводы",
    de: "Katalog & Übersetzungen",
    uk: "Каталог і переклади",
    fr: "Catalogue et traductions",
    pl: "Katalog i tłumaczenia",
  },
  gc_feature_memory_book: {
    en: "Memory Book",
    ru: "Книга воспоминаний",
    de: "Erinnerungsbuch",
    uk: "Книга спогадів",
    fr: "Livre de souvenirs",
    pl: "Księga wspomnień",
  },
  gc_feature_support: {
    en: "Customer Support AI",
    ru: "ИИ поддержки клиентов",
    de: "Kundensupport-KI",
    uk: "ШІ підтримки клієнтів",
    fr: "IA de l'assistance clients",
    pl: "AI obsługi klientów",
  },
  gc_fn_support_assistant: {
    en: "Customer Support AI (Primary and Backup)",
    ru: "ИИ поддержки клиентов (основной и резервный)",
    de: "Kundensupport-KI (Haupt- und Reservemodell)",
    uk: "ШІ підтримки клієнтів (основний і резервний)",
    fr: "IA de l'assistance clients (principal et secours)",
    pl: "AI obsługi klientów (główny i zapasowy)",
  },
  gc_feature_site_design: {
    en: "Website design",
    ru: "Оформление сайта",
    de: "Website-Gestaltung",
    uk: "Оформлення сайту",
    fr: "Habillage du site",
    pl: "Wygląd strony",
  },
  gc_fn_site_design_image: {
    en: "Website backgrounds and decorations",
    ru: "Фоны и украшения сайта",
    de: "Website-Hintergründe und Dekorationen",
    uk: "Фони та прикраси сайту",
    fr: "Fonds et décorations du site",
    pl: "Tła i ozdoby strony",
  },
  gc_fn_mb_cover: {
    en: "Memory Book cover",
    ru: "Обложка книги",
    de: "Buchcover",
    uk: "Обкладинка книги",
    fr: "Couverture du livre",
    pl: "Okładka księgi",
  },
  gc_fn_mb_leaf: {
    en: "Memory Book leaf design",
    ru: "Оформление листа книги",
    de: "Blattgestaltung",
    uk: "Оформлення аркуша книги",
    fr: "Design de la feuille",
    pl: "Projekt karty księgi",
  },
  gc_feature_future: {
    en: "Future sections",
    ru: "Будущие разделы",
    de: "Künftige Bereiche",
    uk: "Майбутні розділи",
    fr: "Sections futures",
    pl: "Przyszłe sekcje",
  },

  // functions
  gc_fn_card_image: {
    en: "Image generation",
    ru: "Генерация изображения",
    de: "Bilderzeugung",
    uk: "Генерація зображення",
    fr: "Génération d'image",
    pl: "Generowanie obrazu",
  },
  gc_fn_prompt_translation: {
    en: "Prompt preparation",
    ru: "Подготовка запроса",
    de: "Prompt-Aufbereitung",
    uk: "Підготовка запиту",
    fr: "Préparation du prompt",
    pl: "Przygotowanie promptu",
  },
  gc_fn_start_image: {
    en: "Start image",
    ru: "Стартовое изображение",
    de: "Startbild",
    uk: "Стартове зображення",
    fr: "Image de départ",
    pl: "Obraz startowy",
  },
  gc_fn_animation: {
    en: "Animation",
    ru: "Анимация",
    de: "Animation",
    uk: "Анімація",
    fr: "Animation",
    pl: "Animacja",
  },
  gc_fn_start_scene: {
    en: "Start scene",
    ru: "Стартовая сцена",
    de: "Startszene",
    uk: "Стартова сцена",
    fr: "Scène de départ",
    pl: "Scena startowa",
  },
  gc_fn_voice: {
    en: "Voice / TTS",
    ru: "Голос / озвучка",
    de: "Stimme / TTS",
    uk: "Голос / TTS",
    fr: "Voix / TTS",
    pl: "Głos / TTS",
  },
  gc_fn_keyword_greeting: {
    en: "Greeting from keywords (Create Card, Live Cards)",
    ru: "Поздравление по ключевым словам (Создать открытку, Живые открытки)",
    de: "Gruß aus Stichwörtern (Create Card, Live Cards)",
    uk: "Привітання за ключовими словами (Створити листівку, Живі листівки)",
    fr: "Message à partir de mots-clés (Create Card, Live Cards)",
    pl: "Życzenia ze słów kluczowych (Create Card, Live Cards)",
  },
  gc_fn_greeting_shorten: {
    en: "Shortening a greeting to the film length",
    ru: "Сокращение поздравления под длину фильма",
    de: "Kürzen des Grußes auf die Filmlänge",
    uk: "Скорочення привітання під тривалість фільму",
    fr: "Raccourcir le message à la durée du film",
    pl: "Skracanie życzeń do długości filmu",
  },
  gc_fn_music_lyrics: {
    en: "Song lyrics",
    ru: "Текст песни",
    de: "Liedtext",
    uk: "Текст пісні",
    fr: "Paroles de chanson",
    pl: "Tekst piosenki",
  },
  gc_fn_greeting_text: {
    en: "Greeting text",
    ru: "Текст поздравления",
    de: "Grußtext",
    uk: "Текст привітання",
    fr: "Texte du message",
    pl: "Tekst życzeń",
  },
  gc_fn_transcription: {
    en: "Voice sample check",
    ru: "Проверка образца голоса",
    de: "Sprachprobe-Prüfung",
    uk: "Перевірка зразка голосу",
    fr: "Vérification d'échantillon vocal",
    pl: "Sprawdzenie próbki głosu",
  },
  gc_fn_video: { en: "Video", ru: "Видео", de: "Video", uk: "Відео", fr: "Vidéo", pl: "Wideo" },
  gc_fn_final_video: {
    en: "Final speaking video",
    ru: "Итоговое говорящее видео",
    de: "Fertiges sprechendes Video",
    uk: "Підсумкове відео з мовленням",
    fr: "Vidéo finale parlante",
    pl: "Końcowe mówiące wideo",
  },
  gc_fn_catalog_text: {
    en: "Catalog text translation",
    ru: "Перевод текстов каталога",
    de: "Katalogtext-Übersetzung",
    uk: "Переклад текстів каталогу",
    fr: "Traduction des textes du catalogue",
    pl: "Tłumaczenie tekstów katalogu",
  },
  gc_fn_clip: {
    en: "Personal Video Clip",
    ru: "Персональный видеоклип",
    de: "Persönlicher Videoclip",
    uk: "Персональний відеокліп",
    fr: "Clip vidéo personnel",
    pl: "Osobisty klip wideo",
  },
  gc_fn_cartoon: {
    en: "Cartoon",
    ru: "Мультфильм",
    de: "Zeichentrick",
    uk: "Мультфільм",
    fr: "Dessin animé",
    pl: "Kreskówka",
  },
  gc_fn_premium: {
    en: "Premium Order",
    ru: "Премиум-заказ",
    de: "Premium-Auftrag",
    uk: "Преміум-замовлення",
    fr: "Commande premium",
    pl: "Zamówienie premium",
  },
};

type CheckState = { state: string; detail: string } | undefined;

export function GeneratorsPanel() {
  const { lang } = useI18n();
  const t = (key: string) => T[key]?.[lang as Lang] ?? T[key]?.en ?? key;

  const [settings, setSettings] = useState<GeneratorControlSettings>(defaultGeneratorSettings);
  const [persisted, setPersisted] = useState<GeneratorControlSettings | null>(null);
  const loadSettings = useServerFn(loadGeneratorSettings);
  const storeSettings = useServerFn(saveGeneratorSettings);
  const runCheck = useServerFn(checkGenerator);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState(false);
  const [checks, setChecks] = useState<Record<string, CheckState>>({});
  const [checking, setChecking] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);

  // Models the Super Admin added; they extend the built-in registry.
  const loadCustom = useServerFn(loadCustomGenerators);
  const storeModel = useServerFn(saveCustomGeneratorModel);
  const activateModel = useServerFn(setCustomGeneratorModelActive);
  const retireModel = useServerFn(retireCustomGeneratorModel);
  const [custom, setCustom] = useState<CustomGeneratorRecord[]>([]);
  const [rights, setRights] = useState<GeneratorRights>(NO_GENERATOR_RIGHTS);
  // Registering, editing and switching added models.
  const canManage = holds(rights, "generator_models");
  const canCapacity = holds(rights, "generator_capacity");
  const canArchive = holds(rights, "generator_archive");
  const canRemove = holds(rights, "generator_removal");
  // Global on/off of a model and the song-language lists are separate rights.
  const canEnable = holds(rights, "generator_enable");
  const canSongs = holds(rights, "generator_song_languages");
  const [form, setForm] = useState<{ editing: CustomGeneratorRecord | null } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const g = (key: string) => gx(lang as Lang, key);
  const p = (key: string) => gp(lang as Lang, key);

  // Shared occupancy of the generators; null when it could not be read.
  const loadStatuses = useServerFn(loadGeneratorStatuses);
  const [occupancy, setOccupancy] = useState<GeneratorOccupancyView | null>(null);
  // Archive and removal of discontinued models (Super Admin).
  const archiveModel = useServerFn(setGeneratorArchivedState);
  const removeModel = useServerFn(removeDiscontinuedGeneratorModel);
  const loadDiscontinued = useServerFn(loadGeneratorDiscontinuations);
  const [discontinued, setDiscontinued] = useState<DiscontinuationMap>({});
  // Who may change the primary generator and the failure reserve.
  const mayAssign = holds(rights, "generator_primary");

  const features = useMemo(() => featuresWith(custom), [custom]);
  const engines = useMemo(() => generatorsWith(custom), [custom]);
  // Built-in music models, then every added Replicate or Runware music model (a draft shows why it cannot run).
  const musicRows = useMemo(() => [
    ...MUSIC_GENERATORS.map((generator) => ({ generator: generator as MusicModel, record: null as CustomGeneratorRecord | null })),
    ...custom.filter((r) => r.capability === "music" && (r.provider === "Replicate" || r.provider === "Runware") && !r.retired && !r.removed)
      .map((record) => ({ generator: customMusicModel(record), record: record as CustomGeneratorRecord | null })),
  ], [custom]);

  async function reload() {
    setLoading(true);
    try {
      // The model list comes first: the saved routing is read against it.
      const added = await loadCustom();
      const saved = await loadSettings();
      setCustom(added.models);
      setRights(added.rights);
      setSettings(saved);
      setPersisted(saved);
      setChecks({});
      setDirty(false);
      setProblem(null);
      // Reads the site's own capacity records only; no provider is contacted.
      void loadStatuses()
        .then((result) => setOccupancy(result.ok ? { busy: result.busy, active: result.active, waiting: result.waiting } : null))
        .catch(() => setOccupancy(null));
      // The stored provider listings only; nothing is refreshed here.
      void loadDiscontinued().then(setDiscontinued).catch(() => setDiscontinued({}));
    } catch (err) {
      setPersisted(null);
      const detail = safeGeneratorDiagnostic(err);
      setProblem(/forbidden/i.test(detail) ? p("pm_no_access") : detail);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void reload();
  }, []);

  function patchFunction(
    id: string,
    patch: Partial<GeneratorControlSettings["functions"][string]>,
  ) {
    if (loading || saving || !persisted) return;
    setSettings((prev) => {
      const current = prev.functions[id];
      if (!current) return prev;
      return { ...prev, functions: { ...prev.functions, [id]: { ...current, ...patch } } };
    });
    setSavedAt(false);
    setDirty(true);
  }

  function patchGenerator(
    key: string,
    patch: Partial<GeneratorControlSettings["generators"][string]>,
  ) {
    if (loading || saving || !persisted) return;
    setSettings((prev) => {
      const current = prev.generators[key];
      if (!current) return prev;
      return { ...prev, generators: { ...prev.generators, [key]: { ...current, ...patch } } };
    });
    setSavedAt(false);
    setDirty(true);
  }

  function patchProvider(provider: string, parallel: "auto" | number) {
    if (loading || saving || !persisted) return;
    setSettings((prev) => ({ ...prev, providers: { ...prev.providers, [provider]: { parallel } } }));
    setSavedAt(false);
    setDirty(true);
  }

  async function save(override?: GeneratorControlSettings) {
    if (saving || loading || !persisted) return;
    setSaving(true);
    try {
      const saved = await storeSettings({ data: { settings: override ?? settings } });
      setSettings(saved);
      setPersisted(saved);
      setChecks({});
      setSavedAt(true);
      setDirty(false);
      setProblem(null);
    } catch (err) {
      setSavedAt(false);
      setProblem(safeGeneratorDiagnostic(err));
    } finally {
      setSaving(false);
    }
  }

  /**
   * Switching an engine on or off is stored at once: the on/off state must
   * never differ between the panel and the running product.
   */
  function toggleEngine(key: string, enabled: boolean) {
    if (saving || loading || !persisted || !canEnable) return;
    // Unsaved card changes are never stored as a side effect of a switch.
    if (dirty) { setProblem(t("gc_unsaved")); return; }
    if (custom.some((r) => r.key === key)) {
      void switchAdded(key, enabled);
      return;
    }
    const current = settings.generators[key];
    if (!current) return;
    const next: GeneratorControlSettings = {
      ...settings,
      generators: { ...settings.generators, [key]: { ...current, enabled } },
    };
    void save(next);
  }

  /** An added model is switched on or off by its own Super Admin action. */
  async function switchAdded(key: string, active: boolean) {
    if (dirty) { setProblem(t("gc_unsaved")); return; }
    if (active && !window.confirm(g("gx_activate_confirm"))) return;
    setSaving(true);
    try {
      const result = await activateModel({ data: { key, active } });
      if (!result.ok) setProblem(gxError(lang as Lang, result.code));
      else await reload();
    } catch (err) {
      setProblem(safeGeneratorDiagnostic(err));
    } finally {
      setSaving(false);
    }
  }

  async function retireAdded(key: string) {
    if (dirty) { setProblem(t("gc_unsaved")); return; }
    if (!window.confirm(g("gx_retire_confirm"))) return;
    setSaving(true);
    try {
      const result = await retireModel({ data: { key } });
      if (!result.ok) setProblem(gxError(lang as Lang, result.code));
      else await reload();
    } catch (err) {
      setProblem(safeGeneratorDiagnostic(err));
    } finally {
      setSaving(false);
    }
  }

  /** Stores the form; the model stays switched off until it is activated. */
  async function saveModel(values: AddGeneratorValues): Promise<string | null> {
    try {
      const result = await storeModel({ data: values });
      if (!result.ok) return result.code;
      setForm(null);
      await reload();
      // The model now appears in the dropdowns of its functions; nothing is
      // assigned or switched on by saving it.
      setNotice(g("gx_saved_off"));
    } catch {
      return "generic";
    }
    return null;
  }

  function lifecycleProblem(code: string): string {
    return p(["assigned", "jobs_open", "no_confirmation"].includes(code) ? `ga_err_${code}` : "ga_err_generic");
  }

  /** Archive / restore is its own confirmed action and is stored at once. */
  async function setArchived(key: string, archived: boolean) {
    if (saving || loading || !persisted || !canArchive) return;
    if (dirty) { setProblem(t("gc_unsaved")); return; }
    if (archived && assignmentsOf(persisted, key).length) { setProblem(p("ga_err_assigned")); return; }
    if (archived && !window.confirm(p("ga_archive_confirm"))) return;
    setSaving(true);
    try {
      const result = await archiveModel({ data: { key, archived } });
      if (!result.ok) setProblem(lifecycleProblem(result.code));
      else { await reload(); setNotice(archived ? null : p("ga_restored")); }
    } catch (err) {
      setProblem(safeGeneratorDiagnostic(err));
    } finally {
      setSaving(false);
    }
  }

  /** Removal of a model the provider discontinued for good. */
  async function removeDiscontinued(key: string) {
    if (saving || loading || !persisted || !canRemove) return;
    if (dirty) { setProblem(t("gc_unsaved")); return; }
    let statement = "";
    if (discontinued[key]?.status !== "retired") {
      const typed = window.prompt(p("ga_remove_statement"), "");
      if (typed === null) return;
      statement = typed.trim();
      if (statement.length < 10) { setProblem(p("ga_err_no_confirmation")); return; }
    }
    if (!window.confirm(p("ga_remove_confirm"))) return;
    setSaving(true);
    try {
      const result = await removeModel({ data: { key, statement } });
      if (!result.ok) setProblem(lifecycleProblem(result.code));
      else await reload();
    } catch (err) {
      setProblem(safeGeneratorDiagnostic(err));
    } finally {
      setSaving(false);
    }
  }

  async function check(key: string) {
    if (loading || saving || !persisted || checking) return;
    setChecking(key);
    try {
      const result = await runCheck({ data: { key } });
      setChecks((prev) => ({ ...prev, [key]: result }));
    } catch (err) {
      setChecks((prev) => ({ ...prev, [key]: { state: "error", detail: `Backend: ${safeGeneratorDiagnostic(err)}` } }));
    } finally {
      setChecking(null);
    }
  }

  function engineLabel(key: string | null): string {
    if (!key) return t("gc_not_selected");
    const gen = engines.find((e) => e.key === key);
    if (gen?.custom) return `${gen.custom.displayName} · ${gen.provider} · ${gen.model}`;
    return gen ? `${gen.provider} · ${gen.model}${gen.quality ? ` · ${gen.quality}` : ""}` : key;
  }

  const isAdded = (key: string) => custom.some((r) => r.key === key);

  /** Text of one engine inside a main / reserve list. */
  function optionLabel(key: string): string {
    const off = isAdded(key) && settings.generators[key]?.enabled !== true ? ` — ${g("gx_off_option")}` : "";
    return `${engineLabel(key)}${off}`;
  }

  function statusPill(key: string) {
    const enabled = persisted?.generators[key]?.enabled === true;
    const result = checks[key];
    const state = !enabled ? "disabled" : (result?.state ?? "unknown");
    const tone =
      state === "working"
        ? "border-emerald-200 bg-emerald-50 text-emerald-700"
        : state === "error"
          ? "border-rose-200 bg-rose-50 text-rose-700"
          : state === "disabled"
            ? "border-border/60 bg-muted/50 text-muted-foreground"
            : "border-border/60 bg-background text-muted-foreground";
    const label =
      state === "working"
        ? t("gc_working")
        : state === "error"
          ? t("gc_error")
          : state === "disabled"
            ? t("gc_disabled")
            : t("gc_unknown");
    return (
      <span
        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${tone}`}
      >
        {state === "working" ? (
          <CheckCircle2 className="h-3 w-3" />
        ) : state === "error" ? (
          <XCircle className="h-3 w-3" />
        ) : null}
        {label}
      </span>
    );
  }

  return (
    <div className="space-y-4">
      <div className={cardCls}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-foreground">{t("gc_title")}</h3>
            <p className="mt-1 max-w-3xl text-xs text-muted-foreground">{t("gc_intro")}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" className={btnBase} title={canManage ? undefined : g("gx_super_only")}
              onClick={() => { setNotice(null); setForm({ editing: null }); }}
              disabled={loading || saving || !persisted || !canManage || dirty}>
              <Plus className="h-3.5 w-3.5" />
              {g("gx_add").replace(/^\+\s*/, "")}
            </Button>
            <Button variant="outline" size="sm" className={btnBase} onClick={() => void reload()} disabled={loading || saving}>
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              {t("gc_reload")}
            </Button>
            <Button size="sm" className={btnPrimary} onClick={() => void save()} disabled={saving || loading || !persisted}>
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              {savedAt ? t("gc_saved") : t("gc_save")}
            </Button>
          </div>
        </div>
        {problem && (
          <p className="mt-3 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {problem}
          </p>
        )}
        {dirty && !problem && (
          <p className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
            {t("gc_unsaved")}
          </p>
        )}
        {notice && !problem && (
          <p role="status" className="mt-3 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
            {notice}
          </p>
        )}
        {!loading && persisted && !canManage && (
          <p className="mt-3 text-[11px] text-muted-foreground">{g("gx_super_only")}</p>
        )}
      </div>

      {!loading && persisted && (
        <FindGeneratorsSection
          lang={lang as Lang}
          t={t}
          features={features}
          custom={custom}
          canManage={canManage}
          canRefresh={rights.superAdmin}
          locked={saving || dirty}
          onAdd={saveModel}
          onManual={() => { setNotice(null); setForm({ editing: null }); }}
        />
      )}

      {form && canManage && (
        <AddGeneratorForm
          key={form.editing?.key ?? "new"}
          lang={lang as Lang}
          t={t}
          features={features}
          editing={form.editing}
          onCancel={() => setForm(null)}
          onSave={saveModel}
        />
      )}

      {loading ? <p role="status" className="text-sm text-muted-foreground">…</p> : !persisted ? null : <fieldset disabled={saving} className="min-w-0 space-y-4 border-0 p-0">
      {features.map((feature) => (
        <div key={feature.id} className={cardCls}>
          <h4 className="mb-3 text-sm font-semibold text-foreground">{t(feature.titleKey)}</h4>
          {feature.id === "greeting_cards" && <div className="mb-4 grid gap-3 sm:grid-cols-2">
            {(["customerMax", "preparedMax"] as const).map(field => <label key={field} className="text-xs text-foreground">
              {cardPromptText(field, lang as Lang)}
              <input type="number" min={1} max={100000} step={1} value={cardPromptSettings(settings.createCardPrompt)[field]}
                disabled={!(rights.superAdmin || (rights.role === "admin" && holds(rights, "generator_primary")))}
                onChange={e => { const value = Number(e.target.value); if (Number.isInteger(value) && value > 0 && value <= 100000) setSettings(prev => ({ ...prev, createCardPrompt: { ...cardPromptSettings(prev.createCardPrompt), [field]: value } })); }}
                className="mt-1 block w-full rounded-md border border-border bg-background px-3 py-2 text-foreground disabled:opacity-50" />
            </label>)}
          </div>}
          <div className="space-y-3">
            {feature.functions.map((fn) => {
              const config = settings.functions[fn.id];
              const connected = fn.candidates.length > 0;
              const others = fn.candidates.flatMap((c) =>
                engines
                  .filter((e) => e.key === c.key)
                  .flatMap((e) => e.usedBy.filter((u) => u !== fn.id)),
              );
              return (
                <div
                  key={fn.id}
                  className="rounded-xl border border-border/50 bg-background/60 p-4"
                >
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-foreground">{t(fn.titleKey)}</span>
                    {fn.runtimeReady === false && <span className="text-xs text-muted-foreground">{t("gc_music_pending")}</span>}
                    {!connected && (
                      <span className="rounded-full border border-border/60 bg-muted/50 px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
                        {t("gc_not_conn")}
                      </span>
                    )}
                  </div>

                  {connected && config && (
                    <>
                      {fn.id !== "shared_music.composition" && (
                        <div className="mb-3" id={`pool-${fn.id}`}>
                          <GeneratorPoolRows
                            lang={lang as Lang}
                            fn={fn}
                            config={config}
                            settings={settings}
                            persisted={persisted}
                            engines={engines}
                            occupancy={occupancy}
                            rights={rights}
                            locked={saving || loading}
                            onPatch={(patch) => patchFunction(fn.id, patch)}
                            onCapacity={patchGenerator}
                          />
                        </div>
                      )}
                      <div className="grid gap-3 md:grid-cols-2">
                        {fn.id === "shared_music.composition" && (
                        <div>
                          <div className={labelCls}>{t("gc_primary")}</div>
                          <select
                            className={selectCls}
                            value={config.primary ?? ""}
                            disabled={!mayAssign}
                            onChange={(e) =>
                              patchFunction(fn.id, { primary: e.target.value || null })
                            }
                          >
                            <option value="">{t("gc_not_selected")}</option>
                            {fn.candidates.map((c) => (
                              <option key={c.key} value={c.key} disabled={(feature.id === "shared_music" || isAdded(c.key)) && settings.generators[c.key]?.enabled !== true && config.primary !== c.key}>
                                {optionLabel(c.key)}
                              </option>
                            ))}
                          </select>
                        </div>
                        )}
                        <div>
                          <div className={labelCls}>{fn.id === "shared_music.composition" ? t("gc_backup") : p("gr_failure_reserve")}</div>
                          <select
                            className={selectCls}
                            value={config.backup ?? ""}
                            disabled={!mayAssign}
                            onChange={(e) =>
                              patchFunction(fn.id, { backup: e.target.value || null })
                            }
                          >
                            <option value="">{t("gc_not_selected")}</option>
                            {fn.candidates
                              .filter((c) => feature.id === "shared_music" || c.key !== config.primary)
                              .filter((c) => c.key === config.backup || !(settings.generators[c.key]?.archived || settings.generators[c.key]?.removed))
                              .map((c) => (
                                <option key={c.key} value={c.key} disabled={(feature.id === "shared_music" && (settings.generators[c.key]?.enabled !== true || c.key === config.primary)) || (isAdded(c.key) && settings.generators[c.key]?.enabled !== true && config.backup !== c.key)}>
                                  {optionLabel(c.key)}
                                </option>
                              ))}
                          </select>
                          <p className="mt-1 text-[10px] text-muted-foreground">{p("gp_backup_hint")}</p>
                        </div>
                      </div>
                      {fn.id !== "shared_music.composition" && (
                        <p className="mt-2 text-[10px] text-muted-foreground">{p("gp_not_verified")}</p>
                      )}

                      <div className="mt-3 grid gap-2 md:grid-cols-2">
                        <Toggle
                          label={t("gc_autofail")}
                          hint={t("gc_autofail_h")}
                          value={config.autoFailover}
                          disabled={!mayAssign || (!config.backup && config.participating.length === 0)}
                          onChange={(v) => patchFunction(fn.id, { autoFailover: v })}
                        />
                      </div>

                      <div className="mt-3 flex flex-wrap gap-2">
                        {fn.candidates.filter((c) => !(persisted.generators[c.key]?.archived || persisted.generators[c.key]?.removed)).map((c) => (
                          <span
                            key={c.key}
                            className="inline-flex items-center gap-2 rounded-full border border-border/60 bg-background px-2 py-1 text-[10px] text-muted-foreground"
                          >
                            <Plug className="h-3 w-3" />
                            {engineLabel(c.key)}
                            {statusPill(c.key)}
                          </span>
                        ))}
                      </div>

                      {others.length > 0 && (
                        <p className="mt-2 text-[10px] text-muted-foreground">
                          {t("gc_used_in")}: {[...new Set(others)].join(", ")}
                        </p>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ))}

      {(["greeting_cards.image", "live_cards.start_image"] as const).map(functionId => {
        // One control, two independent sets of limits: Create Card and the Live Cards starting picture.
        const field = functionId === "live_cards.start_image" ? "livePhotos" : "cardPhotos";
        const candidates = settings.functions[functionId] ? features.flatMap(feature => feature.functions).find(f => f.id === functionId)?.candidates ?? [] : [];
        if (!candidates.length) return null;
        return (
          <section key={functionId} className="space-y-3 border-t border-border pt-4">
            <h4 className="text-sm font-semibold">{photoCopy(field === "livePhotos" ? "adminLive" : "adminCreateCard", lang)}</h4>
            {candidates.map(gen => <CardPhotoModelControls key={gen.key} modelKey={gen.key} label={gen.model} value={settings.generators[gen.key]?.[field]} disabled={saving || !holds(rights, "generator_models")} onChange={value => patchGenerator(gen.key, { [field]: value })} />)}
          </section>
        );
      })}

      <section className="border-t border-border pt-4">
        <h4 className="text-sm font-semibold">{t("gc_song_languages")}</h4>
        <div className="mt-3 grid gap-4 md:grid-cols-2">
          {musicRows.map(({ generator, record }) => {
            const key = generator?.key ?? record!.key;
            const entry = settings.generators[key];
            const languages = entry?.songLanguages ?? [];
            const official = generator?.officialLanguages ?? null;
            const songs = generator?.lyrics === true;
            return (
              <div key={key} className="min-w-0 space-y-2">
                <p className="break-words text-xs font-medium">
                  {record ? `${record.displayName} · ` : ""}{generator?.provider ?? record!.provider} · {generator?.model ?? record!.model}
                  {record && <span className="ml-2 rounded-full border border-border/60 px-2 py-0.5 text-[10px] font-normal text-muted-foreground">{g("mf_added")}</span>}
                </p>
                {record && <MusicModelFacts lang={lang as Lang} record={record} />}
                {songs && (
                  <div className="flex flex-wrap gap-3">
                    {SONG_LANGUAGES.map((language) => (
                      <label key={language} className="inline-flex items-center gap-1.5 text-xs">
                        <input type="checkbox" checked={languages.includes(language)}
                          disabled={loading || saving || !canSongs || Boolean(official && !official.includes(language))}
                          onChange={(event) => patchGenerator(key, { songLanguages: event.target.checked
                            ? [...languages, language] as SongLanguage[] : languages.filter((value) => value !== language) })} />
                        {new Intl.DisplayNames([lang], { type: "language" }).of(language) ?? language}
                      </label>
                    ))}
                  </div>
                )}
                {songs && <p className="text-xs text-muted-foreground">{official ? t("gc_music_language_restricted") : record ? g("mf_languages") : t("gc_music_unverified")}</p>}
              </div>
            );
          })}
        </div>
      </section>

      <div className={cardCls}>
        <h4 className="text-sm font-semibold text-foreground">{t("gc_engines")}</h4>
        <p className="mt-1 text-xs text-muted-foreground">{t("gc_disabled_note")}</p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[1040px] text-xs">
            <thead className="text-muted-foreground">
              <tr className="border-b border-border/60">
                <th className="px-2 py-2 text-left">{t("gc_provider")}</th>
                <th className="px-2 py-2 text-left">{t("gc_model")}</th>
                <th className="px-2 py-2 text-left">{g("gx_capability_col")}</th>
                <th className="px-2 py-2 text-left">{t("gc_used_in")}</th>
                <th className="px-2 py-2 text-left">{g("gx_compat")}</th>
                <th className="px-2 py-2 text-left">{t("gc_parallel")}</th>
                <th className="px-2 py-2 text-left">{t("gc_enabled")}</th>
                <th className="px-2 py-2 text-right"></th>
              </tr>
            </thead>
            <tbody>
              {engines.filter((gen) => !(persisted.generators[gen.key]?.archived || persisted.generators[gen.key]?.removed)).map((gen) => {
                const entry = settings.generators[gen.key];
                const enabled = persisted.generators[gen.key]?.enabled === true;
                const parallel = entry?.parallel ?? "auto";
                const added = gen.custom;
                // Added models are managed by the Super Admin only; drafts and retired ones never run.
                const cannotSwitch = !canEnable || (Boolean(added) && (!added?.contract || added?.retired === true));
                return (
                  <tr key={gen.key} className="border-b border-border/40 align-top">
                    <td className="px-2 py-2 font-medium text-foreground">{gen.provider}</td>
                    <td className="px-2 py-2 font-mono text-[11px]">
                      {added && <span className="block font-sans text-xs font-medium text-foreground">{added.displayName}</span>}
                      <span className="break-all">{gen.model}</span>
                      {gen.quality ? ` · ${gen.quality}` : ""}
                      {added && (
                        <span className="mt-1 block font-sans text-[10px] font-semibold text-primary">
                          {g(added.retired ? "gx_badge_retired" : added.contract ? "gx_badge_added" : "gx_badge_draft")}
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-2 text-muted-foreground">{added ? g(`cap_${added.capability}`) : "—"}</td>
                    <td className="px-2 py-2 text-muted-foreground">{gen.usedBy.join(", ") || "—"}</td>
                    <td className="px-2 py-2 text-muted-foreground">
                      {!added ? g("gx_compat_builtin") : added.contract && !added.retired ? g("gx_compat_ok") : added.retired ? g("gx_badge_retired") : g(`gx_need_${added.capability}`)}
                      {added && added.contract && !added.retired && <SceneModelFacts lang={lang as Lang} record={added} />}
                      {added && added.contract && !added.retired && <FinalModelFacts lang={lang as Lang} record={added} />}
                      {added && added.contract && !added.retired && <SpeechModelFacts lang={lang as Lang} record={added} />}
                      {added && added.contract && !added.retired && added.costUsd === null && (
                        <span className="mt-1 block text-[10px] text-amber-700">{g("gx_cost_missing")}</span>
                      )}
                    </td>
                    <td className="px-2 py-2">
                      <div className="flex items-center gap-2">
                        <select
                          className="rounded-md border border-border/60 bg-background px-2 py-1 text-xs"
                          value={parallel === "auto" ? "auto" : "manual"}
                          disabled={!canCapacity}
                          onChange={(e) =>
                            patchGenerator(gen.key, e.target.value === "auto" ? { parallel: "auto", reserve: 0 } : { parallel: 1, reserve: 0 })
                          }
                        >
                          <option value="auto">{t("gc_auto")}</option>
                          <option value="manual">{t("gc_manual")}</option>
                        </select>
                        {parallel !== "auto" && (
                          <input
                            type="number"
                            min={1}
                            max={500}
                            value={parallel}
                            disabled={!canCapacity}
                            onChange={(e) => {
                              const next = Math.max(1, Math.min(500, Number(e.target.value) || 1));
                              patchGenerator(gen.key, { parallel: next, reserve: Math.min(entry?.reserve ?? 0, next - 1) });
                            }}
                            className="w-20 rounded-md border border-border/60 bg-background px-2 py-1 text-xs"
                          />
                        )}
                      </div>
                    </td>
                    <td className="px-2 py-2">{statusPill(gen.key)}</td>
                    <td className="px-2 py-2 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1">
                        <Button variant="outline" size="sm"
                          className={btnBase}
                          disabled={saving || cannotSwitch}
                          onClick={() => toggleEngine(gen.key, !enabled)}
                        >
                          <Power className="h-3.5 w-3.5" />
                          {enabled ? t("gc_disable") : t("gc_enable")}
                        </Button>
                        <Button variant="outline" size="sm"
                          className={btnBase}
                          onClick={() => void check(gen.key)}
                          disabled={checking !== null || saving || dirty || (added ? !added.contract || added.retired : false)}
                        >
                          {checking === gen.key ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Plug className="h-3.5 w-3.5" />
                          )}
                          {t("gc_check")}
                        </Button>
                        {canArchive && (
                          <Button variant="outline" size="sm" className={btnBase} disabled={saving || dirty}
                            title={assignmentsOf(persisted, gen.key).length ? p("ga_err_assigned") : undefined}
                            onClick={() => void setArchived(gen.key, true)}>
                            <Archive className="h-3.5 w-3.5" />
                            {p("ga_archive")}
                          </Button>
                        )}
                        {added && !added.retired && canManage && (
                          <>
                            <Button variant="outline" size="sm" className={btnBase} disabled={saving || dirty}
                              onClick={() => { setNotice(null); setForm({ editing: added }); }}>
                              <Pencil className="h-3.5 w-3.5" />
                              {g("gx_edit")}
                            </Button>
                            <Button variant="outline" size="sm" className={btnBase} disabled={saving || dirty}
                              onClick={() => void retireAdded(gen.key)}>
                              {g("gx_retire")}
                            </Button>
                          </>
                        )}
                      </div>
                      {checks[gen.key]?.detail && (
                        <p className="mt-1 text-right text-[10px] text-muted-foreground">
                          {safeGeneratorDiagnostic(checks[gen.key]?.detail)}
                        </p>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="mt-4 border-t border-border/60 pt-3">
          <h5 className="text-xs font-semibold text-foreground">{p("gp_provider_limits")}</h5>
          <p className="mt-1 text-[10px] text-muted-foreground">{p("gp_provider_limits_hint")}</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {Object.keys(settings.providers).map((provider) => {
              const parallel = settings.providers[provider]?.parallel ?? "auto";
              return (
                <div key={provider} className="flex items-center justify-between gap-2 rounded-lg border border-border/50 bg-background px-3 py-2">
                  <span className="min-w-0 truncate text-xs font-medium text-foreground">{provider}</span>
                  <div className="flex shrink-0 items-center gap-2">
                    <select
                      aria-label={`${provider}: ${t("gc_parallel")}`}
                      className="rounded-md border border-border/60 bg-background px-2 py-1 text-xs"
                      value={parallel === "auto" ? "auto" : "manual"}
                      disabled={!canCapacity}
                      onChange={(e) => patchProvider(provider, e.target.value === "auto" ? "auto" : 1)}
                    >
                      <option value="auto">{t("gc_auto")}</option>
                      <option value="manual">{t("gc_manual")}</option>
                    </select>
                    {parallel !== "auto" && (
                      <input
                        type="number" min={1} max={500} value={parallel} disabled={!canCapacity}
                        aria-label={provider}
                        onChange={(e) => patchProvider(provider, Math.max(1, Math.min(500, Number(e.target.value) || 1)))}
                        className="w-20 rounded-md border border-border/60 bg-background px-2 py-1 text-xs"
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {!canCapacity && <p className="mt-2 text-[10px] text-muted-foreground">{p("gr_super_only")}</p>}
        </div>

        <GeneratorArchiveSection
          lang={lang as Lang}
          persisted={persisted}
          engines={engines}
          discontinued={discontinued}
          canArchive={canArchive}
          canRemove={canRemove}
          locked={saving || dirty}
          onRestore={(key) => void setArchived(key, false)}
          onRemove={(key) => void removeDiscontinued(key)}
        />
      </div>
      {rights.superAdmin && <GeneratorWaitLimitsSection lang={lang as Lang} label={t} />}
      {rights.superAdmin && <GeneratorPermissionsSection lang={lang as Lang} />}
      </fieldset>}
    </div>
  );
}

function Toggle(props: {
  label: string;
  hint?: string;
  value: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label
      className={`flex cursor-pointer items-start gap-2 rounded-lg border border-border/50 bg-background px-3 py-2 ${
        props.disabled ? "opacity-50" : ""
      }`}
    >
      <input
        type="checkbox"
        className="mt-0.5 h-3.5 w-3.5"
        checked={props.value}
        disabled={props.disabled}
        onChange={(e) => props.onChange(e.target.checked)}
      />
      <span>
        <span className="block text-xs font-medium text-foreground">{props.label}</span>
        {props.hint && (
          <span className="block text-[10px] text-muted-foreground">{props.hint}</span>
        )}
      </span>
    </label>
  );
}
