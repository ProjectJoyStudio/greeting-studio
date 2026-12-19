// Provider Finance, order 33.1.1: the expense of one paid operation, written by the product at
// the moment the operation happened. Server only. One entry per operation (the database refuses a
// second one with the same key), never changed afterwards, so the rate in force then is kept.
// Financial recording never interrupts a customer's order: every function here swallows its own
// failure and the cost then simply stays unknown.

export type ExpenseSource = "live_card_image" | "voice" | "translation" | "create_card_mp4";

export interface OperationExpense {
  source: ExpenseSource;
  /** The website's own identity of the operation; the same key is recorded only once. */
  key: string;
  product?: string;
  /** Provider name as in the provider list, when the engine key does not already name it. */
  provider?: string | null;
  /** Generator key; the Expenses page finds its provider from the generator list. */
  engine?: string | null;
  /** Model or service name. */
  service?: string | null;
  /** The provider's own identifier of the request, when it gave one. */
  operationId?: string | null;
  quantity?: number | null;
  unit?: string | null;
  /**
   * What the operation cost. `reported` = the provider stated the amount; `estimated` = calculated
   * now from a rate that is saved with it. Omitted = unknown (never zero).
   */
  cost?: { amount: number; currency: string; basis: "reported" | "estimated"; rate?: number; rateUnit?: string } | null;
  /**
   * Let the database price the quantity from a stored rate instead of `cost`:
   * the DeepL price per million characters, or the provider account's price per second.
   */
  priceFrom?: "translation_settings" | "account_second";
}

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** The payload of provider_finance_operation_note for one expense. Pure, for tests. */
export function expensePayload(entry: OperationExpense): Record<string, string | number> {
  const out: Record<string, string | number> = { source: entry.source, key: entry.key.slice(0, 200) };
  if (entry.product) out["product"] = entry.product;
  if (entry.provider) out["provider"] = entry.provider;
  if (entry.engine) out["engine"] = entry.engine;
  if (entry.service) out["service"] = entry.service;
  if (entry.operationId) out["operation_id"] = entry.operationId;
  if (finite(entry.quantity) && entry.quantity >= 0) out["quantity"] = entry.quantity;
  if (entry.unit) out["unit"] = entry.unit;
  if (entry.priceFrom) {
    out["price_from"] = entry.priceFrom;
  } else if (entry.cost && finite(entry.cost.amount) && entry.cost.amount >= 0 && /^[A-Z]{3}$/.test(entry.cost.currency)) {
    out["amount"] = entry.cost.amount;
    out["currency"] = entry.cost.currency;
    out["basis"] = entry.cost.basis;
    if (finite(entry.cost.rate) && entry.cost.rateUnit) {
      out["rate"] = entry.cost.rate;
      out["rate_unit"] = entry.cost.rateUnit;
    }
  }
  return out;
}

/** Records the expense of one operation. Never throws and never contacts a provider. */
export async function noteOperationExpense(entry: OperationExpense): Promise<void> {
  try {
    if (!entry.key) return;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.rpc("provider_finance_operation_note", { p: expensePayload(entry) });
    if (error) console.error(`Provider finance: the expense of a ${entry.source} operation could not be recorded; it stays unknown.`, error.message);
  } catch (err) {
    console.error(`Provider finance: the expense of a ${entry.source} operation could not be recorded; it stays unknown.`, err instanceof Error ? err.message : err);
  }
}
