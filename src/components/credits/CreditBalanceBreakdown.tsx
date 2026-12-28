import { Coins } from "lucide-react";

import { useI18n } from "@/lib/i18n";
import { useCreditBalance } from "@/lib/credits/useCreditBalance";

/**
 * Customer-only combined balance presentation; wallet and spending stay unchanged.
 */
export function CreditBalanceBreakdown({ className = "" }: { className?: string }) {
  const { t, lang } = useI18n();
  const { total, loading } = useCreditBalance();

  return (
    <div
      className={`flex flex-wrap items-center gap-x-4 gap-y-1 rounded-2xl border border-border/60 bg-card/70 px-4 py-3 text-sm ${className}`}
    >
      <span className="inline-flex items-center gap-2 font-semibold">
        <Coins className="h-4 w-4 text-primary" aria-hidden />
        {t("credits_unified_balance").replace("{n}", loading ? "…" : new Intl.NumberFormat(lang).format(total))}
      </span>
    </div>
  );
}
