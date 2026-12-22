export interface RewardNotice {
  id: string;
  amount: number;
  /** The reason exactly as the Super Admin wrote it. */
  reason: string | null;
  /** A saved translation of the reason into the reader's language, when one exists. */
  translated: string | null;
  /** True when the reason still needs a translation into the reader's language. */
  translate: boolean;
}

export const REWARD_LANGS = ["en", "ru", "uk", "pl", "de", "fr"] as const;
export type RewardLang = (typeof REWARD_LANGS)[number];
