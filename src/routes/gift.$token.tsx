import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { ArrowRight, CheckCircle2, Gift, Loader2 } from "lucide-react";

import { GiftCardShared } from "@/components/store/GiftCardShared";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/lib/auth/AuthContext";
import { CREDIT_BALANCE_KEY } from "@/lib/credits/useCreditBalance";
import { loadMyRedeemedGiftFn, loadSharedGiftFn, redeemSharedGiftFn } from "@/lib/gift-cards/gift-cards.functions";
import { LANGS, useI18n, type Lang } from "@/lib/i18n";

// The recipient's page of one prepared gift. The link token is the only key:
// a wrong, disabled or damaged link shows a calm message and no gift data.
// Nothing here can be edited. Opening the page never redeems anything: the
// credits are issued only by the signed-in recipient's own «Активировать
// подарок» click, once, on the server.
export const Route = createFileRoute("/gift/$token")({
  loader: ({ params }) => loadSharedGiftFn({ data: { token: params.token.slice(0, 64) } }),
  headers: () => ({ "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow" }),
  head: ({ loaderData, params }) => {
    const title = "A JOY gift card for you — Project Joy";
    const description = "Open your gift card from Project Joy.";
    // The preview picture is the gift's frozen front artwork, which holds no text: the greeting is never in it.
    const shown = loaderData?.ok ? loaderData : null;
    const image = shown?.hasImage ? `${shown.origin}/api/public/gift-card-image/${params.token}` : null;
    return {
      meta: [
        { title },
        { name: "description", content: description },
        { property: "og:title", content: title },
        { property: "og:description", content: description },
        { property: "og:type", content: "website" },
        ...(shown ? [{ property: "og:url", content: `${shown.origin}/gift/${params.token}` }] : []),
        ...(image
          ? [{ property: "og:image", content: image }, { name: "twitter:image", content: image }, { name: "twitter:card", content: "summary_large_image" }]
          : [{ name: "twitter:card", content: "summary" }]),
        { name: "robots", content: "noindex, nofollow" },
        { name: "referrer", content: "no-referrer" },
      ],
    };
  },
  errorComponent: SharedGiftError,
  notFoundComponent: () => <SharedGiftFrame><Unavailable /></SharedGiftFrame>,
  component: SharedGiftPage,
});

function SharedGiftFrame({ children }: { children: ReactNode }) {
  const { lang, setLang } = useI18n();
  return (
    <main className="min-h-screen bg-background px-4 py-5 sm:px-6 sm:py-8">
      <div className="mx-auto w-full max-w-2xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <p className="font-display text-lg font-semibold text-primary">Project Joy</p>
          <Select value={lang} onValueChange={(value) => setLang(value as Lang)}>
            <SelectTrigger aria-label="English / Русский / Українська / Polski / Deutsch / Français" className="h-11 w-36"><SelectValue /></SelectTrigger>
            <SelectContent>{LANGS.map((language) => <SelectItem key={language.code} value={language.code} className="min-h-11">{language.label}</SelectItem>)}</SelectContent>
          </Select>
        </header>
        {children}
      </div>
    </main>
  );
}

function Unavailable() {
  const { t } = useI18n();
  return (
    <p role="status" className="rounded-2xl border border-border/60 bg-card/70 p-6 text-sm text-foreground">{t("gift_shared_unavailable")}</p>
  );
}

function SharedGiftError({ reset }: ErrorComponentProps) {
  const { t } = useI18n();
  const router = useRouter();
  return (
    <SharedGiftFrame>
      <div role="alert" className="rounded-2xl border border-destructive/40 bg-card/70 p-6 text-sm text-foreground">
        {t("gift_shared_error")}{" "}
        <button
          type="button"
          onClick={() => void router.invalidate().then(() => reset())}
          className="font-medium underline underline-offset-4"
        >
          {t("gifts_retry")}
        </button>
      </div>
    </SharedGiftFrame>
  );
}

/**
 * «Активировать подарок». Signed out: offers sign-in or registration that
 * returns to this same gift, where the button must be pressed again. Signed
 * in: one request at a time; the server issues the credits at most once.
 */
function GiftActivation({ token, redeemed, amount }: { token: string; redeemed: boolean; amount: number }) {
  const { t } = useI18n();
  const { isAuthenticated, user } = useAuth();
  const queryClient = useQueryClient();
  const redeem = useServerFn(redeemSharedGiftFn);
  const [busy, setBusy] = useState(false);
  const [askSignIn, setAskSignIn] = useState(false);
  const [credited, setCredited] = useState<number | null>(null);
  const [problem, setProblem] = useState<"gift_activate_already" | "gift_activate_own" | "gift_activate_failed" | "gift_shared_unavailable" | null>(null);
  const back = `/gift/${token}`;
  // A gift that was already activated: is it this signed-in person's own? Read-only, nothing is redeemed.
  const checkMine = useServerFn(loadMyRedeemedGiftFn);
  const mine = useQuery({
    queryKey: ["gift-redeemed-mine", token, user?.id ?? ""],
    queryFn: () => checkMine({ data: { token } }),
    enabled: redeemed && isAuthenticated && credited === null,
    staleTime: Infinity,
    retry: false,
  });

  const activate = async () => {
    if (busy) return;
    if (!isAuthenticated) {
      setAskSignIn(true);
      return;
    }
    setBusy(true);
    setProblem(null);
    const result = await redeem({ data: { token } }).catch(() => null);
    setBusy(false);
    if (result?.ok) {
      setCredited(result.credited > 0 ? result.credited : amount);
      void queryClient.invalidateQueries({ queryKey: CREDIT_BALANCE_KEY });
      return;
    }
    const code = result?.code;
    setProblem(code === "already_redeemed" ? "gift_activate_already" : code === "own_gift" ? "gift_activate_own" : code === "not_found" ? "gift_shared_unavailable" : "gift_activate_failed");
  };

  const reopened = credited === null && isAuthenticated && mine.data?.mine === true;
  if (credited !== null || reopened) {
    return (
      <div role="status" className="grid gap-4 rounded-2xl border border-primary/40 bg-primary/[0.06] p-4 sm:p-5">
        <p className="flex items-start gap-2 text-base font-medium text-foreground">
          <CheckCircle2 aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
          <span>{t(reopened ? "gift_activate_mine" : "gift_activate_done").replace("{n}", String(credited ?? amount))}</span>
        </p>
        <Link
          to="/dashboard"
          className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-primary px-6 py-3 text-base font-medium text-primary-foreground sm:w-auto sm:justify-self-center"
        >
          <span>{t("gift_activate_account")}</span>
          <ArrowRight aria-hidden className="h-5 w-5" />
        </Link>
      </div>
    );
  }
  if (redeemed && isAuthenticated && mine.isLoading) return null;
  if (redeemed || problem === "gift_activate_already") {
    return (
      <p role="status" className="rounded-2xl border border-border/60 bg-card/70 px-4 py-3 text-sm text-foreground">{t("gift_activate_already")}</p>
    );
  }
  return (
    <div className="grid gap-3">
      <button
        type="button"
        disabled={busy}
        onClick={() => void activate()}
        className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-primary px-6 py-3 text-base font-medium text-primary-foreground disabled:opacity-60 sm:w-auto sm:justify-self-center"
      >
        {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Gift className="h-5 w-5" />}
        {t("gift_activate")}
      </button>
      <Dialog open={askSignIn && !isAuthenticated} onOpenChange={setAskSignIn}>
        <DialogContent className="max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] max-w-md overflow-y-auto rounded-2xl p-5 sm:p-6">
          <DialogHeader className="pr-6">
            <DialogTitle>{t("gift_activate")}</DialogTitle>
            <DialogDescription className="pt-2 text-sm leading-6 text-foreground">
              {t("gift_activate_signin")}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <Link
              to="/login"
              search={{ redirect: back }}
              className="inline-flex min-h-12 w-full items-center justify-center rounded-full bg-primary px-5 py-3 text-center text-base font-medium text-primary-foreground"
            >
              {t("gift_activate_login")}
            </Link>
            <Link
              to="/register"
              search={{ redirect: back }}
              className="inline-flex min-h-12 w-full items-center justify-center rounded-full border border-primary/40 bg-background px-5 py-3 text-center text-base font-medium text-foreground"
            >
              {t("gift_activate_register")}
            </Link>
          </div>
        </DialogContent>
      </Dialog>
      {problem && <p role="alert" className="text-sm font-medium text-destructive">{t(problem)}</p>}
    </div>
  );
}

function SharedGiftPage() {
  const { t } = useI18n();
  const data = Route.useLoaderData();
  const { token } = Route.useParams();
  return (
    <SharedGiftFrame>
      {data.ok ? (
        <>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">{t("gift_shared_title")}</h1>
          <p className="text-sm text-muted-foreground">{t("gift_shared_flip_hint")}</p>
          <GiftCardShared gift={data.gift} />
          <GiftActivation token={token} redeemed={data.redeemed} amount={data.gift.amount} />
        </>
      ) : (
        <Unavailable />
      )}
    </SharedGiftFrame>
  );
}
