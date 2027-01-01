import type { Lang } from "@/lib/i18n/types";
import type { ActivitySection } from "@/lib/admin/activity-log";

type Row = Record<Lang, string>;
const L = (en: string, ru: string, de: string, uk: string, fr: string, pl: string): Row => ({ en, ru, de, uk, fr, pl });

const D = {
  sub: L(
    "Recorded staff actions, newest first, 20 per page. Search and filters cover the whole history.",
    "Записанные действия сотрудников, сначала новые, по 20 на странице. Поиск и фильтры охватывают всю историю.",
    "Erfasste Aktionen des Teams, neueste zuerst, 20 pro Seite. Suche und Filter umfassen den gesamten Verlauf.",
    "Записані дії працівників, спочатку нові, по 20 на сторінці. Пошук і фільтри охоплюють усю історію.",
    "Actions enregistrées de l'équipe, les plus récentes d'abord, 20 par page. La recherche et les filtres couvrent tout l'historique.",
    "Zapisane działania pracowników, od najnowszych, 20 na stronę. Wyszukiwanie i filtry obejmują całą historię.",
  ),
  employee: L("Employee", "Сотрудник", "Mitarbeiter", "Працівник", "Employé", "Pracownik"),
  employee_ph: L("Name, email or User ID", "Имя, email или ID пользователя", "Name, E-Mail oder Benutzer-ID", "Ім'я, email або ID користувача", "Nom, e-mail ou ID utilisateur", "Imię, e-mail lub ID użytkownika"),
  customer: L("Affected customer", "Затронутый клиент", "Betroffener Kunde", "Залучений клієнт", "Client concerné", "Klient, którego dotyczy"),
  customer_ph: L("Customer ID", "ID клиента", "Kunden-ID", "ID клієнта", "ID client", "ID klienta"),
  customer_invalid: L("Enter the complete Customer ID.", "Введите ID клиента полностью.", "Geben Sie die vollständige Kunden-ID ein.", "Введіть ID клієнта повністю.", "Saisissez l'ID client complet.", "Wpisz pełny ID klienta."),
  action: L("Action", "Действие", "Aktion", "Дія", "Action", "Działanie"),
  all_actions: L("All actions", "Все действия", "Alle Aktionen", "Усі дії", "Toutes les actions", "Wszystkie działania"),
  section: L("Section", "Раздел", "Bereich", "Розділ", "Section", "Sekcja"),
  all_sections: L("All sections", "Все разделы", "Alle Bereiche", "Усі розділи", "Toutes les sections", "Wszystkie sekcje"),
  from: L("From", "С", "Von", "З", "Du", "Od"),
  to: L("To", "По", "Bis", "По", "Au", "Do"),
  reset: L("Reset filters", "Сбросить фильтры", "Filter zurücksetzen", "Скинути фільтри", "Réinitialiser les filtres", "Wyczyść filtry"),
  total: L("Records found:", "Найдено записей:", "Gefundene Einträge:", "Знайдено записів:", "Entrées trouvées :", "Znalezione wpisy:"),
  page: L("Page", "Страница", "Seite", "Сторінка", "Page", "Strona"),
  of: L("of", "из", "von", "з", "sur", "z"),
  prev: L("Previous", "Назад", "Zurück", "Назад", "Précédent", "Wstecz"),
  next: L("Next", "Вперёд", "Weiter", "Далі", "Suivant", "Dalej"),
  when: L("Date and time", "Дата и время", "Datum und Uhrzeit", "Дата й час", "Date et heure", "Data i godzina"),
  details: L("Details", "Подробности", "Details", "Деталі", "Détails", "Szczegóły"),
  loading: L("Loading…", "Загрузка…", "Wird geladen…", "Завантаження…", "Chargement…", "Wczytywanie…"),
  empty: L("No records match these filters.", "Нет записей, подходящих под эти фильтры.", "Keine Einträge für diese Filter.", "Немає записів, що відповідають цим фільтрам.", "Aucune entrée ne correspond à ces filtres.", "Brak wpisów dla tych filtrów."),
  error: L("The activity log could not be loaded.", "Не удалось загрузить журнал действий.", "Das Aktivitätsprotokoll konnte nicht geladen werden.", "Не вдалося завантажити журнал дій.", "Le journal d'activité n'a pas pu être chargé.", "Nie udało się wczytać dziennika działań."),
  retry: L("Try again", "Повторить", "Erneut versuchen", "Повторити", "Réessayer", "Spróbuj ponownie"),
  system: L("System", "Система", "System", "Система", "Système", "System"),
  removed: L("Removed account", "Удалённый аккаунт", "Entferntes Konto", "Видалений акаунт", "Compte supprimé", "Usunięte konto"),
  before: L("Previous values", "Прежние значения", "Vorherige Werte", "Попередні значення", "Valeurs précédentes", "Poprzednie wartości"),
  after: L("New values", "Новые значения", "Neue Werte", "Нові значення", "Nouvelles valeurs", "Nowe wartości"),
  identifier: L("Identifier", "Идентификатор", "Kennung", "Ідентифікатор", "Identifiant", "Identyfikator"),
  object: L("Object", "Объект", "Objekt", "Об'єкт", "Objet", "Obiekt"),
  detail_error: L("The details could not be loaded.", "Не удалось загрузить подробности.", "Die Details konnten nicht geladen werden.", "Не вдалося завантажити деталі.", "Les détails n'ont pas pu être chargés.", "Nie udało się wczytać szczegółów."),
  detail_none: L("The details of this record are not available to your account.", "Подробности этой записи недоступны вашему аккаунту.", "Die Details dieses Eintrags sind für Ihr Konto nicht verfügbar.", "Деталі цього запису недоступні вашому акаунту.", "Les détails de cette entrée ne sont pas disponibles pour votre compte.", "Szczegóły tego wpisu nie są dostępne dla Twojego konta."),
  redacted: L("Financial values are hidden.", "Финансовые значения скрыты.", "Finanzwerte sind ausgeblendet.", "Фінансові значення приховано.", "Les valeurs financières sont masquées.", "Wartości finansowe są ukryte."),
  close: L("Close", "Закрыть", "Schließen", "Закрити", "Fermer", "Zamknij"),
} as const;

export type ActivityLogKey = keyof typeof D;
export const al = (lang: Lang | string, key: ActivityLogKey): string => (D[key] as Row)[lang as Lang] ?? D[key].en;

const SECTIONS: Record<ActivitySection, Row> = {
  greeting_cards: L("Greeting Cards", "Открытки", "Grußkarten", "Листівки", "Cartes de vœux", "Kartki"),
  live_cards: L("Live Cards", "Живые открытки", "Live Cards", "Живі листівки", "Cartes animées", "Żywe kartki"),
  video_greetings: L("Video greetings", "Видеопоздравления", "Videogrüße", "Відеопривітання", "Vœux vidéo", "Wideożyczenia"),
  memory_book: L("Memory Book", "Книга памяти", "Memory Book", "Книга пам'яті", "Livre de souvenirs", "Księga wspomnień"),
  music: L("Music", "Музыка", "Musik", "Музика", "Musique", "Muzyka"),
  voice: L("Voice settings", "Настройки голоса", "Stimmeinstellungen", "Налаштування голосу", "Paramètres de voix", "Ustawienia głosu"),
  generators: L("Generators", "Генераторы", "Generatoren", "Генератори", "Générateurs", "Generatory"),
  storage: L("Storage and cleanup", "Хранилище и очистка", "Speicher und Bereinigung", "Сховище та очищення", "Stockage et nettoyage", "Magazyn i czyszczenie"),
  site_design: L("Website design", "Оформление сайта", "Website-Design", "Оформлення сайту", "Design du site", "Wygląd strony"),
  announcement_ticker: L("Announcement ticker", "Бегущая строка", "Ankündigungsticker", "Рухомий рядок", "Bandeau d'annonces", "Pasek ogłoszeń"),
  gift_cards: L("Gift cards", "Подарочные карты", "Geschenkkarten", "Подарункові картки", "Cartes cadeaux", "Karty podarunkowe"),
  greeting_calendar: L("Greeting Calendar", "Календарь поздравлений", "Grußkalender", "Календар привітань", "Calendrier des vœux", "Kalendarz życzeń"),
  support: L("Customer support", "Поддержка клиентов", "Kundensupport", "Підтримка клієнтів", "Support client", "Obsługa klienta"),
  content_marking: L("AI content marking", "Маркировка ИИ-контента", "KI-Kennzeichnung", "Маркування ШІ-контенту", "Marquage du contenu IA", "Oznaczanie treści AI"),
  staff_access: L("Staff permissions", "Разрешения сотрудников", "Team-Berechtigungen", "Дозволи працівників", "Autorisations de l'équipe", "Uprawnienia pracowników"),
  customers: L("Customers", "Клиенты", "Kunden", "Клієнти", "Clients", "Klienci"),
  prices: L("Prices and storage", "Цены и хранение", "Preise und Speicher", "Ціни та зберігання", "Tarifs et stockage", "Ceny i przechowywanie"),
  credits: L("Credits", "Кредиты", "Credits", "Кредити", "Crédits", "Kredyty"),
  provider_finance: L("Provider finance", "Финансы провайдеров", "Anbieterfinanzen", "Фінанси провайдерів", "Finances fournisseurs", "Finanse dostawców"),
  accounting: L("Accounting", "Бухгалтерия", "Buchhaltung", "Бухгалтерія", "Comptabilité", "Księgowość"),
  charity: L("Donation box", "Благотворительная копилка", "Spendenbox", "Благодійна скарбничка", "Tirelire caritative", "Skarbonka dobroczynna"),
  other: L("Other", "Другое", "Sonstiges", "Інше", "Autre", "Inne"),
};

export const activitySectionName = (lang: Lang | string, section: ActivitySection): string =>
  SECTIONS[section][lang as Lang] ?? SECTIONS[section].en;
