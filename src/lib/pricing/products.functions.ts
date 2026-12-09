// Product prices and retention settings, for customers (read) and administrators (edit).

import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import {
  PRICED_PRODUCTS,
  PRODUCT_TARIFF_DEFAULTS,
  RETENTION_KEYS,
  validRetention,
  validTariff,
  type PricedProduct,
  type ProductPrices,
  type RetentionKey,
  type RetentionValues,
} from "./products";

/** The prices that will actually be charged right now. */
export const getProductPrices = createServerFn({ method: "GET" }).handler(
  async (): Promise<ProductPrices> => {
    const { productPrices } = await import("./products.server");
    return productPrices();
  },
);

type Rpc = { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }> };

async function assertAdmin(context: { supabase: unknown; userId: string }) {
  const { data } = await (context.supabase as Rpc).rpc("is_full_admin", { _user_id: context.userId });
  if (data !== true) throw new Error("forbidden");
}

export interface RecycleBinInfo {
  days: number;
  sharedWith: string | null;
}
export interface PricingAdminState {
  prices: ProductPrices;
  retention: Record<PricedProduct, RetentionValues>;
  recycleBin: Record<PricedProduct, RecycleBinInfo>;
  history: Array<{ id: string; action: string; product: string | null; at: string; previous: string; next: string }>;
}

async function loadAdminState(): Promise<PricingAdminState> {
  const { productPrices } = await import("./products.server");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const admin = supabaseAdmin as unknown as { from: (t: string) => any };
  const [prices, ret, bins, hist] = await Promise.all([
    productPrices(),
    admin.from("product_retention_settings").select("product, key, value"),
    admin.from("app_settings").select("key, value").in("key", ["deleted_cards_retention_days", "pvg_retention_days"]),
    admin
      .from("admin_audit_log")
      .select("id, action, entity_id, created_at, previous_data, new_data")
      .in("action", ["product.tariffs_updated", "product.retention_updated"])
      .order("created_at", { ascending: false })
      .limit(30),
  ]);
  const retention = Object.fromEntries(
    PRICED_PRODUCTS.map((p) => [p, Object.fromEntries(RETENTION_KEYS.map((k) => [k, null]))]),
  ) as Record<PricedProduct, RetentionValues>;
  for (const r of (ret.data ?? []) as Array<{ product: PricedProduct; key: RetentionKey; value: number | null }>) {
    if (retention[r.product]) retention[r.product][r.key] = r.value;
  }
  const bin = (key: string, fallback: number) => {
    const row = ((bins.data ?? []) as Array<{ key: string; value: { days?: number } }>).find((b) => b.key === key);
    const d = Number(row?.value?.days);
    return Number.isFinite(d) && d > 0 ? d : fallback;
  };
  const cards = bin("deleted_cards_retention_days", 30);
  return {
    prices,
    retention,
    recycleBin: {
      create_card: { days: cards, sharedWith: "live_card" },
      live_card: { days: cards, sharedWith: "create_card" },
      pvg: { days: bin("pvg_retention_days", 1), sharedWith: null },
    },
    history: ((hist.data ?? []) as Array<{ id: string; action: string; entity_id: string | null; created_at: string; previous_data: unknown; new_data: unknown }>).map((h) => ({
      id: h.id,
      action: h.action,
      product: h.entity_id,
      at: h.created_at,
      previous: JSON.stringify(h.previous_data ?? null),
      next: JSON.stringify(h.new_data ?? null),
    })),
  };
}

export const getPricingAdmin = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<PricingAdminState> => {
    await assertAdmin(context);
    return loadAdminState();
  });

export const saveProductTariffs = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { product: string; prices: Record<string, unknown> }) => {
    const product = input?.product as PricedProduct;
    if (!PRICED_PRODUCTS.includes(product)) throw new Error("invalid");
    const allowed = Object.keys(PRODUCT_TARIFF_DEFAULTS[product]);
    const prices: Record<string, number> = {};
    for (const [k, v] of Object.entries(input?.prices ?? {})) {
      if (!allowed.includes(k) || !validTariff(k, v)) throw new Error("invalid");
      prices[k] = v;
    }
    if (Object.keys(prices).length === 0) throw new Error("invalid");
    return { product, prices };
  })
  .handler(async ({ data, context }): Promise<{ ok: boolean; error?: string; state?: PricingAdminState }> => {
    await assertAdmin(context);
    const { error } = await (context.supabase as unknown as Rpc).rpc("admin_save_product_tariffs", {
      _product: data.product,
      _prices: data.prices,
    });
    if (error) return { ok: false, error: "failed" };
    return { ok: true, state: await loadAdminState() };
  });

export const saveProductRetention = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { product: string; values: Record<string, unknown> }) => {
    const product = input?.product as PricedProduct;
    if (!PRICED_PRODUCTS.includes(product)) throw new Error("invalid");
    const values: Partial<RetentionValues> = {};
    for (const [k, v] of Object.entries(input?.values ?? {})) {
      const key = k as RetentionKey;
      if (!RETENTION_KEYS.includes(key) || !validRetention(key, v, product)) throw new Error("invalid");
      values[key] = v;
    }
    if (Object.keys(values).length === 0) throw new Error("invalid");
    return { product, values };
  })
  .handler(async ({ data, context }): Promise<{ ok: boolean; error?: string; state?: PricingAdminState }> => {
    await assertAdmin(context);
    const { error } = await (context.supabase as unknown as Rpc).rpc("admin_save_product_retention", {
      _product: data.product,
      _values: data.values,
    });
    if (error) return { ok: false, error: "failed" };
    return { ok: true, state: await loadAdminState() };
  });
