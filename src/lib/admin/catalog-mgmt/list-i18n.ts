import type { Lang } from '@/lib/i18n';
const D = {
 total: ['Matching records','Найдено записей','Знайдено записів','Pasujące rekordy','Passende Einträge','Enregistrements correspondants'],
 page: ['Page','Страница','Сторінка','Strona','Seite','Page'],
 previous: ['Previous','Назад','Назад','Poprzednia','Zurück','Précédente'],
 next: ['Next','Далее','Далі','Następna','Weiter','Suivante'],
 sort: ['Sort','Сортировка','Сортування','Sortowanie','Sortierung','Tri'],
 newest: ['Newest first','Сначала новые','Спочатку нові','Od najnowszych','Neueste zuerst','Plus récents'],
 oldest: ['Oldest first','Сначала старые','Спочатку старі','Od najstarszych','Älteste zuerst','Plus anciens'],
 name: ['Name','Название','Назва','Nazwa','Name','Nom'],
 order: ['Display order','Порядок отображения','Порядок відображення','Kolejność wyświetlania','Anzeigereihenfolge',"Ordre d’affichage"],
 loading: ['Loading…','Загрузка…','Завантаження…','Ładowanie…','Wird geladen…','Chargement…'],
} as const;
const languages: Lang[] = ['en','ru','uk','pl','de','fr'];
export function catalogListText(key: keyof typeof D, lang: Lang) { return D[key][languages.indexOf(lang)] ?? D[key][0]; }
