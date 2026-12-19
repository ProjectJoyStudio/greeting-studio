import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowRight, HeartHandshake } from "lucide-react";

import { useAuth } from "@/lib/auth/AuthContext";
import { useCharityState } from "@/lib/charity/public-state";
import { useI18n } from "@/lib/i18n";

import { CharityChest } from "./CharityChest";
import { DonateDialog } from "./DonateDialog";

const BUTTON =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-gold-gradient px-5 py-2.5 text-sm font-medium text-primary-foreground shadow-warm transition hover:opacity-95";

/**
 * The compact charity donation box for the home page and the customer's account.
 * The counter is the recorded total of donated credits; it never shows money.
 */
export function CharityBox({ returnTo, className = "" }: { returnTo: "/" | "/dashboard"; className?: string }) {
  const { t, lang } = useI18n();
  const { isAuthenticated } = useAuth();
  const state = useCharityState();
  const [dialog, setDialog] = useState(false);

  const title = state.data?.titles[lang] ?? t("charity_title");
  const description = state.data?.descriptions[lang] ?? t("charity_desc");
  // Unknown stays unknown: no zero is shown before the recorded total is read.
  const total = state.data ? new Intl.NumberFormat(lang).format(state.data.totalCredits) : "—";
  const reportsPath = state.data?.reportsPath ?? null;

  return (
    <section
      aria-label={title}
      className={`grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-3 rounded-3xl border border-border/70 bg-card/80 p-4 shadow-warm backdrop-blur sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:p-5 ${className}`}
    >
      <CharityChest title={t("charity_chest_alt")} className="h-16 w-16 shrink-0 sm:h-24 sm:w-24" />

      <div className="min-w-0">
        <h2 className="font-display text-base font-semibold leading-snug text-foreground sm:text-lg">{title}</h2>
        <p className="mt-1 hidden text-sm text-muted-foreground sm:block">{description}</p>
        <p className="mt-1 flex flex-wrap items-baseline gap-x-2 sm:mt-2">
          <span className="text-xs uppercase tracking-wider text-muted-foreground">{t("charity_counter")}</span>
          <span className="font-display text-2xl font-semibold tracking-tight text-foreground" aria-live="polite">
            {total}
          </span>
        </p>
        {reportsPath ? (
          // An administrator-set page of this website; it has no fixed route yet, so a plain link is used.
          <a href={reportsPath} className="mt-1 inline-flex items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline">
            {t("charity_reports")}
            <ArrowRight className="h-3.5 w-3.5" />
          </a>
        ) : null}
      </div>

      <div className="col-span-2 sm:col-span-1">
        {isAuthenticated ? (
          <button type="button" onClick={() => setDialog(true)} className={`${BUTTON} w-full sm:w-auto`}>
            <HeartHandshake className="h-4 w-4" />
            {t("charity_donate")}
          </button>
        ) : (
          <Link to="/login" search={{ redirect: returnTo }} className={`${BUTTON} w-full sm:w-auto`}>
            <HeartHandshake className="h-4 w-4" />
            {t("charity_donate")}
          </Link>
        )}
      </div>

      {isAuthenticated ? (
        <DonateDialog open={dialog} onOpenChange={setDialog} donationsOpen={state.data?.open === true} />
      ) : null}
    </section>
  );
}
