// The Memory Book price list, as the app and the administrator see it.

import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import {
  MEMORY_BOOK_TARIFF_DEFAULTS,
  MEMORY_BOOK_TARIFF_KEYS,
  type MemoryBookTariffKey,
  type MemoryBookTariffs,
} from "./tariffs";

/** Prices shown to anyone looking at the Memory Book offer. */
export const getMemoryBookPrices = createServerFn({ method: "GET" }).handler(
  async (): Promise<{ prices: MemoryBookTariffs }> => {
    const { memoryBookTariffs } = await import("./tariffs.server");
    return { prices: await memoryBookTariffs() };
  },
);

async function assertAdmin(context: { supabase: unknown; userId: string }) {
  const { data: isAdmin } = await (
    context.supabase as unknown as {
      rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown }>;
    }
  ).rpc("is_full_admin", { _user_id: context.userId });
  if (isAdmin !== true) throw new Error("forbidden");
}

/** The administrator reads the current values before changing anything. */
export const getMemoryBookTariffsAdmin = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(
    async ({
      context,
    }): Promise<{ prices: MemoryBookTariffs; defaults: MemoryBookTariffs }> => {
      await assertAdmin(context);
      const { savedMemoryBookTariffs } = await import("./tariffs.server");
      return {
        prices: await savedMemoryBookTariffs(),
        defaults: { ...MEMORY_BOOK_TARIFF_DEFAULTS },
      };
    },
  );

/** The administrator saves the Memory Book price list explicitly. */
export const setMemoryBookTariffs = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { prices: Record<string, number> }) => {
    const prices: Partial<Record<MemoryBookTariffKey, number>> = {};
    for (const [key, raw] of Object.entries(input?.prices ?? {})) {
      if (!MEMORY_BOOK_TARIFF_KEYS.includes(key as MemoryBookTariffKey) || key === "storage_week" || key === "storage_month" || !Number.isInteger(raw) || raw < 0 || raw > 100000) throw new Error("invalid");
      prices[key as MemoryBookTariffKey] = raw;
    }
    return { prices };
  })
  .handler(
    async ({
      data,
      context,
    }): Promise<{ ok: boolean; prices?: MemoryBookTariffs; error?: string }> => {
      await assertAdmin(context);
      if (Object.keys(data.prices).length === 0) return { ok: false, error: "invalid" };
      const { error } = await context.supabase.rpc("admin_save_memory_book_tariffs", { _prices: data.prices });
      if (error) return { ok: false, error: "failed" };
      const { savedMemoryBookTariffs } = await import("./tariffs.server");
      const prices = await savedMemoryBookTariffs();
      return { ok: true, prices };
    },
  );
