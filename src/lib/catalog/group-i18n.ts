import type { Lang } from '@/lib/i18n';
const labels = {
 title: ['Public catalog categories','Категории публичного каталога','Категорії публічного каталогу','Kategorie katalogu publicznego','Öffentliche Katalogkategorien','Catégories du catalogue public'],
 description: ['Edit names, included occasions, visibility and order. Detailed classifications and Events remain unchanged.','Изменяйте названия, поводы, видимость и порядок. Подробная классификация и меню событий не меняются.','Змінюйте назви, приводи, видимість і порядок. Детальна класифікація та меню подій не змінюються.','Zmieniaj nazwy, okazje, widoczność i kolejność. Szczegółowa klasyfikacja i menu wydarzeń pozostają bez zmian.','Namen, Anlässe, Sichtbarkeit und Reihenfolge bearbeiten. Klassifizierung und Ereignismenü bleiben unverändert.','Modifiez les noms, occasions, visibilité et ordre. La classification détaillée et le menu des événements restent inchangés.'],
 visible: ['Visible in catalog','Виден в каталоге','Видимий у каталозі','Widoczny w katalogu','Im Katalog sichtbar','Visible dans le catalogue'],
 order: ['Display order','Порядок отображения','Порядок відображення','Kolejność wyświetlania','Anzeigereihenfolge',"Ordre d’affichage"],
 members: ['Included occasions','Включённые поводы','Включені приводи','Uwzględnione okazje','Enthaltene Anlässe','Occasions incluses'],
 occasions: ['Occasion visibility and recovery','Видимость и восстановление поводов','Видимість і відновлення приводів','Widoczność i przywracanie okazji','Sichtbarkeit und Wiederherstellung von Anlässen','Visibilité et restauration des occasions'],
 save: ['Save','Сохранить','Зберегти','Zapisz','Speichern','Enregistrer'],
 saved: ['Saved','Сохранено','Збережено','Zapisano','Gespeichert','Enregistré'],
 error: ['Could not save. Your edits are retained.','Не удалось сохранить. Ваши изменения сохранены в форме.','Не вдалося зберегти. Ваші зміни залишено у формі.','Nie udało się zapisać. Zmiany pozostały w formularzu.','Speichern fehlgeschlagen. Ihre Änderungen bleiben im Formular.',"Échec de l’enregistrement. Vos modifications restent dans le formulaire."],
 loadError: ['Could not load catalog categories.','Не удалось загрузить категории каталога.','Не вдалося завантажити категорії каталогу.','Nie udało się wczytać kategorii katalogu.','Katalogkategorien konnten nicht geladen werden.','Impossible de charger les catégories du catalogue.'],
 cardsError: ['Could not load the cards.','Не удалось загрузить открытки.','Не вдалося завантажити листівки.','Nie udało się wczytać kartek.','Die Karten konnten nicht geladen werden.','Impossible de charger les cartes.'],
 retry: ['Try again','Повторить','Спробувати ще раз','Spróbuj ponownie','Erneut versuchen','Réessayer'],
 loading: ['Loading…','Загрузка…','Завантаження…','Ładowanie…','Wird geladen…','Chargement…'],
} as const;
const langs: Lang[] = ['en','ru','uk','pl','de','fr'];
export function groupText(key: keyof typeof labels, lang: Lang) { return labels[key][langs.indexOf(lang)] ?? labels[key][0]; }
