import {
  createContext,
  useContext,
  useEffect,
  useState,
  type Context,
  type ReactNode,
} from "react";

import { LANGS, type Dict, type Lang } from "./types";
import en from "./locales/en";
import ru from "./locales/ru";
import de from "./locales/de";
import uk from "./locales/uk";
import fr from "./locales/fr";
import pl from "./locales/pl";
import { AUTH_DASHBOARD } from "./locales/auth-dashboard";
import { STUDIO } from "./locales/studio";
import { ADMIN_I18N } from "./locales/admin";
import { CATALOG_PAGES } from "./locales/catalog-pages";
import { SHOWCASE_I18N } from "./locales/showcase";
import { FIRST_FREE_I18N } from "./locales/first-free";
import { GREETING_CARDS_I18N } from "./locales/greeting-cards";
import { DELETED_CARDS_I18N } from "./locales/deleted-cards";
import { CARD_ORDERS_I18N } from "./locales/card-orders";
import { HERO_CREDITS_I18N } from "./locales/hero-credits";
import { LIVE_CARDS_I18N } from "./locales/live-cards";
import { GENERATION_QUEUE_I18N } from "./locales/generation-queue";
import { LIVE_ANIMATION_I18N } from "./locales/live-animation";
import { LIVE_LIBRARY_I18N } from "./locales/live-library";
import { LIVE_EDITOR_I18N } from "./locales/live-editor";
import { STUDIO_PROMOS_I18N } from "./locales/studio-promos";
import { PERSONAL_VIDEO_I18N } from "./locales/personal-video";
import { PERSONAL_VIDEO_SETUP_I18N } from "./locales/personal-video-setup";
import { PERSONAL_VIDEO_VOICE_I18N } from "./locales/personal-video-voice";
import { PERSONAL_VIDEO_SELF_RECORD_I18N } from "./locales/personal-video-self-record";
import { PERSONAL_VIDEO_ORDER_I18N } from "./locales/personal-video-order";
import { MY_VOICES_I18N } from "./locales/my-voices";
import { MUSIC_I18N } from "./locales/music";
import { SHARE_I18N } from "./locales/share";
import { PERSONAL_VIDEO_RENDER_I18N } from "./locales/personal-video-render";
import { PERSONAL_VIDEO_DELIVERY_I18N } from "./locales/personal-video-delivery";
import { MEMORY_BOOK_I18N } from "./locales/memory-book";
import { MEMORY_BOOK_PACKAGES_I18N } from "./locales/memory-book-packages";
import { MEMORY_BOOK_DESIGNS_I18N } from "./locales/memory-book-designs";
import { MEMORY_BOOKS_DASHBOARD_I18N } from "./locales/memory-books-dashboard";
import { MEMORY_BOOK_STORAGE_EXT_I18N } from "./locales/memory-book-storage-ext";
import { MEMORY_BOOK_MATERIALS_I18N } from "./locales/memory-book-materials";
import { MEMORY_BOOK_PAGES_I18N } from "./locales/memory-book-pages";
import { MEMORY_BOOK_DECORATIONS_I18N } from "./locales/memory-book-decorations";
import { MEMORY_BOOK_VIDEO_I18N } from "./locales/memory-book-video";
import { MEMORY_BOOK_PREVIEW_I18N } from "./locales/memory-book-preview";
import { MEMORY_BOOK_COMPLETE_I18N } from "./locales/memory-book-complete";
import { MEMORY_BOOK_MUSIC_I18N } from "./locales/memory-book-music";
import { MEMORY_BOOK_ADMIN_MGMT_I18N } from "./locales/memory-book-admin-mgmt";
import { MEMORY_BOOK_RECOVERY } from "./locales/memory-book-recovery";
import { MEMORY_BOOK_AUTO_RENEWAL } from "./locales/memory-book-auto-renewal";
import { PRODUCT_PRICING_I18N } from "./locales/product-pricing";
import { GIFT_CARD_I18N } from "./locales/gift-card";
import { GREETING_CALENDAR_I18N } from "./locales/greeting-calendar";
import { SUPPORT_I18N } from "./locales/support";
import { CONTENT_MARKING_I18N } from "./locales/content-marking";
import { CHARITY_I18N } from "./locales/charity";
import { CM_DICT } from "@/lib/admin/catalog-mgmt/i18n";

export { LANGS };
export type { Lang, Dict };

// Merge the auth/dashboard namespace into each locale so `t()` resolves
// every UI string from a single flat dictionary per language.
const DICTS: Record<Lang, Dict> = {
  en: {
    ...en,
    ...AUTH_DASHBOARD.en,
    ...STUDIO.en,
    ...ADMIN_I18N.en,
    ...CM_DICT.en,
    ...CATALOG_PAGES.en,
    ...SHOWCASE_I18N.en,
    ...FIRST_FREE_I18N.en,
    ...HERO_CREDITS_I18N.en,
    ...GREETING_CARDS_I18N.en,
    ...DELETED_CARDS_I18N.en,
    ...CARD_ORDERS_I18N.en,
    ...LIVE_CARDS_I18N.en,
    ...GENERATION_QUEUE_I18N.en,
    ...LIVE_ANIMATION_I18N.en,
    ...LIVE_LIBRARY_I18N.en,
    ...LIVE_EDITOR_I18N.en,
    ...STUDIO_PROMOS_I18N.en,
    ...PERSONAL_VIDEO_I18N.en,
    ...PERSONAL_VIDEO_SETUP_I18N.en,
    ...PERSONAL_VIDEO_VOICE_I18N.en,
    ...PERSONAL_VIDEO_SELF_RECORD_I18N.en,
    ...PERSONAL_VIDEO_ORDER_I18N.en,
    ...MY_VOICES_I18N.en,
    ...MUSIC_I18N.en,
    ...SHARE_I18N.en,
    ...PERSONAL_VIDEO_RENDER_I18N.en,
    ...PERSONAL_VIDEO_DELIVERY_I18N.en,
    ...MEMORY_BOOK_I18N.en,
    ...MEMORY_BOOK_PACKAGES_I18N.en,
    ...MEMORY_BOOK_DESIGNS_I18N.en,
    ...MEMORY_BOOKS_DASHBOARD_I18N.en,
    ...MEMORY_BOOK_STORAGE_EXT_I18N.en,
    ...MEMORY_BOOK_MATERIALS_I18N.en,
    ...MEMORY_BOOK_PAGES_I18N.en,
    ...MEMORY_BOOK_DECORATIONS_I18N.en,
    ...MEMORY_BOOK_VIDEO_I18N.en,
    ...MEMORY_BOOK_PREVIEW_I18N.en,
    ...MEMORY_BOOK_COMPLETE_I18N.en,
    ...MEMORY_BOOK_MUSIC_I18N.en,
    ...MEMORY_BOOK_ADMIN_MGMT_I18N.en,
    ...MEMORY_BOOK_AUTO_RENEWAL.en,
    ...PRODUCT_PRICING_I18N.en,
    ...GIFT_CARD_I18N.en,
    ...GREETING_CALENDAR_I18N.en,
    ...SUPPORT_I18N.en,
    ...CONTENT_MARKING_I18N.en,
    ...MEMORY_BOOK_RECOVERY.en,
    ...CHARITY_I18N.en,
  },
  ru: {
    ...ru,
    ...AUTH_DASHBOARD.ru,
    ...STUDIO.ru,
    ...ADMIN_I18N.ru,
    ...CM_DICT.ru,
    ...CATALOG_PAGES.ru,
    ...SHOWCASE_I18N.ru,
    ...FIRST_FREE_I18N.ru,
    ...HERO_CREDITS_I18N.ru,
    ...GREETING_CARDS_I18N.ru,
    ...DELETED_CARDS_I18N.ru,
    ...CARD_ORDERS_I18N.ru,
    ...LIVE_CARDS_I18N.ru,
    ...GENERATION_QUEUE_I18N.ru,
    ...LIVE_ANIMATION_I18N.ru,
    ...LIVE_LIBRARY_I18N.ru,
    ...LIVE_EDITOR_I18N.ru,
    ...STUDIO_PROMOS_I18N.ru,
    ...PERSONAL_VIDEO_I18N.ru,
    ...PERSONAL_VIDEO_SETUP_I18N.ru,
    ...PERSONAL_VIDEO_VOICE_I18N.ru,
    ...PERSONAL_VIDEO_SELF_RECORD_I18N.ru,
    ...PERSONAL_VIDEO_ORDER_I18N.ru,
    ...MY_VOICES_I18N.ru,
    ...MUSIC_I18N.ru,
    ...SHARE_I18N.ru,
    ...PERSONAL_VIDEO_RENDER_I18N.ru,
    ...PERSONAL_VIDEO_DELIVERY_I18N.ru,
    ...MEMORY_BOOK_I18N.ru,
    ...MEMORY_BOOK_PACKAGES_I18N.ru,
    ...MEMORY_BOOK_DESIGNS_I18N.ru,
    ...MEMORY_BOOKS_DASHBOARD_I18N.ru,
    ...MEMORY_BOOK_STORAGE_EXT_I18N.ru,
    ...MEMORY_BOOK_MATERIALS_I18N.ru,
    ...MEMORY_BOOK_PAGES_I18N.ru,
    ...MEMORY_BOOK_DECORATIONS_I18N.ru,
    ...MEMORY_BOOK_VIDEO_I18N.ru,
    ...MEMORY_BOOK_PREVIEW_I18N.ru,
    ...MEMORY_BOOK_COMPLETE_I18N.ru,
    ...MEMORY_BOOK_MUSIC_I18N.ru,
    ...MEMORY_BOOK_ADMIN_MGMT_I18N.ru,
    ...MEMORY_BOOK_AUTO_RENEWAL.ru,
    ...PRODUCT_PRICING_I18N.ru,
    ...GIFT_CARD_I18N.ru,
    ...GREETING_CALENDAR_I18N.ru,
    ...SUPPORT_I18N.ru,
    ...CONTENT_MARKING_I18N.ru,
    ...MEMORY_BOOK_RECOVERY.ru,
    ...CHARITY_I18N.ru,
  },
  de: {
    ...de,
    ...AUTH_DASHBOARD.de,
    ...STUDIO.de,
    ...ADMIN_I18N.de,
    ...CM_DICT.de,
    ...CATALOG_PAGES.de,
    ...SHOWCASE_I18N.de,
    ...FIRST_FREE_I18N.de,
    ...HERO_CREDITS_I18N.de,
    ...GREETING_CARDS_I18N.de,
    ...DELETED_CARDS_I18N.de,
    ...CARD_ORDERS_I18N.de,
    ...LIVE_CARDS_I18N.de,
    ...GENERATION_QUEUE_I18N.de,
    ...LIVE_ANIMATION_I18N.de,
    ...LIVE_LIBRARY_I18N.de,
    ...LIVE_EDITOR_I18N.de,
    ...STUDIO_PROMOS_I18N.de,
    ...PERSONAL_VIDEO_I18N.de,
    ...PERSONAL_VIDEO_SETUP_I18N.de,
    ...PERSONAL_VIDEO_VOICE_I18N.de,
    ...PERSONAL_VIDEO_SELF_RECORD_I18N.de,
    ...PERSONAL_VIDEO_ORDER_I18N.de,
    ...MY_VOICES_I18N.de,
    ...MUSIC_I18N.de,
    ...SHARE_I18N.de,
    ...PERSONAL_VIDEO_RENDER_I18N.de,
    ...PERSONAL_VIDEO_DELIVERY_I18N.de,
    ...MEMORY_BOOK_I18N.de,
    ...MEMORY_BOOK_PACKAGES_I18N.de,
    ...MEMORY_BOOK_DESIGNS_I18N.de,
    ...MEMORY_BOOKS_DASHBOARD_I18N.de,
    ...MEMORY_BOOK_STORAGE_EXT_I18N.de,
    ...MEMORY_BOOK_MATERIALS_I18N.de,
    ...MEMORY_BOOK_PAGES_I18N.de,
    ...MEMORY_BOOK_DECORATIONS_I18N.de,
    ...MEMORY_BOOK_VIDEO_I18N.de,
    ...MEMORY_BOOK_PREVIEW_I18N.de,
    ...MEMORY_BOOK_COMPLETE_I18N.de,
    ...MEMORY_BOOK_MUSIC_I18N.de,
    ...MEMORY_BOOK_ADMIN_MGMT_I18N.de,
    ...MEMORY_BOOK_AUTO_RENEWAL.de,
    ...PRODUCT_PRICING_I18N.de,
    ...GIFT_CARD_I18N.de,
    ...GREETING_CALENDAR_I18N.de,
    ...SUPPORT_I18N.de,
    ...CONTENT_MARKING_I18N.de,
    ...MEMORY_BOOK_RECOVERY.de,
    ...CHARITY_I18N.de,
  },
  uk: {
    ...uk,
    ...AUTH_DASHBOARD.uk,
    ...STUDIO.uk,
    ...ADMIN_I18N.uk,
    ...CM_DICT.uk,
    ...CATALOG_PAGES.uk,
    ...SHOWCASE_I18N.uk,
    ...FIRST_FREE_I18N.uk,
    ...HERO_CREDITS_I18N.uk,
    ...GREETING_CARDS_I18N.uk,
    ...DELETED_CARDS_I18N.uk,
    ...CARD_ORDERS_I18N.uk,
    ...LIVE_CARDS_I18N.uk,
    ...GENERATION_QUEUE_I18N.uk,
    ...LIVE_ANIMATION_I18N.uk,
    ...LIVE_LIBRARY_I18N.uk,
    ...LIVE_EDITOR_I18N.uk,
    ...STUDIO_PROMOS_I18N.uk,
    ...PERSONAL_VIDEO_I18N.uk,
    ...PERSONAL_VIDEO_SETUP_I18N.uk,
    ...PERSONAL_VIDEO_VOICE_I18N.uk,
    ...PERSONAL_VIDEO_SELF_RECORD_I18N.uk,
    ...PERSONAL_VIDEO_ORDER_I18N.uk,
    ...MY_VOICES_I18N.uk,
    ...MUSIC_I18N.uk,
    ...SHARE_I18N.uk,
    ...PERSONAL_VIDEO_RENDER_I18N.uk,
    ...PERSONAL_VIDEO_DELIVERY_I18N.uk,
    ...MEMORY_BOOK_I18N.uk,
    ...MEMORY_BOOK_PACKAGES_I18N.uk,
    ...MEMORY_BOOK_DESIGNS_I18N.uk,
    ...MEMORY_BOOKS_DASHBOARD_I18N.uk,
    ...MEMORY_BOOK_STORAGE_EXT_I18N.uk,
    ...MEMORY_BOOK_MATERIALS_I18N.uk,
    ...MEMORY_BOOK_PAGES_I18N.uk,
    ...MEMORY_BOOK_DECORATIONS_I18N.uk,
    ...MEMORY_BOOK_VIDEO_I18N.uk,
    ...MEMORY_BOOK_PREVIEW_I18N.uk,
    ...MEMORY_BOOK_COMPLETE_I18N.uk,
    ...MEMORY_BOOK_MUSIC_I18N.uk,
    ...MEMORY_BOOK_ADMIN_MGMT_I18N.uk,
    ...MEMORY_BOOK_AUTO_RENEWAL.uk,
    ...PRODUCT_PRICING_I18N.uk,
    ...GIFT_CARD_I18N.uk,
    ...GREETING_CALENDAR_I18N.uk,
    ...SUPPORT_I18N.uk,
    ...CONTENT_MARKING_I18N.uk,
    ...MEMORY_BOOK_RECOVERY.uk,
    ...CHARITY_I18N.uk,
  },
  fr: {
    ...fr,
    ...AUTH_DASHBOARD.fr,
    ...STUDIO.fr,
    ...ADMIN_I18N.fr,
    ...CM_DICT.fr,
    ...CATALOG_PAGES.fr,
    ...SHOWCASE_I18N.fr,
    ...FIRST_FREE_I18N.fr,
    ...HERO_CREDITS_I18N.fr,
    ...GREETING_CARDS_I18N.fr,
    ...DELETED_CARDS_I18N.fr,
    ...CARD_ORDERS_I18N.fr,
    ...LIVE_CARDS_I18N.fr,
    ...GENERATION_QUEUE_I18N.fr,
    ...LIVE_ANIMATION_I18N.fr,
    ...LIVE_LIBRARY_I18N.fr,
    ...LIVE_EDITOR_I18N.fr,
    ...STUDIO_PROMOS_I18N.fr,
    ...PERSONAL_VIDEO_I18N.fr,
    ...PERSONAL_VIDEO_SETUP_I18N.fr,
    ...PERSONAL_VIDEO_VOICE_I18N.fr,
    ...PERSONAL_VIDEO_SELF_RECORD_I18N.fr,
    ...PERSONAL_VIDEO_ORDER_I18N.fr,
    ...MY_VOICES_I18N.fr,
    ...MUSIC_I18N.fr,
    ...SHARE_I18N.fr,
    ...PERSONAL_VIDEO_RENDER_I18N.fr,
    ...PERSONAL_VIDEO_DELIVERY_I18N.fr,
    ...MEMORY_BOOK_I18N.fr,
    ...MEMORY_BOOK_PACKAGES_I18N.fr,
    ...MEMORY_BOOK_DESIGNS_I18N.fr,
    ...MEMORY_BOOKS_DASHBOARD_I18N.fr,
    ...MEMORY_BOOK_STORAGE_EXT_I18N.fr,
    ...MEMORY_BOOK_MATERIALS_I18N.fr,
    ...MEMORY_BOOK_PAGES_I18N.fr,
    ...MEMORY_BOOK_DECORATIONS_I18N.fr,
    ...MEMORY_BOOK_VIDEO_I18N.fr,
    ...MEMORY_BOOK_PREVIEW_I18N.fr,
    ...MEMORY_BOOK_COMPLETE_I18N.fr,
    ...MEMORY_BOOK_MUSIC_I18N.fr,
    ...MEMORY_BOOK_ADMIN_MGMT_I18N.fr,
    ...MEMORY_BOOK_AUTO_RENEWAL.fr,
    ...PRODUCT_PRICING_I18N.fr,
    ...GIFT_CARD_I18N.fr,
    ...GREETING_CALENDAR_I18N.fr,
    ...SUPPORT_I18N.fr,
    ...CONTENT_MARKING_I18N.fr,
    ...MEMORY_BOOK_RECOVERY.fr,
    ...CHARITY_I18N.fr,
  },
  pl: {
    ...pl,
    ...AUTH_DASHBOARD.pl,
    ...STUDIO.pl,
    ...ADMIN_I18N.pl,
    ...CM_DICT.pl,
    ...CATALOG_PAGES.pl,
    ...SHOWCASE_I18N.pl,
    ...FIRST_FREE_I18N.pl,
    ...HERO_CREDITS_I18N.pl,
    ...GREETING_CARDS_I18N.pl,
    ...DELETED_CARDS_I18N.pl,
    ...CARD_ORDERS_I18N.pl,
    ...LIVE_CARDS_I18N.pl,
    ...GENERATION_QUEUE_I18N.pl,
    ...LIVE_ANIMATION_I18N.pl,
    ...LIVE_LIBRARY_I18N.pl,
    ...LIVE_EDITOR_I18N.pl,
    ...STUDIO_PROMOS_I18N.pl,
    ...PERSONAL_VIDEO_I18N.pl,
    ...PERSONAL_VIDEO_SETUP_I18N.pl,
    ...PERSONAL_VIDEO_VOICE_I18N.pl,
    ...PERSONAL_VIDEO_SELF_RECORD_I18N.pl,
    ...PERSONAL_VIDEO_ORDER_I18N.pl,
    ...MY_VOICES_I18N.pl,
    ...MUSIC_I18N.pl,
    ...SHARE_I18N.pl,
    ...PERSONAL_VIDEO_RENDER_I18N.pl,
    ...PERSONAL_VIDEO_DELIVERY_I18N.pl,
    ...MEMORY_BOOK_I18N.pl,
    ...MEMORY_BOOK_PACKAGES_I18N.pl,
    ...MEMORY_BOOK_DESIGNS_I18N.pl,
    ...MEMORY_BOOKS_DASHBOARD_I18N.pl,
    ...MEMORY_BOOK_STORAGE_EXT_I18N.pl,
    ...MEMORY_BOOK_MATERIALS_I18N.pl,
    ...MEMORY_BOOK_PAGES_I18N.pl,
    ...MEMORY_BOOK_DECORATIONS_I18N.pl,
    ...MEMORY_BOOK_VIDEO_I18N.pl,
    ...MEMORY_BOOK_PREVIEW_I18N.pl,
    ...MEMORY_BOOK_COMPLETE_I18N.pl,
    ...MEMORY_BOOK_MUSIC_I18N.pl,
    ...MEMORY_BOOK_ADMIN_MGMT_I18N.pl,
    ...MEMORY_BOOK_AUTO_RENEWAL.pl,
    ...PRODUCT_PRICING_I18N.pl,
    ...GIFT_CARD_I18N.pl,
    ...GREETING_CALENDAR_I18N.pl,
    ...SUPPORT_I18N.pl,
    ...CONTENT_MARKING_I18N.pl,
    ...MEMORY_BOOK_RECOVERY.pl,
    ...CHARITY_I18N.pl,
  },
};

type Ctx = { lang: Lang; setLang: (l: Lang) => void; t: (k: string) => string };
// Keep a single context instance across hot-module reloads. Without this,
// editing this file (or any locale it imports) creates a brand-new context
// while the mounted provider still uses the old one, which makes every
// consumer throw "useI18n must be used inside I18nProvider".
const g = globalThis as unknown as { __pj_i18n_ctx?: Context<Ctx | null> };
const I18nCtx = (g.__pj_i18n_ctx ??= createContext<Ctx | null>(null));

const STORAGE_KEY = "pj_lang";

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>("en");

  useEffect(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY) as Lang | null;
      if (stored && DICTS[stored]) setLangState(stored);
    } catch {
      // ignore
    }
  }, []);

  const setLang = (l: Lang) => {
    setLangState(l);
    try {
      localStorage.setItem(STORAGE_KEY, l);
    } catch {
      // ignore
    }
  };

  const t = (k: string) => DICTS[lang][k] ?? DICTS.en[k] ?? k;

  return <I18nCtx.Provider value={{ lang, setLang, t }}>{children}</I18nCtx.Provider>;
}

/** A text in one given language, for content that must not follow the interface language (a gift's saved sharing language). */
export const translateIn = (lang: Lang, k: string): string => DICTS[lang][k] ?? DICTS.en[k] ?? k;

export function useI18n() {
  const ctx = useContext(I18nCtx);
  if (!ctx) throw new Error("useI18n must be used inside I18nProvider");
  return ctx;
}
