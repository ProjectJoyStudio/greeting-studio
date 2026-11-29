// Server-only reads of the saved product prices. A missing row never falls
// back silently for charging: the database functions refuse with
// price_unavailable. For display the starting value is shown.

import { PRODUCT_TARIFF_DEFAULTS, type PricedProduct, type ProductPrices } from "./products";

async function db() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as { from: (table: string) => any };
}

export async function productPrices(): Promise<ProductPrices> {
  const client = await db();
  const { data, error } = await client
    .from("tariff_settings")
    .select("product, key, credits")
    .in("product", ["create_card", "live_card", "pvg"]);
  if (error) throw new Error("prices_unavailable");
  const out = JSON.parse(JSON.stringify(PRODUCT_TARIFF_DEFAULTS)) as ProductPrices;
  for (const row of (data ?? []) as Array<{ product: PricedProduct; key: string; credits: number }>) {
    const target = out[row.product] as Record<string, number> | undefined;
    if (target && row.key in target) target[row.key] = Number(row.credits);
  }
  return out;
}
