import { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { useI18n } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MusicTariffsPanel } from "@/components/admin/music/MusicTariffsPanel";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  getPricingAdmin,
  saveProductRetention,
  saveProductTariffs,
  type PricingAdminState,
} from "@/lib/pricing/products.functions";
import {
  PRODUCT_TARIFF_DEFAULTS,
  RETENTION_KEYS,
  tariffBounds,
  validRetention,
  validTariff,
  type PricedProduct,
  type RetentionKey,
} from "@/lib/pricing/products";

export const Route = createFileRoute("/admin/pricing")({
  head: () => ({
    meta: [
      { title: "Prices & storage — Project Joy Admin" },
      { name: "description", content: "Server-saved prices, attempts and retention for three products." },
      { property: "og:title", content: "Prices & storage — Project Joy Admin" },
      { property: "og:description", content: "Server-saved prices, attempts and retention for three products." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: PricingPage,
});

const PRICE_GROUPS: Record<PricedProduct, { prices: string[]; attempts: string[] }> = {
  create_card: { prices: ["attempt_pack_credits"], attempts: ["attempts_per_pack"] },
  live_card: {
    prices: ["attempt_pack_credits", "animation_3s", "animation_5s", "animation_7s", "animation_regeneration"],
    attempts: ["attempts_per_pack", "max_regenerations"],
  },
  pvg: {
    prices: ["scene_pack_credits", "final_per_second", "final_regeneration"],
    attempts: ["scene_attempts_per_pack"],
  },
};

const RETENTION_HINT: Record<RetentionKey, string> = {
  drafts_days: "pp_r_drafts_hint",
  temporary_days: "pp_r_temporary_hint",
  delivered_days: "pp_r_delivered_hint",
  delivery_safety_hours: "pp_r_safety_hint",
};

const RECYCLE_PAGE: Record<PricedProduct, "/admin/deleted-cards" | "/admin/deleted-live-cards" | "/admin/deleted-video-drafts"> = {
  create_card: "/admin/deleted-cards",
  live_card: "/admin/deleted-live-cards",
  pvg: "/admin/deleted-video-drafts",
};

function PricingPage() {
  const { t } = useI18n();
  const load = useServerFn(getPricingAdmin);
  const query = useQuery({ queryKey: ["admin", "product-pricing"], queryFn: () => load() });
  const [tab, setTab] = useState<PricedProduct>("create_card");

  return (
    <div className="space-y-6">
      <header>
        <h1 className="font-[Fraunces] text-3xl font-semibold text-foreground">{t("pp_title")}</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{t("pp_subtitle")}</p>
      </header>
      <div role="tablist" className="flex flex-wrap gap-2">
        {(["create_card", "live_card", "pvg"] as PricedProduct[]).map((p) => (
          <button
            key={p}
            role="tab"
            type="button"
            aria-selected={tab === p}
            onClick={() => setTab(p)}
            className={`rounded-full border px-4 py-1.5 text-sm transition ${
              tab === p ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background text-foreground hover:bg-muted/50"
            }`}
          >
            {t(`pp_tab_${p}`)}
          </button>
        ))}
      </div>
      {query.isError && <p className="text-sm text-destructive">{t("pp_forbidden")}</p>}
      {query.data && <ProductPanel key={tab} product={tab} state={query.data} />}
      {query.data && tab === "create_card" && <MusicTariffsPanel />}
      {query.data && <HistoryList state={query.data} />}
    </div>
  );
}

function ProductPanel({ product, state }: { product: PricedProduct; state: PricingAdminState }) {
  const { t, lang } = useI18n();
  const client = useQueryClient();
  const saveTariffs = useServerFn(saveProductTariffs);
  const saveRetention = useServerFn(saveProductRetention);
  const saved = state.prices[product] as Record<string, number>;
  const [prices, setPrices] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(saved).map(([k, v]) => [k, String(v)])),
  );
  const savedRet = state.retention[product];
  const [ret, setRet] = useState<Record<RetentionKey, string>>(
    () => Object.fromEntries(RETENTION_KEYS.map((k) => [k, savedRet[k] === null ? "" : String(savedRet[k])])) as Record<RetentionKey, string>,
  );
  const [confirm, setConfirm] = useState<null | "prices" | "retention">(null);
  const [busy, setBusy] = useState(false);

  const priceChanges = Object.fromEntries(
    Object.keys(PRODUCT_TARIFF_DEFAULTS[product])
      .filter((k) => String(saved[k]) !== prices[k])
      .map((k) => [k, Number(prices[k])]),
  );
  const pricesValid = Object.entries(priceChanges).every(([k, v]) => validTariff(k, v));
  const retChanges = Object.fromEntries(
    RETENTION_KEYS.filter((k) => (savedRet[k] === null ? "" : String(savedRet[k])) !== ret[k]).map((k) => [
      k,
      ret[k].trim() === "" ? null : Number(ret[k]),
    ]),
  ) as Partial<Record<RetentionKey, number | null>>;
  const retValid = Object.entries(retChanges).every(([k, v]) => validRetention(k as RetentionKey, v, product));

  async function submit() {
    setBusy(true);
    try {
      const res =
        confirm === "prices"
          ? await saveTariffs({ data: { product, prices: priceChanges } })
          : await saveRetention({ data: { product, values: retChanges } });
      if (!res.ok || !res.state) {
        toast.error(t("pp_failed"));
        return;
      }
      client.setQueryData(["admin", "product-pricing"], res.state);
      void client.invalidateQueries({ queryKey: ["product-prices"] });
      toast.success(t("pp_saved"));
      setConfirm(null);
    } catch {
      toast.error(t("pp_failed"));
    } finally {
      setBusy(false);
    }
  }

  const field = (k: string) => {
    const b = tariffBounds(k);
    const v = Number(prices[k]);
    const bad = prices[k] !== undefined && !validTariff(k, v);
    return (
      <label key={k} className="grid gap-1.5">
        <span className="text-sm font-medium text-foreground">{t(`pp_k_${k}`)}</span>
        <Input
          type="number"
          inputMode="numeric"
          min={b.min}
          max={b.max}
          step={1}
          value={prices[k] ?? ""}
          aria-invalid={bad}
          onChange={(e) => setPrices((p) => ({ ...p, [k]: e.target.value }))}
        />
        <span className="text-xs text-muted-foreground">
          {b.min}–{b.max}
        </span>
      </label>
    );
  };

  const groups = PRICE_GROUPS[product];
  const lp = state.prices.live_card;
  const pv = state.prices.pvg;
  const bin = state.recycleBin[product];

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-border/60 bg-card p-5">
        <h2 className="text-lg font-semibold">{t("pp_prices")}</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{groups.prices.map(field)}</div>
        <h3 className="mt-6 text-base font-semibold">{t("pp_attempts")}</h3>
        <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{groups.attempts.map(field)}</div>
        {product === "pvg" && (
          <p className="mt-4 text-xs text-muted-foreground">
            {t("pp_example")}: 5 s = {5 * pv.final_per_second}, 10 s = {10 * pv.final_per_second}, 15 s = {15 * pv.final_per_second} {t("pp_credits")}
          </p>
        )}
        {product === "live_card" && (
          <p className="mt-4 text-xs text-muted-foreground">
            {t("pp_example")}: 3 s = {lp.animation_3s}, 5 s = {lp.animation_5s}, 7 s = {lp.animation_7s} {t("pp_credits")}
          </p>
        )}
        {!pricesValid && <p className="mt-3 text-sm text-destructive">{t("pp_invalid")}</p>}
        <div className="mt-4 flex justify-end">
          <Button disabled={Object.keys(priceChanges).length === 0 || !pricesValid} onClick={() => setConfirm("prices")}>
            {t("pp_save")}
          </Button>
        </div>
      </section>

      <section className="rounded-2xl border border-border/60 bg-card p-5">
        <h2 className="text-lg font-semibold">{t("pp_storage")}</h2>
        <p className="mt-1 rounded-md bg-muted/60 px-3 py-2 text-xs text-muted-foreground">{t("pp_config_only")}</p>
        {product === "live_card" && (
          <p role="note" className="mt-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs">
            {{ru:"Для Live Cards эти значения не действуют: они только хранятся и ничего не удаляют. Реальные сроки и включение автоматического удаления настраиваются в разделе Live Cards.",en:"These values do not apply to Live Cards: they are only stored and delete nothing. The real periods and the automatic-deletion switch are in the Live Cards section.",de:"Diese Werte gelten nicht für Live Cards: Sie werden nur gespeichert und löschen nichts. Die echten Fristen und der Schalter für automatisches Löschen sind im Bereich Live Cards.",uk:"Для Live Cards ці значення не діють: вони лише зберігаються й нічого не видаляють. Реальні строки та ввімкнення автоматичного видалення — у розділі Live Cards.",fr:"Ces valeurs ne s’appliquent pas à Live Cards : elles sont seulement enregistrées et ne suppriment rien. Les durées réelles et l’activation de la suppression automatique se trouvent dans la section Live Cards.",pl:"Te wartości nie dotyczą Live Cards: są tylko zapisane i niczego nie usuwają. Rzeczywiste okresy i włącznik automatycznego usuwania są w sekcji Live Cards."}[lang]}{" "}
            <Link to="/admin/user-live-cards" className="font-medium text-primary underline">
              {{ru:"Открыть действующие настройки Live Cards",en:"Open the effective Live Cards settings",de:"Wirksame Live-Cards-Einstellungen öffnen",uk:"Відкрити чинні налаштування Live Cards",fr:"Ouvrir les réglages Live Cards en vigueur",pl:"Otwórz obowiązujące ustawienia Live Cards"}[lang]}
            </Link>
          </p>
        )}
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          {RETENTION_KEYS.map((k) => (
            <label key={k} className="grid gap-1.5">
              <span className="text-sm font-medium text-foreground">
                {t(`pp_r_${k}`)} ({k === "delivery_safety_hours" ? t("pp_hours") : t("pp_days")})
              </span>
              <Input
                type="number"
                inputMode="numeric"
                min={1}
                max={k === "delivery_safety_hours" ? 720 : 3650}
                placeholder={t("pp_not_set")}
                value={ret[k]}
                onChange={(e) => setRet((r) => ({ ...r, [k]: e.target.value }))}
              />
              <span className="text-xs text-muted-foreground">{t(product === "pvg" && k === "delivered_days" ? "pp_r_delivered_hint_pvg" : RETENTION_HINT[k])}</span>
            </label>
          ))}
        </div>
        {!retValid && <p className="mt-3 text-sm text-destructive">{t("pp_invalid")}</p>}
        <div className="mt-4 flex justify-end">
          <Button disabled={Object.keys(retChanges).length === 0 || !retValid} onClick={() => setConfirm("retention")}>
            {t("pp_save")}
          </Button>
        </div>
        <div className="mt-6 rounded-xl border border-border/60 p-4">
          <h3 className="text-sm font-semibold">
            {t("pp_recycle")}: {bin.days} {t("pp_days")}
          </h3>
          <p className="mt-1 text-xs text-muted-foreground">{t("pp_recycle_active")}</p>
          {bin.sharedWith && (
            <p className="mt-1 text-xs text-muted-foreground">
              {t("pp_recycle_shared").replace("{product}", t(`pp_tab_${bin.sharedWith}`))}
            </p>
          )}
          <Link to={RECYCLE_PAGE[product]} className="mt-2 inline-block text-xs font-medium text-primary underline">
            {t("pp_recycle_edit")}
          </Link>
        </div>
      </section>

      <Dialog open={confirm !== null} onOpenChange={(o) => !o && setConfirm(null)}>
        <DialogContent className="max-w-[calc(100vw-2rem)] sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("pp_confirm_title")}</DialogTitle>
            <DialogDescription>{t("pp_confirm_body")}</DialogDescription>
          </DialogHeader>
          <ul className="space-y-1 text-sm">
            {Object.entries(confirm === "prices" ? priceChanges : retChanges).map(([k, v]) => (
              <li key={k} className="flex justify-between gap-3">
                <span className="min-w-0">{t(confirm === "prices" ? `pp_k_${k}` : `pp_r_${k}`)}</span>
                <span className="shrink-0 font-medium">
                  {confirm === "prices" ? saved[k] : (savedRet[k as RetentionKey] ?? t("pp_not_set"))} → {v ?? t("pp_not_set")}
                </span>
              </li>
            ))}
          </ul>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setConfirm(null)}>
              {t("pp_cancel")}
            </Button>
            <Button disabled={busy} onClick={() => void submit()}>
              {t("pp_confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function HistoryList({ state }: { state: PricingAdminState }) {
  const { t } = useI18n();
  return (
    <section className="rounded-2xl border border-border/60 bg-card p-5">
      <h2 className="text-lg font-semibold">{t("pp_history")}</h2>
      {state.history.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">{t("pp_history_empty")}</p>
      ) : (
        <ul className="mt-3 space-y-2 text-sm">
          {state.history.map((h) => (
            <li key={h.id} className="rounded-lg border border-border/50 p-3">
              <div className="flex flex-wrap justify-between gap-2">
                <span className="font-medium">
                  {t(h.action === "product.tariffs_updated" ? "pp_history_prices" : "pp_history_retention")} ·{" "}
                  {h.product ? t(`pp_tab_${h.product}`) : ""}
                </span>
                <span className="text-xs text-muted-foreground">{new Date(h.at).toLocaleString()}</span>
              </div>
              <code className="mt-1 block break-all text-xs text-muted-foreground">{h.next}</code>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
