import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Gift } from "lucide-react";

import { DashboardPageHeader } from "@/components/dashboard/DashboardLayout";
import { GiftCardProduct } from "@/components/store/GiftCardProduct";
import { useAuth } from "@/lib/auth/AuthContext";
import { loadMyGiftsFn } from "@/lib/gift-cards/gift-cards.functions";
import { useI18n } from "@/lib/i18n";

// «Мои подарки»: the signed-in customer's own purchased gift cards. A purchase
// arrives here with ?gift=<id>, which marks the gift that was just bought.
export const Route = createFileRoute("/dashboard/gifts")({
  validateSearch: (search: Record<string, unknown>): { gift?: string } => {
    const gift = search["gift"];
    return typeof gift === "string" && /^[0-9a-f-]{36}$/i.test(gift) ? { gift } : {};
  },
  head: () => ({
    meta: [
      { title: "My gifts — Project Joy" },
      { name: "description", content: "Gift cards you have bought at Project Joy." },
      { property: "og:title", content: "My gifts — Project Joy" },
      { property: "og:description", content: "Gift cards you have bought at Project Joy." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: MyGiftsPage,
});

function MyGiftsPage() {
  const { t } = useI18n();
  const { status, isAuthenticated } = useAuth();
  const { gift: bought } = Route.useSearch();
  const load = useServerFn(loadMyGiftsFn);
  const gifts = useQuery({
    queryKey: ["my-gifts"],
    queryFn: () => load(),
    enabled: isAuthenticated,
    // The open gift saves its own changes; a background refresh must not race them.
    refetchOnWindowFocus: false,
    retry: false,
  });
  // A gift reloads from the server (and drops what its window holds) only when its owner asks for it.
  const [epoch, setEpoch] = useState(0);
  const list = gifts.data?.ok ? gifts.data.gifts : [];
  const failed = gifts.isError || gifts.data?.ok === false;
  const found = Boolean(bought && list.some((g) => g.id === bought));

  useEffect(() => {
    if (found && bought) document.getElementById(`gift-${bought}`)?.scrollIntoView({ block: "center" });
  }, [found, bought]);

  return (
    <div>
      <DashboardPageHeader titleKey="gifts_title" subtitleKey="gifts_sub" />

      {found && (
        <p role="status" className="mb-6 rounded-2xl border border-primary/40 bg-primary/[0.06] px-4 py-3 text-sm text-foreground">
          {t("gifts_bought_banner")}
        </p>
      )}

      {status === "unauthenticated" ? (
        <p className="rounded-2xl border border-border/60 bg-card/70 p-6 text-sm text-muted-foreground">
          {t("gifts_signin")}{" "}
          <Link to="/login" className="font-medium text-foreground underline underline-offset-4">{t("gift_card_greeting_login")}</Link>
        </p>
      ) : failed ? (
        <div role="alert" className="rounded-2xl border border-destructive/40 bg-card/70 p-6 text-sm text-foreground">
          {t("gifts_load_error")}{" "}
          <button type="button" onClick={() => void gifts.refetch()} className="font-medium underline underline-offset-4">
            {t("gifts_retry")}
          </button>
        </div>
      ) : !gifts.data ? (
        <div className="h-40 animate-pulse rounded-3xl border border-border/60 bg-card/50" aria-busy="true" />
      ) : list.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border/70 bg-card/50 p-8 text-center">
          <Gift className="mx-auto h-6 w-6 text-primary" />
          <p className="mt-3 text-sm text-muted-foreground">{t("gifts_empty")}</p>
          <Link
            to="/credits"
            className="mt-4 inline-flex items-center justify-center rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
          >
            {t("gifts_empty_cta")}
          </Link>
        </div>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
          {list.map((gift) => (
            <GiftCardProduct
              key={`${gift.id}:${epoch}`}
              gift={gift}
              highlighted={gift.id === bought}
              onChanged={() => void gifts.refetch()}
              onReload={() => void gifts.refetch().then(() => setEpoch((n) => n + 1))}
            />
          ))}
        </div>
      )}
    </div>
  );
}
