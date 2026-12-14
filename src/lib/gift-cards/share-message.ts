// The message the buyer sends with a gift's personal link. It is written in
// the language saved with the gift at preparation — never in whatever the
// interface shows later — so it does not go through the site's dictionaries.
// It speaks for the sender: Project Joy is never named as the giver, and JOY
// stays untranslated. The Russian text is the owner's master text.

export const GIFT_SHARE_LANGS = ["ru", "uk", "en", "pl", "de", "fr"] as const;
export type GiftShareLang = (typeof GIFT_SHARE_LANGS)[number];

/** A stored or submitted language; anything else is not a sharing language. */
export const readGiftShareLang = (value: unknown): GiftShareLang | null =>
  GIFT_SHARE_LANGS.find((l) => l === value) ?? null;

const MESSAGE: Record<GiftShareLang, readonly [string, string, string]> = {
  ru: [
    "🎁 Тебя ждёт приятный сюрприз!",
    "Пусть этот подарок принесёт тебе немного радости и сделает день чуточку светлее.",
    "✨ Открой свою подарочную открытку JOY по ссылке:",
  ],
  uk: [
    "🎁 На тебе чекає приємний сюрприз!",
    "Нехай цей подарунок принесе тобі трішки радості та зробить день трохи світлішим.",
    "✨ Відкрий свою подарункову листівку JOY за посиланням:",
  ],
  en: [
    "🎁 A lovely surprise is waiting for you!",
    "May this gift bring you a little joy and make your day a bit brighter.",
    "✨ Open your JOY gift card here:",
  ],
  pl: [
    "🎁 Czeka na Ciebie miła niespodzianka!",
    "Niech ten prezent przyniesie Ci trochę radości i sprawi, że dzień będzie odrobinę jaśniejszy.",
    "✨ Otwórz swoją kartkę podarunkową JOY, klikając w link:",
  ],
  de: [
    "🎁 Auf dich wartet eine schöne Überraschung!",
    "Möge dieses Geschenk dir ein wenig Freude bringen und deinen Tag ein bisschen heller machen.",
    "✨ Öffne deine JOY-Geschenkkarte über diesen Link:",
  ],
  fr: [
    "🎁 Une jolie surprise t’attend !",
    "Que ce cadeau t’apporte un peu de joie et rende ta journée un peu plus lumineuse.",
    "✨ Ouvre ta carte cadeau JOY en suivant ce lien :",
  ],
};

/** The complete message with the gift's personal link on its own last line. */
export function giftShareMessage(lang: GiftShareLang, url: string): string {
  const [surprise, wish, open] = MESSAGE[lang];
  return `${surprise}\n\n${wish}\n\n${open}\n${url}`;
}
