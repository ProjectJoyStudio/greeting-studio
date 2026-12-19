import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CheckCircle2, Loader2 } from "lucide-react";

import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { donateCreditsFn } from "@/lib/charity/charity.functions";
import { parseDonationAmount, type DonateError, type DonationInputError } from "@/lib/charity/model";
import { CHARITY_STATE_KEY, MY_DONATIONS_KEY } from "@/lib/charity/public-state";
import { useCreditBalance } from "@/lib/credits/useCreditBalance";
import { useI18n } from "@/lib/i18n";

const PRIMARY =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-gold-gradient px-5 py-2.5 text-sm font-medium text-primary-foreground shadow-warm transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50";
const SECONDARY =
  "inline-flex min-h-11 items-center justify-center rounded-full border border-border bg-card px-5 py-2.5 text-sm font-medium text-foreground transition hover:border-primary/40 disabled:opacity-50";

const INPUT_ERRORS: Record<DonationInputError, string> = {
  empty: "charity_err_empty",
  not_whole: "charity_err_whole",
  too_small: "charity_err_min",
  over_balance: "charity_err_balance",
};
const SERVER_ERRORS: Record<DonateError, string> = {
  invalid_request: "charity_err_failed",
  failed: "charity_err_failed",
  unavailable: "charity_err_unavailable",
  insufficient_credits: "charity_err_insufficient",
};

type Step = "form" | "review" | "done";

/** Enter → review → explicit confirmation → result. Nothing is taken before "Confirm donation". */
export function DonateDialog({
  open,
  onOpenChange,
  donationsOpen,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  donationsOpen: boolean;
}) {
  const { t, lang } = useI18n();
  const { total, loading, refresh } = useCreditBalance();
  const queryClient = useQueryClient();
  const donate = useServerFn(donateCreditsFn);

  const [step, setStep] = useState<Step>("form");
  const [raw, setRaw] = useState("");
  const [credits, setCredits] = useState(0);
  const [inputError, setInputError] = useState<DonationInputError | null>(null);
  const [failure, setFailure] = useState<DonateError | null>(null);
  const [donated, setDonated] = useState(0);
  // One key per amount, kept until the server has answered ok: a retry never takes credits twice.
  const attempt = useRef<{ credits: number; key: string } | null>(null);

  const number = (value: number) => new Intl.NumberFormat(lang).format(value);

  const mutation = useMutation({
    mutationFn: (input: { credits: number; donationKey: string }) => donate({ data: input }),
    onSuccess: (result) => {
      if (result.ok) {
        attempt.current = null;
        setDonated(result.credits);
        setFailure(null);
        setStep("done");
        void queryClient.invalidateQueries({ queryKey: CHARITY_STATE_KEY });
        void queryClient.invalidateQueries({ queryKey: MY_DONATIONS_KEY });
        void queryClient.invalidateQueries({ queryKey: ["credit-transactions"] });
      } else {
        // A refusal is final for this key: nothing was taken, the next attempt is a new one.
        if (result.code !== "failed") attempt.current = null;
        setFailure(result.code);
        setStep("form");
        if (result.code === "unavailable") void queryClient.invalidateQueries({ queryKey: CHARITY_STATE_KEY });
      }
      void refresh();
    },
    onError: () => {
      // The answer was lost: the same key is kept, so repeating cannot take credits twice.
      setFailure("failed");
    },
  });

  useEffect(() => {
    if (!open) return;
    setStep("form");
    setRaw("");
    setCredits(0);
    setInputError(null);
    setFailure(null);
    void refresh();
  }, [open, refresh]);

  const review = () => {
    const parsed = parseDonationAmount(raw, total);
    if (!parsed.ok) {
      setInputError(parsed.error);
      return;
    }
    setInputError(null);
    setFailure(null);
    setCredits(parsed.credits);
    setStep("review");
  };

  const confirm = () => {
    if (mutation.isPending || credits < 1) return;
    const key = attempt.current?.credits === credits ? attempt.current.key : crypto.randomUUID();
    attempt.current = { credits, key };
    setFailure(null);
    mutation.mutate({ credits, donationKey: key });
  };

  const close = (next: boolean) => {
    // The window stays until the server has answered.
    if (!next && mutation.isPending) return;
    onOpenChange(next);
  };

  const canDonate = donationsOpen && !loading && total > 0;

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display">
            {step === "review" ? t("charity_review_title") : step === "done" ? t("charity_done_title") : t("charity_dialog_title")}
          </DialogTitle>
          <DialogDescription>{step === "done" ? t("charity_done_sub") : t("charity_voluntary")}</DialogDescription>
        </DialogHeader>

        {step === "form" ? (
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (canDonate) review();
            }}
          >
            <div className="flex items-baseline justify-between gap-3 rounded-2xl border border-border/60 bg-secondary/40 px-4 py-3">
              <span className="text-sm text-muted-foreground">{t("charity_balance")}</span>
              <span className="font-display text-xl font-semibold text-foreground">{loading ? "—" : number(total)}</span>
            </div>

            {!donationsOpen ? (
              <p role="status" className="rounded-2xl border border-border/60 bg-card px-4 py-3 text-sm text-muted-foreground">
                {t("charity_closed_note")}
              </p>
            ) : !loading && total < 1 ? (
              <p role="status" className="rounded-2xl border border-border/60 bg-card px-4 py-3 text-sm text-muted-foreground">
                {t("charity_no_credits")}
              </p>
            ) : null}

            <div>
              <label htmlFor="charity-amount" className="text-sm font-medium text-foreground">
                {t("charity_amount_label")}
              </label>
              <Input
                id="charity-amount"
                inputMode="numeric"
                autoComplete="off"
                maxLength={9}
                value={raw}
                disabled={!canDonate}
                onChange={(event) => {
                  setRaw(event.target.value);
                  setInputError(null);
                }}
                aria-invalid={inputError !== null}
                aria-describedby={inputError ? "charity-amount-error" : undefined}
                className="mt-1.5 h-11 text-base"
              />
              {inputError ? (
                <p id="charity-amount-error" role="alert" className="mt-1.5 text-sm text-destructive">
                  {t(INPUT_ERRORS[inputError])}
                </p>
              ) : null}
            </div>

            {failure ? (
              <p role="alert" className="text-sm text-destructive">
                {t(SERVER_ERRORS[failure])}
              </p>
            ) : null}

            <DialogFooter className="gap-2">
              <button type="button" className={SECONDARY} onClick={() => close(false)}>
                {t("charity_cancel")}
              </button>
              <button type="submit" className={PRIMARY} disabled={!canDonate}>
                {t("charity_continue")}
              </button>
            </DialogFooter>
          </form>
        ) : null}

        {step === "review" ? (
          <div className="space-y-4">
            <dl className="divide-y divide-border/60 rounded-2xl border border-border/60 bg-secondary/40 px-4">
              <div className="flex items-baseline justify-between gap-3 py-3">
                <dt className="text-sm text-muted-foreground">{t("charity_review_amount")}</dt>
                <dd className="font-display text-xl font-semibold text-foreground">{number(credits)}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-3 py-3">
                <dt className="text-sm text-muted-foreground">{t("charity_review_remaining")}</dt>
                <dd className="font-display text-xl font-semibold text-foreground">{number(Math.max(total - credits, 0))}</dd>
              </div>
            </dl>

            {failure ? (
              <p role="alert" className="text-sm text-destructive">
                {t(SERVER_ERRORS[failure])}
              </p>
            ) : null}

            <DialogFooter className="gap-2">
              <button type="button" className={SECONDARY} disabled={mutation.isPending} onClick={() => setStep("form")}>
                {t("charity_back")}
              </button>
              <button type="button" className={PRIMARY} disabled={mutation.isPending} onClick={confirm}>
                {mutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                {mutation.isPending ? t("charity_sending") : t("charity_confirm")}
              </button>
            </DialogFooter>
          </div>
        ) : null}

        {step === "done" ? (
          <div className="space-y-4">
            <div role="status" className="flex items-center gap-3 rounded-2xl border border-border/60 bg-secondary/40 px-4 py-3">
              <CheckCircle2 className="h-6 w-6 shrink-0 text-primary" />
              <p className="text-sm text-foreground">
                {t("charity_done_text")} <span className="font-semibold">{number(donated)}</span>
              </p>
            </div>
            <DialogFooter>
              <button type="button" className={PRIMARY} onClick={() => close(false)}>
                {t("charity_close")}
              </button>
            </DialogFooter>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
