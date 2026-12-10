// Visitor-facing labels of the announcement ticker, six languages.
import type { Lang } from "@/lib/i18n/types";

const L = (en: string, ru: string, de: string, uk: string, fr: string, pl: string): Record<Lang, string> =>
  ({ en, ru, de, uk, fr, pl });

const TEXTS: Record<string, Record<Lang, string>> = {
  label: L("Announcements", "Объявления", "Mitteilungen", "Оголошення", "Annonces", "Ogłoszenia"),
  pause: L("Pause scrolling", "Остановить прокрутку", "Lauftext anhalten", "Зупинити прокручування", "Mettre le défilement en pause", "Zatrzymaj przewijanie"),
  resume: L("Resume scrolling", "Продолжить прокрутку", "Lauftext fortsetzen", "Продовжити прокручування", "Reprendre le défilement", "Wznów przewijanie"),
  close: L("Hide announcements", "Скрыть объявления", "Mitteilungen ausblenden", "Сховати оголошення", "Masquer les annonces", "Ukryj ogłoszenia"),
};

export const tickerLabel = (lang: Lang, key: string): string => TEXTS[key]?.[lang] ?? TEXTS[key]?.en ?? key;
