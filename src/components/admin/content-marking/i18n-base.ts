// The shape of this section's texts: one entry per key, six languages.
import type { Lang } from "@/lib/i18n/types";

export type Texts = Record<string, Record<Lang, string>>;
export const L = (en: string, ru: string, de: string, uk: string, fr: string, pl: string): Record<Lang, string> =>
  ({ en, ru, de, uk, fr, pl });
