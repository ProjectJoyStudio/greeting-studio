import { useEffect, useRef } from "react";
import { Loader2 } from "lucide-react";

import { useI18n } from "@/lib/i18n";
import { useCreditBalance } from "@/lib/credits/useCreditBalance";

/**
 * Shown before every paid film. The price comes from the server's current
 * tariff; Cancel charges nothing and starts nothing.
 */
export function PriceConfirmDialog({
  durationSeconds,
  price,
  word,
  busy,
  onCancel,
  onConfirm,
}: {
  durationSeconds: number;
  price: number;
  word: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t, lang } = useI18n();
  // One balance for the figure shown, the check and the button.
  const { total, ready } = useCreditBalance();
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const enough = ready && total >= price;

  useEffect(() => {
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  const row = (label: string, value: string, strong = false) => (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3 py-1.5">
      <dt className="min-w-0 text-sm text-muted-foreground">{label}</dt>
      <dd className={`text-right text-sm ${strong ? "font-semibold text-foreground" : ""}`}>{value}</dd>
    </div>
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pvg-price-title"
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-background/85 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      <div className="w-full max-w-md rounded-3xl border border-border/60 bg-card p-5 shadow-warm">
        <p id="pvg-price-title" className="font-display text-lg font-semibold">
          {t("pvd_confirm_title")}
        </p>
        <dl className="mt-4 divide-y divide-border/60">
          {row(t("pvd_confirm_duration"), t("pvd_seconds").replace("{n}", String(durationSeconds)))}
          {row(t("pvd_confirm_price"), `${price} ${word}`)}
          {row(t("credits_balance"), !ready ? "…" : `${new Intl.NumberFormat(lang).format(total)} ${t("studio_credits_word")}`)}
          {row(t("pvd_confirm_deduct"), `${price} ${word}`, true)}
          {enough && row(t("pvd_confirm_after"), `${new Intl.NumberFormat(lang).format(total - price)} ${word}`)}
        </dl>
        {ready && !enough && <p className="mt-3 text-sm text-destructive">{t("pvr_err_credits")}</p>}
        <div className="mt-5 grid gap-2 sm:grid-cols-2">
          <button
            ref={cancelRef}
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="rounded-full border border-border/60 px-5 py-3 text-sm font-medium transition hover:border-primary/50 disabled:opacity-60"
          >
            {t("pvd_confirm_cancel")}
          </button>
          <button
            type="button"
            disabled={busy || !enough}
            onClick={onConfirm}
            className="inline-flex items-center justify-center gap-2 rounded-full bg-gold-gradient px-5 py-3 text-sm font-semibold text-primary-foreground shadow-warm disabled:opacity-60"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {t("pvd_confirm_pay").replace("{price}", String(price)).replace("{word}", word)}
          </button>
        </div>
      </div>
    </div>
  );
}
