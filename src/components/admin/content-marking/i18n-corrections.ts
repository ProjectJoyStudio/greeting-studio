// Texts added with order 32.1: calculation rates, estimated costs, historical catalog pictures
// and the Memory Book page rule. Six languages.
import { L, type Texts } from "./i18n-base";

export const CM_CORRECTIONS: Texts = {
  // ---- Calculation rates ----
  rates_title: L("Calculation rates", "Расчётные ставки", "Berechnungssätze", "Розрахункові ставки", "Tarifs de calcul", "Stawki obliczeniowe"),
  rates_hint: L(
    "What one unit of an engine's recorded usage costs. A rate is used only to estimate the cost of files for which the engine reported none. It never limits, stops or charges anything. An engine without a rate leaves its files with unknown cost. Estimates are calculated from the rates saved now, so changing a rate also changes earlier estimates.",
    "Сколько стоит одна единица записанного использования движка. Ставка нужна только для оценки стоимости файлов, по которым движок не сообщил расход. Она ничего не ограничивает, не останавливает и не списывает. Движок без ставки оставляет свои файлы с неизвестной стоимостью. Оценки считаются по ставкам, сохранённым сейчас, поэтому изменение ставки меняет и прежние оценки.",
    "Was eine Einheit der aufgezeichneten Nutzung einer Engine kostet. Ein Satz dient nur dazu, die Kosten von Dateien zu schätzen, für die die Engine keine gemeldet hat. Er begrenzt, stoppt oder berechnet nichts. Eine Engine ohne Satz lässt ihre Dateien mit unbekannten Kosten. Schätzungen werden mit den jetzt gespeicherten Sätzen berechnet; eine Änderung ändert daher auch frühere Schätzungen.",
    "Скільки коштує одна одиниця записаного використання рушія. Ставка потрібна лише для оцінки вартості файлів, за якими рушій не повідомив витрату. Вона нічого не обмежує, не зупиняє і не списує. Рушій без ставки залишає свої файли з невідомою вартістю. Оцінки рахуються за ставками, збереженими зараз, тому зміна ставки змінює й попередні оцінки.",
    "Ce que coûte une unité d'utilisation enregistrée d'un moteur. Un tarif sert uniquement à estimer le coût des fichiers pour lesquels le moteur n'en a déclaré aucun. Il ne limite, n'arrête ni ne facture rien. Un moteur sans tarif laisse ses fichiers au coût inconnu. Les estimations sont calculées avec les tarifs enregistrés actuellement : modifier un tarif modifie donc aussi les estimations antérieures.",
    "Ile kosztuje jedna jednostka zapisanego użycia silnika. Stawka służy wyłącznie do szacowania kosztu plików, dla których silnik nie zgłosił kosztu. Niczego nie ogranicza, nie zatrzymuje ani nie obciąża. Silnik bez stawki pozostawia swoje pliki z nieznanym kosztem. Szacunki są liczone według stawek zapisanych teraz, więc zmiana stawki zmienia także wcześniejsze szacunki."),
  rate_col: L("Rate", "Ставка", "Satz", "Ставка", "Tarif", "Stawka"),
  rate_currency: L("Currency", "Валюта", "Währung", "Валюта", "Devise", "Waluta"),
  rate_unit: L("Billing unit", "Единица расчёта", "Abrechnungseinheit", "Одиниця розрахунку", "Unité de facturation", "Jednostka rozliczeniowa"),
  rate_unit_file: L("per marking of a file", "за одну маркировку файла", "pro Kennzeichnung einer Datei", "за одне маркування файлу", "par marquage d'un fichier", "za jedno oznaczenie pliku"),
  rate_unit_megabyte: L("per megabyte of the file", "за мегабайт файла", "pro Megabyte der Datei", "за мегабайт файлу", "par mégaoctet du fichier", "za megabajt pliku"),
  rate_unit_minute: L("per minute of processing", "за минуту обработки", "pro Minute Verarbeitung", "за хвилину обробки", "par minute de traitement", "za minutę przetwarzania"),
  rate_none: L("no rate", "нет ставки", "kein Satz", "немає ставки", "aucun tarif", "brak stawki"),
  rate_invalid: L(
    "Enter a rate from 0 to 1,000,000 and a three-letter currency code, for example USD.",
    "Введите ставку от 0 до 1 000 000 и трёхбуквенный код валюты, например USD.",
    "Geben Sie einen Satz von 0 bis 1.000.000 und einen dreistelligen Währungscode ein, zum Beispiel USD.",
    "Введіть ставку від 0 до 1 000 000 і трилітерний код валюти, наприклад USD.",
    "Saisissez un tarif de 0 à 1 000 000 et un code de devise à trois lettres, par exemple USD.",
    "Wpisz stawkę od 0 do 1 000 000 i trzyliterowy kod waluty, na przykład USD."),
  // ---- Estimated costs ----
  exp_estimated_none: L("nothing could be estimated in this period", "за этот период оценить нечего", "in diesem Zeitraum konnte nichts geschätzt werden", "за цей період оцінити нічого", "rien n'a pu être estimé sur cette période", "w tym okresie niczego nie dało się oszacować"),
  exp_estimated_how: L("from recorded usage and saved rates, not reported by an engine", "по записанному использованию и сохранённым ставкам, не сообщено движком", "aus aufgezeichneter Nutzung und gespeicherten Sätzen, nicht von einer Engine gemeldet", "за записаним використанням і збереженими ставками, не повідомлено рушієм", "d'après l'utilisation enregistrée et les tarifs enregistrés, non déclaré par un moteur", "na podstawie zapisanego użycia i zapisanych stawek, niezgłoszone przez silnik"),
  exp_estimated_files: L("Files with estimated cost", "Файлов с оценочным расходом", "Dateien mit geschätzten Kosten", "Файлів з оцінною витратою", "Fichiers au coût estimé", "Pliki o koszcie szacowanym"),
  exp_today_estimated: L("Estimated today", "Оценка за сегодня", "Heute geschätzt", "Оцінка за сьогодні", "Estimé aujourd'hui", "Szacunek na dziś"),
  exp_month_estimated: L("Estimated this month", "Оценка за этот месяц", "Diesen Monat geschätzt", "Оцінка за цей місяць", "Estimé ce mois-ci", "Szacunek na ten miesiąc"),
  exp_rates_note: L(
    "Calculation rates are edited on the Providers and Marking Engines page. Warning thresholds are compared with reported costs only.",
    "Расчётные ставки редактируются на странице «Провайдеры и движки маркировки». Пороги предупреждений сравниваются только с сообщёнными расходами.",
    "Berechnungssätze werden auf der Seite „Anbieter und Kennzeichnungs-Engines“ bearbeitet. Warnschwellen werden nur mit gemeldeten Kosten verglichen.",
    "Розрахункові ставки редагуються на сторінці «Провайдери та рушії маркування». Пороги попереджень порівнюються лише з повідомленими витратами.",
    "Les tarifs de calcul se modifient sur la page « Fournisseurs et moteurs de marquage ». Les seuils d'alerte ne sont comparés qu'aux coûts déclarés.",
    "Stawki obliczeniowe edytuje się na stronie „Dostawcy i silniki oznaczania”. Progi ostrzeżeń są porównywane wyłącznie z kosztami zgłoszonymi."),
  // ---- Historical catalog pictures ----
  cat_title: L("Historical catalog pictures", "Исторические картинки каталога", "Historische Katalogbilder", "Історичні зображення каталогу", "Images historiques du catalogue", "Historyczne obrazy katalogu"),
  cat_hint: L(
    "Catalog pictures that were copied from customers' generated cards before that link was kept. A link is restored only when the stored file fingerprint of the catalog picture is identical to that of a card picture a generator made. Nothing is guessed, no upload is labelled as AI, no file is changed and no processing is started.",
    "Картинки каталога, скопированные из сгенерированных открыток клиентов до того, как эта связь стала сохраняться. Связь восстанавливается только тогда, когда сохранённый отпечаток файла картинки каталога совпадает с отпечатком картинки открытки, созданной генератором. Ничего не угадывается, ни одна загрузка не помечается как ИИ, ни один файл не меняется, обработка не запускается.",
    "Katalogbilder, die aus generierten Karten von Kunden kopiert wurden, bevor diese Verknüpfung gespeichert wurde. Eine Verknüpfung wird nur wiederhergestellt, wenn der gespeicherte Datei-Fingerabdruck des Katalogbilds mit dem eines von einem Generator erstellten Kartenbilds identisch ist. Nichts wird geraten, kein Upload wird als KI gekennzeichnet, keine Datei wird geändert und keine Verarbeitung gestartet.",
    "Зображення каталогу, скопійовані зі згенерованих листівок клієнтів до того, як цей зв'язок почав зберігатися. Зв'язок відновлюється лише тоді, коли збережений відбиток файлу зображення каталогу збігається з відбитком зображення листівки, створеного генератором. Нічого не вгадується, жодне завантаження не позначається як ШІ, жоден файл не змінюється, обробка не запускається.",
    "Images du catalogue copiées depuis des cartes générées de clients avant que ce lien ne soit conservé. Un lien n'est rétabli que lorsque l'empreinte de fichier enregistrée de l'image du catalogue est identique à celle d'une image de carte créée par un générateur. Rien n'est deviné, aucun fichier importé n'est étiqueté IA, aucun fichier n'est modifié et aucun traitement n'est lancé.",
    "Obrazy katalogu skopiowane z wygenerowanych kartek klientów, zanim zaczęto zachowywać to powiązanie. Powiązanie jest przywracane tylko wtedy, gdy zapisany odcisk pliku obrazu katalogu jest identyczny z odciskiem obrazu kartki utworzonego przez generator. Niczego się nie zgaduje, żaden przesłany plik nie jest oznaczany jako AI, żaden plik nie jest zmieniany i nie uruchamia się żadne przetwarzanie."),
  cat_unlinked: L("Without a link to a source", "Без связи с источником", "Ohne Verknüpfung zu einer Quelle", "Без зв'язку з джерелом", "Sans lien vers une source", "Bez powiązania ze źródłem"),
  cat_linked: L("With a saved link", "Со сохранённой связью", "Mit gespeicherter Verknüpfung", "Зі збереженим зв'язком", "Avec un lien enregistré", "Z zapisanym powiązaniem"),
  cat_run: L("Check stored records", "Проверить сохранённые записи", "Gespeicherte Einträge prüfen", "Перевірити збережені записи", "Vérifier les enregistrements", "Sprawdź zapisane rekordy"),
  cat_checked: L("Pictures checked", "Проверено картинок", "Geprüfte Bilder", "Перевірено зображень", "Images vérifiées", "Sprawdzone obrazy"),
  cat_linked_now: L("Link established and saved", "Связь установлена и сохранена", "Verknüpfung hergestellt und gespeichert", "Зв'язок встановлено і збережено", "Lien établi et enregistré", "Powiązanie ustalone i zapisane"),
  cat_no_fingerprint: L("No stored fingerprint", "Нет сохранённого отпечатка", "Kein gespeicherter Fingerabdruck", "Немає збереженого відбитка", "Aucune empreinte enregistrée", "Brak zapisanego odcisku"),
  cat_no_source: L("No generated source in the records", "В записях нет сгенерированного источника", "Keine generierte Quelle in den Einträgen", "У записах немає згенерованого джерела", "Aucune source générée dans les enregistrements", "Brak wygenerowanego źródła w rekordach"),
  cat_failed: L("Established but not saved", "Установлено, но не сохранено", "Hergestellt, aber nicht gespeichert", "Встановлено, але не збережено", "Établi mais non enregistré", "Ustalone, ale niezapisane"),
  // ---- Memory Book pages ----
  rules_book_note: L(
    "Memory Book pages: generated decoration (a background, a design, a frame, an ornament) does not put the visible icon on a cover or page by itself. A page shows the icon when a photo or film placed in it needs the visible disclosure by the rules above. Invisible watermarks, content credentials and origin records of every file are not affected.",
    "Страницы Книги воспоминаний: сгенерированное оформление (фон, дизайн, рамка, орнамент) само по себе не ставит видимый значок на обложку или страницу. Страница показывает значок, когда размещённое на ней фото или видео требует видимого раскрытия по правилам выше. Невидимые водяные знаки, учётные данные контента и записи о происхождении каждого файла не затрагиваются.",
    "Seiten des Erinnerungsbuchs: Generierte Dekoration (ein Hintergrund, ein Design, ein Rahmen, ein Ornament) setzt für sich allein kein sichtbares Symbol auf einen Einband oder eine Seite. Eine Seite zeigt das Symbol, wenn ein darauf platziertes Foto oder Video die sichtbare Offenlegung nach den obigen Regeln benötigt. Unsichtbare Wasserzeichen, Content Credentials und Herkunftseinträge jeder Datei bleiben unberührt.",
    "Сторінки Книги спогадів: згенероване оформлення (тло, дизайн, рамка, орнамент) саме по собі не ставить видимий значок на обкладинку чи сторінку. Сторінка показує значок, коли розміщене на ній фото або відео потребує видимого розкриття за правилами вище. Невидимі водяні знаки, облікові дані контенту та записи про походження кожного файлу не зачіпаються.",
    "Pages du Livre de souvenirs : une décoration générée (un fond, un design, un cadre, un ornement) ne place pas à elle seule l'icône visible sur une couverture ou une page. Une page affiche l'icône lorsqu'une photo ou un film qui y est placé exige la divulgation visible selon les règles ci-dessus. Les filigranes invisibles, les Content Credentials et les enregistrements d'origine de chaque fichier ne sont pas concernés.",
    "Strony Księgi wspomnień: wygenerowana dekoracja (tło, projekt, ramka, ornament) sama w sobie nie umieszcza widocznej ikony na okładce ani stronie. Strona pokazuje ikonę, gdy umieszczone na niej zdjęcie lub film wymaga widocznego ujawnienia zgodnie z powyższymi zasadami. Niewidoczne znaki wodne, Content Credentials i zapisy pochodzenia każdego pliku pozostają bez zmian."),
};
