import type { ReactNode } from "react";
import { createFileRoute, useRouter, type ErrorComponentProps } from "@tanstack/react-router";

import { GiftCardShared } from "@/components/store/GiftCardShared";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { loadSharedGiftFn } from "@/lib/gift-cards/gift-cards.functions";
import { LANGS, useI18n, type Lang } from "@/lib/i18n";

// The recipient's page of one prepared gift. The link token is the only key:
// a wrong, disabled or damaged link shows a calm message and no gift data.
// Nothing here can be edited, and credit activation is not part of this stage.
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

function SharedGiftPage() {
  const { t } = useI18n();
  const data = Route.useLoaderData();
  return (
    <SharedGiftFrame>
      {data.ok ? (
        <>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">{t("gift_shared_title")}</h1>
          <GiftCardShared gift={data.gift} />
          <p role="status" className="rounded-2xl border border-primary/40 bg-primary/[0.06] px-4 py-3 text-sm text-foreground">
            {t("gift_shared_received")}
          </p>
        </>
      ) : (
        <Unavailable />
      )}
    </SharedGiftFrame>
  );
}
