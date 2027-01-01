// ---------------------------------------------------------------------------
// Memory Book — Stage 1 catalogue.
// Prices and capacities of the three main packages, plus the display-only
// extras (additional leaves and additional storage) and the credit price used
// by the Buy Credits slider. Shared by the page and the server functions so
// the price can never differ between what is shown and what is charged.
// ---------------------------------------------------------------------------

import { CREDIT_PRICE_CENTS } from "@/lib/credits/purchase-rules";

export interface MemoryBookPackage {
  code: "mb_5" | "mb_10" | "mb_15";
  leaves: number;
  internalPages: number;
  videos: number;
  credits: number;
}

export const MEMORY_BOOK_PACKAGES: MemoryBookPackage[] = [
  { code: "mb_5", leaves: 5, internalPages: 10, videos: 2, credits: 60 },
  { code: "mb_10", leaves: 10, internalPages: 20, videos: 3, credits: 90 },
  { code: "mb_15", leaves: 15, internalPages: 30, videos: 5, credits: 110 },
];

export const MEMORY_BOOK_MAX_LEAVES = 20;
export const MEMORY_BOOK_MAX_PAGES = 40;
export const MEMORY_BOOK_MAX_VIDEOS = 7;

/** Additional leaves, priced in credits only. */
export const EXTRA_LEAF_STANDARD = { credits: 5 };
export const EXTRA_LEAF_VIDEO = { credits: 8 };
export const EXTRA_STORAGE_WEEK = { credits: 3, euro: 1.5 };
export const EXTRA_STORAGE_MONTH = { credits: 10, euro: 5 };

/** Buy Credits: the shared purchase rules (10–1,000 whole credits, 1 credit = 0.50 €). */
export const creditsToEuro = (credits: number) => (credits * CREDIT_PRICE_CENTS) / 100;

export const findPackage = (code: string) =>
  MEMORY_BOOK_PACKAGES.find((p) => p.code === code) ?? null;

export const formatEuro = (value: number) =>
  Number.isInteger(value) ? `${value} €` : `${value.toFixed(2)} €`;
