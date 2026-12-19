// Texts of the "Provider Finance Management" admin section, six languages.
// The page texts are in i18n-pages.ts; this file holds the navigation and the shared words.
import type { Lang } from "@/lib/i18n/types";
import { L, type Texts } from "./i18n-base";
import { PF_BALANCES } from "./i18n-balances";
import { PF_ENTRIES } from "./i18n-entries";
import { PF_LEDGER } from "./i18n-ledger";
import { PF_PAGES } from "./i18n-pages";
import { PF_WARNINGS } from "./i18n-warnings";

const PF: Texts = {
  title: L("Provider Finance Management", "Управление финансами провайдеров", "Finanzverwaltung der Anbieter", "Керування фінансами провайдерів", "Gestion financière des fournisseurs", "Zarządzanie finansami dostawców"),
  intro: L(
    "One place for the financial accounts of all providers: balances, expenses, top-ups, warnings and settings.",
    "Единое место для финансовых счетов всех провайдеров: балансы, расходы, пополнения, предупреждения и настройки.",
    "Ein Ort für die Finanzkonten aller Anbieter: Guthaben, Ausgaben, Aufladungen, Warnungen und Einstellungen.",
    "Єдине місце для фінансових рахунків усіх провайдерів: баланси, витрати, поповнення, попередження та налаштування.",
    "Un seul endroit pour les comptes financiers de tous les fournisseurs : soldes, dépenses, recharges, alertes et paramètres.",
    "Jedno miejsce dla kont finansowych wszystkich dostawców: salda, wydatki, doładowania, ostrzeżenia i ustawienia."),
  stage_note: L(
    "Stage 1: the provider registry and the financial settings work. Balances, expenses and top-ups are connected in Order №33.1, warnings in Order №33.2. Until then these pages show only what is recorded and never example figures.",
    "Этап 1: работают реестр провайдеров и финансовые настройки. Балансы, расходы и пополнения подключаются в Заказе №33.1, предупреждения — в Заказе №33.2. До этого страницы показывают только записанные данные и никогда — примеры.",
    "Stufe 1: Anbieterverzeichnis und Finanzeinstellungen funktionieren. Guthaben, Ausgaben und Aufladungen werden mit Auftrag Nr. 33.1 verbunden, Warnungen mit Auftrag Nr. 33.2. Bis dahin zeigen diese Seiten nur Aufgezeichnetes und nie Beispielzahlen.",
    "Етап 1: працюють реєстр провайдерів і фінансові налаштування. Баланси, витрати та поповнення підключаються в Замовленні №33.1, попередження — у Замовленні №33.2. До того сторінки показують лише записані дані й ніколи — приклади.",
    "Étape 1 : le registre des fournisseurs et les paramètres financiers fonctionnent. Les soldes, dépenses et recharges seront connectés avec la commande n° 33.1, les alertes avec la commande n° 33.2. D'ici là, ces pages n'affichent que ce qui est enregistré, jamais de chiffres d'exemple.",
    "Etap 1: działa rejestr dostawców i ustawienia finansowe. Salda, wydatki i doładowania zostaną podłączone w Zamówieniu nr 33.1, ostrzeżenia w Zamówieniu nr 33.2. Do tego czasu strony pokazują tylko zapisane dane, nigdy przykładowe liczby."),
  forbidden: L(
    "You have no access to this section. A Super Admin can grant an Admin the permission to view or manage provider finance.",
    "У вас нет доступа к этому разделу. Разрешение на просмотр или управление финансами провайдеров Администратору выдаёт Супер-администратор.",
    "Sie haben keinen Zugriff auf diesen Bereich. Der Super-Admin kann einem Admin die Berechtigung zum Ansehen oder Verwalten der Anbieterfinanzen erteilen.",
    "У вас немає доступу до цього розділу. Дозвіл на перегляд або керування фінансами провайдерів Адміністратору надає Супер-адміністратор.",
    "Vous n'avez pas accès à cette section. Le Super Admin peut accorder à un Admin l'autorisation de consulter ou de gérer les finances des fournisseurs.",
    "Nie masz dostępu do tej sekcji. Super Admin może przyznać Adminowi uprawnienie do podglądu lub zarządzania finansami dostawców."),
  read_only: L("You can view this page. Changes need the permission to manage provider finance.", "Вам доступен просмотр. Для изменений нужно разрешение на управление финансами провайдеров.", "Sie können diese Seite ansehen. Änderungen erfordern die Berechtigung zum Verwalten der Anbieterfinanzen.", "Вам доступний перегляд. Для змін потрібен дозвіл на керування фінансами провайдерів.", "Vous pouvez consulter cette page. Les modifications nécessitent l'autorisation de gérer les finances des fournisseurs.", "Możesz przeglądać tę stronę. Zmiany wymagają uprawnienia do zarządzania finansami dostawców."),
  unavailable: L("The data could not be loaded.", "Данные не удалось загрузить.", "Die Daten konnten nicht geladen werden.", "Дані не вдалося завантажити.", "Les données n'ont pas pu être chargées.", "Nie udało się wczytać danych."),
  retry: L("Try again", "Повторить", "Erneut versuchen", "Повторити", "Réessayer", "Spróbuj ponownie"),
  loading: L("Loading…", "Загрузка…", "Wird geladen…", "Завантаження…", "Chargement…", "Wczytywanie…"),
  save: L("Save", "Сохранить", "Speichern", "Зберегти", "Enregistrer", "Zapisz"),
  saved: L("Saved.", "Сохранено.", "Gespeichert.", "Збережено.", "Enregistré.", "Zapisano."),
  cancel: L("Cancel", "Отмена", "Abbrechen", "Скасувати", "Annuler", "Anuluj"),
  edit: L("Edit", "Изменить", "Bearbeiten", "Змінити", "Modifier", "Edytuj"),
  no_data: L("no data", "нет данных", "keine Daten", "немає даних", "aucune donnée", "brak danych"),
  not_set: L("not set", "не задано", "nicht festgelegt", "не задано", "non défini", "nie ustawiono"),
  never: L("never", "никогда", "nie", "ніколи", "jamais", "nigdy"),
  minutes: L("min", "мин", "Min.", "хв", "min", "min"),
  no_accounts: L(
    "No financial accounts are registered yet. Add the first one under Provider Management.",
    "Финансовые счета ещё не зарегистрированы. Добавьте первый в разделе «Управление провайдерами».",
    "Es sind noch keine Finanzkonten erfasst. Legen Sie das erste unter „Anbieterverwaltung“ an.",
    "Фінансові рахунки ще не зареєстровано. Додайте перший у розділі «Керування провайдерами».",
    "Aucun compte financier n'est encore enregistré. Ajoutez le premier dans « Gestion des fournisseurs ».",
    "Nie zarejestrowano jeszcze żadnych kont finansowych. Dodaj pierwsze w „Zarządzaniu dostawcami”."),

  nav_overview: L("Financial Overview", "Финансовый обзор", "Finanzübersicht", "Фінансовий огляд", "Aperçu financier", "Przegląd finansowy"),
  nav_overview_text: L("All accounts and what is recorded for each.", "Все счета и то, что по каждому записано.", "Alle Konten und was zu jedem aufgezeichnet ist.", "Усі рахунки й те, що по кожному записано.", "Tous les comptes et ce qui est enregistré pour chacun.", "Wszystkie konta i to, co dla każdego zapisano."),
  nav_balances: L("Provider Balances", "Балансы провайдеров", "Anbieterguthaben", "Баланси провайдерів", "Soldes des fournisseurs", "Salda dostawców"),
  nav_balances_text: L("Reported, confirmed and calculated balances, kept apart.", "Сообщённые, подтверждённые и расчётные балансы — раздельно.", "Gemeldete, bestätigte und berechnete Guthaben, getrennt.", "Повідомлені, підтверджені та розрахункові баланси — окремо.", "Soldes déclarés, confirmés et calculés, séparés.", "Salda zgłoszone, potwierdzone i wyliczone – osobno."),
  nav_expenses: L("Expenses", "Расходы", "Ausgaben", "Витрати", "Dépenses", "Wydatki"),
  nav_expenses_text: L("Provider expenses by account. Connected in Order №33.1.", "Расходы по счетам провайдеров. Подключаются в Заказе №33.1.", "Anbieterausgaben je Konto. Verbunden mit Auftrag Nr. 33.1.", "Витрати за рахунками провайдерів. Підключаються в Замовленні №33.1.", "Dépenses par compte. Connectées avec la commande n° 33.1.", "Wydatki według kont. Podłączane w Zamówieniu nr 33.1."),
  nav_topups: L("Top-up History", "История пополнений", "Aufladeverlauf", "Історія поповнень", "Historique des recharges", "Historia doładowań"),
  nav_topups_text: L("Recorded top-ups. Connected in Order №33.1.", "Записанные пополнения. Подключаются в Заказе №33.1.", "Aufgezeichnete Aufladungen. Verbunden mit Auftrag Nr. 33.1.", "Записані поповнення. Підключаються в Замовленні №33.1.", "Recharges enregistrées. Connectées avec la commande n° 33.1.", "Zapisane doładowania. Podłączane w Zamówieniu nr 33.1."),
  nav_warnings: L("Financial Warnings", "Финансовые предупреждения", "Finanzwarnungen", "Фінансові попередження", "Alertes financières", "Ostrzeżenia finansowe"),
  nav_warnings_text: L("Saved thresholds per account. Connected in Order №33.2.", "Сохранённые пороги по счетам. Подключаются в Заказе №33.2.", "Gespeicherte Schwellen je Konto. Verbunden mit Auftrag Nr. 33.2.", "Збережені пороги за рахунками. Підключаються в Замовленні №33.2.", "Seuils enregistrés par compte. Connectées avec la commande n° 33.2.", "Zapisane progi dla kont. Podłączane w Zamówieniu nr 33.2."),
  nav_settings: L("Financial Settings", "Финансовые настройки", "Finanzeinstellungen", "Фінансові налаштування", "Paramètres financiers", "Ustawienia finansowe"),
  nav_settings_text: L("Reference amounts, thresholds, refresh interval, monitoring.", "Опорные суммы, пороги, интервал обновления, наблюдение.", "Referenzbeträge, Schwellen, Aktualisierungsintervall, Überwachung.", "Опорні суми, пороги, інтервал оновлення, спостереження.", "Montants de référence, seuils, intervalle d'actualisation, surveillance.", "Kwoty referencyjne, progi, częstotliwość odświeżania, monitorowanie."),
  nav_providers: L("Provider Management", "Управление провайдерами", "Anbieterverwaltung", "Керування провайдерами", "Gestion des fournisseurs", "Zarządzanie dostawcami"),
  nav_providers_text: L("The registry of providers, services and their accounts.", "Реестр провайдеров, сервисов и их счетов.", "Das Verzeichnis der Anbieter, Dienste und ihrer Konten.", "Реєстр провайдерів, сервісів і їхніх рахунків.", "Le registre des fournisseurs, services et comptes.", "Rejestr dostawców, usług i ich kont."),

  perm_title: L("Individual permissions", "Индивидуальные разрешения", "Individuelle Berechtigungen", "Індивідуальні дозволи", "Autorisations individuelles", "Uprawnienia indywidualne"),
  perm_text: L(
    "The Super Admin has full access. An Admin sees or manages this section only with a permission granted here. Managing includes viewing. Editors cannot receive these permissions.",
    "У Супер-администратора полный доступ. Администратор видит раздел или управляет им только с разрешением, выданным здесь. Управление включает просмотр. Редакторам эти разрешения не выдаются.",
    "Der Super-Admin hat vollen Zugriff. Ein Admin sieht oder verwaltet diesen Bereich nur mit einer hier erteilten Berechtigung. Verwalten schließt Ansehen ein. Redakteure können diese Berechtigungen nicht erhalten.",
    "Супер-адміністратор має повний доступ. Адміністратор бачить розділ або керує ним лише з дозволом, наданим тут. Керування включає перегляд. Редакторам ці дозволи не надаються.",
    "Le Super Admin a un accès complet. Un Admin ne voit ou ne gère cette section qu'avec une autorisation accordée ici. Gérer inclut consulter. Les Éditeurs ne peuvent pas recevoir ces autorisations.",
    "Super Admin ma pełny dostęp. Admin widzi tę sekcję lub nią zarządza tylko z uprawnieniem przyznanym tutaj. Zarządzanie obejmuje podgląd. Redaktorzy nie mogą otrzymać tych uprawnień."),
  perm_view: L("View", "Просмотр", "Ansehen", "Перегляд", "Consulter", "Podgląd"),
  perm_manage: L("Manage", "Управление", "Verwalten", "Керування", "Gérer", "Zarządzanie"),
  perm_none: L("There are no Admins to grant a permission to.", "Нет Администраторов, которым можно выдать разрешение.", "Es gibt keine Admins, denen eine Berechtigung erteilt werden kann.", "Немає Адміністраторів, яким можна надати дозвіл.", "Aucun Admin à qui accorder une autorisation.", "Brak Adminów, którym można przyznać uprawnienie."),
  perm_failed: L("The permissions could not be read or changed. The ticks show what is stored.", "Разрешения не удалось прочитать или изменить. Отметки показывают сохранённое состояние.", "Die Berechtigungen konnten nicht gelesen oder geändert werden. Die Häkchen zeigen den gespeicherten Stand.", "Дозволи не вдалося прочитати або змінити. Позначки показують збережений стан.", "Les autorisations n'ont pas pu être lues ou modifiées. Les coches montrent ce qui est enregistré.", "Nie udało się odczytać lub zmienić uprawnień. Zaznaczenia pokazują stan zapisany."),

  method_prepaid: L("Prepaid balance", "Предоплаченный баланс", "Vorausbezahltes Guthaben", "Передплачений баланс", "Solde prépayé", "Saldo przedpłacone"),
  method_subscription: L("Subscription", "Подписка", "Abonnement", "Підписка", "Abonnement", "Subskrypcja"),
  method_usage: L("Usage-based billing", "Оплата по использованию", "Nutzungsbasierte Abrechnung", "Оплата за використанням", "Facturation à l'usage", "Rozliczenie według zużycia"),
  method_quota: L("Quota", "Квота", "Kontingent", "Квота", "Quota", "Limit"),
  source_api: L("Automatic (provider API)", "Автоматически (API провайдера)", "Automatisch (Anbieter-API)", "Автоматично (API провайдера)", "Automatique (API du fournisseur)", "Automatycznie (API dostawcy)"),
  source_manual: L("Manual records", "Ручные записи", "Manuelle Einträge", "Ручні записи", "Saisies manuelles", "Zapisy ręczne"),
  source_calculated: L("Calculated balance", "Расчётный баланс", "Berechnetes Guthaben", "Розрахунковий баланс", "Solde calculé", "Saldo wyliczone"),
  conn_api_none: L("No automatic connection exists for this account yet (Order №33.1).", "Автоматического подключения для этого счёта пока нет (Заказ №33.1).", "Für dieses Konto besteht noch keine automatische Verbindung (Auftrag Nr. 33.1).", "Автоматичного підключення для цього рахунку ще немає (Замовлення №33.1).", "Aucune connexion automatique n'existe encore pour ce compte (commande n° 33.1).", "Dla tego konta nie ma jeszcze połączenia automatycznego (Zamówienie nr 33.1)."),
  conn_manual: L("Manual records can be entered from Order №33.1.", "Ручные записи можно будет вносить с Заказа №33.1.", "Manuelle Einträge sind ab Auftrag Nr. 33.1 möglich.", "Ручні записи можна буде вносити із Замовлення №33.1.", "Les saisies manuelles seront possibles à partir de la commande n° 33.1.", "Zapisy ręczne będą możliwe od Zamówienia nr 33.1."),
  conn_calculated: L("The calculation is connected in Order №33.1.", "Расчёт подключается в Заказе №33.1.", "Die Berechnung wird mit Auftrag Nr. 33.1 verbunden.", "Розрахунок підключається в Замовленні №33.1.", "Le calcul sera connecté avec la commande n° 33.1.", "Wyliczanie zostanie podłączone w Zamówieniu nr 33.1."),

  state_reported: L("Reported by provider", "Сообщено провайдером", "Vom Anbieter gemeldet", "Повідомлено провайдером", "Déclaré par le fournisseur", "Zgłoszone przez dostawcę"),
  state_manual: L("Manually confirmed", "Подтверждено вручную", "Manuell bestätigt", "Підтверджено вручну", "Confirmé manuellement", "Potwierdzone ręcznie"),
  state_calculated: L("Calculated", "Расчётное", "Berechnet", "Розрахункове", "Calculé", "Wyliczone"),
  state_subscription: L("Subscription", "Подписка", "Abonnement", "Підписка", "Abonnement", "Subskrypcja"),
  state_quota: L("Quota", "Квота", "Kontingent", "Квота", "Quota", "Limit"),
  state_unknown: L("Unknown", "Неизвестно", "Unbekannt", "Невідомо", "Inconnu", "Nieznane"),
  state_outdated: L("Outdated", "Устарело", "Veraltet", "Застаріло", "Obsolète", "Nieaktualne"),
  kind_reported: L("Provider-reported balance", "Баланс, сообщённый провайдером", "Vom Anbieter gemeldetes Guthaben", "Баланс, повідомлений провайдером", "Solde déclaré par le fournisseur", "Saldo zgłoszone przez dostawcę"),
  kind_manual: L("Manually confirmed balance", "Баланс, подтверждённый вручную", "Manuell bestätigtes Guthaben", "Баланс, підтверджений вручну", "Solde confirmé manuellement", "Saldo potwierdzone ręcznie"),
  kind_calculated: L("Calculated balance", "Расчётный баланс", "Berechnetes Guthaben", "Розрахунковий баланс", "Solde calculé", "Saldo wyliczone"),
  kind_subscription: L("Subscription", "Подписка", "Abonnement", "Підписка", "Abonnement", "Subskrypcja"),
  kind_quota: L("Quota", "Квота", "Kontingent", "Квота", "Quota", "Limit"),
  monitoring_on: L("Monitoring on", "Наблюдение включено", "Überwachung an", "Спостереження ввімкнено", "Surveillance activée", "Monitorowanie włączone"),
  monitoring_off: L("Monitoring off", "Наблюдение выключено", "Überwachung aus", "Спостереження вимкнено", "Surveillance désactivée", "Monitorowanie wyłączone"),
};

// Later orders come last: where they repeat a key, their wording replaces the earlier wording.
const ALL: Texts = { ...PF, ...PF_PAGES, ...PF_BALANCES, ...PF_LEDGER, ...PF_ENTRIES, ...PF_WARNINGS };

/** The text of a key in a language; English, then the key itself, when it is missing. */
export const pf = (lang: Lang, key: string): string => ALL[key]?.[lang] ?? ALL[key]?.en ?? key;
