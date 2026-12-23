import type { Lang } from "@/lib/i18n";

type Row = Record<Lang, string>;
// Texts of the Customers page (Order 44). Account status names reuse the existing admin_rewards_status_* texts.
const D: Record<string, Row> = {
  title: { en: "Customers", ru: "Клиенты", de: "Kunden", uk: "Клієнти", fr: "Clients", pl: "Klienci" },
  subtitle: {
    en: "All registered customer accounts, read from the sign-in records. Staff accounts are not listed.",
    ru: "Все зарегистрированные аккаунты клиентов из записей о регистрации. Аккаунты сотрудников не показываются.",
    de: "Alle registrierten Kundenkonten aus den Anmeldedaten. Mitarbeiterkonten werden nicht aufgeführt.",
    uk: "Усі зареєстровані акаунти клієнтів із записів про реєстрацію. Акаунти співробітників не показуються.",
    fr: "Tous les comptes clients enregistrés, lus dans les données d'inscription. Les comptes du personnel ne sont pas listés.",
    pl: "Wszystkie zarejestrowane konta klientów z danych rejestracji. Konta pracowników nie są wyświetlane.",
  },
  note: {
    en: "Account status is not online presence. Visits and sign-ins are not shown.",
    ru: "Статус аккаунта не означает присутствие на сайте. Посещения и входы не показываются.",
    de: "Der Kontostatus ist keine Online-Anwesenheit. Besuche und Anmeldungen werden nicht angezeigt.",
    uk: "Статус акаунта не означає присутність на сайті. Відвідування та входи не показуються.",
    fr: "Le statut du compte n'indique pas une présence en ligne. Les visites et connexions ne sont pas affichées.",
    pl: "Status konta nie oznacza obecności online. Wizyty i logowania nie są wyświetlane.",
  },
  denied: {
    en: "The customer list is available to Admin and Super Admin only.",
    ru: "Список клиентов доступен только Администратору и Супер-администратору.",
    de: "Die Kundenliste ist nur für Admin und Super-Admin verfügbar.",
    uk: "Список клієнтів доступний лише Адміністратору та Супер-адміністратору.",
    fr: "La liste des clients est réservée à l'Admin et au Super Admin.",
    pl: "Lista klientów jest dostępna tylko dla Admina i Super Admina.",
  },
  refresh: { en: "Refresh", ru: "Обновить", de: "Aktualisieren", uk: "Оновити", fr: "Actualiser", pl: "Odśwież" },
  loading: { en: "Loading…", ru: "Загрузка…", de: "Wird geladen…", uk: "Завантаження…", fr: "Chargement…", pl: "Ładowanie…" },
  search: { en: "Name, email or User ID", ru: "Имя, email или ID пользователя", de: "Name, E-Mail oder Benutzer-ID", uk: "Ім'я, email або ID користувача", fr: "Nom, e-mail ou ID utilisateur", pl: "Imię, e-mail lub ID użytkownika" },
  find: { en: "Find", ru: "Найти", de: "Suchen", uk: "Знайти", fr: "Rechercher", pl: "Szukaj" },
  reset: { en: "Reset", ru: "Сбросить", de: "Zurücksetzen", uk: "Скинути", fr: "Réinitialiser", pl: "Wyczyść" },
  status_filter: { en: "Account status", ru: "Статус аккаунта", de: "Kontostatus", uk: "Статус акаунта", fr: "Statut du compte", pl: "Status konta" },
  st_all: { en: "All statuses", ru: "Все статусы", de: "Alle Status", uk: "Усі статуси", fr: "Tous les statuts", pl: "Wszystkie statusy" },
  st_none: { en: "Status not recorded", ru: "Статус не записан", de: "Status nicht erfasst", uk: "Статус не записано", fr: "Statut non enregistré", pl: "Status niezapisany" },
  found: { en: "Customers found", ru: "Найдено клиентов", de: "Gefundene Kunden", uk: "Знайдено клієнтів", fr: "Clients trouvés", pl: "Znalezieni klienci" },
  col_customer: { en: "Customer", ru: "Клиент", de: "Kunde", uk: "Клієнт", fr: "Client", pl: "Klient" },
  col_registered: { en: "Registered", ru: "Регистрация", de: "Registriert", uk: "Реєстрація", fr: "Inscription", pl: "Rejestracja" },
  col_status: { en: "Account status", ru: "Статус аккаунта", de: "Kontostatus", uk: "Статус акаунта", fr: "Statut du compte", pl: "Status konta" },
  col_credits: { en: "Credit balance", ru: "Баланс кредитов", de: "Credit-Guthaben", uk: "Баланс кредитів", fr: "Solde de crédits", pl: "Saldo kredytów" },
  col_orders: { en: "Completed orders", ru: "Завершённые заказы", de: "Abgeschlossene Bestellungen", uk: "Завершені замовлення", fr: "Commandes terminées", pl: "Ukończone zamówienia" },
  details: { en: "Details", ru: "Подробнее", de: "Details", uk: "Докладніше", fr: "Détails", pl: "Szczegóły" },
  not_provided: { en: "Not provided", ru: "Не указано", de: "Nicht angegeben", uk: "Не вказано", fr: "Non renseigné", pl: "Nie podano" },
  unavailable: { en: "Unavailable", ru: "Недоступно", de: "Nicht verfügbar", uk: "Недоступно", fr: "Indisponible", pl: "Niedostępne" },
  sign_in_blocked: { en: "Sign-in blocked", ru: "Вход заблокирован", de: "Anmeldung gesperrt", uk: "Вхід заблоковано", fr: "Connexion bloquée", pl: "Logowanie zablokowane" },
  empty: { en: "No customers match.", ru: "Клиенты не найдены.", de: "Keine passenden Kunden.", uk: "Клієнтів не знайдено.", fr: "Aucun client ne correspond.", pl: "Brak pasujących klientów." },
  page_of: { en: "Page {n} of {m}", ru: "Страница {n} из {m}", de: "Seite {n} von {m}", uk: "Сторінка {n} з {m}", fr: "Page {n} sur {m}", pl: "Strona {n} z {m}" },
  prev: { en: "Previous", ru: "Назад", de: "Zurück", uk: "Назад", fr: "Précédent", pl: "Wstecz" },
  next: { en: "Next", ru: "Вперёд", de: "Weiter", uk: "Далі", fr: "Suivant", pl: "Dalej" },

  d_title: { en: "Customer details", ru: "Сведения о клиенте", de: "Kundendetails", uk: "Відомості про клієнта", fr: "Détails du client", pl: "Szczegóły klienta" },
  d_readonly: { en: "Read-only view of the recorded data.", ru: "Только просмотр записанных данных.", de: "Nur-Lese-Ansicht der erfassten Daten.", uk: "Лише перегляд записаних даних.", fr: "Consultation seule des données enregistrées.", pl: "Tylko podgląd zapisanych danych." },
  d_missing: { en: "This customer account was not found.", ru: "Аккаунт клиента не найден.", de: "Dieses Kundenkonto wurde nicht gefunden.", uk: "Акаунт клієнта не знайдено.", fr: "Ce compte client est introuvable.", pl: "Nie znaleziono konta klienta." },
  d_profile: { en: "Profile and account", ru: "Профиль и аккаунт", de: "Profil und Konto", uk: "Профіль і акаунт", fr: "Profil et compte", pl: "Profil i konto" },
  d_name: { en: "Name", ru: "Имя", de: "Name", uk: "Ім'я", fr: "Nom", pl: "Imię" },
  d_email: { en: "Email", ru: "Email", de: "E-Mail", uk: "Email", fr: "E-mail", pl: "E-mail" },
  d_email_confirmed: { en: "Email confirmed", ru: "Email подтверждён", de: "E-Mail bestätigt", uk: "Email підтверджено", fr: "E-mail confirmé", pl: "E-mail potwierdzony" },
  yes: { en: "Yes", ru: "Да", de: "Ja", uk: "Так", fr: "Oui", pl: "Tak" },
  no: { en: "No", ru: "Нет", de: "Nein", uk: "Ні", fr: "Non", pl: "Nie" },
  d_id: { en: "User ID", ru: "ID пользователя", de: "Benutzer-ID", uk: "ID користувача", fr: "ID utilisateur", pl: "ID użytkownika" },
  d_language: { en: "Interface language", ru: "Язык интерфейса", de: "Sprache der Oberfläche", uk: "Мова інтерфейсу", fr: "Langue de l'interface", pl: "Język interfejsu" },
  d_profile_record: { en: "My Profile record", ru: "Запись «Мой профиль»", de: "Eintrag „Mein Profil“", uk: "Запис «Мій профіль»", fr: "Fiche « Mon profil »", pl: "Wpis „Mój profil”" },
  d_exists: { en: "Created", ru: "Создана", de: "Vorhanden", uk: "Створено", fr: "Créée", pl: "Utworzony" },
  d_absent: { en: "Not created", ru: "Не создана", de: "Nicht vorhanden", uk: "Не створено", fr: "Non créée", pl: "Nie utworzono" },
  d_credits: { en: "Credit balance", ru: "Баланс кредитов", de: "Credit-Guthaben", uk: "Баланс кредитів", fr: "Solde de crédits", pl: "Saldo kredytów" },
  d_bonus: { en: "Bonus Credits", ru: "Бонусные кредиты", de: "Bonus-Credits", uk: "Бонусні кредити", fr: "Crédits bonus", pl: "Kredyty bonusowe" },
  d_purchased: { en: "Your Credits (purchased)", ru: "Ваши кредиты (купленные)", de: "Deine Credits (gekauft)", uk: "Ваші кредити (куплені)", fr: "Vos crédits (achetés)", pl: "Twoje kredyty (kupione)" },
  d_reserved: { en: "Reserved for orders in progress", ru: "Зарезервировано для заказов в работе", de: "Für laufende Bestellungen reserviert", uk: "Зарезервовано для замовлень у роботі", fr: "Réservés aux commandes en cours", pl: "Zarezerwowane na zamówienia w toku" },
  d_total: { en: "Total", ru: "Всего", de: "Gesamt", uk: "Усього", fr: "Total", pl: "Razem" },
  d_activity: { en: "Recorded activity", ru: "Записанная активность", de: "Erfasste Aktivität", uk: "Записана активність", fr: "Activité enregistrée", pl: "Zapisana aktywność" },
  d_days: { en: "Days with recorded activity", ru: "Дней с записанной активностью", de: "Tage mit erfasster Aktivität", uk: "Днів із записаною активністю", fr: "Jours avec activité enregistrée", pl: "Dni z zapisaną aktywnością" },
  d_last: { en: "Last recorded activity", ru: "Последняя записанная активность", de: "Letzte erfasste Aktivität", uk: "Остання записана активність", fr: "Dernière activité enregistrée", pl: "Ostatnia zapisana aktywność" },
  d_none: { en: "None recorded", ru: "Записей нет", de: "Keine erfasst", uk: "Записів немає", fr: "Aucune enregistrée", pl: "Brak zapisów" },
  d_activity_note: {
    en: "Recorded actions in the products only; website visits and sign-ins are not counted.",
    ru: "Только записанные действия в продуктах; посещения сайта и входы не учитываются.",
    de: "Nur erfasste Aktionen in den Produkten; Website-Besuche und Anmeldungen zählen nicht.",
    uk: "Лише записані дії в продуктах; відвідування сайту та входи не враховуються.",
    fr: "Uniquement les actions enregistrées dans les produits ; les visites du site et les connexions ne sont pas comptées.",
    pl: "Tylko zapisane działania w produktach; wizyty na stronie i logowania nie są liczone.",
  },
  d_orders: { en: "Orders", ru: "Заказы", de: "Bestellungen", uk: "Замовлення", fr: "Commandes", pl: "Zamówienia" },
  d_product: { en: "Product", ru: "Продукт", de: "Produkt", uk: "Продукт", fr: "Produit", pl: "Produkt" },
  d_completed: { en: "Completed orders", ru: "Завершённые заказы", de: "Abgeschlossene Bestellungen", uk: "Завершені замовлення", fr: "Commandes terminées", pl: "Ukończone zamówienia" },
  d_unfinished: { en: "Unfinished attempts", ru: "Незавершённые попытки", de: "Unvollendete Versuche", uk: "Незавершені спроби", fr: "Tentatives inachevées", pl: "Nieukończone próby" },
  d_section: { en: "Section", ru: "Раздел", de: "Bereich", uk: "Розділ", fr: "Section", pl: "Sekcja" },
  d_open: { en: "Open", ru: "Открыть", de: "Öffnen", uk: "Відкрити", fr: "Ouvrir", pl: "Otwórz" },
  d_orders_note: {
    en: "Unfinished attempts are started, abandoned or deleted records and are never counted as orders. Orders are managed in each product's own section.",
    ru: "Незавершённые попытки — начатые, брошенные или удалённые записи; заказами они не считаются. Заказами управляют в разделе каждого продукта.",
    de: "Unvollendete Versuche sind begonnene, abgebrochene oder gelöschte Einträge und zählen nie als Bestellungen. Bestellungen werden im Bereich des jeweiligen Produkts verwaltet.",
    uk: "Незавершені спроби — розпочаті, покинуті або видалені записи; замовленнями вони не вважаються. Замовленнями керують у розділі кожного продукту.",
    fr: "Les tentatives inachevées sont des éléments commencés, abandonnés ou supprimés et ne comptent jamais comme commandes. Les commandes se gèrent dans la section de chaque produit.",
    pl: "Nieukończone próby to rozpoczęte, porzucone lub usunięte wpisy i nigdy nie są liczone jako zamówienia. Zamówieniami zarządza się w sekcji danego produktu.",
  },
  p_cards: { en: "Greeting cards", ru: "Открытки", de: "Grußkarten", uk: "Листівки", fr: "Cartes de vœux", pl: "Kartki" },
  p_live: { en: "Live Cards", ru: "Живые открытки", de: "Live-Karten", uk: "Живі листівки", fr: "Cartes animées", pl: "Żywe kartki" },
  p_video: { en: "Video greetings", ru: "Видеопоздравления", de: "Videogrüße", uk: "Відеопривітання", fr: "Vœux vidéo", pl: "Wideo-życzenia" },
  p_books: { en: "Memory Books", ru: "Книги воспоминаний", de: "Erinnerungsbücher", uk: "Книги спогадів", fr: "Livres de souvenirs", pl: "Księgi wspomnień" },
  p_other: { en: "Other recorded orders", ru: "Прочие записанные заказы", de: "Sonstige erfasste Bestellungen", uk: "Інші записані замовлення", fr: "Autres commandes enregistrées", pl: "Inne zapisane zamówienia" },
  close: { en: "Close", ru: "Закрыть", de: "Schließen", uk: "Закрити", fr: "Fermer", pl: "Zamknij" },
};

export function useLocalUsers(lang: Lang) {
  return (k: string, subs?: Record<string, string | number>): string => {
    const row = D[k];
    let v = row ? row[lang] ?? row.en : k;
    if (subs) for (const [key, val] of Object.entries(subs)) v = v.replaceAll(`{${key}}`, String(val));
    return v;
  };
}

export type LocalUsers = ReturnType<typeof useLocalUsers>;
