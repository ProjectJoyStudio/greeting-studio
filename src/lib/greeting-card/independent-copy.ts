import type { Lang } from '@/lib/i18n';
const languages: Lang[] = ['en', 'ru', 'uk', 'pl', 'de', 'fr'];
/** Counts come from reserved server allowance, never from the selected picture. */
export function cardAllowanceText(n: number, lang: Lang, more = false): string {
  const count = Math.max(0, Math.floor(n));
  if (!count) return independentCardText('exhausted', lang);
  const plural = new Intl.PluralRules(lang).select(count);
  const one = plural === 'one', few = plural === 'few';
  const amount = new Intl.NumberFormat(lang).format(count);
  switch (lang) {
    case 'ru': return `Вы можете создать ${more ? 'ещё ' : ''}${amount} ${one ? 'открытку' : few ? 'открытки' : 'открыток'}.`;
    case 'uk': return `Ви можете створити ${more ? 'ще ' : ''}${amount} ${one ? 'листівку' : few ? 'листівки' : 'листівок'}.`;
    case 'pl': return `Możesz utworzyć ${more ? 'jeszcze ' : ''}${amount} ${one ? 'kartkę' : few ? 'kartki' : 'kartek'}.`;
    case 'de': return `Sie können ${more ? 'noch ' : ''}${amount} ${one ? 'Grußkarte' : 'Grußkarten'} erstellen.`;
    case 'fr': return `Vous pouvez créer ${more ? 'encore ' : ''}${amount} ${one ? 'carte' : 'cartes'} de vœux.`;
    default: return `You can create ${amount} ${more ? 'more ' : ''}greeting ${one ? 'card' : 'cards'}.`;
  }
}
const copy = {
  previous: ['Previous', 'Назад', 'Назад', 'Poprzednia', 'Zurück', 'Précédent'],
  next: ['Next', 'Вперёд', 'Далі', 'Następna', 'Weiter', 'Suivant'],
  exhausted: ['All paid cards have been created.', 'Все оплаченные открытки созданы.', 'Усі оплачені листівки створено.', 'Wszystkie opłacone kartki zostały utworzone.', 'Alle bezahlten Grußkarten wurden erstellt.', 'Toutes les cartes payées ont été créées.'],
  uncertain: ['The previous generation needs reconciliation. Its allowance is reserved; no replacement will be submitted.', 'Предыдущая генерация требует сверки. Её лимит зарезервирован; повторная генерация не запускается.', 'Попередня генерація потребує звірки. Її ліміт зарезервовано; повторну генерацію не буде запущено.', 'Poprzednie generowanie wymaga uzgodnienia. Jego limit jest zarezerwowany; nowe żądanie nie zostanie wysłane.', 'Die vorherige Generierung muss abgeglichen werden. Ihr Kontingent bleibt reserviert; es wird kein Ersatz gestartet.', 'La génération précédente doit être réconciliée. Son quota reste réservé ; aucun remplacement ne sera lancé.'],
  restore: ['Restoring your card and purchased generations…', 'Восстанавливаем открытку и оплаченные генерации…', 'Відновлюємо листівку й оплачені генерації…', 'Przywracanie kartki i opłaconych generowań…', 'Karte und bezahlte Generierungen werden wiederhergestellt…', 'Restauration de votre carte et des générations payées…'],
  recoveryError: ['Your card or purchased allowance could not be loaded. Nothing has been reset or charged. Please retry.', 'Не удалось загрузить открытку или оплаченные генерации. Ничего не сброшено и кредиты не списаны. Повторите попытку.', 'Не вдалося завантажити листівку або оплачені генерації. Нічого не скинуто й кредити не списано. Спробуйте знову.', 'Nie udało się wczytać kartki lub opłaconych generowań. Nic nie zresetowano ani nie pobrano kredytów. Spróbuj ponownie.', 'Karte oder bezahltes Kontingent konnte nicht geladen werden. Nichts wurde zurückgesetzt oder berechnet. Bitte erneut versuchen.', 'Impossible de charger la carte ou les générations payées. Rien n’a été réinitialisé ni débité. Réessayez.'],
  retry: ['Retry', 'Повторить', 'Повторити', 'Spróbuj ponownie', 'Erneut versuchen', 'Réessayer'],
  photoBlocked: ['Photos are loading or require verification. Retry loading or remove the unverified photo.', 'Фотографии загружаются или требуют проверки. Повторите загрузку или уберите непроверенное фото.', 'Фотографії завантажуються або потребують перевірки. Повторіть завантаження чи приберіть неперевірене фото.', 'Zdjęcia są wczytywane lub wymagają weryfikacji. Wczytaj ponownie lub usuń niezweryfikowane zdjęcie.', 'Fotos werden geladen oder müssen geprüft werden. Erneut laden oder ungeprüftes Foto entfernen.', 'Les photos se chargent ou doivent être vérifiées. Rechargez-les ou retirez la photo non vérifiée.'],
  loadingPhotos: ['Loading your photos…', 'Загружаем ваши фотографии…', 'Завантажуємо ваші фотографії…', 'Wczytywanie zdjęć…', 'Ihre Fotos werden geladen…', 'Chargement de vos photos…'],
  preparing: ['Preparing photo…', 'Подготавливаем фото…', 'Готуємо фото…', 'Przygotowywanie zdjęcia…', 'Foto wird vorbereitet…', 'Préparation de la photo…'],
  detecting: ['Checking faces on this device…', 'Проверяем лица на этом устройстве…', 'Перевіряємо обличчя на цьому пристрої…', 'Sprawdzanie twarzy na tym urządzeniu…', 'Gesichter werden auf diesem Gerät geprüft…', 'Vérification des visages sur cet appareil…'],
  verifying: ['Verifying the uploaded photo on the server…', 'Проверяем загруженное фото на сервере…', 'Перевіряємо завантажене фото на сервері…', 'Weryfikacja przesłanego zdjęcia na serwerze…', 'Hochgeladenes Foto wird auf dem Server geprüft…', 'Vérification de la photo téléversée sur le serveur…'],
  photoLoadError: ['Photos could not be loaded. Retry to restore the upload panel; your card is preserved.', 'Не удалось загрузить фотографии. Повторите попытку, чтобы восстановить панель; открытка сохранена.', 'Не вдалося завантажити фотографії. Спробуйте знову, щоб відновити панель; листівку збережено.', 'Nie udało się wczytać zdjęć. Spróbuj ponownie, aby przywrócić panel; kartka została zachowana.', 'Fotos konnten nicht geladen werden. Erneut versuchen, um das Fotofeld wiederherzustellen; Ihre Karte bleibt erhalten.', 'Impossible de charger les photos. Réessayez pour restaurer le panneau ; votre carte est conservée.'],
  references: ['Private references associated with this card (unchanged by later generations).', 'Личные референсы этой открытки (не изменяются следующими генерациями).', 'Особисті референси цієї листівки (не змінюються наступними генераціями).', 'Prywatne zdjęcia odniesienia tej kartki (kolejne generowania ich nie zmieniają).', 'Private Referenzfotos dieser Karte (spätere Generierungen ändern sie nicht).', 'Références privées de cette carte (inchangées par les générations suivantes).'],
  completed: ['Completed cards', 'Завершённые открытки', 'Завершені листівки', 'Ukończone kartki', 'Abgeschlossene Grußkarten', 'Cartes terminées'],
  allowance: ['Purchased card generations', 'Оплаченные генерации открыток', 'Оплачені генерації листівок', 'Opłacone generowania kartek', 'Bezahlte Kartengenerierungen', 'Générations de cartes payées'],
} as const;
export function independentCardText(key: keyof typeof copy, lang: Lang): string {
  return copy[key][languages.indexOf(lang)] ?? copy[key][0];
}
