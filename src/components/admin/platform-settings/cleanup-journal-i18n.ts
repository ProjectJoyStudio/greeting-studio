import type { Lang } from "@/lib/i18n/types";

export const JOURNAL: Record<string, Record<Lang, string>> = {
  "search": {
    "en": "User, order/entity or operation ID",
    "ru": "ID пользователя, заказа/элемента или операции",
    "uk": "ID користувача, замовлення/елемента або операції",
    "pl": "ID użytkownika, zamówienia/elementu lub operacji",
    "de": "Benutzer-, Auftrags/Element- oder Vorgangs-ID",
    "fr": "ID utilisateur, commande/élément ou opération"
  },
  "apply": {
    "en": "Apply ID search",
    "ru": "Применить поиск по ID",
    "uk": "Застосувати пошук за ID",
    "pl": "Zastosuj wyszukiwanie ID",
    "de": "ID-Suche anwenden",
    "fr": "Appliquer la recherche par ID"
  },
  "product": {
    "en": "Product type",
    "ru": "Тип продукта",
    "uk": "Тип продукту",
    "pl": "Typ produktu",
    "de": "Produkttyp",
    "fr": "Type de produit"
  },
  "trigger": {
    "en": "Cleanup trigger",
    "ru": "Способ запуска",
    "uk": "Спосіб запуску",
    "pl": "Sposób uruchomienia",
    "de": "Auslöser",
    "fr": "Déclencheur"
  },
  "from": {
    "en": "From date (UTC)",
    "ru": "С даты (UTC)",
    "uk": "Від дати (UTC)",
    "pl": "Od daty (UTC)",
    "de": "Ab Datum (UTC)",
    "fr": "Depuis le (UTC)"
  },
  "to": {
    "en": "Through date (UTC)",
    "ru": "По дату (UTC)",
    "uk": "До дати включно (UTC)",
    "pl": "Do daty (UTC)",
    "de": "Bis Datum (UTC)",
    "fr": "Jusqu’au (UTC)"
  },
  "includeTests": {
    "en": "Include test operations",
    "ru": "Включить тестовые операции",
    "uk": "Включити тестові операції",
    "pl": "Uwzględnij operacje testowe",
    "de": "Testvorgänge einbeziehen",
    "fr": "Inclure les opérations de test"
  },
  "previous": {
    "en": "Previous",
    "ru": "Назад",
    "uk": "Назад",
    "pl": "Poprzednia",
    "de": "Zurück",
    "fr": "Précédente"
  },
  "next": {
    "en": "Next",
    "ru": "Далее",
    "uk": "Далі",
    "pl": "Następna",
    "de": "Weiter",
    "fr": "Suivante"
  },
  "page": {
    "en": "Page",
    "ru": "Страница",
    "uk": "Сторінка",
    "pl": "Strona",
    "de": "Seite",
    "fr": "Page"
  },
  "of": {
    "en": "of",
    "ru": "из",
    "uk": "з",
    "pl": "z",
    "de": "von",
    "fr": "sur"
  },
  "operations": {
    "en": "operations",
    "ru": "операций",
    "uk": "операцій",
    "pl": "operacji",
    "de": "Vorgänge",
    "fr": "opérations"
  },
  "loading": {
    "en": "Loading cleanup history…",
    "ru": "Загрузка истории очистки…",
    "uk": "Завантаження історії очищення…",
    "pl": "Wczytywanie historii czyszczenia…",
    "de": "Bereinigungsverlauf wird geladen…",
    "fr": "Chargement de l’historique…"
  },
  "statsReal": {
    "en": "Matching real operations only; tests excluded. Review is a subset, not an additional total.",
    "ru": "Только реальные операции по фильтрам, без тестов. Проверка — часть общего числа, не отдельное дополнение.",
    "uk": "Лише реальні операції за фільтрами, без тестів. Перевірка є частиною загальної кількості.",
    "pl": "Tylko rzeczywiste operacje zgodne z filtrami, bez testów. Przegląd to podzbiór, nie dodatkowa suma.",
    "de": "Nur passende reale Vorgänge, ohne Tests. Prüfung ist eine Teilmenge, keine zusätzliche Summe.",
    "fr": "Opérations réelles correspondant aux filtres, sans tests. L’examen est un sous-ensemble, pas un total supplémentaire."
  },
  "statsUnavailable": {
    "en": "Exact statistics are unavailable. No estimated totals are shown.",
    "ru": "Точная статистика недоступна. Оценочные итоги не показаны.",
    "uk": "Точна статистика недоступна. Приблизні підсумки не показано.",
    "pl": "Dokładne statystyki są niedostępne. Nie pokazujemy szacunków.",
    "de": "Exakte Statistik nicht verfügbar. Keine Schätzwerte angezeigt.",
    "fr": "Statistiques exactes indisponibles. Aucune estimation affichée."
  },
  "fileStatsLimit": {
    "en": "Full-history file totals require a database aggregate and are not shown. File counts remain in operation details. Counts can change while cleanup runs.",
    "ru": "Итоги по файлам всей истории требуют агрегации в базе и не показаны. Счётчики файлов есть в деталях. При очистке числа могут меняться.",
    "uk": "Підсумки файлів усієї історії потребують агрегації в базі й не показані. Лічильники є в деталях. Під час очищення числа можуть змінюватися.",
    "pl": "Sumy plików całej historii wymagają agregacji w bazie i nie są pokazane. Liczniki są w szczegółach. Liczby mogą się zmieniać podczas czyszczenia.",
    "de": "Dateisummen des Gesamtverlaufs benötigen Datenbankaggregation und werden nicht angezeigt. Zähler stehen in den Details. Zahlen können sich während der Bereinigung ändern.",
    "fr": "Les totaux de fichiers nécessitent une agrégation en base et ne sont pas affichés. Les comptes restent dans les détails. Ils peuvent changer pendant le nettoyage."
  },
  "completed": {
    "en": "Completed operations",
    "ru": "Завершённые операции",
    "uk": "Завершені операції",
    "pl": "Zakończone operacje",
    "de": "Abgeschlossene Vorgänge",
    "fr": "Opérations terminées"
  },
  "realTotal": {
    "en": "Matching real operations",
    "ru": "Реальные операции по фильтрам",
    "uk": "Реальні операції за фільтрами",
    "pl": "Pasujące rzeczywiste operacje",
    "de": "Passende reale Vorgänge",
    "fr": "Opérations réelles correspondantes"
  },
  "unknown": {
    "en": "Unknown technical code — see details",
    "ru": "Неизвестный технический код — см. детали",
    "uk": "Невідомий технічний код — див. деталі",
    "pl": "Nieznany kod techniczny — patrz szczegóły",
    "de": "Unbekannter technischer Code — siehe Details",
    "fr": "Code technique inconnu — voir les détails"
  },
  "codes": {
    "en": "Original diagnostic codes",
    "ru": "Исходные диагностические коды",
    "uk": "Оригінальні діагностичні коди",
    "pl": "Oryginalne kody diagnostyczne",
    "de": "Originale Diagnosecodes",
    "fr": "Codes de diagnostic originaux"
  },
  "owner": {
    "en": "User ID",
    "ru": "ID пользователя",
    "uk": "ID користувача",
    "pl": "ID użytkownika",
    "de": "Benutzer-ID",
    "fr": "ID utilisateur"
  },
  "operationId": {
    "en": "Operation ID",
    "ru": "ID операции",
    "uk": "ID операції",
    "pl": "ID operacji",
    "de": "Vorgangs-ID",
    "fr": "ID opération"
  },
  "entityId": {
    "en": "Order/entity ID",
    "ru": "ID заказа/элемента",
    "uk": "ID замовлення/елемента",
    "pl": "ID zamówienia/elementu",
    "de": "Auftrags-/Element-ID",
    "fr": "ID commande/élément"
  },
  "invalidFilters": {
    "en": "Enter a complete UUID and a valid date range.",
    "ru": "Введите полный UUID и корректный диапазон дат.",
    "uk": "Введіть повний UUID і правильний діапазон дат.",
    "pl": "Wpisz pełny UUID i poprawny zakres dat.",
    "de": "Vollständige UUID und gültigen Datumsbereich eingeben.",
    "fr": "Saisissez un UUID complet et une période valide."
  },
  "invalidQuery": {
    "en": "Enter a complete UUID for the ID search.",
    "ru": "Введите полный UUID для поиска по ID.",
    "uk": "Введіть повний UUID для пошуку за ID.",
    "pl": "Wpisz pełny UUID, aby wyszukiwać po ID.",
    "de": "Geben Sie für die ID-Suche eine vollständige UUID ein.",
    "fr": "Saisissez un UUID complet pour la recherche par ID."
  },
  "invalidDateRange": {
    "en": "Select a valid date range. The from date must not be after the through date.",
    "ru": "Выберите корректный диапазон дат: начальная дата не может быть позже конечной.",
    "uk": "Виберіть правильний діапазон дат: початкова дата не може бути пізнішою за кінцеву.",
    "pl": "Wybierz poprawny zakres dat: data początkowa nie może być późniejsza niż końcowa.",
    "de": "Wählen Sie einen gültigen Datumsbereich. Das Startdatum darf nicht nach dem Enddatum liegen.",
    "fr": "Sélectionnez une période valide. La date de début ne peut pas être postérieure à la date de fin."
  },
  "noFiles": {
    "en": "No file details recorded.",
    "ru": "Сведения о файлах не записаны.",
    "uk": "Відомості про файли не записані.",
    "pl": "Brak zapisanych szczegółów plików.",
    "de": "Keine Dateidetails aufgezeichnet.",
    "fr": "Aucun détail de fichier enregistré."
  },
  "live_order": {
    "en": "Live Card order",
    "ru": "Заказ живой открытки",
    "uk": "Замовлення живої листівки",
    "pl": "Zamówienie żywej kartki",
    "de": "Live-Kartenauftrag",
    "fr": "Commande de carte animée"
  },
  "err_review": {
    "en": "Ambiguous file ownership; administrator review required",
    "ru": "Неоднозначный владелец файла; нужна проверка администратором",
    "uk": "Неоднозначний власник файлу; потрібна перевірка адміністратором",
    "pl": "Niejasny właściciel pliku; wymagany przegląd administratora",
    "de": "Unklare Dateizuordnung; Administratorprüfung nötig",
    "fr": "Propriété du fichier ambiguë ; examen administrateur requis"
  },
  "err_failed": {
    "en": "One or more files failed",
    "ru": "Ошибка одного или нескольких файлов",
    "uk": "Помилка одного чи кількох файлів",
    "pl": "Błąd co najmniej jednego pliku",
    "de": "Mindestens eine Datei fehlgeschlagen",
    "fr": "Échec pour un ou plusieurs fichiers"
  },
  "err_unverified": {
    "en": "Deletion could not be verified",
    "ru": "Удаление не удалось подтвердить",
    "uk": "Видалення не вдалося підтвердити",
    "pl": "Nie udało się potwierdzić usunięcia",
    "de": "Löschung konnte nicht bestätigt werden",
    "fr": "Suppression non vérifiée"
  },
  "err_eligibility": {
    "en": "Item is no longer eligible for cleanup",
    "ru": "Элемент больше не подлежит очистке",
    "uk": "Елемент більше не підлягає очищенню",
    "pl": "Element nie kwalifikuje się już do czyszczenia",
    "de": "Element nicht mehr zur Bereinigung berechtigt",
    "fr": "Élément non éligible au nettoyage"
  },
  "err_rights": {
    "en": "Active access or retention rights prevent cleanup",
    "ru": "Активные права доступа или хранения препятствуют очистке",
    "uk": "Активні права доступу або зберігання перешкоджають очищенню",
    "pl": "Aktywne prawa dostępu lub retencji blokują czyszczenie",
    "de": "Aktive Zugriffs- oder Aufbewahrungsrechte verhindern Bereinigung",
    "fr": "Des droits d’accès ou de conservation empêchent le nettoyage"
  },
  "err_finalize": {
    "en": "Record finalization failed",
    "ru": "Не удалось завершить обработку записи",
    "uk": "Не вдалося завершити обробку запису",
    "pl": "Nie udało się zakończyć przetwarzania rekordu",
    "de": "Datensatzabschluss fehlgeschlagen",
    "fr": "Finalisation de l’enregistrement échouée"
  },
  "cleanup_pending": {
    "en": "Cleanup pending",
    "ru": "Очистка ожидает",
    "uk": "Очищення очікує",
    "pl": "Czyszczenie oczekuje",
    "de": "Bereinigung ausstehend",
    "fr": "Nettoyage en attente"
  },
  "cleanup_running": {
    "en": "Cleanup running",
    "ru": "Очистка выполняется",
    "uk": "Очищення виконується",
    "pl": "Czyszczenie w toku",
    "de": "Bereinigung läuft",
    "fr": "Nettoyage en cours"
  },
  "cleanup_completed": {
    "en": "Cleanup completed",
    "ru": "Очистка завершена",
    "uk": "Очищення завершено",
    "pl": "Czyszczenie zakończone",
    "de": "Bereinigung abgeschlossen",
    "fr": "Nettoyage terminé"
  },
  "cleanup_failed": {
    "en": "Cleanup failed",
    "ru": "Ошибка очистки",
    "uk": "Помилка очищення",
    "pl": "Błąd czyszczenia",
    "de": "Bereinigung fehlgeschlagen",
    "fr": "Échec du nettoyage"
  },
  "days": {
    "en": "days",
    "ru": "дней",
    "uk": "днів",
    "pl": "dni",
    "de": "Tage",
    "fr": "jours"
  },
  "hours": {
    "en": "hours",
    "ru": "часов",
    "uk": "годин",
    "pl": "godzin",
    "de": "Stunden",
    "fr": "heures"
  },
  "enabled": {
    "en": "Enabled",
    "ru": "Включено",
    "uk": "Увімкнено",
    "pl": "Włączone",
    "de": "Aktiviert",
    "fr": "Activé"
  },
  "disabled": {
    "en": "Disabled",
    "ru": "Выключено",
    "uk": "Вимкнено",
    "pl": "Wyłączone",
    "de": "Deaktiviert",
    "fr": "Désactivé"
  },
  "notSet": {
    "en": "Not configured",
    "ru": "Не настроено",
    "uk": "Не налаштовано",
    "pl": "Nie skonfigurowano",
    "de": "Nicht konfiguriert",
    "fr": "Non configuré"
  },
  "unknownSetting": {
    "en": "Unrecognized saved setting — see original details",
    "ru": "Неизвестная сохранённая настройка — см. исходные данные",
    "uk": "Невідоме збережене налаштування — див. оригінал",
    "pl": "Nieznane zapisane ustawienie — patrz oryginał",
    "de": "Unbekannte gespeicherte Einstellung — siehe Original",
    "fr": "Réglage enregistré inconnu — voir l’original"
  },
  "create_card_retention_days": {
    "en": "Create Card after delivery",
    "ru": "Открытки после получения",
    "uk": "Листівки після отримання",
    "pl": "Kartki po dostarczeniu",
    "de": "Karten nach Übergabe",
    "fr": "Cartes après livraison"
  },
  "deleted_cards_retention_days": {
    "en": "Deleted cards in recycle bin",
    "ru": "Удалённые открытки в корзине",
    "uk": "Видалені листівки в кошику",
    "pl": "Usunięte kartki w koszu",
    "de": "Gelöschte Karten im Papierkorb",
    "fr": "Cartes supprimées dans la corbeille"
  },
  "pvg_retention_days": {
    "en": "Deleted video greetings",
    "ru": "Удалённые видеопоздравления",
    "uk": "Видалені відеопривітання",
    "pl": "Usunięte wideo-życzenia",
    "de": "Gelöschte Videogrüße",
    "fr": "Vidéos de vœux supprimées"
  },
  "live_card_completed_retention": {
    "en": "Delivered Live Cards",
    "ru": "Полученные живые открытки",
    "uk": "Отримані живі листівки",
    "pl": "Dostarczone żywe kartki",
    "de": "Übergebene Live-Karten",
    "fr": "Cartes animées livrées"
  },
  "live_card_deleted_retention": {
    "en": "Deleted Live Cards",
    "ru": "Удалённые живые открытки",
    "uk": "Видалені живі листівки",
    "pl": "Usunięte żywe kartki",
    "de": "Gelöschte Live-Karten",
    "fr": "Cartes animées supprimées"
  },
  "memory_book.completed_retention_days": {
    "en": "Completed Memory Book storage",
    "ru": "Хранение готовых Книг воспоминаний",
    "uk": "Зберігання готових Книг спогадів",
    "pl": "Przechowywanie gotowych ksiąg wspomnień",
    "de": "Speicherung fertiger Erinnerungsbücher",
    "fr": "Conservation des livres souvenirs terminés"
  },
  "v_legacy_storage_excluded": {
    "en": "Legacy storage is excluded — kept for review",
    "ru": "Прежнее хранилище исключено — сохранено для проверки",
    "uk": "Попереднє сховище виключено — збережено для перевірки",
    "pl": "Dawny magazyn wyłączony — zachowano do przeglądu",
    "de": "Alter Speicher ausgeschlossen — zur Prüfung behalten",
    "fr": "Ancien stockage exclu — conservé pour examen"
  },
  "v_pvg_r2_cleanup_switched_off": {
    "en": "R2 video greeting cleanup is switched off",
    "ru": "Очистка видеопоздравлений в R2 выключена",
    "uk": "Очищення відеопривітань у R2 вимкнено",
    "pl": "Czyszczenie wideo-życzeń w R2 jest wyłączone",
    "de": "R2-Videogrußbereinigung ausgeschaltet",
    "fr": "Nettoyage des vidéos de vœux R2 désactivé"
  },
  "v_outside_project_folder_retained": {
    "en": "Outside the project folder — retained",
    "ru": "Вне папки проекта — сохранено",
    "uk": "Поза текою проєкту — збережено",
    "pl": "Poza folderem projektu — zachowano",
    "de": "Außerhalb des Projektordners — behalten",
    "fr": "Hors du dossier du projet — conservé"
  },
  "v_legacy_explicit_draft_retained": {
    "en": "Legacy draft retained",
    "ru": "Прежний черновик сохранён",
    "uk": "Попередню чернетку збережено",
    "pl": "Dawny szkic zachowany",
    "de": "Alter Entwurf behalten",
    "fr": "Ancien brouillon conservé"
  },
  "inspectProblem": {
    "en": "Open problem details and focus the file",
    "ru": "Открыть сведения о проблеме и перейти к файлу",
    "uk": "Відкрити відомості про проблему й перейти до файлу",
    "pl": "Otwórz szczegóły problemu i przejdź do pliku",
    "de": "Problemdetails öffnen und Datei fokussieren",
    "fr": "Ouvrir les détails du problème et cibler le fichier"
  },
  "problemOwnership": {
    "en": "The file is outside the expected owner or project folder. Its ownership is ambiguous, so the recorded owner and order must not be treated as a reliable match.",
    "ru": "Файл находится вне ожидаемой папки владельца или проекта. Владелец неоднозначен, поэтому записанные владелец и заказ нельзя считать надёжным совпадением.",
    "uk": "Файл перебуває поза очікуваною текою власника або проєкту. Власник неоднозначний, тому записані власник і замовлення не можна вважати надійним збігом.",
    "pl": "Plik znajduje się poza oczekiwanym folderem właściciela lub projektu. Własność jest niejednoznaczna, więc zapisanych właściciela i zamówienia nie można uznać za wiarygodne dopasowanie.",
    "de": "Die Datei liegt außerhalb des erwarteten Eigentümer- oder Projektordners. Die Zuordnung ist unklar; gespeicherter Eigentümer und Auftrag sind daher keine verlässliche Übereinstimmung.",
    "fr": "Le fichier se trouve hors du dossier attendu du propriétaire ou du projet. Sa propriété est ambiguë : le propriétaire et la commande enregistrés ne constituent pas une correspondance fiable."
  },
  "problemFile": {
    "en": "This file did not reach a verified completed result. Review its recorded verification, error and attempt history. No cleanup action is available here.",
    "ru": "Для этого файла не получен подтверждённый завершённый результат. Проверьте записанные результат проверки, ошибку и историю попыток. Здесь нет действий очистки.",
    "uk": "Для цього файлу не отримано підтвердженого завершеного результату. Перегляньте записані результат перевірки, помилку й історію спроб. Дії очищення тут недоступні.",
    "pl": "Ten plik nie uzyskał zweryfikowanego wyniku końcowego. Sprawdź zapisany wynik weryfikacji, błąd i historię prób. Nie ma tu żadnych działań czyszczenia.",
    "de": "Für diese Datei liegt kein bestätigtes Endergebnis vor. Prüfen Sie gespeicherte Verifizierung, Fehler und Verlauf. Hier sind keine Bereinigungsaktionen verfügbar.",
    "fr": "Ce fichier n’a pas obtenu de résultat final vérifié. Examinez la vérification, l’erreur et l’historique des tentatives enregistrés. Aucune action de nettoyage n’est disponible ici."
  },
  "fileName": {
    "en": "File name",
    "ru": "Имя файла",
    "uk": "Ім’я файлу",
    "pl": "Nazwa pliku",
    "de": "Dateiname",
    "fr": "Nom du fichier"
  },
  "storageBucket": {
    "en": "Storage provider / bucket",
    "ru": "Хранилище / контейнер",
    "uk": "Сховище / контейнер",
    "pl": "Magazyn / kontener",
    "de": "Speicheranbieter / Bucket",
    "fr": "Stockage / conteneur"
  },
  "verification": {
    "en": "Verification",
    "ru": "Проверка",
    "uk": "Перевірка",
    "pl": "Weryfikacja",
    "de": "Prüfung",
    "fr": "Vérification"
  },
  "lastAttempt": {
    "en": "Last attempt",
    "ru": "Последняя попытка",
    "uk": "Остання спроба",
    "pl": "Ostatnia próba",
    "de": "Letzter Versuch",
    "fr": "Dernière tentative"
  },
  "openRelatedFiles": {
    "en": "Search related customer files",
    "ru": "Найти связанные файлы клиента",
    "uk": "Знайти пов’язані файли клієнта",
    "pl": "Szukaj powiązanych plików klienta",
    "de": "Zugehörige Kundendateien suchen",
    "fr": "Rechercher les fichiers client associés"
  },
  "searchRelatedNote": {
    "en": "Opens User Files with the recorded owner ID (or order/entity ID) and product filled in. Results can include other files; nothing is changed.",
    "ru": "Открывает поиск файлов клиентов с записанным ID владельца (или заказа/элемента) и продуктом. В результатах могут быть другие файлы; ничего не изменяется.",
    "uk": "Відкриває пошук файлів клієнтів із записаним ID власника (або замовлення/елемента) й продуктом. Результати можуть містити інші файли; нічого не змінюється.",
    "pl": "Otwiera wyszukiwanie plików klientów z zapisanym ID właściciela (lub zamówienia/elementu) i produktem. Wyniki mogą zawierać inne pliki; nic nie jest zmieniane.",
    "de": "Öffnet Kundendateien mit gespeicherter Eigentümer-ID (oder Auftrags-/Element-ID) und Produkt. Ergebnisse können weitere Dateien enthalten; nichts wird geändert.",
    "fr": "Ouvre Fichiers clients avec l’ID propriétaire (ou commande/élément) et le produit enregistrés. Les résultats peuvent inclure d’autres fichiers ; rien n’est modifié."
  },
  "noSearchReview": {
    "en": "Customer-file search is not offered for this administrator-review record because the owner, order or file association cannot be confirmed reliably.",
    "ru": "Поиск файлов клиента для этой записи проверки не предлагается: связь владельца, заказа или файла нельзя надёжно подтвердить.",
    "uk": "Пошук файлів клієнта для цього запису перевірки не пропонується: зв’язок власника, замовлення або файлу не можна надійно підтвердити.",
    "pl": "Wyszukiwanie plików klienta nie jest dostępne dla tego rekordu przeglądu, ponieważ nie można wiarygodnie potwierdzić powiązania właściciela, zamówienia lub pliku.",
    "de": "Für diesen Prüfdatensatz wird keine Kundendateisuche angeboten, da Eigentümer-, Auftrags- oder Dateizuordnung nicht verlässlich bestätigt werden kann.",
    "fr": "La recherche de fichiers client n’est pas proposée pour cet examen, car le lien avec le propriétaire, la commande ou le fichier ne peut pas être confirmé de façon fiable."
  },
  "noReliableFileTarget": {
    "en": "No reliable owner or order/entity ID is recorded for a customer-file search.",
    "ru": "Для поиска файлов клиента не записан надёжный ID владельца или заказа/элемента.",
    "uk": "Для пошуку файлів клієнта не записано надійний ID власника або замовлення/елемента.",
    "pl": "Nie zapisano wiarygodnego ID właściciela ani zamówienia/elementu do wyszukiwania plików klienta.",
    "de": "Keine verlässliche Eigentümer- oder Auftrags-/Element-ID für die Kundendateisuche gespeichert.",
    "fr": "Aucun ID fiable de propriétaire ou de commande/élément n’est enregistré pour la recherche de fichiers client."
  },
  "r_test_only": {
    "en": "Test history only",
    "ru": "Только тестовая история",
    "uk": "Лише тестова історія",
    "pl": "Tylko historia testowa",
    "de": "Nur Testverlauf",
    "fr": "Historique de test uniquement"
  }
};

export const journalT = (lang: Lang) => (key: string) => JOURNAL[key]?.[lang] ?? JOURNAL[key]?.en ?? key;
