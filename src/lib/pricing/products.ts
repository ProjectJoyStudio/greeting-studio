// Client-safe description of the saved prices of Create Card, Live Cards and
// Personal Video Greetings. The database (tariff_settings) is authoritative;
// these are only the starting values and the validation bounds.

export type PricedProduct = "create_card" | "live_card" | "pvg";
export const PRICED_PRODUCTS: PricedProduct[] = ["create_card", "live_card", "pvg"];

export const PRODUCT_TARIFF_DEFAULTS = {
  create_card: { attempt_pack_credits: 4, attempts_per_pack: 3 },
  live_card: {
    attempt_pack_credits: 4,
    attempts_per_pack: 3,
    animation_3s: 2,
    animation_5s: 4,
    animation_7s: 6,
    animation_regeneration: 2,
    max_regenerations: 5,
  },
  pvg: { scene_pack_credits: 5, scene_attempts_per_pack: 3, final_per_second: 1, final_regeneration: 5 },
} as const;

export type CreateCardPrices = { -readonly [K in keyof (typeof PRODUCT_TARIFF_DEFAULTS)["create_card"]]: number };
export type LiveCardPrices = { -readonly [K in keyof (typeof PRODUCT_TARIFF_DEFAULTS)["live_card"]]: number };
export type PvgPrices = { -readonly [K in keyof (typeof PRODUCT_TARIFF_DEFAULTS)["pvg"]]: number };
export interface ProductPrices {
  create_card: CreateCardPrices;
  live_card: LiveCardPrices;
  pvg: PvgPrices;
}

/** Inclusive bounds the server accepts for one key. */
export function tariffBounds(key: string): { min: number; max: number } {
  if (key === "attempts_per_pack" || key === "scene_attempts_per_pack") return { min: 1, max: 20 };
  if (key === "max_regenerations") return { min: 0, max: 50 };
  return { min: 1, max: 10000 };
}

export function validTariff(key: string, value: unknown): value is number {
  const { min, max } = tariffBounds(key);
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

export function liveAnimationPrice(prices: LiveCardPrices, seconds: number, regeneration: boolean): number {
  if (regeneration) return prices.animation_regeneration;
  if (seconds === 7) return prices.animation_7s;
  if (seconds === 5) return prices.animation_5s;
  return prices.animation_3s;
}

/** Same rule as public.pvg_final_price in the database. */
export function pvgFinalPrice(prices: PvgPrices, seconds: number, another: boolean): number {
  if (another) return prices.final_regeneration;
  const s = Math.min(15, Math.max(5, Math.round(Number.isFinite(seconds) ? seconds : 10)));
  return s * prices.final_per_second;
}

export const RETENTION_KEYS = ["drafts_days", "temporary_days", "delivered_days", "delivery_safety_hours"] as const;
export type RetentionKey = (typeof RETENTION_KEYS)[number];
export type RetentionValues = Record<RetentionKey, number | null>;

export function validRetention(key: RetentionKey, value: unknown): value is number | null {
  if (value === null) return true;
  const max = key === "delivery_safety_hours" ? 720 : 3650;
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= max;
}
