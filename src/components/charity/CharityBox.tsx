import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowRight, HeartHandshake } from "lucide-react";

import { useAuth } from "@/lib/auth/AuthContext";
import { collectionProgress } from "@/lib/charity/model";
import { useCharityIllustration, useCharityState } from "@/lib/charity/public-state";
import { useI18n } from "@/lib/i18n";

import { CharityChest } from "./CharityChest";
import { DonateDialog } from "./DonateDialog";

const BUTTON =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-gold-gradient px-5 py-2.5 text-sm font-medium text-primary-foreground shadow-warm transition hover:opacity-95";

/**
 * The compact charity donation box for the home page and the customer's account.
 * The counter is the current collection in credits with its target; it never shows money.
 */
export function CharityBox({ returnTo, className = "" }: { returnTo: "/" | "/dashboard"; className?: string }) {
  const homepage = returnTo === "/";
  const { t, lang } = useI18n();
  const { isAuthenticated } = useAuth();
  const state = useCharityState();
  const [dialog, setDialog] = useState(false);

  const title = state.data?.titles[lang] ?? t("charity_title");
  const description = state.data?.descriptions[lang] ?? t("charity_desc");
  const number = (value: number) => new Intl.NumberFormat(lang).format(value);
  // Unknown stays unknown: no zero is shown before the recorded collection is read.
  const collected = state.data ? number(state.data.collectionCredits) : "—";
  const target = state.data?.collectionTarget ?? null;
  const progress = state.data ? collectionProgress(state.data.collectionCredits, target) : null;
  // The administrator's saved picture; the drawn chest until it is read and whenever it cannot be shown.
  const illustration = useCharityIllustration(state.data?.illustrationVersion ?? null);
  const [pictureFailed, setPictureFailed] = useState<string | null>(null);
  const picture = illustration.data && illustration.data !== pictureFailed ? illustration.data : null;
  const pictureClass = homepage ? "homepage-promo-icon h-11 w-11 shrink-0" : "h-16 w-16 shrink-0 sm:h-24 sm:w-24";
  const buttonClass = homepage ? "homepage-promo-button" : `${BUTTON} w-full sm:w-auto`;

  return (
    <section
      aria-label={title}
      className={`${homepage ? "homepage-promo grid grid-cols-[auto_minmax(0,1fr)] content-start items-start gap-x-4 gap-y-3" : "grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-3 rounded-3xl border border-border/70 bg-card/80 p-4 shadow-warm backdrop-blur sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:p-5"} ${className}`}
    >
      {picture ? (
        <img
          src={picture}
          alt={t("charity_chest_alt")}
          width={96}
          height={96}
          loading="lazy"
          decoding="async"
          onError={() => setPictureFailed(picture)}
          className={`${pictureClass} rounded-2xl object-contain`}
        />
      ) : (
        <CharityChest title={t("charity_chest_alt")} className={pictureClass} />
      )}

      <div className="min-w-0">
        <h2 className={homepage ? "homepage-promo-title" : "font-display text-base font-semibold leading-snug text-foreground sm:text-lg"}>{title}</h2>
        <p className={homepage ? "homepage-promo-description" : "mt-1 hidden text-sm text-muted-foreground sm:block"}>{description}</p>
        {!homepage && <p className="mt-1 text-xs uppercase tracking-wider text-muted-foreground sm:mt-2">{t("charity_counter_current")}</p>}
        <p className={`flex flex-wrap items-baseline gap-x-1.5 ${homepage ? "mt-2 text-sm" : ""}`} aria-live="polite">
          {homepage && <span className="text-muted-foreground">{t("charity_counter_current")}: </span>}
          <span className={homepage ? "font-semibold" : "font-display text-2xl font-semibold tracking-tight text-foreground"}>{collected}</span>
          {target !== null ? (
            <span className="text-sm text-muted-foreground">
              / <span className="sr-only">{t("charity_target")}: </span>{number(target)} {t("charity_credits_unit")}
            </span>
          ) : state.data ? (
            <span className="text-xs text-muted-foreground">{t("charity_target_unset")}</span>
          ) : null}
        </p>
        {progress !== null ? (
          <div
            role="progressbar"
            aria-label={t("charity_progress")}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress}
            className="mt-1.5 h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-muted"
          >
            <div className="h-full rounded-full bg-gold-gradient" style={{ width: `${progress}%` }} />
          </div>
        ) : null}
        {!homepage && <Link to="/charity-reports" className="mt-1.5 inline-flex items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline">
          {t("charity_reports")}
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>}
      </div>

      <div className={homepage ? "col-start-2 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2" : "col-span-2 sm:col-span-1"}>
        {isAuthenticated ? (
          <button type="button" onClick={() => setDialog(true)} className={buttonClass}>
            <HeartHandshake className="h-4 w-4" />
            {t("charity_donate")}
          </button>
        ) : (
          <Link to="/login" search={{ redirect: returnTo }} className={buttonClass}>
            <HeartHandshake className="h-4 w-4" />
            {t("charity_donate")}
          </Link>
        )}
        {homepage && <Link to="/charity-reports" className="inline-flex min-w-0 items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline">
          <span>{t("charity_reports")}</span>
          <ArrowRight className="h-3.5 w-3.5 shrink-0" />
        </Link>}
      </div>

      {isAuthenticated ? (
        <DonateDialog open={dialog} onOpenChange={setDialog} donationsOpen={state.data?.open === true} />
      ) : null}
    </section>
  );
}
