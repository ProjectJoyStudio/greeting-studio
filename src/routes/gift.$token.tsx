import { useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Gift, Loader2 } from "lucide-react";

import { GiftCardShared } from "@/components/store/GiftCardShared";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/lib/auth/AuthContext";
import { CREDIT_BALANCE_KEY } from "@/lib/credits/useCreditBalance";
import { loadSharedGiftFn, redeemSharedGiftFn } from "@/lib/gift-cards/gift-cards.functions";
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
function GiftActivation({ token, redeemed }: { token: string; redeemed: boolean }) {
  const { t } = useI18n();
  const { isAuthenticated } = useAuth();
  const queryClient = useQueryClient();
  const redeem = useServerFn(redeemSharedGiftFn);
  const [busy, setBusy] = useState(false);
  const [askSignIn, setAskSignIn] = useState(false);
  const [credited, setCredited] = useState<number | null>(null);
  const [problem, setProblem] = useState<"gift_activate_already" | "gift_activate_own" | "gift_activate_failed" | "gift_shared_unavailable" | null>(null);
  const back = `/gift/${token}`;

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
      setCredited(result.credited);
      void queryClient.invalidateQueries({ queryKey: CREDIT_BALANCE_KEY });
      return;
    }
    const code = result?.code;
    setProblem(code === "already_redeemed" ? "gift_activate_already" : code === "own_gift" ? "gift_activate_own" : code === "not_found" ? "gift_shared_unavailable" : "gift_activate_failed");
  };

  if (credited !== null) {
    return (
      <p role="status" className="rounded-2xl border border-primary/40 bg-primary/[0.06] px-4 py-3 text-sm font-medium text-foreground">
        {t("gift_activate_done").replace("{n}", String(credited))}
      </p>
    );
  }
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
      {askSignIn && !isAuthenticated && (
        <div role="status" className="rounded-2xl border border-primary/40 bg-primary/[0.06] p-4 text-sm text-foreground">
          <p>{t("gift_activate_signin")}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Link to="/login" search={{ redirect: back }} className="inline-flex min-h-11 items-center rounded-full bg-primary px-4 py-2 font-medium text-primary-foreground">
              {t("gift_activate_login")}
            </Link>
            <Link to="/register" search={{ redirect: back }} className="inline-flex min-h-11 items-center rounded-full border border-border bg-background px-4 py-2 font-medium text-foreground">
              {t("gift_activate_register")}
            </Link>
          </div>
        </div>
      )}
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
          <GiftActivation token={token} redeemed={data.redeemed} />
        </>
      ) : (
        <Unavailable />
      )}
    </SharedGiftFrame>
  );
}
