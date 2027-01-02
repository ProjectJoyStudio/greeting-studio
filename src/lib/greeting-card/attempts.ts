// Client-safe view of the persistent independent-card generation allowance.

/** New paid packages start with zero allowance until the server records a purchase. */
export const FREE_CARD_ATTEMPTS = 0;
export interface CardAttemptState {
  used: number;
  allowed: number;
  remaining: number;
  packs: number;
  /** Credits actually paid for this card's packages, as recorded at purchase. */
  spent: number;
}

/**
 * `freeAttempts` is the one-time first-free-card right of a new account: it
 * adds exactly one generation and never changes the paid economics.
 */
export function attemptState(
  used: number,
  packs: number,
  freeAttempts = 0,
  paid?: { attempts: number; credits: number },
): CardAttemptState {
  // Paid attempts are the quantity recorded when each package was bought, so a
  // later change of the package size never alters what was already purchased.
  const paidAttempts = paid?.attempts ?? 0;
  const allowed = FREE_CARD_ATTEMPTS + paidAttempts + freeAttempts;
  const spent = paid?.credits ?? 0;
  return { used, allowed, remaining: Math.max(0, allowed - used), packs, spent };
}

/** One free generation is granted by the first-free entitlement. */
export const FREE_FIRST_CARD_ATTEMPTS = 1;

/** Credits spent on attempt packages for this card order — never a wallet diff. */
export function spentCredits(state: CardAttemptState): number {
  return state.spent;
}
