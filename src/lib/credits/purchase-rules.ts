// One set of rules for buying JOY Credits, shared by every page and by the
// server. The database enforces the same rules (credit_purchase_orders).

export const CREDIT_PURCHASE_MIN = 10;
export const CREDIT_PURCHASE_MAX = 1000;
export const CREDIT_PURCHASE_STEP = 1;
/** Permanent rate: 1 JOY Credit = €0.50. */
export const CREDIT_PRICE_CENTS = 50;
export const CREDIT_PURCHASE_CURRENCY = "EUR";

export interface CreditPurchaseQuote {
  credits: number;
  amountCents: number;
  currency: typeof CREDIT_PURCHASE_CURRENCY;
}

/** The exact order for a quantity, or null when the quantity is not allowed. */
export function creditPurchaseQuote(credits: unknown): CreditPurchaseQuote | null {
  if (typeof credits !== "number" || !Number.isInteger(credits)) return null;
  if (credits < CREDIT_PURCHASE_MIN || credits > CREDIT_PURCHASE_MAX) return null;
  return { credits, amountCents: credits * CREDIT_PRICE_CENTS, currency: CREDIT_PURCHASE_CURRENCY };
}

/** Keeps a control's value inside the allowed whole quantities. */
export function clampCreditQuantity(value: number): number {
  const whole = Number.isFinite(value) ? Math.round(value) : CREDIT_PURCHASE_MIN;
  return Math.min(CREDIT_PURCHASE_MAX, Math.max(CREDIT_PURCHASE_MIN, whole));
}
