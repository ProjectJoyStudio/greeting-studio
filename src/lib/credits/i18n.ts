import type { Lang } from "@/lib/i18n/types";

/** Customer-facing units never expose the internal wallet classification. */
export function creditWord(_lang: Lang, _isTest: boolean, realWord: string): string {
  return realWord;
}

const LABELS: Record<string, Record<Lang, string>> = {
  total: {
    en: "Total balance",
    ru: "Общий баланс",
    de: "Gesamtguthaben",
    uk: "Загальний баланс",
    fr: "Solde total",
    pl: "Saldo łączne",
  },
  yours: {
    en: "Your Credits",
    ru: "Ваши кредиты",
    de: "Deine Credits",
    uk: "Ваші кредити",
    fr: "Vos crédits",
    pl: "Twoje kredyty",
  },
  bonus: {
    en: "Bonus Credits",
    ru: "Бонусные кредиты",
    de: "Bonus-Credits",
    uk: "Бонусні кредити",
    fr: "Crédits bonus",
    pl: "Kredyty bonusowe",
  },
};

export function creditLabel(lang: Lang, key: "total" | "yours" | "bonus"): string {
  const row = LABELS[key];
  return row[lang] ?? row.en;
}
