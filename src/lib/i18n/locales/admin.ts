import type { Lang } from "../types";

// ---------------------------------------------------------------------------
// Admin Panel translation dictionary. Flat keys shared across the six
// supported UI languages. Only user-visible strings live here — internal
// configuration keys (format IDs, role IDs) stay untranslated.
// ---------------------------------------------------------------------------

type Row = Record<Lang, string>;
const K: Record<string, Row> = {
  // Reward recommendations and manual rewards
  admin_rewards_view_all: { en: "All customers", ru: "Все клиенты", de: "Alle Kunden", uk: "Усі клієнти", fr: "Tous les clients", pl: "Wszyscy klienci" },
  admin_rewards_view_ranking: { en: "Most active", ru: "Самые активные", de: "Aktivste Kunden", uk: "Найактивніші", fr: "Les plus actifs", pl: "Najaktywniejsi" },
  admin_rewards_search_any: { en: "Search by name, email or User ID", ru: "Поиск по имени, email или ID пользователя", de: "Nach Name, E-Mail oder Benutzer-ID suchen", uk: "Пошук за ім’ям, email або ID користувача", fr: "Rechercher par nom, e-mail ou ID utilisateur", pl: "Szukaj po imieniu, e-mailu lub ID użytkownika" },
  admin_rewards_customer: { en: "Customer", ru: "Клиент", de: "Kunde", uk: "Клієнт", fr: "Client", pl: "Klient" },
  admin_rewards_status: { en: "Account status", ru: "Статус аккаунта", de: "Kontostatus", uk: "Статус акаунта", fr: "Statut du compte", pl: "Status konta" },
  admin_rewards_status_active: { en: "Active", ru: "Активен", de: "Aktiv", uk: "Активний", fr: "Actif", pl: "Aktywne" },
  admin_rewards_status_suspended: { en: "Blocked", ru: "Заблокирован", de: "Gesperrt", uk: "Заблокований", fr: "Bloqué", pl: "Zablokowane" },
  admin_rewards_status_deleted: { en: "Deleted", ru: "Удалён", de: "Gelöscht", uk: "Видалений", fr: "Supprimé", pl: "Usunięte" },
  admin_rewards_award_blocked: { en: "Credits can be awarded only to active accounts.", ru: "Кредиты можно начислить только активным аккаунтам.", de: "Credits können nur an aktive Konten vergeben werden.", uk: "Кредити можна нарахувати лише активним акаунтам.", fr: "Les crédits ne peuvent être attribués qu’aux comptes actifs.", pl: "Kredyty można przyznać tylko aktywnym kontom." },
  admin_rewards_all_note: { en: "Every registered customer account is listed, newest first, including customers with no orders or recorded activity. Staff accounts are not listed. Account status shows whether the account is active or blocked — not whether the customer is online.", ru: "Показаны все зарегистрированные клиентские аккаунты, сначала новые, включая клиентов без заказов и записанной активности. Аккаунты сотрудников не показываются. Статус аккаунта показывает, активен он или заблокирован, а не то, находится ли клиент на сайте.", de: "Alle registrierten Kundenkonten werden angezeigt, die neuesten zuerst, auch Kunden ohne Bestellungen oder erfasste Aktivität. Mitarbeiterkonten werden nicht angezeigt. Der Kontostatus zeigt, ob das Konto aktiv oder gesperrt ist – nicht, ob der Kunde online ist.", uk: "Показано всі зареєстровані клієнтські акаунти, спочатку нові, зокрема клієнтів без замовлень і записаної активності. Акаунти співробітників не показуються. Статус акаунта показує, активний він чи заблокований, а не те, чи клієнт зараз на сайті.", fr: "Tous les comptes clients enregistrés sont affichés, les plus récents d’abord, y compris les clients sans commande ni activité enregistrée. Les comptes du personnel ne sont pas affichés. Le statut indique si le compte est actif ou bloqué, pas si le client est en ligne.", pl: "Wyświetlane są wszystkie zarejestrowane konta klientów, od najnowszych, także klienci bez zamówień i zapisanej aktywności. Konta pracowników nie są wyświetlane. Status konta pokazuje, czy konto jest aktywne lub zablokowane, a nie czy klient jest online." },
  admin_rewards_ranking_note: { en: "The 100 most active customers by recorded active days, then completed orders, then latest recorded activity. Recorded activity means orders, saved drafts and credit operations — visits to the website are not recorded. A session that was only closed or abandoned is not a completed order. Staff accounts are not listed.", ru: "100 самых активных клиентов: по записанным активным дням, затем по завершённым заказам, затем по последней записанной активности. Записанная активность — это заказы, сохранённые черновики и операции с кредитами; посещения сайта не записываются. Просто закрытая или брошенная сессия не считается завершённым заказом. Аккаунты сотрудников не показываются.", de: "Die 100 aktivsten Kunden nach erfassten aktiven Tagen, dann abgeschlossenen Bestellungen, dann letzter erfasster Aktivität. Erfasste Aktivität bedeutet Bestellungen, gespeicherte Entwürfe und Credit-Vorgänge – Website-Besuche werden nicht erfasst. Eine nur geschlossene oder abgebrochene Sitzung ist keine abgeschlossene Bestellung. Mitarbeiterkonten werden nicht angezeigt.", uk: "100 найактивніших клієнтів: за записаними активними днями, далі за завершеними замовленнями, далі за останньою записаною активністю. Записана активність — це замовлення, збережені чернетки та операції з кредитами; відвідування сайту не записуються. Просто закрита або покинута сесія не вважається завершеним замовленням. Акаунти співробітників не показуються.", fr: "Les 100 clients les plus actifs selon les jours actifs enregistrés, puis les commandes terminées, puis la dernière activité enregistrée. L’activité enregistrée correspond aux commandes, brouillons sauvegardés et opérations de crédits ; les visites du site ne sont pas enregistrées. Une session simplement fermée ou abandonnée n’est pas une commande terminée. Les comptes du personnel ne sont pas affichés.", pl: "100 najaktywniejszych klientów według zapisanych aktywnych dni, następnie ukończonych zamówień, następnie ostatniej zapisanej aktywności. Zapisana aktywność to zamówienia, zapisane szkice i operacje na kredytach — wizyty na stronie nie są zapisywane. Sesja tylko zamknięta lub porzucona nie jest ukończonym zamówieniem. Konta pracowników nie są wyświetlane." },
  admin_rewards_total: { en: "Customers found", ru: "Найдено клиентов", de: "Gefundene Kunden", uk: "Знайдено клієнтів", fr: "Clients trouvés", pl: "Znalezieni klienci" },
  admin_rewards_none: { en: "No matching customers.", ru: "Подходящих клиентов нет.", de: "Keine passenden Kunden.", uk: "Відповідних клієнтів немає.", fr: "Aucun client correspondant.", pl: "Brak pasujących klientów." },
  admin_rewards_page: { en: "Page", ru: "Страница", de: "Seite", uk: "Сторінка", fr: "Page", pl: "Strona" },
  admin_rewards_prev: { en: "Previous", ru: "Назад", de: "Zurück", uk: "Назад", fr: "Précédent", pl: "Poprzednia" },
  admin_rewards_next: { en: "Next", ru: "Далее", de: "Weiter", uk: "Далі", fr: "Suivant", pl: "Następna" },
  admin_rewards_title: { en: "Reward candidates", ru: "Кандидаты на поощрение", de: "Belohnungskandidaten", uk: "Кандидати на заохочення", fr: "Candidats aux récompenses", pl: "Kandydaci do nagród" },
  admin_rewards_note: { en: "Rewards are awarded only by hand by the Super Admin. Nothing is awarded automatically.", ru: "Поощрения начисляет только Супер-администратор вручную. Автоматически ничего не начисляется.", de: "Belohnungen vergibt nur der Super-Admin von Hand. Nichts wird automatisch vergeben.", uk: "Заохочення нараховує лише Супер-адміністратор вручну. Автоматично нічого не нараховується.", fr: "Les récompenses sont attribuées uniquement à la main par le Super Admin. Rien n’est attribué automatiquement.", pl: "Nagrody przyznaje wyłącznie Super Admin ręcznie. Nic nie jest przyznawane automatycznie." },
  admin_rewards_award: { en: "Award credits", ru: "Начислить кредиты", de: "Credits vergeben", uk: "Нарахувати кредити", fr: "Attribuer des crédits", pl: "Przyznaj kredyty" },
  admin_rewards_amount: { en: "Credits to award (whole number)", ru: "Сколько кредитов начислить (целое число)", de: "Zu vergebende Credits (ganze Zahl)", uk: "Скільки кредитів нарахувати (ціле число)", fr: "Crédits à attribuer (nombre entier)", pl: "Liczba kredytów do przyznania (liczba całkowita)" },
  admin_rewards_reason: { en: "Reason for the reward", ru: "Причина поощрения", de: "Grund der Belohnung", uk: "Причина заохочення", fr: "Motif de la récompense", pl: "Powód nagrody" },
  admin_rewards_continue: { en: "Continue", ru: "Продолжить", de: "Weiter", uk: "Продовжити", fr: "Continuer", pl: "Dalej" },
  admin_rewards_back: { en: "Back", ru: "Назад", de: "Zurück", uk: "Назад", fr: "Retour", pl: "Wstecz" },
  admin_rewards_confirm_title: { en: "Confirm the reward", ru: "Подтвердите поощрение", de: "Belohnung bestätigen", uk: "Підтвердьте заохочення", fr: "Confirmer la récompense", pl: "Potwierdź nagrodę" },
  admin_rewards_confirm_text: { en: "The credits will be added to this customer’s balance. Check the details before confirming.", ru: "Кредиты будут добавлены на баланс этого клиента. Проверьте данные перед подтверждением.", de: "Die Credits werden dem Guthaben dieses Kunden hinzugefügt. Bitte prüfen Sie die Angaben vor der Bestätigung.", uk: "Кредити буде додано на баланс цього клієнта. Перевірте дані перед підтвердженням.", fr: "Les crédits seront ajoutés au solde de ce client. Vérifiez les informations avant de confirmer.", pl: "Kredyty zostaną dodane do salda tego klienta. Sprawdź dane przed potwierdzeniem." },
  admin_rewards_confirm: { en: "Confirm and award", ru: "Подтвердить и начислить", de: "Bestätigen und vergeben", uk: "Підтвердити й нарахувати", fr: "Confirmer et attribuer", pl: "Potwierdź i przyznaj" },
  admin_rewards_done: { en: "Reward credited.", ru: "Поощрение начислено.", de: "Belohnung gutgeschrieben.", uk: "Заохочення нараховано.", fr: "Récompense créditée.", pl: "Nagroda została przyznana." },
  admin_rewards_repeat: { en: "This reward was already credited; nothing was added again.", ru: "Это поощрение уже было начислено; повторно ничего не добавлено.", de: "Diese Belohnung wurde bereits gutgeschrieben; es wurde nichts erneut hinzugefügt.", uk: "Це заохочення вже було нараховано; повторно нічого не додано.", fr: "Cette récompense a déjà été créditée ; rien n’a été ajouté de nouveau.", pl: "Ta nagroda została już przyznana; nic nie dodano ponownie." },
  admin_rewards_err_input: { en: "Enter a positive whole number and a reason (up to 500 characters).", ru: "Введите положительное целое число и причину (до 500 знаков).", de: "Geben Sie eine positive ganze Zahl und einen Grund ein (bis zu 500 Zeichen).", uk: "Введіть додатне ціле число та причину (до 500 знаків).", fr: "Saisissez un nombre entier positif et un motif (500 caractères maximum).", pl: "Wpisz dodatnią liczbę całkowitą i powód (do 500 znaków)." },
  admin_rewards_err_eligible: { en: "Rewards are possible only for active customer accounts, not for staff or suspended accounts.", ru: "Поощрение возможно только для активных клиентских аккаунтов, но не для сотрудников и заблокированных аккаунтов.", de: "Belohnungen sind nur für aktive Kundenkonten möglich, nicht für Mitarbeiter oder gesperrte Konten.", uk: "Заохочення можливе лише для активних клієнтських акаунтів, але не для співробітників і заблокованих акаунтів.", fr: "Les récompenses ne sont possibles que pour les comptes clients actifs, pas pour le personnel ni les comptes suspendus.", pl: "Nagrody są możliwe tylko dla aktywnych kont klientów, nie dla personelu ani zawieszonych kont." },
  admin_rewards_err_failed: { en: "The reward was not confirmed. You can try again in this window: it will not be credited twice.", ru: "Поощрение не подтверждено. Можно повторить в этом окне: дважды оно начислено не будет.", de: "Die Belohnung wurde nicht bestätigt. Sie können es in diesem Fenster erneut versuchen: Sie wird nicht doppelt gutgeschrieben.", uk: "Заохочення не підтверджено. Можна повторити в цьому вікні: двічі його не буде нараховано.", fr: "La récompense n’a pas été confirmée. Vous pouvez réessayer dans cette fenêtre : elle ne sera pas créditée deux fois.", pl: "Nagroda nie została potwierdzona. Możesz spróbować ponownie w tym oknie: nie zostanie przyznana dwa razy." },
  admin_rewards_history: { en: "Reward history", ru: "История поощрений", de: "Belohnungsverlauf", uk: "Історія заохочень", fr: "Historique des récompenses", pl: "Historia nagród" },
  admin_rewards_history_empty: { en: "No rewards recorded.", ru: "Поощрений пока нет.", de: "Keine Belohnungen erfasst.", uk: "Заохочень поки немає.", fr: "Aucune récompense enregistrée.", pl: "Brak zapisanych nagród." },
  admin_rewards_date: { en: "Date (UTC)", ru: "Дата (UTC)", de: "Datum (UTC)", uk: "Дата (UTC)", fr: "Date (UTC)", pl: "Data (UTC)" },
  admin_rewards_admin: { en: "Super Admin ID", ru: "ID Супер-администратора", de: "Super-Admin-ID", uk: "ID Супер-адміністратора", fr: "ID du Super Admin", pl: "ID Super Admina" },
  admin_rewards_operation: { en: "Operation ID", ru: "ID операции", de: "Vorgangs-ID", uk: "ID операції", fr: "ID de l’opération", pl: "ID operacji" },
  admin_rewards_credits: { en: "Credits", ru: "Кредиты", de: "Credits", uk: "Кредити", fr: "Crédits", pl: "Kredyty" },
  admin_rewards_basis: { en: "Ranked by recorded active days, completed orders, then latest activity. Days use UTC. Product events and confirmed credit activity are evidence, not a complete browsing history.", ru: "Сортировка: дни активности, завершённые заказы, последняя активность. Дни по UTC. Учитываются события продуктов и подтверждённые операции кредитов, а не полная история посещений.", de: "Sortiert nach aktiven Tagen, abgeschlossenen Bestellungen und letzter Aktivität. Tage in UTC. Produkt- und bestätigte Kreditereignisse sind keine vollständige Besuchshistorie.", uk: "Сортування: активні дні, завершені замовлення, остання активність. Дні за UTC. Події продуктів і підтверджені кредитні операції — не повна історія відвідувань.", fr: "Tri par jours actifs, commandes terminées, puis dernière activité. Jours en UTC. Les événements produits et crédits confirmés ne constituent pas un historique complet des visites.", pl: "Sortowanie: aktywne dni, ukończone zamówienia, ostatnia aktywność. Dni w UTC. Zdarzenia produktów i potwierdzone operacje kredytowe nie są pełną historią wizyt." },
  admin_rewards_user: { en: "User ID", ru: "ID пользователя", de: "Benutzer-ID", uk: "ID користувача", fr: "ID utilisateur", pl: "ID użytkownika" },
  admin_rewards_search: { en: "Search by full User ID", ru: "Поиск по полному ID пользователя", de: "Nach vollständiger Benutzer-ID suchen", uk: "Пошук за повним ID користувача", fr: "Rechercher par ID utilisateur complet", pl: "Szukaj według pełnego ID użytkownika" },
  admin_rewards_find: { en: "Search", ru: "Найти", de: "Suchen", uk: "Знайти", fr: "Rechercher", pl: "Szukaj" },
  admin_rewards_reset: { en: "Clear search", ru: "Сбросить поиск", de: "Suche löschen", uk: "Скинути пошук", fr: "Effacer la recherche", pl: "Wyczyść wyszukiwanie" },
  admin_rewards_days: { en: "Active days", ru: "Активные дни", de: "Aktive Tage", uk: "Активні дні", fr: "Jours actifs", pl: "Aktywne dni" },
  admin_rewards_last: { en: "Last recorded activity", ru: "Последняя записанная активность", de: "Letzte erfasste Aktivität", uk: "Остання записана активність", fr: "Dernière activité enregistrée", pl: "Ostatnia zapisana aktywność" },
  admin_rewards_paid: { en: "Confirmed paid credits", ru: "Подтверждённые платные кредиты", de: "Bestätigte gekaufte Credits", uk: "Підтверджені платні кредити", fr: "Crédits payés confirmés", pl: "Potwierdzone płatne kredyty" },
  admin_rewards_bonus: { en: "Purchase bonus credits", ru: "Бонусные кредиты покупки", de: "Kaufbonus-Credits", uk: "Бонусні кредити покупки", fr: "Crédits bonus d’achat", pl: "Kredyty bonusowe zakupu" },
  admin_rewards_gift: { en: "Redeemed gift credits", ru: "Активированные подарочные кредиты", de: "Eingelöste Geschenk-Credits", uk: "Активовані подарункові кредити", fr: "Crédits cadeaux utilisés", pl: "Zrealizowane kredyty podarunkowe" },
  admin_rewards_promo: { en: "Promotional credits", ru: "Промокредиты", de: "Aktions-Credits", uk: "Промокредити", fr: "Crédits promotionnels", pl: "Kredyty promocyjne" },
  admin_rewards_adjust: { en: "Manual adjustments (net)", ru: "Ручные корректировки (итог)", de: "Manuelle Korrekturen (netto)", uk: "Ручні коригування (підсумок)", fr: "Ajustements manuels (nets)", pl: "Korekty ręczne (netto)" },
  admin_rewards_spent: { en: "Recorded credits spent", ru: "Записанные потраченные кредиты", de: "Erfasste verbrauchte Credits", uk: "Записані витрачені кредити", fr: "Crédits dépensés enregistrés", pl: "Zapisane wydane kredyty" },
  admin_rewards_empty: { en: "No matching customers with recorded activity.", ru: "Нет подходящих клиентов с записанной активностью.", de: "Keine passenden Kunden mit erfasster Aktivität.", uk: "Немає відповідних клієнтів із записаною активністю.", fr: "Aucun client correspondant avec une activité enregistrée.", pl: "Brak pasujących klientów z zapisaną aktywnością." },
  admin_rewards_denied: { en: "Only the Super Admin can access reward candidates.", ru: "Кандидаты на поощрение доступны только Супер-администратору.", de: "Nur der Super-Admin kann Belohnungskandidaten sehen.", uk: "Кандидати на заохочення доступні лише Супер-адміністратору.", fr: "Seul le Super Admin peut accéder aux candidats aux récompenses.", pl: "Tylko Super Admin ma dostęp do kandydatów do nagród." },
  admin_rewards_limit: { en: "Showing up to 100 leading candidates; search a full User ID to find another customer. Only active customer accounts are included; staff accounts are excluded.", ru: "Показаны до 100 ведущих кандидатов; другого клиента можно найти по полному ID. Только активные клиентские аккаунты, без сотрудников.", de: "Bis zu 100 führende Kandidaten; weitere Kunden per vollständiger ID suchen. Nur aktive Kundenkonten, keine Mitarbeiterkonten.", uk: "Показано до 100 провідних кандидатів; іншого клієнта можна знайти за повним ID. Лише активні клієнтські акаунти, без співробітників.", fr: "Jusqu’à 100 candidats en tête ; recherchez un autre client par son ID complet. Comptes clients actifs uniquement, hors personnel.", pl: "Do 100 czołowych kandydatów; innych klientów znajdziesz po pełnym ID. Tylko aktywne konta klientów, bez personelu." },
  admin_rewards_no_date: { en: "No recorded activity", ru: "Нет записанной активности", de: "Keine erfasste Aktivität", uk: "Немає записаної активності", fr: "Aucune activité enregistrée", pl: "Brak zapisanej aktywności" },

  admin_title: {
    en: "Project Joy Admin", ru: "Админ-панель Project Joy",
    de: "Project Joy Admin", uk: "Адмін-панель Project Joy",
    fr: "Admin Project Joy", pl: "Panel administratora Project Joy",
  },
  admin_notifications: {
    en: "Notifications", ru: "Уведомления", de: "Benachrichtigungen",
    uk: "Сповіщення", fr: "Notifications", pl: "Powiadomienia",
  },
  admin_profile: {
    en: "Administrator", ru: "Администратор", de: "Administrator",
    uk: "Адміністратор", fr: "Administrateur", pl: "Administrator",
  },
  admin_logout: { en: "Sign out", ru: "Выйти", de: "Abmelden", uk: "Вийти", fr: "Se déconnecter", pl: "Wyloguj" },
  admin_role_super_admin: { en: "Super Admin", ru: "Супер-администратор", de: "Super-Admin", uk: "Супер-адміністратор", fr: "Super Admin", pl: "Super Admin" },
  admin_role_admin: { en: "Admin", ru: "Администратор", de: "Admin", uk: "Адміністратор", fr: "Admin", pl: "Admin" },
  admin_role_editor: { en: "Editor", ru: "Редактор", de: "Redakteur", uk: "Редактор", fr: "Éditeur", pl: "Redaktor" },
  admin_role_customer: { en: "Customer", ru: "Клиент", de: "Kunde", uk: "Клієнт", fr: "Client", pl: "Klient" },
  admin_role_manager: { en: "Manager", ru: "Менеджер", de: "Manager", uk: "Менеджер", fr: "Manager", pl: "Menedżer" },
  admin_role_content_manager: { en: "Content Manager", ru: "Контент-менеджер", de: "Content-Manager", uk: "Контент-менеджер", fr: "Manager Contenu", pl: "Menedżer treści" },
  admin_role_support_manager: { en: "Support Manager", ru: "Менеджер поддержки", de: "Support-Manager", uk: "Менеджер підтримки", fr: "Manager Support", pl: "Menedżer wsparcia" },
  admin_role_finance_manager: { en: "Finance Manager", ru: "Финансовый менеджер", de: "Finanz-Manager", uk: "Фінансовий менеджер", fr: "Manager Finance", pl: "Menedżer finansów" },
  admin_enable_gate_title: { en: "Admin area", ru: "Административная зона", de: "Adminbereich", uk: "Адмінзона", fr: "Zone d'administration", pl: "Strefa administratora" },
  admin_enable_gate_body: {
    en: "Access to the Admin Panel is restricted and uses your real account permissions.",
    ru: "Доступ к админ-панели ограничен и зависит от реальных прав вашего аккаунта.",
    de: "Der Zugriff auf das Admin-Panel ist eingeschränkt und nutzt deine echten Kontorechte.",
    uk: "Доступ до адмін-панелі обмежено й залежить від реальних прав вашого акаунта.",
    fr: "L'accès au panneau d'administration est restreint et utilise les autorisations réelles de votre compte.",
    pl: "Dostęp do panelu administratora jest ograniczony i korzysta z rzeczywistych uprawnień konta.",
  },
  admin_gate_loading: { en: "Checking permissions…", ru: "Проверяем права…", de: "Berechtigungen werden geprüft…", uk: "Перевіряємо права…", fr: "Vérification des autorisations…", pl: "Sprawdzanie uprawnień…" },
  admin_gate_signed_out: { en: "Sign in with an authorized account to continue.", ru: "Войдите в аккаунт с нужными правами, чтобы продолжить.", de: "Melde dich mit einem berechtigten Konto an, um fortzufahren.", uk: "Увійдіть в акаунт із потрібними правами, щоб продовжити.", fr: "Connectez-vous avec un compte autorisé pour continuer.", pl: "Zaloguj się na konto z odpowiednimi uprawnieniami, aby kontynuować." },
  admin_gate_denied: { en: "This account does not have catalog administration permissions.", ru: "У этого аккаунта нет прав на управление каталогом.", de: "Dieses Konto hat keine Berechtigung zur Katalogverwaltung.", uk: "Цей акаунт не має прав на керування каталогом.", fr: "Ce compte ne dispose pas des autorisations d'administration du catalogue.", pl: "To konto nie ma uprawnień do zarządzania katalogiem." },
  admin_refresh_permissions: { en: "Refresh permissions", ru: "Обновить права", de: "Berechtigungen aktualisieren", uk: "Оновити права", fr: "Actualiser les autorisations", pl: "Odśwież uprawnienia" },
  admin_sign_in: { en: "Sign in", ru: "Войти", de: "Anmelden", uk: "Увійти", fr: "Se connecter", pl: "Zaloguj się" },
  admin_enter: { en: "Enter Admin Panel", ru: "Войти в админ-панель", de: "Admin-Panel öffnen", uk: "Відкрити адмін-панель", fr: "Ouvrir le panneau", pl: "Otwórz panel" },
  admin_return_home: { en: "Return to Project Joy", ru: "Вернуться на Project Joy", de: "Zurück zu Project Joy", uk: "Повернутися до Project Joy", fr: "Retour à Project Joy", pl: "Powrót do Project Joy" },

  // Sidebar nav
  admin_nav_overview: { en: "Overview", ru: "Обзор", de: "Übersicht", uk: "Огляд", fr: "Aperçu", pl: "Przegląd" },
  admin_nav_users: { en: "Customers", ru: "Клиенты", de: "Kunden", uk: "Клієнти", fr: "Clients", pl: "Klienci" },
  admin_nav_catalog: { en: "Catalog", ru: "Каталог", de: "Katalog", uk: "Каталог", fr: "Catalogue", pl: "Katalog" },
  admin_nav_dev_credits: { en: "Bonus Credits", ru: "Бонусные кредиты", de: "Bonus-Credits", uk: "Бонусні кредити", fr: "Crédits bonus", pl: "Kredyty bonusowe" },
  admin_nav_your_credits: { en: "Your Credits", ru: "Ваши кредиты", de: "Deine Credits", uk: "Ваші кредити", fr: "Vos crédits", pl: "Twoje kredyty" },
  admin_nav_voice_settings: { en: "Voice Settings", ru: "Настройки голоса", de: "Spracheinstellungen", uk: "Налаштування голосу", fr: "Paramètres de voix", pl: "Ustawienia głosu" },
  admin_nav_promotions: { en: "Promotions", ru: "Акции", de: "Aktionen", uk: "Акції", fr: "Promotions", pl: "Promocje" },
  admin_nav_notifications: { en: "Notifications", ru: "Уведомления", de: "Benachrichtigungen", uk: "Сповіщення", fr: "Notifications", pl: "Powiadomienia" },
  admin_nav_platform: { en: "Platform Settings", ru: "Настройки платформы", de: "Plattformeinstellungen", uk: "Налаштування платформи", fr: "Paramètres plateforme", pl: "Ustawienia platformy" },

  // Overview
  admin_overview_title: { en: "Overview", ru: "Обзор", de: "Übersicht", uk: "Огляд", fr: "Aperçu", pl: "Przegląd" },
  admin_overview_unavailable: {
    en: "Data unavailable", ru: "Данные недоступны", de: "Daten nicht verfügbar",
    uk: "Дані недоступні", fr: "Données indisponibles", pl: "Dane niedostępne",
  },
  admin_metric_active_orders: { en: "Active Orders", ru: "Активные заказы", de: "Aktive Bestellungen", uk: "Активні замовлення", fr: "Commandes actives", pl: "Aktywne zamówienia" },
  admin_metric_completed_orders: { en: "Completed Orders", ru: "Завершённые заказы", de: "Abgeschlossene Bestellungen", uk: "Виконані замовлення", fr: "Commandes terminées", pl: "Ukończone zamówienia" },
  admin_completed_missing_accounts: {
    en: "Includes historical completed orders belonging to accounts no longer registered:",
    ru: "Включает исторические завершённые заказы аккаунтов, которых больше нет среди зарегистрированных:",
    de: "Enthält historische abgeschlossene Bestellungen von nicht mehr registrierten Konten:",
    uk: "Включає історичні виконані замовлення облікових записів, яких більше немає серед зареєстрованих:",
    fr: "Inclut les commandes historiques terminées de comptes qui ne sont plus inscrits :",
    pl: "Obejmuje historyczne ukończone zamówienia kont, które nie są już zarejestrowane:",
  },
  admin_metric_users: { en: "Registered Users", ru: "Зарегистрированные пользователи", de: "Registrierte Benutzer", uk: "Зареєстровані користувачі", fr: "Utilisateurs inscrits", pl: "Zarejestrowani użytkownicy" },
  admin_metric_credits_sold: { en: "Credits Sold", ru: "Продано кредитов", de: "Verkaufte Credits", uk: "Продано кредитів", fr: "Crédits vendus", pl: "Sprzedane kredyty" },
  admin_metric_revenue: { en: "Revenue", ru: "Выручка", de: "Umsatz", uk: "Виручка", fr: "Revenu", pl: "Przychód" },
  admin_metric_costs: { en: "Platform Costs", ru: "Затраты платформы", de: "Plattformkosten", uk: "Витрати платформи", fr: "Coûts de la plateforme", pl: "Koszty platformy" },
  admin_placeholder_module_title: { en: "Module coming soon", ru: "Модуль скоро появится", de: "Modul demnächst", uk: "Модуль незабаром", fr: "Module bientôt disponible", pl: "Moduł wkrótce" },
  admin_placeholder_module_body: {
    en: "This administration module is scheduled for a future release. Only the Economy Center is fully available in this build.",
    ru: "Этот модуль администрирования появится в следующих релизах. В этой версии полностью доступен только Центр экономики.",
    de: "Dieses Modul kommt in einem späteren Release. In dieser Version ist nur das Economy Center vollständig verfügbar.",
    uk: "Цей модуль буде додано в наступних версіях. У цій збірці повністю доступний лише Центр економіки.",
    fr: "Ce module sera disponible dans une prochaine version. Seul le Centre Économie est complet ici.",
    pl: "Ten moduł pojawi się w kolejnym wydaniu. W tej wersji dostępne jest tylko Centrum Ekonomii.",
  },


  // Buttons + status
  admin_save: { en: "Save Changes", ru: "Сохранить изменения", de: "Änderungen speichern", uk: "Зберегти зміни", fr: "Enregistrer", pl: "Zapisz zmiany" },
  admin_discard: { en: "Discard Changes", ru: "Отменить изменения", de: "Änderungen verwerfen", uk: "Скасувати зміни", fr: "Annuler les modifications", pl: "Odrzuć zmiany" },
  admin_saved: { en: "All changes saved", ru: "Все изменения сохранены", de: "Alle Änderungen gespeichert", uk: "Усі зміни збережено", fr: "Toutes les modifications enregistrées", pl: "Wszystkie zmiany zapisane" },
  admin_confirm: { en: "Confirm", ru: "Подтвердить", de: "Bestätigen", uk: "Підтвердити", fr: "Confirmer", pl: "Potwierdź" },
  admin_cancel: { en: "Cancel", ru: "Отмена", de: "Abbrechen", uk: "Скасувати", fr: "Annuler", pl: "Anuluj" },










};

function buildLang(l: Lang): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, row] of Object.entries(K)) out[k] = row[l];
  return out;
}

export const ADMIN_I18N: Record<Lang, Record<string, string>> = {
  en: buildLang("en"),
  ru: buildLang("ru"),
  de: buildLang("de"),
  uk: buildLang("uk"),
  fr: buildLang("fr"),
  pl: buildLang("pl"),
};
