import type { Lang } from "@/lib/i18n/types";

const en = {
  title: "Showcase Works", sub: "Manage official demonstrations and customer works with recorded permission. Uploads and edits stay hidden until you publish them.",
  add: "Add work", save: "Save draft", upload: "Upload / replace media", preview: "Preview", publish: "Publish", hide: "Hide", remove: "Delete work",
  empty: "No works in this category.", publicEmpty: "Examples will appear here when published.", load: "Loading…", error: "The action could not be completed. Your previous material has been preserved. Try again.",
  permissionError: "Upload suitable media and record explicit customer permission before publishing.", denied: "Only the Super Admin can manage Showcase Works.",
  category: "Category", order: "Display order", official: "Official Project Joy demonstration", customer: "Customer work with explicit permission", source: "Source",
  permission: "Written permission evidence / reference", permissionDate: "Permission recorded", name: "Title / alternative text", draft: "Hidden draft", published: "Published", noMedia: "No uploaded media",
  previous: "Previous", next: "Next", more: "Show more", close: "Close", count: "Total works", deleteNote: "Type DELETE to remove this demonstration from the showcase. Stored originals and backup copies are retained; no automatic file cleanup is started.",
  deleteConfirm: "Confirmation", cancel: "Cancel", mediaNote: "Greeting Cards: images. Live Cards: GIF, animated WebP or video. Video Greetings: MP4/WebM. Memory Books: images or video. Images up to 25 MB; videos up to 2 GB.",
  saved: "Draft saved. Publish explicitly when ready.", unavailable: "This preview is unavailable. Please reopen it or try again.",
};
type Key = keyof typeof en;
const translations: Record<Lang, Record<Key, string>> = {
  en,
  ru: {
    title: "Работы для витрины", sub: "Управляйте официальными примерами и работами клиентов с зафиксированным разрешением. Загрузки и правки скрыты до публикации.",
    add: "Добавить работу", save: "Сохранить черновик", upload: "Загрузить / заменить материал", preview: "Предпросмотр", publish: "Опубликовать", hide: "Скрыть", remove: "Удалить работу",
    empty: "В этой категории нет работ.", publicEmpty: "Примеры появятся после публикации.", load: "Загрузка…", error: "Не удалось выполнить действие. Предыдущий материал сохранён. Повторите попытку.",
    permissionError: "Перед публикацией загрузите подходящий материал и зафиксируйте явное разрешение клиента.", denied: "Управлять витриной может только Суперадминистратор.",
    category: "Категория", order: "Порядок показа", official: "Официальный пример Project Joy", customer: "Работа клиента с явным разрешением", source: "Источник",
    permission: "Письменное разрешение / ссылка на подтверждение", permissionDate: "Разрешение зафиксировано", name: "Название / описание изображения", draft: "Скрытый черновик", published: "Опубликовано", noMedia: "Материал не загружен",
    previous: "Назад", next: "Далее", more: "Показать ещё", close: "Закрыть", count: "Всего работ", deleteNote: "Введите DELETE, чтобы удалить пример из витрины. Оригиналы и резервные копии сохраняются; автоматическая очистка не запускается.",
    deleteConfirm: "Подтверждение", cancel: "Отмена", mediaNote: "Открытки: изображения. Живые открытки: GIF, анимированный WebP или видео. Видеопоздравления: MP4/WebM. Книги: изображения или видео. Изображения до 25 МБ; видео до 2 ГБ.",
    saved: "Черновик сохранён. Опубликуйте его отдельно, когда он будет готов.", unavailable: "Предпросмотр недоступен. Откройте его заново или повторите попытку.",
  },
  uk: {
    title: "Роботи для вітрини", sub: "Керуйте офіційними прикладами й роботами клієнтів із зафіксованим дозволом. Завантаження та зміни приховані до публікації.",
    add: "Додати роботу", save: "Зберегти чернетку", upload: "Завантажити / замінити матеріал", preview: "Попередній перегляд", publish: "Опублікувати", hide: "Приховати", remove: "Видалити роботу",
    empty: "У цій категорії немає робіт.", publicEmpty: "Приклади з’являться після публікації.", load: "Завантаження…", error: "Не вдалося виконати дію. Попередній матеріал збережено. Спробуйте ще раз.",
    permissionError: "Перед публікацією завантажте відповідний матеріал і зафіксуйте явний дозвіл клієнта.", denied: "Керувати вітриною може лише Суперадміністратор.",
    category: "Категорія", order: "Порядок показу", official: "Офіційний приклад Project Joy", customer: "Робота клієнта з явним дозволом", source: "Джерело",
    permission: "Письмовий дозвіл / посилання на підтвердження", permissionDate: "Дозвіл зафіксовано", name: "Назва / опис зображення", draft: "Прихована чернетка", published: "Опубліковано", noMedia: "Матеріал не завантажено",
    previous: "Назад", next: "Далі", more: "Показати ще", close: "Закрити", count: "Усього робіт", deleteNote: "Введіть DELETE, щоб видалити приклад із вітрини. Оригінали та резервні копії зберігаються; автоматичне очищення не запускається.",
    deleteConfirm: "Підтвердження", cancel: "Скасувати", mediaNote: "Листівки: зображення. Живі листівки: GIF, анімований WebP або відео. Відеопривітання: MP4/WebM. Книги: зображення або відео. Зображення до 25 МБ; відео до 2 ГБ.",
    saved: "Чернетку збережено. Опублікуйте її окремо, коли вона буде готова.", unavailable: "Перегляд недоступний. Відкрийте його знову або повторіть спробу.",
  },
  pl: {
    title: "Prace w galerii", sub: "Zarządzaj oficjalnymi przykładami i pracami klientów z zapisaną zgodą. Materiały i zmiany pozostają ukryte do publikacji.",
    add: "Dodaj pracę", save: "Zapisz szkic", upload: "Prześlij / zastąp materiał", preview: "Podgląd", publish: "Opublikuj", hide: "Ukryj", remove: "Usuń pracę",
    empty: "Brak prac w tej kategorii.", publicEmpty: "Przykłady pojawią się po publikacji.", load: "Ładowanie…", error: "Nie udało się wykonać działania. Poprzedni materiał zachowano. Spróbuj ponownie.",
    permissionError: "Przed publikacją prześlij odpowiedni materiał i zapisz wyraźną zgodę klienta.", denied: "Tylko Super Admin może zarządzać galerią.",
    category: "Kategoria", order: "Kolejność", official: "Oficjalny przykład Project Joy", customer: "Praca klienta z wyraźną zgodą", source: "Źródło",
    permission: "Pisemna zgoda / odniesienie do potwierdzenia", permissionDate: "Zgoda zapisana", name: "Tytuł / opis obrazu", draft: "Ukryty szkic", published: "Opublikowano", noMedia: "Brak materiału",
    previous: "Wstecz", next: "Dalej", more: "Pokaż więcej", close: "Zamknij", count: "Łącznie prac", deleteNote: "Wpisz DELETE, aby usunąć przykład z galerii. Oryginały i kopie zapasowe zostają; automatyczne czyszczenie nie jest uruchamiane.",
    deleteConfirm: "Potwierdzenie", cancel: "Anuluj", mediaNote: "Kartki: obrazy. Żywe kartki: GIF, animowany WebP lub wideo. Życzenia wideo: MP4/WebM. Księgi: obrazy lub wideo. Obrazy do 25 MB; wideo do 2 GB.",
    saved: "Szkic zapisany. Opublikuj go osobno, gdy będzie gotowy.", unavailable: "Podgląd jest niedostępny. Otwórz go ponownie lub spróbuj jeszcze raz.",
  },
  de: {
    title: "Schaufenster-Werke", sub: "Verwalten Sie offizielle Beispiele und Kundenwerke mit dokumentierter Erlaubnis. Uploads und Änderungen bleiben bis zur Veröffentlichung verborgen.",
    add: "Werk hinzufügen", save: "Entwurf speichern", upload: "Medium hochladen / ersetzen", preview: "Vorschau", publish: "Veröffentlichen", hide: "Ausblenden", remove: "Werk löschen",
    empty: "Keine Werke in dieser Kategorie.", publicEmpty: "Beispiele erscheinen nach der Veröffentlichung.", load: "Laden…", error: "Die Aktion konnte nicht abgeschlossen werden. Das bisherige Material bleibt erhalten. Versuchen Sie es erneut.",
    permissionError: "Laden Sie vor der Veröffentlichung geeignetes Material hoch und dokumentieren Sie die ausdrückliche Kundenerlaubnis.", denied: "Nur der Super Admin kann die Werke verwalten.",
    category: "Kategorie", order: "Anzeigereihenfolge", official: "Offizielles Project-Joy-Beispiel", customer: "Kundenwerk mit ausdrücklicher Erlaubnis", source: "Herkunft",
    permission: "Schriftliche Erlaubnis / Nachweisreferenz", permissionDate: "Erlaubnis dokumentiert", name: "Titel / Bildbeschreibung", draft: "Verborgener Entwurf", published: "Veröffentlicht", noMedia: "Kein Medium hochgeladen",
    previous: "Zurück", next: "Weiter", more: "Mehr anzeigen", close: "Schließen", count: "Werke insgesamt", deleteNote: "Geben Sie DELETE ein, um das Beispiel aus dem Schaufenster zu entfernen. Originale und Sicherungskopien bleiben erhalten; keine automatische Bereinigung wird gestartet.",
    deleteConfirm: "Bestätigung", cancel: "Abbrechen", mediaNote: "Grußkarten: Bilder. Live Cards: GIF, animiertes WebP oder Video. Videogrüße: MP4/WebM. Erinnerungsbücher: Bilder oder Video. Bilder bis 25 MB; Videos bis 2 GB.",
    saved: "Entwurf gespeichert. Veröffentlichen Sie ihn ausdrücklich, wenn er bereit ist.", unavailable: "Die Vorschau ist nicht verfügbar. Öffnen Sie sie erneut oder versuchen Sie es noch einmal.",
  },
  fr: {
    title: "Réalisations de la vitrine", sub: "Gérez les exemples officiels et les œuvres de clients avec une autorisation enregistrée. Les fichiers et modifications restent masqués avant publication.",
    add: "Ajouter une réalisation", save: "Enregistrer le brouillon", upload: "Importer / remplacer le média", preview: "Aperçu", publish: "Publier", hide: "Masquer", remove: "Supprimer la réalisation",
    empty: "Aucune réalisation dans cette catégorie.", publicEmpty: "Les exemples apparaîtront après publication.", load: "Chargement…", error: "L’action n’a pas pu être terminée. Le média précédent est conservé. Réessayez.",
    permissionError: "Importez un média adapté et enregistrez l’autorisation explicite du client avant publication.", denied: "Seul le Super Admin peut gérer la vitrine.",
    category: "Catégorie", order: "Ordre d’affichage", official: "Exemple officiel Project Joy", customer: "Œuvre de client avec autorisation explicite", source: "Origine",
    permission: "Autorisation écrite / référence du justificatif", permissionDate: "Autorisation enregistrée", name: "Titre / description de l’image", draft: "Brouillon masqué", published: "Publié", noMedia: "Aucun média importé",
    previous: "Précédent", next: "Suivant", more: "Afficher plus", close: "Fermer", count: "Total des réalisations", deleteNote: "Saisissez DELETE pour retirer cet exemple de la vitrine. Les originaux et sauvegardes sont conservés ; aucun nettoyage automatique n’est lancé.",
    deleteConfirm: "Confirmation", cancel: "Annuler", mediaNote: "Cartes : images. Cartes animées : GIF, WebP animé ou vidéo. Vidéos de vœux : MP4/WebM. Livres : images ou vidéo. Images jusqu’à 25 Mo ; vidéos jusqu’à 2 Go.",
    saved: "Brouillon enregistré. Publiez-le explicitement lorsqu’il est prêt.", unavailable: "Cet aperçu est indisponible. Rouvrez-le ou réessayez.",
  },
};
export const sw = (lang: Lang, key: Key) => translations[lang][key];

const editorEn = {
  edit: "Edit", sourceLanguage: "Source language", translate: "Translate missing titles",
  translating: "Translating…", translations: "Translations / manual corrections",
  translationNote: "Only empty titles are translated. Existing titles and manual corrections are kept. Save the draft to store your changes. Clear a title to request a new translation.",
  retry: "Retry this language", translationFailed: "Translation failed. Retry this language when ready.",
  translationReady: "Translation prepared. Review it and save the draft.",
};
const editorTranslations: Record<Lang, Record<keyof typeof editorEn, string>> = {
  en: editorEn,
  ru: {
    edit: "Редактировать", sourceLanguage: "Язык оригинала", translate: "Перевести недостающие названия",
    translating: "Перевод…", translations: "Переводы / ручные правки",
    translationNote: "Переводятся только пустые названия. Существующие названия и ручные правки сохраняются. Сохраните черновик, чтобы записать изменения. Очистите название, чтобы запросить новый перевод.",
    retry: "Повторить для этого языка", translationFailed: "Перевод не удался. Повторите для этого языка, когда будете готовы.",
    translationReady: "Перевод подготовлен. Проверьте его и сохраните черновик.",
  },
  uk: {
    edit: "Редагувати", sourceLanguage: "Мова оригіналу", translate: "Перекласти відсутні назви",
    translating: "Переклад…", translations: "Переклади / ручні правки",
    translationNote: "Перекладаються лише порожні назви. Наявні назви й ручні правки зберігаються. Збережіть чернетку, щоб записати зміни. Очистьте назву, щоб запросити новий переклад.",
    retry: "Повторити для цієї мови", translationFailed: "Переклад не вдався. Повторіть для цієї мови, коли будете готові.",
    translationReady: "Переклад підготовлено. Перевірте його й збережіть чернетку.",
  },
  pl: {
    edit: "Edytuj", sourceLanguage: "Język źródłowy", translate: "Przetłumacz brakujące tytuły",
    translating: "Tłumaczenie…", translations: "Tłumaczenia / ręczne poprawki",
    translationNote: "Tłumaczone są tylko puste tytuły. Istniejące tytuły i ręczne poprawki zostają. Zapisz szkic, aby zachować zmiany. Wyczyść tytuł, aby zamówić nowe tłumaczenie.",
    retry: "Ponów dla tego języka", translationFailed: "Tłumaczenie nie powiodło się. Ponów dla tego języka, gdy będziesz gotowy.",
    translationReady: "Tłumaczenie przygotowane. Sprawdź je i zapisz szkic.",
  },
  de: {
    edit: "Bearbeiten", sourceLanguage: "Ausgangssprache", translate: "Fehlende Titel übersetzen",
    translating: "Übersetzung läuft…", translations: "Übersetzungen / manuelle Korrekturen",
    translationNote: "Nur leere Titel werden übersetzt. Vorhandene Titel und manuelle Korrekturen bleiben erhalten. Speichern Sie den Entwurf, um Änderungen zu sichern. Leeren Sie einen Titel, um eine neue Übersetzung anzufordern.",
    retry: "Diese Sprache erneut versuchen", translationFailed: "Übersetzung fehlgeschlagen. Versuchen Sie diese Sprache erneut, wenn Sie bereit sind.",
    translationReady: "Übersetzung vorbereitet. Prüfen Sie sie und speichern Sie den Entwurf.",
  },
  fr: {
    edit: "Modifier", sourceLanguage: "Langue source", translate: "Traduire les titres manquants",
    translating: "Traduction…", translations: "Traductions / corrections manuelles",
    translationNote: "Seuls les titres vides sont traduits. Les titres existants et corrections manuelles sont conservés. Enregistrez le brouillon pour conserver les changements. Effacez un titre pour demander une nouvelle traduction.",
    retry: "Réessayer cette langue", translationFailed: "La traduction a échoué. Réessayez cette langue lorsque vous êtes prêt.",
    translationReady: "Traduction préparée. Vérifiez-la et enregistrez le brouillon.",
  },
};
export const swe = (lang: Lang, key: keyof typeof editorEn) => editorTranslations[lang][key];
