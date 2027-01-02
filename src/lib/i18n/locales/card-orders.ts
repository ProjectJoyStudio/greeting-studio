import type { Dict, Lang } from "../types";
const languages: Lang[] = ["en","ru","uk","pl","de","fr"];
const copy = {
  "co_title": [
    "Create Card orders",
    "Заказы Create Card",
    "Замовлення Create Card",
    "Zamówienia Create Card",
    "Create-Card-Aufträge",
    "Commandes Create Card"
  ],
  "co_sub": [
    "Recorded purchases with independent greeting cards. Expand an order to manage each card separately.",
    "Записанные покупки с независимыми открытками. Раскройте заказ для управления каждой открыткой.",
    "Записані покупки з незалежними листівками. Розкрийте замовлення для керування кожною листівкою.",
    "Zapisane zakupy z niezależnymi kartkami. Rozwiń zamówienie, aby zarządzać każdą kartką.",
    "Erfasste Käufe mit unabhängigen Grußkarten. Öffnen Sie einen Auftrag, um jede Karte einzeln zu verwalten.",
    "Achats enregistrés avec des cartes indépendantes. Ouvrez une commande pour gérer chaque carte."
  ],
  "co_search": [
    "User, package, purchase, card or draft ID",
    "ID пользователя, пакета, покупки, открытки или черновика",
    "ID користувача, пакета, покупки, листівки або чернетки",
    "ID użytkownika, pakietu, zakupu, kartki lub szkicu",
    "Nutzer-, Paket-, Kauf-, Karten- oder Entwurfs-ID",
    "ID utilisateur, forfait, achat, carte ou brouillon"
  ],
  "co_find": [
    "Search",
    "Найти",
    "Знайти",
    "Szukaj",
    "Suchen",
    "Rechercher"
  ],
  "co_clear": [
    "Clear search",
    "Сбросить поиск",
    "Скинути пошук",
    "Wyczyść",
    "Suche löschen",
    "Effacer"
  ],
  "co_sort": [
    "Creation date",
    "Дата создания",
    "Дата створення",
    "Data utworzenia",
    "Erstellungsdatum",
    "Date de création"
  ],
  "co_order": [
    "Order ID",
    "ID заказа",
    "ID замовлення",
    "ID zamówienia",
    "Auftrags-ID",
    "ID commande"
  ],
  "co_user": [
    "User ID",
    "ID пользователя",
    "ID користувача",
    "ID użytkownika",
    "Nutzer-ID",
    "ID utilisateur"
  ],
  "co_created": [
    "Created",
    "Создан",
    "Створено",
    "Utworzono",
    "Erstellt",
    "Création"
  ],
  "co_purchase_date": [
    "Purchase date",
    "Дата покупки",
    "Дата покупки",
    "Data zakupu",
    "Kaufdatum",
    "Date d’achat"
  ],
  "co_status": [
    "Order status",
    "Статус заказа",
    "Стан замовлення",
    "Status zamówienia",
    "Auftragsstatus",
    "État de la commande"
  ],
  "co_paid": [
    "Credits charged",
    "Списано кредитов",
    "Списано кредитів",
    "Pobrane kredyty",
    "Berechnete Credits",
    "Crédits débités"
  ],
  "co_purchased": [
    "Purchased generations",
    "Куплено генераций",
    "Придбано генерацій",
    "Zakupione generowania",
    "Gekaufte Generierungen",
    "Générations achetées"
  ],
  "co_images": [
    "Generated cards",
    "Создано открыток",
    "Створено листівок",
    "Utworzone kartki",
    "Erstellte Karten",
    "Cartes générées"
  ],
  "co_delivered_count": [
    "Completed cards",
    "Завершено открыток",
    "Завершено листівок",
    "Ukończone kartki",
    "Abgeschlossene Karten",
    "Cartes terminées"
  ],
  "co_pending": [
    "Pending / reserved",
    "Ожидают / зарезервированы",
    "Очікують / зарезервовані",
    "Oczekujące / zarezerwowane",
    "Ausstehend / reserviert",
    "En attente / réservées"
  ],
  "co_remaining": [
    "Available generations",
    "Доступно генераций",
    "Доступно генерацій",
    "Dostępne generowania",
    "Verfügbare Generierungen",
    "Générations disponibles"
  ],
  "co_unfinished": [
    "Unfinished cards",
    "Незавершённые открытки",
    "Незавершені листівки",
    "Niedokończone kartki",
    "Unfertige Karten",
    "Cartes inachevées"
  ],
  "co_packages": [
    "Purchased orders",
    "Купленные заказы",
    "Придбані замовлення",
    "Zakupione zamówienia",
    "Gekaufte Aufträge",
    "Commandes achetées"
  ],
  "co_completed_packages": [
    "Fully completed orders",
    "Полностью завершённые заказы",
    "Повністю завершені замовлення",
    "W pełni ukończone zamówienia",
    "Vollständig abgeschlossene Aufträge",
    "Commandes entièrement terminées"
  ],
  "co_completed_at": [
    "Completion date",
    "Дата завершения",
    "Дата завершення",
    "Data ukończenia",
    "Abschlussdatum",
    "Date de fin"
  ],
  "co_deadline": [
    "Retention deadline",
    "Срок хранения",
    "Строк зберігання",
    "Termin przechowywania",
    "Aufbewahrungsfrist",
    "Fin de conservation"
  ],
  "co_open": [
    "In progress",
    "В работе",
    "У роботі",
    "W trakcie",
    "In Arbeit",
    "En cours"
  ],
  "co_completed": [
    "Completed",
    "Завершён",
    "Завершено",
    "Ukończone",
    "Abgeschlossen",
    "Terminée"
  ],
  "co_order_expired": [
    "Expired",
    "Истёк срок",
    "Строк минув",
    "Wygasłe",
    "Abgelaufen",
    "Expirée"
  ],
  "co_order_deleted": [
    "Deleted",
    "Удалён",
    "Видалено",
    "Usunięte",
    "Gelöscht",
    "Supprimée"
  ],
  "co_order_historical_closed": [
    "Historically closed",
    "Закрыт ранее",
    "Закрито раніше",
    "Historycznie zamknięte",
    "Historisch geschlossen",
    "Clôturée historiquement"
  ],
  "co_order_unknown": [
    "Status unavailable",
    "Статус неизвестен",
    "Стан невідомий",
    "Status niedostępny",
    "Status unbekannt",
    "État indisponible"
  ],
  "co_expand": [
    "Show cards",
    "Показать открытки",
    "Показати листівки",
    "Pokaż kartki",
    "Karten anzeigen",
    "Afficher les cartes"
  ],
  "co_collapse": [
    "Hide cards",
    "Скрыть открытки",
    "Сховати листівки",
    "Ukryj kartki",
    "Karten ausblenden",
    "Masquer les cartes"
  ],
  "co_loading": [
    "Loading cards…",
    "Загружаем открытки…",
    "Завантажуємо листівки…",
    "Wczytywanie kartek…",
    "Karten werden geladen…",
    "Chargement des cartes…"
  ],
  "co_empty": [
    "No orders found.",
    "Заказы не найдены.",
    "Замовлення не знайдено.",
    "Nie znaleziono zamówień.",
    "Keine Aufträge gefunden.",
    "Aucune commande trouvée."
  ],
  "co_error": [
    "The order could not be loaded. No data was changed.",
    "Не удалось загрузить заказ. Данные не изменены.",
    "Не вдалося завантажити замовлення. Дані не змінено.",
    "Nie udało się wczytać zamówienia. Dane nie zostały zmienione.",
    "Der Auftrag konnte nicht geladen werden. Keine Daten wurden geändert.",
    "Impossible de charger la commande. Aucune donnée modifiée."
  ],
  "co_retry": [
    "Retry",
    "Повторить",
    "Повторити",
    "Ponów",
    "Erneut versuchen",
    "Réessayer"
  ],
  "co_no_images": [
    "No recorded cards in this order.",
    "В заказе нет записанных открыток.",
    "У замовленні немає записаних листівок.",
    "Brak zapisanych kartek w zamówieniu.",
    "Keine erfassten Karten in diesem Auftrag.",
    "Aucune carte enregistrée dans cette commande."
  ],
  "co_variant": [
    "Card ID",
    "ID открытки",
    "ID листівки",
    "ID kartki",
    "Karten-ID",
    "ID carte"
  ],
  "co_draft_id": [
    "Draft ID",
    "ID черновика",
    "ID чернетки",
    "ID szkicu",
    "Entwurfs-ID",
    "ID brouillon"
  ],
  "co_original_id": [
    "Original card ID",
    "ID исходной открытки",
    "ID початкової листівки",
    "ID oryginalnej kartki",
    "Originalkarten-ID",
    "ID carte d’origine"
  ],
  "co_generated": [
    "Generated",
    "Создано",
    "Створено",
    "Wygenerowano",
    "Erstellt",
    "Génération"
  ],
  "co_storage": [
    "Storage",
    "Хранилище",
    "Сховище",
    "Przechowywanie",
    "Speicher",
    "Stockage"
  ],
  "co_original": [
    "Original artwork",
    "Исходное изображение",
    "Початкове зображення",
    "Oryginalny obraz",
    "Originalbild",
    "Image d’origine"
  ],
  "co_final": [
    "Delivered final",
    "Выданный итоговый файл",
    "Виданий кінцевий файл",
    "Wydany plik końcowy",
    "Ausgegebene Enddatei",
    "Fichier final remis"
  ],
  "co_recover_edit": [
    "Restore this card for editing",
    "Восстановить эту открытку для редактирования",
    "Відновити цю листівку для редагування",
    "Przywróć tę kartkę do edycji",
    "Diese Karte zur Bearbeitung wiederherstellen",
    "Restaurer cette carte pour modification"
  ],
  "co_recover_download": [
    "Restore for free re-download",
    "Восстановить для бесплатного скачивания",
    "Відновити для безкоштовного завантаження",
    "Przywróć do bezpłatnego pobrania",
    "Für kostenlosen erneuten Download wiederherstellen",
    "Restaurer pour téléchargement gratuit"
  ],
  "co_not_recoverable": [
    "Recovery unavailable",
    "Восстановление недоступно",
    "Відновлення недоступне",
    "Przywracanie niedostępne",
    "Wiederherstellung nicht verfügbar",
    "Restauration indisponible"
  ],
  "co_delete": [
    "Delete permanently",
    "Удалить навсегда",
    "Видалити назавжди",
    "Usuń trwale",
    "Endgültig löschen",
    "Supprimer définitivement"
  ],
  "co_confirm_title": [
    "Delete only this card permanently?",
    "Навсегда удалить только эту открытку?",
    "Назавжди видалити лише цю листівку?",
    "Trwale usunąć tylko tę kartkę?",
    "Nur diese Karte endgültig löschen?",
    "Supprimer définitivement cette carte uniquement ?"
  ],
  "co_confirm_body": [
    "Only this card’s owned files are removed after verification. Other cards, purchases and unused generations are preserved. Type DELETE to confirm.",
    "После проверки удаляются только файлы этой открытки. Другие открытки, покупки и неиспользованные генерации сохраняются. Введите DELETE.",
    "Після перевірки видаляються лише файли цієї листівки. Інші листівки, покупки та невикористані генерації зберігаються. Введіть DELETE.",
    "Po weryfikacji usuwane są tylko pliki tej kartki. Inne kartki, zakupy i niewykorzystane generowania pozostają. Wpisz DELETE.",
    "Nach Überprüfung werden nur Dateien dieser Karte entfernt. Andere Karten, Käufe und ungenutzte Generierungen bleiben erhalten. Geben Sie DELETE ein.",
    "Seuls les fichiers de cette carte sont supprimés après vérification. Les autres cartes, achats et générations inutilisées sont conservés. Saisissez DELETE."
  ],
  "co_active_warning": [
    "Legacy active-card selection is protected during deletion. Independent cards never change another card’s selection.",
    "Активный выбор старого заказа защищён при удалении. Независимые открытки не меняют выбор другой открытки.",
    "Активний вибір старого замовлення захищено під час видалення. Незалежні листівки не змінюють вибір іншої листівки.",
    "Aktywny wybór starego zamówienia jest chroniony. Niezależne kartki nie zmieniają wyboru innej kartki.",
    "Die aktive Auswahl alter Aufträge ist geschützt. Unabhängige Karten ändern keine andere Kartenauswahl.",
    "La sélection active des anciennes commandes est protégée. Les cartes indépendantes ne modifient aucune autre sélection."
  ],
  "co_draft_retired": [
    "Draft deleted; its existing 30-day retention applies. No file was deleted early.",
    "Черновик удалён; действует прежнее хранение 30 дней. Файлы досрочно не удалены.",
    "Чернетку видалено; діє попереднє зберігання 30 днів. Файли не видалено достроково.",
    "Szkic usunięty; obowiązuje 30 dni przechowywania. Plików nie usunięto wcześniej.",
    "Entwurf gelöscht; die bestehende 30-Tage-Frist gilt. Keine Datei vorzeitig entfernt.",
    "Brouillon supprimé ; conservation de 30 jours maintenue. Aucun fichier supprimé prématurément."
  ],
  "co_deleted": [
    "Card permanently deleted; history preserved.",
    "Открытка удалена навсегда; история сохранена.",
    "Листівку видалено назавжди; історію збережено.",
    "Kartka trwale usunięta; historia zachowana.",
    "Karte endgültig gelöscht; Verlauf erhalten.",
    "Carte supprimée définitivement ; historique conservé."
  ],
  "co_cancel": [
    "Cancel",
    "Отмена",
    "Скасувати",
    "Anuluj",
    "Abbrechen",
    "Annuler"
  ],
  "co_no_deadline": [
    "No automatic deletion deadline",
    "Нет срока автоматического удаления",
    "Немає строку автоматичного видалення",
    "Brak terminu automatycznego usunięcia",
    "Keine automatische Löschfrist",
    "Aucune date de suppression automatique"
  ],
  "co_no_completion": [
    "Not completed",
    "Не завершён",
    "Не завершено",
    "Nieukończone",
    "Nicht abgeschlossen",
    "Non terminée"
  ],
  "co_no_event": [
    "Not recorded",
    "Не записано",
    "Не записано",
    "Nie zapisano",
    "Nicht erfasst",
    "Non enregistré"
  ],
  "co_unknown": [
    "Unavailable / unknown",
    "Недоступно / неизвестно",
    "Недоступно / невідомо",
    "Niedostępne / nieznane",
    "Nicht verfügbar / unbekannt",
    "Indisponible / inconnu"
  ],
  "co_no_title": [
    "Title not recorded",
    "Название не записано",
    "Назву не записано",
    "Brak zapisanego tytułu",
    "Titel nicht erfasst",
    "Titre non enregistré"
  ],
  "co_identity_unknown": [
    "Some historical purchase dates, boundaries or values are unavailable; nothing was invented.",
    "Часть исторических дат, границ или сумм покупок неизвестна; данные не выдуманы.",
    "Частина історичних дат, меж або сум покупок невідома; дані не вигадано.",
    "Niektóre historyczne daty, granice lub kwoty zakupów są nieznane; niczego nie wymyślono.",
    "Einige historische Kaufdaten, Zuordnungen oder Werte fehlen; nichts wurde erfunden.",
    "Certaines dates, limites ou valeurs historiques manquent ; rien n’a été inventé."
  ],
  "co_open_rule": [
    "Each card has its own editing, completion and retention. Unused generations keep the order open.",
    "У каждой открытки своё редактирование, завершение и хранение. Неиспользованные генерации сохраняют заказ открытым.",
    "Кожна листівка має власне редагування, завершення та зберігання. Невикористані генерації зберігають замовлення відкритим.",
    "Każda kartka ma osobną edycję, ukończenie i przechowywanie. Niewykorzystane generowania utrzymują zamówienie otwarte.",
    "Jede Karte hat eigene Bearbeitung, Abschluss und Aufbewahrung. Ungenutzte Generierungen halten den Auftrag offen.",
    "Chaque carte a sa modification, sa fin et sa conservation. Les générations inutilisées gardent la commande ouverte."
  ],
  "co_completed_rule": [
    "Delivered cards are restored only for free re-download, without resetting retention or reopening editing.",
    "Выданные открытки восстанавливаются только для бесплатного скачивания, без сброса хранения и повторного редактирования.",
    "Видані листівки відновлюються лише для безкоштовного завантаження, без скидання зберігання й повторного редагування.",
    "Wydane kartki są przywracane tylko do bezpłatnego pobrania, bez resetowania przechowywania ani ponownej edycji.",
    "Ausgegebene Karten werden nur zum kostenlosen Download wiederhergestellt, ohne Fristneustart oder erneute Bearbeitung.",
    "Les cartes remises sont restaurées uniquement pour téléchargement gratuit, sans réinitialiser la conservation ni rouvrir la modification."
  ],
  "co_vs_unfinished": [
    "Unfinished",
    "Не завершена",
    "Не завершена",
    "Niedokończona",
    "Unfertig",
    "Inachevée"
  ],
  "co_vs_expired": [
    "Expired",
    "Истёк срок",
    "Строк минув",
    "Wygasła",
    "Abgelaufen",
    "Expirée"
  ],
  "co_vs_historical": [
    "Historical record",
    "Историческая запись",
    "Історичний запис",
    "Zapis historyczny",
    "Historischer Eintrag",
    "Enregistrement historique"
  ],
  "co_vs_draft": [
    "Draft",
    "Черновик",
    "Чернетка",
    "Szkic",
    "Entwurf",
    "Brouillon"
  ],
  "co_vs_downloaded": [
    "Downloaded",
    "Скачана",
    "Завантажена",
    "Pobrana",
    "Heruntergeladen",
    "Téléchargée"
  ],
  "co_vs_shared": [
    "Shared — receipt not confirmed",
    "Отправлена — получение не подтверждено",
    "Надіслана — отримання не підтверджено",
    "Udostępniona — odbiór niepotwierdzony",
    "Geteilt — Empfang nicht bestätigt",
    "Partagée — réception non confirmée"
  ],
  "co_vs_restored": [
    "Restored",
    "Восстановлена",
    "Відновлена",
    "Przywrócona",
    "Wiederhergestellt",
    "Restaurée"
  ],
  "co_vs_deleted": [
    "Deleted",
    "Удалена",
    "Видалена",
    "Usunięta",
    "Gelöscht",
    "Supprimée"
  ],
  "co_vs_unavailable": [
    "Unavailable — permanently deleted",
    "Недоступна — удалена навсегда",
    "Недоступна — видалена назавжди",
    "Niedostępna — trwale usunięta",
    "Nicht verfügbar — endgültig gelöscht",
    "Indisponible — supprimée définitivement"
  ],
  "co_reason_expired": [
    "The original retention deadline has passed.",
    "Первоначальный срок хранения истёк.",
    "Початковий строк зберігання минув.",
    "Pierwotny termin przechowywania minął.",
    "Die ursprüngliche Frist ist abgelaufen.",
    "La période de conservation initiale est expirée."
  ],
  "co_reason_permanently_deleted": [
    "Files were permanently deleted.",
    "Файлы удалены навсегда.",
    "Файли видалено назавжди.",
    "Pliki trwale usunięte.",
    "Dateien endgültig gelöscht.",
    "Fichiers supprimés définitivement."
  ],
  "co_reason_delivered_final_unavailable": [
    "The exact delivered final is unavailable.",
    "Точный выданный итоговый файл недоступен.",
    "Точний виданий кінцевий файл недоступний.",
    "Dokładny wydany plik końcowy jest niedostępny.",
    "Die genaue ausgegebene Enddatei fehlt.",
    "Le fichier final exact remis est indisponible."
  ],
  "co_reason_storage_unavailable": [
    "No usable stored file is available.",
    "Нет подходящего сохранённого файла.",
    "Немає придатного збереженого файлу.",
    "Brak użytecznego zapisanego pliku.",
    "Keine nutzbare gespeicherte Datei verfügbar.",
    "Aucun fichier stocké utilisable."
  ],
  "co_previous": [
    "Previous",
    "Назад",
    "Назад",
    "Poprzednia",
    "Zurück",
    "Précédent"
  ],
  "co_next": [
    "Next",
    "Далее",
    "Далі",
    "Następna",
    "Weiter",
    "Suivant"
  ],
  "co_order_completed": [
    "Completed",
    "Завершён",
    "Завершено",
    "Ukończone",
    "Abgeschlossen",
    "Terminée"
  ],
  "co_vs_selected": [
    "Unfinished",
    "Не завершена",
    "Не завершена",
    "Niedokończona",
    "Unfertig",
    "Inachevée"
  ],
  "co_vs_unselected": [
    "Unfinished",
    "Не завершена",
    "Не завершена",
    "Niedokończona",
    "Unfertig",
    "Inachevée"
  ],
  "co_vs_completed_unselected": [
    "Historical record",
    "Историческая запись",
    "Історичний запис",
    "Zapis historyczny",
    "Historischer Eintrag",
    "Enregistrement historique"
  ],
  "co_reason_completed_unselected": [
    "Some historical purchase dates, boundaries or values are unavailable; nothing was invented.",
    "Часть исторических дат, границ или сумм покупок неизвестна; данные не выдуманы.",
    "Частина історичних дат, меж або сум покупок невідома; дані не вигадано.",
    "Niektóre historyczne daty, granice lub kwoty zakupów są nieznane; niczego nie wymyślono.",
    "Einige historische Kaufdaten, Zuordnungen oder Werte fehlen; nichts wurde erfunden.",
    "Certaines dates, limites ou valeurs historiques manquent ; rien n’a été inventé."
  ],
  "co_reason_delivered_variant_unknown": [
    "Some historical purchase dates, boundaries or values are unavailable; nothing was invented.",
    "Часть исторических дат, границ или сумм покупок неизвестна; данные не выдуманы.",
    "Частина історичних дат, меж або сум покупок невідома; дані не вигадано.",
    "Niektóre historyczne daty, granice lub kwoty zakupów są nieznane; niczego nie wymyślono.",
    "Einige historische Kaufdaten, Zuordnungen oder Werte fehlen; nichts wurde erfunden.",
    "Certaines dates, limites ou valeurs historiques manquent ; rien n’a été inventé."
  ]
,
  "co_package": ["Package ID", "ID пакета", "ID пакета", "ID pakietu", "Paket-ID", "ID forfait"]
} as const;
export const CARD_ORDERS_I18N = Object.fromEntries(languages.map((lang,index) => [lang,Object.fromEntries(Object.entries(copy).map(([key,values]) => [key,values[index] ?? values[0]]))])) as Record<Lang,Dict>;
