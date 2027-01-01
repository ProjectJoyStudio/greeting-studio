import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/integrations/supabase/types";

/**
 * Whole amount of each charge or refund. A charge taken partly from purchased
 * and partly from bonus credits is two linked wallet records (the second
 * carries `split_of`), so a single record may show only part of it.
 */
export async function creditTxnTotals(db: SupabaseClient<Database>, ids: string[]): Promise<Map<string, number>> {
  const totals = new Map<string, number>();
  const unique = [...new Set(ids)];
  for (let i = 0; i < unique.length; i += 200) {
    const chunk = unique.slice(i, i + 200);
    const [own, linked] = await Promise.all([
      db.from("credit_transactions").select("id,amount").in("id", chunk),
      db.from("credit_transactions").select("amount,metadata").in("metadata->>split_of", chunk),
    ]);
    if (own.error || linked.error) throw new Error("credit_totals_unavailable");
    for (const row of own.data) totals.set(row.id, (totals.get(row.id) ?? 0) + Number(row.amount));
    for (const row of linked.data) {
      const main = (row.metadata as { split_of?: unknown } | null)?.split_of;
      if (typeof main === "string") totals.set(main, (totals.get(main) ?? 0) + Number(row.amount));
    }
  }
  return totals;
}
