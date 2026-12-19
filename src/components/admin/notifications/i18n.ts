// Texts of the administrative Notifications page (real notification records). Six languages.
import type { Lang } from "@/lib/i18n";

type Row = Record<Lang, string>;
const D: Record<string, Row> = {
  title: { en: "Notification Center", ru: "Центр уведомлений", de: "Benachrichtigungszentrale", uk: "Центр сповіщень", fr: "Centre de notifications", pl: "Centrum powiadomień" },
  subtitle: { en: "Every notification the site has written, with its real delivery state.", ru: "Все уведомления, записанные сайтом, с их реальным состоянием доставки.", de: "Alle Benachrichtigungen, die die Website geschrieben hat, mit ihrem tatsächlichen Zustellstatus.", uk: "Усі сповіщення, записані сайтом, з їхнім реальним станом доставки.", fr: "Toutes les notifications écrites par le site, avec leur état de livraison réel.", pl: "Wszystkie powiadomienia zapisane przez serwis, z rzeczywistym stanem doręczenia." },
  real_notice: { en: "This page only reads stored notification records. Nothing can be created, sent, changed or deleted here.", ru: "Эта страница только читает сохранённые записи уведомлений. Здесь ничего нельзя создать, отправить, изменить или удалить.", de: "Diese Seite liest nur gespeicherte Benachrichtigungseinträge. Hier kann nichts erstellt, gesendet, geändert oder gelöscht werden.", uk: "Ця сторінка лише читає збережені записи сповіщень. Тут нічого не можна створити, надіслати, змінити чи видалити.", fr: "Cette page lit uniquement les notifications enregistrées. Rien ne peut être créé, envoyé, modifié ni supprimé ici.", pl: "Ta strona tylko odczytuje zapisane powiadomienia. Niczego nie można tu utworzyć, wysłać, zmienić ani usunąć." },
  btn_refresh: { en: "Refresh", ru: "Обновить", de: "Aktualisieren", uk: "Оновити", fr: "Actualiser", pl: "Odśwież" },
  search_placeholder: { en: "Search by recipient email, account ID or type, then press Enter", ru: "Поиск по email получателя, ID аккаунта или типу, затем Enter", de: "Suche nach Empfänger-E-Mail, Konto-ID oder Typ, dann Enter", uk: "Пошук за email одержувача, ID акаунта або типом, потім Enter", fr: "Rechercher par e-mail du destinataire, ID de compte ou type, puis Entrée", pl: "Szukaj po e-mailu odbiorcy, ID konta lub typie, potem Enter" },
  f_status: { en: "Status", ru: "Статус", de: "Status", uk: "Статус", fr: "Statut", pl: "Status" },
  f_type: { en: "Type", ru: "Тип", de: "Typ", uk: "Тип", fr: "Type", pl: "Typ" },
  f_channel: { en: "Channel", ru: "Канал", de: "Kanal", uk: "Канал", fr: "Canal", pl: "Kanał" },
  f_from: { en: "From", ru: "С", de: "Von", uk: "Від", fr: "De", pl: "Od" },
  f_to: { en: "To", ru: "По", de: "Bis", uk: "До", fr: "À", pl: "Do" },
  f_all: { en: "All", ru: "Все", de: "Alle", uk: "Усі", fr: "Tous", pl: "Wszystkie" },
  col_recipient: { en: "Recipient", ru: "Получатель", de: "Empfänger", uk: "Одержувач", fr: "Destinataire", pl: "Odbiorca" },
  col_type: { en: "Type", ru: "Тип", de: "Typ", uk: "Тип", fr: "Type", pl: "Typ" },
  col_channel: { en: "Channel", ru: "Канал", de: "Kanal", uk: "Канал", fr: "Canal", pl: "Kanał" },
  col_status: { en: "Status", ru: "Статус", de: "Status", uk: "Статус", fr: "Statut", pl: "Status" },
  col_created: { en: "Created", ru: "Создано", de: "Erstellt", uk: "Створено", fr: "Créée", pl: "Utworzono" },
  col_scheduled: { en: "Scheduled", ru: "Запланировано", de: "Geplant", uk: "Заплановано", fr: "Planifiée", pl: "Zaplanowano" },
  col_sent: { en: "Sent", ru: "Отправлено", de: "Gesendet", uk: "Надіслано", fr: "Envoyée", pl: "Wysłane" },
  col_read: { en: "Read", ru: "Прочитано", de: "Gelesen", uk: "Прочитано", fr: "Lue", pl: "Przeczytane" },
  col_actions: { en: "Actions", ru: "Действия", de: "Aktionen", uk: "Дії", fr: "Actions", pl: "Akcje" },
  act_view: { en: "View", ru: "Открыть", de: "Ansehen", uk: "Переглянути", fr: "Voir", pl: "Zobacz" },
  close: { en: "Close", ru: "Закрыть", de: "Schließen", uk: "Закрити", fr: "Fermer", pl: "Zamknij" },
  tab_notifications: { en: "Notifications", ru: "Уведомления", de: "Benachrichtigungen", uk: "Сповіщення", fr: "Notifications", pl: "Powiadomienia" },
  tab_stats: { en: "Statistics", ru: "Статистика", de: "Statistik", uk: "Статистика", fr: "Statistiques", pl: "Statystyki" },
  empty: { en: "No notifications match the current filters.", ru: "Нет уведомлений, подходящих под фильтры.", de: "Keine Benachrichtigungen entsprechen den Filtern.", uk: "Немає сповіщень, що відповідають фільтрам.", fr: "Aucune notification ne correspond aux filtres.", pl: "Żadne powiadomienie nie pasuje do filtrów." },
  loading: { en: "Loading…", ru: "Загрузка…", de: "Wird geladen…", uk: "Завантаження…", fr: "Chargement…", pl: "Ładowanie…" },
  load_failed: { en: "The notification records could not be loaded. Try Refresh.", ru: "Не удалось загрузить записи уведомлений. Нажмите «Обновить».", de: "Die Benachrichtigungseinträge konnten nicht geladen werden. Bitte aktualisieren.", uk: "Не вдалося завантажити записи сповіщень. Натисніть «Оновити».", fr: "Impossible de charger les notifications. Essayez Actualiser.", pl: "Nie udało się wczytać powiadomień. Spróbuj Odśwież." },
  forbidden: { en: "You do not have access to this page.", ru: "У вас нет доступа к этой странице.", de: "Sie haben keinen Zugriff auf diese Seite.", uk: "У вас немає доступу до цієї сторінки.", fr: "Vous n'avez pas accès à cette page.", pl: "Nie masz dostępu do tej strony." },
  st_pending: { en: "Pending", ru: "Ожидает", de: "Ausstehend", uk: "Очікує", fr: "En attente", pl: "Oczekuje" },
  st_sent: { en: "Sent", ru: "Отправлено", de: "Gesendet", uk: "Надіслано", fr: "Envoyée", pl: "Wysłane" },
  st_delivered: { en: "Delivered", ru: "Доставлено", de: "Zugestellt", uk: "Доставлено", fr: "Livrée", pl: "Dostarczone" },
  st_failed: { en: "Failed", ru: "Ошибка", de: "Fehlgeschlagen", uk: "Помилка", fr: "Échouée", pl: "Nieudane" },
  st_cancelled: { en: "Cancelled", ru: "Отменено", de: "Storniert", uk: "Скасовано", fr: "Annulée", pl: "Anulowane" },
  ch_email: { en: "Email", ru: "Email", de: "E-Mail", uk: "Email", fr: "E-mail", pl: "E-mail" },
  ch_sms: { en: "SMS", ru: "SMS", de: "SMS", uk: "SMS", fr: "SMS", pl: "SMS" },
  ch_push: { en: "Push", ru: "Push", de: "Push", uk: "Push", fr: "Push", pl: "Push" },
  ch_in_app: { en: "In the site", ru: "На сайте", de: "Auf der Website", uk: "На сайті", fr: "Sur le site", pl: "W serwisie" },
  fld_id: { en: "Notification ID", ru: "ID уведомления", de: "Benachrichtigungs-ID", uk: "ID сповіщення", fr: "ID de la notification", pl: "ID powiadomienia" },
  fld_user: { en: "Account ID", ru: "ID аккаунта", de: "Konto-ID", uk: "ID акаунта", fr: "ID du compte", pl: "ID konta" },
  fld_attempts: { en: "Recorded delivery attempts", ru: "Записанные попытки доставки", de: "Aufgezeichnete Zustellversuche", uk: "Записані спроби доставки", fr: "Tentatives de livraison enregistrées", pl: "Zapisane próby doręczenia" },
  fld_last_error: { en: "Last recorded error", ru: "Последняя записанная ошибка", de: "Letzter aufgezeichneter Fehler", uk: "Остання записана помилка", fr: "Dernière erreur enregistrée", pl: "Ostatni zapisany błąd" },
  fld_payload: { en: "Stored details", ru: "Сохранённые сведения", de: "Gespeicherte Angaben", uk: "Збережені відомості", fr: "Détails enregistrés", pl: "Zapisane szczegóły" },
  payload_hidden: { en: "These details contain financial data and are shown to Admins and the Super Admin only.", ru: "Эти сведения содержат финансовые данные и показываются только Администраторам и Супер-администратору.", de: "Diese Angaben enthalten Finanzdaten und werden nur Admins und dem Super-Admin angezeigt.", uk: "Ці відомості містять фінансові дані й показуються лише Адміністраторам і Супер-адміністратору.", fr: "Ces détails contiennent des données financières et ne sont affichés qu'aux Admins et au Super Admin.", pl: "Te szczegóły zawierają dane finansowe i są widoczne tylko dla Adminów i Super Admina." },
  none: { en: "none", ru: "нет", de: "keine", uk: "немає", fr: "aucun", pl: "brak" },
  unknown_recipient: { en: "account no longer exists", ru: "аккаунт больше не существует", de: "Konto existiert nicht mehr", uk: "акаунт більше не існує", fr: "le compte n'existe plus", pl: "konto już nie istnieje" },
  stat_total: { en: "Notifications in the period", ru: "Уведомлений за период", de: "Benachrichtigungen im Zeitraum", uk: "Сповіщень за період", fr: "Notifications sur la période", pl: "Powiadomienia w okresie" },
  stat_read: { en: "Read", ru: "Прочитано", de: "Gelesen", uk: "Прочитано", fr: "Lues", pl: "Przeczytane" },
  stat_unread: { en: "Unread in the site", ru: "Не прочитано на сайте", de: "Ungelesen auf der Website", uk: "Не прочитано на сайті", fr: "Non lues sur le site", pl: "Nieprzeczytane w serwisie" },
  stat_by_status: { en: "By status", ru: "По статусу", de: "Nach Status", uk: "За статусом", fr: "Par statut", pl: "Według statusu" },
  stat_by_channel: { en: "By channel", ru: "По каналу", de: "Nach Kanal", uk: "За каналом", fr: "Par canal", pl: "Według kanału" },
  stat_by_type: { en: "By type", ru: "По типу", de: "Nach Typ", uk: "За типом", fr: "Par type", pl: "Według typu" },
  page_prev: { en: "Previous", ru: "Назад", de: "Zurück", uk: "Назад", fr: "Précédent", pl: "Poprzednia" },
  page_next: { en: "Next", ru: "Вперёд", de: "Weiter", uk: "Далі", fr: "Suivant", pl: "Następna" },
  page_of: { en: "{from}–{to} of {total}", ru: "{from}–{to} из {total}", de: "{from}–{to} von {total}", uk: "{from}–{to} з {total}", fr: "{from}–{to} sur {total}", pl: "{from}–{to} z {total}" },
};

export function useLocalNotifs(lang: Lang) {
  return (k: string, subs?: Record<string, string | number>): string => {
    const row = D[k];
    let v = row ? row[lang] ?? row.en : k;
    if (subs) for (const [key, val] of Object.entries(subs)) v = v.replaceAll(`{${key}}`, String(val));
    return v;
  };
}

export type LocalNotifs = ReturnType<typeof useLocalNotifs>;
