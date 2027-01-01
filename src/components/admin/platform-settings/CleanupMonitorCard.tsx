// Read-only monitor of the verified automatic cleanup. Opening it never
// starts or retries a deletion.
import { useEffect, useState } from "react";
import { getRouteApi } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Input } from "@/components/ui/input";
import { JOURNAL } from "./cleanup-journal-i18n";
import { AlertTriangle, ChevronDown, ChevronRight, RefreshCw, Search } from "lucide-react";

import { useI18n } from "@/lib/i18n";
import type { Lang } from "@/lib/i18n/types";
import {
  listCleanupObjects,
  listCleanupOperations,
  type CleanupObjectRow,
  type CleanupOperationRow,
} from "@/lib/admin/cleanup-monitor.functions";

type Dict = Record<string, Record<Lang, string>>;
const T: Dict = {
  title: { en: "File cleanup (automatic and manual)", ru: "Очистка файлов (автоматическая и ручная)", uk: "Очищення файлів (автоматичне й ручне)", pl: "Czyszczenie plików (automatyczne i ręczne)", de: "Dateibereinigung (automatisch und manuell)", fr: "Nettoyage des fichiers (automatique et manuel)" },
  k_automatic: { en: "Automatic", ru: "Автоматически", uk: "Автоматично", pl: "Automatycznie", de: "Automatisch", fr: "Automatique" },
  k_manual: { en: "Manual by administrator", ru: "Вручную администратором", uk: "Вручну адміністратором", pl: "Ręcznie przez administratora", de: "Manuell durch Administrator", fr: "Manuel par administrateur" },
  by: { en: "Initiated by", ru: "Кто запустил", uk: "Хто запустив", pl: "Uruchomił", de: "Ausgelöst von", fr: "Lancé par" },
  system: { en: "Scheduler", ru: "Планировщик", uk: "Планувальник", pl: "Harmonogram", de: "Zeitplaner", fr: "Planificateur" },
  reasonL: { en: "Reason", ru: "Причина", uk: "Причина", pl: "Powód", de: "Grund", fr: "Motif" },
  createdL: { en: "Started", ru: "Начато", uk: "Розпочато", pl: "Rozpoczęto", de: "Begonnen", fr: "Commencé" },
  protectedL: { en: "Kept", ru: "Сохранено", uk: "Збережено", pl: "Zachowane", de: "Behalten", fr: "Conservés" },
  unresolvedL: { en: "Unresolved", ru: "Не решено", uk: "Не вирішено", pl: "Nierozwiązane", de: "Offen", fr: "Non résolus" },
  r_retention_expired: { en: "Retention period ended", ru: "Истёк срок хранения", uk: "Сплив термін зберігання", pl: "Upłynął okres przechowywania", de: "Aufbewahrungsfrist abgelaufen", fr: "Période de conservation écoulée" },
  r_admin_manual: { en: "Administrator, after retention period", ru: "Администратор, после срока хранения", uk: "Адміністратор, після терміну зберігання", pl: "Administrator, po okresie przechowywania", de: "Administrator, nach Fristablauf", fr: "Administrateur, après la période" },
  r_admin_manual_before_retention: { en: "Administrator, confirmed before retention ended", ru: "Администратор, подтверждено до окончания срока", uk: "Адміністратор, підтверджено до завершення терміну", pl: "Administrator, potwierdzone przed końcem okresu", de: "Administrator, vor Fristablauf bestätigt", fr: "Administrateur, confirmé avant la fin" },
  s_NEEDS_REVIEW: { en: "Needs administrator review — not deleted", ru: "Требует проверки администратором — не удалён", uk: "Потребує перевірки адміністратором — не видалено", pl: "Wymaga sprawdzenia przez administratora — nie usunięto", de: "Prüfung durch Administrator nötig — nicht gelöscht", fr: "À examiner par un administrateur — non supprimé" },
  v_owner_folder_mismatch: { en: "Not in the owner's folder — kept for review", ru: "Не в папке владельца — сохранён для проверки", uk: "Не в теці власника — збережено для перевірки", pl: "Poza folderem właściciela — zachowany do sprawdzenia", de: "Nicht im Ordner des Eigentümers — zur Prüfung behalten", fr: "Hors du dossier du propriétaire — conservé pour examen" },
  v_bucket_not_owned_by_product: { en: "Shared library or other product — not touched", ru: "Общая библиотека или другой продукт — не тронут", uk: "Спільна бібліотека або інший продукт — не змінено", pl: "Wspólna biblioteka lub inny produkt — nietknięty", de: "Gemeinsame Bibliothek oder anderes Produkt — unberührt", fr: "Bibliothèque partagée ou autre produit — non modifié" },
  intro: {
    en: "Files of expired deleted items are removed only after each one is independently confirmed gone. This page only shows history; it never deletes or retries anything.",
    ru: "Файлы удалённых элементов с истёкшим сроком удаляются, только когда отдельная проверка подтверждает, что каждого файла больше нет. Страница только показывает историю и ничего не удаляет и не повторяет.",
    uk: "Файли видалених елементів із завершеним терміном видаляються лише після окремої перевірки, що кожного файлу більше немає. Сторінка лише показує історію й нічого не видаляє і не повторює.",
    pl: "Pliki usuniętych elementów po terminie są usuwane dopiero, gdy osobne sprawdzenie potwierdzi brak każdego z nich. Ta strona tylko pokazuje historię — niczego nie usuwa ani nie ponawia.",
    de: "Dateien abgelaufener gelöschter Elemente werden erst entfernt, wenn eine unabhängige Prüfung bestätigt, dass jede Datei weg ist. Diese Seite zeigt nur den Verlauf und löscht oder wiederholt nichts.",
    fr: "Les fichiers des éléments supprimés expirés ne sont retirés qu'après une vérification indépendante de leur absence. Cette page affiche seulement l'historique ; elle ne supprime ni ne relance rien.",
  },
  verified: { en: "Verified deleted", ru: "Удалено, проверено", uk: "Видалено, перевірено", pl: "Usunięte, sprawdzone", de: "Gelöscht, geprüft", fr: "Supprimés, vérifiés" },
  absent: { en: "Already absent", ru: "Уже отсутствовали", uk: "Вже були відсутні", pl: "Już nieobecne", de: "Bereits fehlend", fr: "Déjà absents" },
  pending: { en: "Open operations", ru: "Открытые операции", uk: "Відкриті операції", pl: "Otwarte operacje", de: "Offene Vorgänge", fr: "Opérations ouvertes" },
  failed: { en: "Failed", ru: "Ошибка", uk: "Помилка", pl: "Błąd", de: "Fehlgeschlagen", fr: "Échec" },
  notVerified: { en: "Not verified", ru: "Не подтверждено", uk: "Не підтверджено", pl: "Niepotwierdzone", de: "Nicht bestätigt", fr: "Non vérifié" },
  lastRun: { en: "Last run", ru: "Последний запуск", uk: "Останній запуск", pl: "Ostatnie uruchomienie", de: "Letzter Lauf", fr: "Dernière exécution" },
  nextRetry: { en: "Next retry", ru: "Следующая попытка", uk: "Наступна спроба", pl: "Następna próba", de: "Nächster Versuch", fr: "Prochain essai" },
  filter: { en: "Show", ru: "Показать", uk: "Показати", pl: "Pokaż", de: "Anzeigen", fr: "Afficher" },
  f_all: { en: "All", ru: "Все", uk: "Усі", pl: "Wszystkie", de: "Alle", fr: "Toutes" },
  f_open: { en: "In progress / retry scheduled", ru: "Выполняется / запланирован повтор", uk: "Виконується / заплановано повтор", pl: "W toku / zaplanowano ponowienie", de: "In Arbeit / Wiederholung geplant", fr: "En cours / nouvel essai prévu" },
  empty: { en: "No cleanup operations yet.", ru: "Операций очистки пока нет.", uk: "Операцій очищення ще немає.", pl: "Brak operacji czyszczenia.", de: "Noch keine Bereinigungen.", fr: "Aucune opération de nettoyage." },
  emptyFiltered: { en: "No cleanup operations match the selected filters.", ru: "Нет операций очистки, соответствующих выбранным фильтрам.", uk: "Немає операцій очищення, що відповідають вибраним фільтрам.", pl: "Brak operacji czyszczenia pasujących do wybranych filtrów.", de: "Keine Bereinigungsvorgänge entsprechen den ausgewählten Filtern.", fr: "Aucune opération de nettoyage ne correspond aux filtres sélectionnés." },
  files: { en: "files", ru: "файлов", uk: "файлів", pl: "plików", de: "Dateien", fr: "fichiers" },
  tries: { en: "attempts", ru: "попыток", uk: "спроб", pl: "prób", de: "Versuche", fr: "tentatives" },
  details: { en: "File history", ru: "История файлов", uk: "Історія файлів", pl: "Historia plików", de: "Dateiverlauf", fr: "Historique des fichiers" },
  test: { en: "test", ru: "тест", uk: "тест", pl: "test", de: "Test", fr: "test" },
  review: { en: "Administrator review", ru: "Проверка администратором", uk: "Перевірка адміністратором", pl: "Przegląd administratora", de: "Administratorprüfung", fr: "Examen par l’administrateur" },
  reviewResult: { en: "Kept for administrator review", ru: "Сохранено для проверки администратором", uk: "Збережено для перевірки адміністратором", pl: "Zachowano do sprawdzenia przez administratora", de: "Zur Prüfung durch Administrator behalten", fr: "Conservé pour examen par l’administrateur" },
  confirmedFiles: { en: "files confirmed", ru: "файлов подтверждено", uk: "файлів підтверджено", pl: "plików potwierdzonych", de: "Dateien bestätigt", fr: "fichiers confirmés" },
  loadingDetails: { en: "Loading file details…", ru: "Загрузка сведений о файлах…", uk: "Завантаження відомостей про файли…", pl: "Wczytywanie szczegółów plików…", de: "Dateidetails werden geladen…", fr: "Chargement des détails des fichiers…" },
  error: { en: "Error", ru: "Ошибка", uk: "Помилка", pl: "Błąd", de: "Fehler", fr: "Erreur" },
  loadError: { en: "Could not load cleanup history.", ru: "Не удалось загрузить историю очистки.", uk: "Не вдалося завантажити історію очищення.", pl: "Nie udało się wczytać historii czyszczenia.", de: "Bereinigungsverlauf konnte nicht geladen werden.", fr: "Impossible de charger l'historique." },
  reload: { en: "Refresh", ru: "Обновить", uk: "Оновити", pl: "Odśwież", de: "Aktualisieren", fr: "Actualiser" },
  // Item types
  card: { en: "Postcard", ru: "Открытка", uk: "Листівка", pl: "Kartka", de: "Postkarte", fr: "Carte" },
  card_draft: { en: "Postcard draft", ru: "Черновик открытки", uk: "Чернетка листівки", pl: "Szkic kartki", de: "Kartenentwurf", fr: "Brouillon de carte" },
  card_order_media: { en: "Card order audio / MP4", ru: "Аудио / MP4 заказа открытки", uk: "Аудіо / MP4 замовлення листівки", pl: "Audio / MP4 zamówienia kartki", de: "Audio / MP4 des Kartenauftrags", fr: "Audio / MP4 de la commande de carte" },
  live_order_music: { en: "Live Card order audio", ru: "Аудио заказа живой открытки", uk: "Аудіо замовлення живої листівки", pl: "Audio zamówienia żywej kartki", de: "Audio des Live-Kartenauftrags", fr: "Audio de la commande animée" },
  live_card: { en: "Live card image", ru: "Изображение живой открытки", uk: "Зображення живої листівки", pl: "Obraz żywej kartki", de: "Bild der Live-Karte", fr: "Image de carte animée" },
  live_animation: { en: "Live greeting", ru: "Живое поздравление", uk: "Живе привітання", pl: "Żywe życzenia", de: "Live-Gruß", fr: "Vœu animé" },
  pvg_project: { en: "Video greeting", ru: "Видеопоздравление", uk: "Відеопривітання", pl: "Wideo-życzenia", de: "Videogruß", fr: "Vidéo de vœux" },
  showcase_file: { en: "Showcase file", ru: "Файл витрины", uk: "Файл вітрини", pl: "Plik galerii", de: "Schaufenster-Datei", fr: "Fichier de la vitrine" },
  template_file: { en: "Editable template file", ru: "Файл редактируемого шаблона", uk: "Файл редагованого шаблону", pl: "Plik edytowalnego szablonu", de: "Datei einer bearbeitbaren Vorlage", fr: "Fichier de modèle modifiable" },
  // Statuses
  s_PENDING: { en: "Pending", ru: "В ожидании", uk: "Очікує", pl: "Oczekuje", de: "Ausstehend", fr: "En attente" },
  s_IN_PROGRESS: { en: "In progress", ru: "Выполняется", uk: "Виконується", pl: "W toku", de: "In Arbeit", fr: "En cours" },
  s_RETRY_REQUIRED: { en: "Retry scheduled", ru: "Запланирован повтор", uk: "Заплановано повтор", pl: "Zaplanowano ponowienie", de: "Wiederholung geplant", fr: "Nouvel essai prévu" },
  s_COMPLETED: { en: "Completed", ru: "Завершено", uk: "Завершено", pl: "Zakończone", de: "Abgeschlossen", fr: "Terminé" },
  s_FAILED: { en: "Failed", ru: "Ошибка", uk: "Помилка", pl: "Błąd", de: "Fehlgeschlagen", fr: "Échec" },
  s_NOT_VERIFIED: { en: "Not verified", ru: "Не подтверждено", uk: "Не підтверджено", pl: "Niepotwierdzone", de: "Nicht bestätigt", fr: "Non vérifié" },
  s_CANCELLED: { en: "Cancelled", ru: "Отменено", uk: "Скасовано", pl: "Anulowano", de: "Abgebrochen", fr: "Annulé" },
  s_VERIFIED_DELETED: { en: "Deleted, verified", ru: "Удалён, проверено", uk: "Видалено, перевірено", pl: "Usunięty, sprawdzony", de: "Gelöscht, geprüft", fr: "Supprimé, vérifié" },
  s_ALREADY_ABSENT_VERIFIED: { en: "Already absent, verified", ru: "Уже отсутствовал, проверено", uk: "Вже був відсутній, перевірено", pl: "Już nieobecny, sprawdzony", de: "Bereits fehlend, geprüft", fr: "Déjà absent, vérifié" },
  s_PROTECTED_RETAINED: { en: "Kept (still needed elsewhere)", ru: "Сохранён (нужен в другом месте)", uk: "Збережено (потрібен деінде)", pl: "Zachowany (potrzebny gdzie indziej)", de: "Behalten (anderswo benötigt)", fr: "Conservé (utilisé ailleurs)" },
  // Verification results
  v_absent_after_delete: { en: "Confirmed gone after deletion", ru: "После удаления файла нет", uk: "Після видалення файлу немає", pl: "Po usunięciu pliku brak", de: "Nach dem Löschen nicht mehr vorhanden", fr: "Absent après suppression" },
  v_absent_before_delete: { en: "Was already gone", ru: "Файла уже не было", uk: "Файлу вже не було", pl: "Pliku już nie było", de: "War bereits weg", fr: "Était déjà absent" },
  v_still_present_after_delete: { en: "Still present after deletion", ru: "Файл остался после удаления", uk: "Файл залишився після видалення", pl: "Plik wciąż istnieje po usunięciu", de: "Nach dem Löschen noch vorhanden", fr: "Toujours présent après suppression" },
  v_presence_unknown_before: { en: "Could not check before deletion", ru: "Не удалось проверить до удаления", uk: "Не вдалося перевірити до видалення", pl: "Nie udało się sprawdzić przed usunięciem", de: "Vor dem Löschen nicht prüfbar", fr: "Vérification impossible avant suppression" },
  v_presence_unknown_after: { en: "Could not confirm after deletion", ru: "Не удалось подтвердить после удаления", uk: "Не вдалося підтвердити після видалення", pl: "Nie udało się potwierdzić po usunięciu", de: "Nach dem Löschen nicht bestätigbar", fr: "Confirmation impossible après suppression" },
  v_out_of_scope: { en: "Outside this item's folder — not touched", ru: "Вне папки элемента — не тронут", uk: "Поза текою елемента — не змінено", pl: "Poza folderem elementu — nietknięty", de: "Außerhalb des Ordners — unberührt", fr: "Hors du dossier — non modifié" },
  v_reference_check_failed: { en: "Usage check failed", ru: "Проверка использования не удалась", uk: "Перевірка використання не вдалася", pl: "Sprawdzenie użycia nie powiodło się", de: "Nutzungsprüfung fehlgeschlagen", fr: "Échec du contrôle d'utilisation" },
  v_not_checked: { en: "Storage refused the deletion", ru: "Хранилище отклонило удаление", uk: "Сховище відхилило видалення", pl: "Magazyn odrzucił usunięcie", de: "Speicher hat das Löschen abgelehnt", fr: "Le stockage a refusé la suppression" },
  v_referenced: { en: "Used by another item", ru: "Используется другим элементом", uk: "Використовується іншим елементом", pl: "Używany przez inny element", de: "Von anderem Element verwendet", fr: "Utilisé par un autre élément" },
};

const STATUS_TONE: Record<string, string> = {
  COMPLETED: "border border-primary/30 bg-primary/10 text-primary",
  VERIFIED_DELETED: "border border-primary/30 bg-primary/10 text-primary",
  ALREADY_ABSENT_VERIFIED: "border border-primary/30 bg-primary/10 text-primary",
  FAILED: "border border-destructive/30 bg-destructive/10 text-destructive",
  NOT_VERIFIED: "border border-destructive/30 bg-destructive/10 text-destructive",
  NEEDS_REVIEW: "border border-destructive/30 bg-destructive/10 text-destructive",
};

const FILTERS = ["all", "open", "PENDING", "IN_PROGRESS", "RETRY_REQUIRED", "FAILED", "NOT_VERIFIED", "review", "COMPLETED", "CANCELLED"] as const;
const PRODUCTS = ["all", "card", "card_draft", "card_order_media", "live_order_music", "live_order", "live_card", "live_animation", "pvg_project", "showcase_file", "template_file"] as const;
const route = getRouteApi("/admin/platform-settings");
type Filter = (typeof FILTERS)[number];

function errorKey(code: string) {
  if (code === "needs_admin_review: ambiguous file ownership") return "err_review";
  if (code === "one or more files failed") return "err_failed";
  if (code === "deletion could not be verified") return "err_unverified";
  if (code === "eligibility_lost") return "err_eligibility";
  if (code.startsWith("active_rights: ")) return "err_rights";
  if (code.startsWith("finalize: ")) return "err_finalize";
  return "unknown";
}

function formatDate(iso: string | null, lang: Lang) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString(lang === "uk" ? "uk-UA" : lang);
  } catch {
    return iso;
  }
}

function isValidJournalDate(value: string) {
  if (!value) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function operationResult(r: CleanupOperationRow, t: (key: string) => string) {
  if (r.status === "COMPLETED") return `${r.verified + r.absent}/${r.total} ${t("confirmedFiles")}`;
  if (r.lastError?.startsWith("needs_admin_review")) return t("reviewResult");
  if (r.lastError) return t(errorKey(r.lastError));
  return `${r.unresolved} ${t("unresolvedL")}`;
}

export interface CleanupFileSearchTarget {
  query: string;
  product: string;
}

const SEARCH_PRODUCTS: Record<string, string> = {
  card: "create_card",
  card_draft: "create_card",
  card_order_media: "create_card",
  live_order_music: "live_card",
  live_order: "live_card",
  live_card: "live_card",
  live_animation: "live_card",
  pvg_project: "pvg",
};

function isProblemObject(o: CleanupObjectRow) {
  return o.status === "FAILED" || o.status === "NOT_VERIFIED" || o.status === "NEEDS_REVIEW" || !!o.error;
}

function firstProblemObject(rows: CleanupObjectRow[]) {
  return rows.find(o => o.verification === "owner_folder_mismatch") ?? rows.find(o => o.status === "NEEDS_REVIEW") ?? rows.find(isProblemObject);
}

export function CleanupMonitorCard({ onOpenCustomerFiles }: { onOpenCustomerFiles: (target: CleanupFileSearchTarget) => void }) {
  const { lang } = useI18n();
  const t = (k: string) => T[k]?.[lang as Lang] ?? JOURNAL[k]?.[lang as Lang] ?? T[k]?.en ?? JOURNAL[k]?.en ?? k;
  const verif = (v: string | null) => (!v ? "—" : v.startsWith("referenced_by_") ? t("v_referenced") : T[`v_${v}`] || JOURNAL[`v_${v}`] ? t(`v_${v}`) : t("unknown"));
  const dt = (iso: string | null) => formatDate(iso, lang as Lang);
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const filter = FILTERS.includes(search.cleanupStatus as Filter) ? search.cleanupStatus as Filter : "all";
  const product = PRODUCTS.includes(search.cleanupProduct as typeof PRODUCTS[number]) ? search.cleanupProduct as typeof PRODUCTS[number] : "all";
  const trigger = search.cleanupTrigger === "manual" || search.cleanupTrigger === "automatic" ? search.cleanupTrigger : "all";
  const requestedPage = Math.max(1, Math.min(1000000, Math.trunc(search.cleanupPage ?? 1) || 1));
  const input = { status: filter, product, trigger, page: requestedPage, query: search.cleanupQuery ?? "", dateFrom: search.cleanupFrom ?? "", dateTo: search.cleanupTo ?? "", includeTests: search.cleanupTests === true } as const;
  const hasActiveFilters = filter !== "all" || product !== "all" || trigger !== "all" || !!input.query || !!input.dateFrom || !!input.dateTo || input.includeTests;
  const listFn = useServerFn(listCleanupOperations);
  const objectsFn = useServerFn(listCleanupObjects);
  const query = useQuery({ queryKey: ["cleanup-journal", input], queryFn: () => listFn({ data: input }), retry: false, gcTime: 0 });
  const loading = query.isFetching;
  const rows = loading ? [] : query.data?.rows ?? [];
  const summary = loading ? null : query.data?.summary;
  const page = query.data?.page ?? requestedPage;
  const total = query.data?.total ?? 0;
  const [queryDraft, setQueryDraft] = useState(input.query);
  const [dateDraft, setDateDraft] = useState({ dateFrom: input.dateFrom, dateTo: input.dateTo });
  useEffect(() => {
    setQueryDraft(search.cleanupQuery ?? "");
    setDateDraft({ dateFrom: search.cleanupFrom ?? "", dateTo: search.cleanupTo ?? "" });
  }, [search.cleanupQuery, search.cleanupFrom, search.cleanupTo]);
  const [queryInvalid, setQueryInvalid] = useState(false);
  const [dateInvalid, setDateInvalid] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [objects, setObjects] = useState<Record<string, CleanupObjectRow[]>>({});
  const [objectLoading, setObjectLoading] = useState<string | null>(null);
  const [objectProblem, setObjectProblem] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<string | null>(null);
  useEffect(() => {
    if (!focusRequest || open !== focusRequest) return;
    const list = objects[focusRequest];
    if (!list && objectProblem !== focusRequest) return;
    const target = list ? firstProblemObject(list) : undefined;
    const element = document.getElementById(target ? `cleanup-object-${target.id}` : `cleanup-operation-${focusRequest}`);
    if (!element) return;
    element.focus();
    element.scrollIntoView({ block: "center" });
    setFocusRequest(null);
  }, [focusRequest, objects, open, objectProblem]);
  const reload = () => query.refetch();
  const updateFilters = (patch: {
    cleanupQuery?: string;
    cleanupStatus?: Filter;
    cleanupProduct?: (typeof PRODUCTS)[number];
    cleanupTrigger?: "all" | "automatic" | "manual";
    cleanupFrom?: string;
    cleanupTo?: string;
    cleanupTests?: boolean;
  }) => {
    setOpen(null); setObjects({}); setFocusRequest(null);
    void navigate({ search: prev => ({ ...prev, ...patch, cleanupPage: 1 }), replace: true });
  };
  const apply = (e: React.FormEvent) => {
    e.preventDefault();
    const query = queryDraft.trim();
    if (query && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(query)) { setQueryInvalid(true); return; }
    setQueryInvalid(false);
    updateFilters({ cleanupQuery: query });
  };
  const changeDate = (field: "dateFrom" | "dateTo", value: string) => {
    const next = field === "dateFrom" ? { dateFrom: value, dateTo: dateDraft.dateTo } : { dateFrom: dateDraft.dateFrom, dateTo: value };
    setDateDraft(next);
    const valid = isValidJournalDate(next.dateFrom) && isValidJournalDate(next.dateTo) && (!next.dateFrom || !next.dateTo || next.dateFrom <= next.dateTo);
    setDateInvalid(!valid);
    if (!valid) return;
    updateFilters({ cleanupFrom: next.dateFrom, cleanupTo: next.dateTo });
  };
  const changePage = (next: number) => {
    setOpen(null); setObjects({}); setFocusRequest(null);
    void navigate({ search: prev => ({ ...prev, cleanupPage: next }) });
  };

  const ensureObjects = async (id: string) => {
    if (objects[id]) return;
    setObjectLoading(id);
    try {
      setObjectProblem(null);
      const list = await objectsFn({ data: { operationId: id } });
      setObjects((m) => ({ ...m, [id]: list }));
    } catch {
      setObjectProblem(id);
    } finally {
      setObjectLoading((current) => (current === id ? null : current));
    }
  };

  const toggle = async (id: string) => {
    if (open === id) { setOpen(null); setFocusRequest(null); return; }
    setOpen(id);
    setFocusRequest(null);
    await ensureObjects(id);
  };

  const openProblem = async (id: string) => {
    setOpen(id);
    setFocusRequest(id);
    await ensureObjects(id);
  };

  const chip = (s: string, review = false) => (
    <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium ${review && s === "NOT_VERIFIED" ? "border border-border bg-secondary text-secondary-foreground" : STATUS_TONE[s] ?? "border border-border/50 bg-muted text-foreground"}`}>{T[`s_${s}`] ? t(`s_${s}`) : t("unknown")}</span>
  );

  return (
    <div className="min-w-0 rounded-2xl border border-border/60 bg-card/80 p-4 shadow-sm sm:p-5" data-testid="cleanup-monitor">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-foreground">{t("title")}</h3>
          <p className="mt-1 max-w-3xl text-xs text-muted-foreground">{t("intro")}</p>
        </div>
        <button
          className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-border/60 bg-background px-3 py-2 text-xs font-medium text-foreground hover:bg-muted/50"
          onClick={() => void reload()}
          disabled={loading}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          {t("reload")}
        </button>
      </div>

      {summary && (
        <dl className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4 lg:grid-cols-7">
          {(
            [
              ["realTotal", summary.total],
              ["completed", summary.completed],
              ["review", summary.review],
              ["pending", summary.pending],
              ["failed", summary.failed],
              ["notVerified", summary.notVerified],
              ["lastRun", dt(summary.lastRunAt)],
              ["nextRetry", dt(summary.nextRetryAt)],
            ] as const
          ).map(([k, v]) => (
            <div key={k} className="min-w-0 rounded-lg border border-border/50 bg-background p-2">
              <dt className="truncate text-muted-foreground">{t(k)}</dt>
              <dd className="mt-0.5 break-words font-semibold text-foreground">{v}</dd>
            </div>
          ))}
        </dl>
      )}

      <p className="mt-2 text-xs text-muted-foreground">{t("statsReal")}</p>
      <p className="mt-1 text-xs text-muted-foreground">{t("fileStatsLimit")}</p>
      {!loading && query.data && !summary && <p className="mt-2 text-xs text-destructive">{t("statsUnavailable")}</p>}
      <form className="mt-3 grid grid-cols-1 gap-2 text-xs sm:grid-cols-2 lg:grid-cols-3" onSubmit={apply}>
        <div className="sm:col-span-2 lg:col-span-3">
          <label htmlFor="cleanup-query" className="block">{t("search")}</label>
          <div className="mt-1 flex flex-col gap-2 sm:flex-row">
            <Input id="cleanup-query" value={queryDraft} onChange={e => setQueryDraft(e.target.value)} aria-label={t("search")} />
            <button type="submit" disabled={loading} className="min-h-10 shrink-0 rounded-md border border-border bg-background px-3">{t("apply")}</button>
          </div>
        </div>
        <label>{t("filter")}<select className="mt-1 block min-h-10 w-full rounded-md border border-border bg-background px-2" value={filter} onChange={e => updateFilters({ cleanupStatus: e.target.value as Filter })}>{FILTERS.map(f => <option key={f} value={f}>{f === "all" ? t("f_all") : f === "open" ? t("f_open") : f === "review" ? t("review") : t(`s_${f}`)}</option>)}</select></label>
        <label>{t("product")}<select className="mt-1 block min-h-10 w-full rounded-md border border-border bg-background px-2" value={product} onChange={e => updateFilters({ cleanupProduct: e.target.value as typeof PRODUCTS[number] })}>{PRODUCTS.map(f => <option key={f} value={f}>{f === "all" ? t("f_all") : t(f)}</option>)}</select></label>
        <label>{t("trigger")}<select className="mt-1 block min-h-10 w-full rounded-md border border-border bg-background px-2" value={trigger} onChange={e => updateFilters({ cleanupTrigger: e.target.value as typeof trigger })}>{["all", "automatic", "manual"].map(f => <option key={f} value={f}>{f === "all" ? t("f_all") : t(`k_${f}`)}</option>)}</select></label>
        <label>{t("from")}<Input type="date" value={dateDraft.dateFrom} onChange={e => changeDate("dateFrom", e.target.value)} /></label>
        <label>{t("to")}<Input type="date" value={dateDraft.dateTo} onChange={e => changeDate("dateTo", e.target.value)} /></label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={input.includeTests} onChange={e => updateFilters({ cleanupTests: e.target.checked })} />{t("includeTests")}</label>
      </form>
      {queryInvalid && <p className="mt-2 text-xs text-destructive">{t("invalidQuery")}</p>}
      {dateInvalid && <p className="mt-2 text-xs text-destructive">{t("invalidDateRange")}</p>}
      {query.isError && <p className="mt-2 text-xs text-destructive">{t("loadError")}</p>}
      {loading && <p className="mt-3 text-xs text-muted-foreground">{t("loading")}</p>}
      {rows.length === 0 && !loading && !query.isError ? (
        <p className="mt-3 text-xs text-muted-foreground">{hasActiveFilters ? t("emptyFiltered") : t("empty")}</p>
      ) : (
        <ul className="mt-3 space-y-1.5">
          {rows.map((r) => {
            const expanded = open === r.id;
            const review = r.lastError?.startsWith("needs_admin_review") ?? false;
            const result = operationResult(r, t);
            const problem = r.status === "FAILED" || r.status === "NOT_VERIFIED";
            return (
              <li
                key={r.id}
                className={`min-w-0 rounded-lg border bg-background text-xs ${
                  (r.status === "FAILED" || (r.status === "NOT_VERIFIED" && !review)) ? "border-destructive/40" : review ? "border-border" : "border-border/50"
                }`}
              >
                <div className="flex w-full min-w-0 items-start gap-2 p-3">
                  <button
                    className="flex min-w-0 flex-1 items-start gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => void toggle(r.id)}
                    aria-expanded={expanded}
                    aria-controls={`cleanup-operation-${r.id}`}
                  >
                    {expanded ? <ChevronDown className="mt-0.5 h-4 w-4 shrink-0" /> : <ChevronRight className="mt-0.5 h-4 w-4 shrink-0" />}
                    <span className="grid min-w-0 flex-1 grid-cols-2 gap-x-3 gap-y-2 lg:grid-cols-[minmax(140px,1fr)_auto_minmax(150px,0.9fr)_minmax(180px,1.2fr)] lg:items-center">
                      <span className="min-w-0">
                        <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                          <span className="font-medium text-foreground">{T[r.entityType] || JOURNAL[r.entityType] ? t(r.entityType) : t("unknown")}</span>
                          {r.isTest && <span className="rounded bg-muted px-1.5 py-0.5">{t("test")}</span>}
                        </span>
                      </span>
                      <span className="text-muted-foreground">{t(`k_${r.triggerKind}`)}</span>
                      <span className="text-muted-foreground">{dt(r.createdAt)}</span>
                      <span
                        className={`col-span-2 min-w-0 break-words lg:col-span-1 ${
                          (r.status === "FAILED" || (r.status === "NOT_VERIFIED" && !review)) ? "text-destructive" : review ? "text-foreground" : "text-muted-foreground"
                        }`}
                        title={result}
                      >
                        {result}
                      </span>
                    </span>
                  </button>
                  <span className="flex max-w-[45%] shrink-0 flex-wrap items-center justify-end gap-1.5">
                    {problem ? (
                      <button
                        type="button"
                        className="rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        title={t("inspectProblem")}
                        aria-label={`${t("inspectProblem")}: ${T[`s_${r.status}`] ? t(`s_${r.status}`) : t("unknown")}`}
                        onClick={() => void openProblem(r.id)}
                      >
                        {chip(r.status, review)}
                      </button>
                    ) : chip(r.status, review)}
                    {review && (
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 rounded border border-border bg-secondary px-1.5 py-0.5 font-medium text-secondary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        title={t("inspectProblem")}
                        onClick={() => void openProblem(r.id)}
                      >
                        <AlertTriangle className="h-3 w-3 shrink-0" />
                        {t("review")}
                      </button>
                    )}
                  </span>
                </div>
                {expanded && (
                  <div id={`cleanup-operation-${r.id}`} tabIndex={-1} className="border-t border-border/50 p-3 focus:outline-none focus:ring-2 focus:ring-ring">
                    <div className="space-y-1 break-words text-muted-foreground">
                      <p className="break-all">{t("operationId")}: <code>{r.id}</code></p>
                      <p className="break-all">{t("entityId")}: <code>{r.entityId}</code></p>
                      <p className="break-all">{t("owner")}: <code>{r.ownerUserId ?? "—"}</code></p>
                      <p className="break-all">{t("codes")}: <code>{r.status} · {r.entityType} · {r.triggerKind} · {r.reason}</code></p>
                      <p>
                        {r.total} {t("files")} · {t("verified")} {r.verified} · {t("absent")} {r.absent} · {r.attempts} {t("tries")}
                      </p>
                      <p>
                        {t("protectedL")} {r.protected} · {t("unresolvedL")} {r.unresolved}
                      </p>
                      <p>
                        {t("createdL")}: {dt(r.createdAt)} · {t("lastRun")}: {dt(r.lastRunAt)}
                        {r.nextAttemptAt ? ` · ${t("nextRetry")}: ${dt(r.nextAttemptAt)}` : ""}
                      </p>
                      <p>
                        {t("by")}: {r.triggerKind === "manual" ? (r.initiatedByName ?? r.initiatedBy ?? "—") : t("system")} · {t("reasonL")}: {T[`r_${r.reason}`] || JOURNAL[`r_${r.reason}`] ? t(`r_${r.reason}`) : t("unknown")}
                      </p>
                      {r.lastError && (
                        <p className="text-destructive">
                          {t("error")}: {t(errorKey(r.lastError))}<br /><code>{r.lastError}</code>
                        </p>
                      )}
                    </div>
                    <p className="mb-2 mt-3 font-medium text-foreground">{t("details")}</p>
                    {objectProblem === r.id && <p className="text-destructive">{t("loadError")}</p>}
                    {objects[r.id]?.length === 0 && <p>{t("noFiles")}</p>}
                    {objectLoading === r.id ? (
                      <p className="text-muted-foreground">{t("loadingDetails")}</p>
                    ) : (
                      <ul className="space-y-2">
                        {(objects[r.id] ?? []).map((o) => {
                          const fileProblem = isProblemObject(o);
                          const ownershipAmbiguous = o.verification === "owner_folder_mismatch" || (o.status === "NEEDS_REVIEW" && !o.verification);
                          const searchProduct = SEARCH_PRODUCTS[r.entityType] ?? "";
                          const searchQuery = r.ownerUserId || r.entityId;
                          const searchTarget = !review && !ownershipAmbiguous && searchProduct && searchQuery ? { query: searchQuery, product: searchProduct } : null;
                          const provider = o.bucket === "r2" ? "R2" : o.bucket === "b2" ? "B2" : o.bucket;
                          return (
                          <li id={`cleanup-object-${o.id}`} key={o.id} tabIndex={-1} className={`min-w-0 rounded border p-2 focus:outline-none focus:ring-2 focus:ring-ring ${fileProblem ? "border-destructive/40" : "border-border/40"}`}>
                            <div className="flex flex-wrap items-center gap-2">
                              {chip(o.status)}
                              <span className="break-all font-mono"><span className="font-sans text-muted-foreground">{t("fileName")}: </span>{o.keyTail}</span>
                            </div>
                            <p className="mt-1 break-words text-muted-foreground">
                              {t("storageBucket")}: {provider} · {t("verification")}: {verif(o.verification)}
                            </p>
                            <p className="mt-1 break-words text-muted-foreground">
                              {t("lastAttempt")}: {dt(o.lastAttemptAt)} · {o.attempt} {t("tries")}
                              {o.nextAttemptAt ? ` · ${t("nextRetry")}: ${dt(o.nextAttemptAt)}` : ""}
                            </p>
                            {fileProblem && <p className="mt-2 rounded-md bg-muted/50 p-2 text-foreground">{ownershipAmbiguous ? t("problemOwnership") : t("problemFile")}</p>}
                            {o.error && <p className="mt-1 break-words text-destructive">{t("error")}: {t(errorKey(o.error))}<br /><code>{o.error}</code></p>}
                            <p className="mt-1 break-all font-mono">{t("codes")}: {o.status} · {o.role} · {o.apiResult ?? "—"} · {o.verification ?? "—"}</p>
                            {o.history.length > 1 && (
                              <ol className="mt-1 list-decimal pl-5 text-muted-foreground">
                                {o.history.map((h) => (
                                  <li key={`${h.attempt}-${h.at}`} className="break-words">
                                    {dt(h.at)} · {T[`s_${h.status}`] ? t(`s_${h.status}`) : t("unknown")} · {verif(h.verification)}<br /><code>{h.status} · {h.apiResult ?? "—"} · {h.verification ?? "—"} · {h.error ?? "—"}</code>
                                  </li>
                                ))}
                              </ol>
                            )}
                            {fileProblem && (searchTarget ? (
                              <div className="mt-2">
                                <button type="button" className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-medium text-foreground hover:bg-muted/50" onClick={() => onOpenCustomerFiles(searchTarget)}>
                                  <Search className="h-3.5 w-3.5" />{t("openRelatedFiles")}
                                </button>
                                <p className="mt-1 text-muted-foreground">{t("searchRelatedNote")}</p>
                              </div>
                            ) : (
                              <p className="mt-2 text-muted-foreground">{review ? t("noSearchReview") : t("noReliableFileTarget")}</p>
                            ))}
                          </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {!loading && query.data && !query.isError && <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <button className="min-h-10 rounded border border-border px-3" disabled={page <= 1} onClick={() => changePage(page - 1)}>{t("previous")}</button>
        <span>{t("page")} {page} {t("of")} {Math.max(1, Math.ceil(total / 20))} · {total === 0 ? 0 : (page - 1) * 20 + 1}–{Math.min(page * 20, total)} / {total} {t("operations")}</span>
        <button className="min-h-10 rounded border border-border px-3" disabled={page * 20 >= total} onClick={() => changePage(page + 1)}>{t("next")}</button>
      </div>}
    </div>
  );
}
