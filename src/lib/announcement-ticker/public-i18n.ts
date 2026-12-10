// Visitor-facing labels of the announcement ticker, six languages.
import type { Lang } from "@/lib/i18n/types";

const L = (en: string, ru: string, de: string, uk: string, fr: string, pl: string): Record<Lang, string> =>
  ({ en, ru, de, uk, fr, pl });

const TEXTS: Record<string, Record<Lang, string>> = {
  label: L("Announcements", "Объявления", "Mitteilungen", "Оголошення", "Annonces", "Ogłoszenia"),
  pause: L("Pause", "Пауза", "Pause", "Пауза", "Pause", "Pauza"),
  resume: L("Resume", "Продолжить", "Fortsetzen", "Продовжити", "Reprendre", "Wznów"),
  close: L("Hide", "Скрыть", "Ausblenden", "Сховати", "Masquer", "Ukryj"),
  show: L("Show announcements", "Показать объявления", "Mitteilungen anzeigen", "Показати оголошення", "Afficher les annonces", "Pokaż ogłoszenia"),
};

export const tickerLabel = (lang: Lang, key: string): string => TEXTS[key]?.[lang] ?? TEXTS[key]?.en ?? key;
