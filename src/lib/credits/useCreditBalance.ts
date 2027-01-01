import { useCallback, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth/AuthContext";

/** Prefix shared by every account's balance entry; invalidating it refreshes the signed-in account. */
export const CREDIT_BALANCE_KEY = ["credit-wallet"] as const;

/** The balance entry of exactly one account, so one customer never sees another's balance. */
export function creditBalanceKey(userId: string) {
  return [...CREDIT_BALANCE_KEY, userId] as const;
}

export interface CreditWalletState {
  /** Bonus credits; products spend purchased credits first, then these. */
  balance: number;
  /** Purchased credits. */
  purchased: number;
  isTest: boolean;
}

async function currentUserId(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.user.id ?? null;
}

async function fetchWallet(userId: string): Promise<CreditWalletState> {
  const { data, error } = await supabase
    .from("credit_wallets")
    .select("balance, purchased_balance, is_test")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  // The account may have changed while this was on its way: such an answer is never kept.
  if ((await currentUserId()) !== userId) throw new Error("session_changed");
  const row = data as { balance: number; purchased_balance: number | null; is_test: boolean } | null;
  return {
    balance: row?.balance ?? 0,
    purchased: row?.purchased_balance ?? 0,
    isTest: row?.is_test ?? false,
  };
}

function useBalanceUserId(): { userId: string | null; authLoading: boolean } {
  const { status, user } = useAuth();
  const id = status === "authenticated" ? ((user?.id as string | undefined) ?? null) : null;
  return { userId: id, authLoading: status === "loading" };
}

/**
 * One shared wallet read for the whole site, kept per signed-in account:
 * every page shows the same combined balance and reacts whenever credits
 * are taken or returned. `ready` is true only while a current balance of
 * this account is known.
 */
export function useCreditBalance() {
  const { userId, authLoading } = useBalanceUserId();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: creditBalanceKey(userId ?? "signed-out"),
    queryFn: () => fetchWallet(userId ?? ""),
    enabled: userId !== null,
    staleTime: 5_000,
  });
  useEffect(() => {
    // After sign-out or an account switch nothing of the earlier account stays behind.
    queryClient.removeQueries({
      queryKey: CREDIT_BALANCE_KEY,
      predicate: (q) => q.queryKey[1] !== userId,
    });
  }, [queryClient, userId]);
  const refresh = useCallback(
    () => queryClient.invalidateQueries({ queryKey: userId ? creditBalanceKey(userId) : CREDIT_BALANCE_KEY }),
    [queryClient, userId],
  );
  const known = userId !== null ? query.data : undefined;
  const balance = known?.balance ?? 0;
  const purchased = known?.purchased ?? 0;
  return {
    balance,
    purchased,
    total: balance + purchased,
    isTest: known?.isTest ?? false,
    loading: authLoading || (userId !== null && query.isPending),
    /** A current balance of the signed-in account is available. */
    ready: userId !== null && query.isSuccess,
    refresh,
  };
}

/**
 * Lets any flow push a fresh balance everywhere after a charge or refund.
 * The function belongs to the account that was signed in when the flow
 * started, so a late answer never reaches another customer's balance.
 */
export function useRefreshCreditBalance() {
  const queryClient = useQueryClient();
  const { userId } = useBalanceUserId();
  return useCallback(
    (balance?: number) => {
      if (!userId) return;
      const key = creditBalanceKey(userId);
      void currentUserId().then((active) => {
        if (active !== userId) return;
        if (typeof balance === "number") {
          queryClient.setQueryData(key, (prev: CreditWalletState | undefined) => ({
            // Servers report the combined balance after a charge or refund.
            balance,
            purchased: 0,
            isTest: prev?.isTest ?? false,
          }));
        }
        void queryClient.invalidateQueries({ queryKey: key });
      });
    },
    [queryClient, userId],
  );
}
