// JOY Charity Donation Box administration: the landing page and General Statistics. Every figure comes
// from the protected donation ledger and the collection records; nothing is estimated or invented.
import { useMemo, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { BarChart3, FileText, History, PiggyBank, Settings } from "lucide-react";

import { creditsReconcile, rangeBounds, rangeOf } from "@/lib/charity/admin-model";
import { loadCharityStatsFn } from "@/lib/charity/admin.functions";
import { loadCharityAdminFn } from "@/lib/charity/charity.functions";
import { collectionProgress, donationPrerequisites, type CharityAdminSettings } from "@/lib/charity/model";

import {
  Badge, Loaded, Note, RangeBar, Shell, Tile, card, credits, eur, heading, hint, tiles, useCharityQuery, useCh, type PageProps, type Tr,
} from "./shared";

function NavCard({ icon, title, text }: { icon: ReactNode; title: string; text: string }) {
  return (
    <div className={`${card} flex h-full items-start gap-3 transition hover:border-primary/60`}>
      <span className="shrink-0 rounded-lg bg-primary/10 p-2 text-primary">{icon}</span>
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-foreground">{title}</span>
        <span className={`${hint} mt-0.5 block`}>{text}</span>
      </span>
    </div>
  );
}

/** The settings and the current collection; the answer also tells whether the caller is let in. */
export function useCharityOverview() {
  const load = useServerFn(loadCharityAdminFn);
  return useCharityQuery(["overview"], async () => {
    const result = await load();
    if (result.ok) return { ok: true as const, data: { settings: result.settings, current: result.current } };
    return { ok: false as const, code: result.code === "forbidden" ? ("forbidden" as const) : ("unavailable" as const) };
  });
}

/** The four prerequisites of accepting donations, each with its own state. */
export function Availability({ settings, t }: { settings: Pick<CharityAdminSettings, "rateEur" | "collectionTarget" | "enabled" | "ownerAuthorized">; t: Tr }) {
  const p = donationPrerequisites(settings);
  const open = p.rate && p.target && p.enabled && p.owner;
  const row = (done: boolean, label: string) => (
    <li className="flex items-center justify-between gap-3 py-1.5 text-sm text-foreground">
      <span className="min-w-0">{label}</span>
      <Badge tone={done ? "good" : "muted"}>{t(done ? "pre_done" : "pre_missing")}</Badge>
    </li>
  );
  return (
    <section className={card} aria-label={t("availability")}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className={heading}>{t("availability")}</h2>
        <Badge tone={open ? "good" : "warn"}>{t(open ? "donations_open" : "donations_closed")}</Badge>
      </div>
      <ul className="mt-2 divide-y divide-border/40">
        {row(p.rate, t("pre_rate"))}
        {row(p.target, t("pre_target"))}
        {row(p.enabled, t("pre_switch"))}
        {row(p.owner, t("pre_owner"))}
      </ul>
      <p className={`${hint} mt-2`}>{t("pre_owner_note")}</p>
    </section>
  );
}

export function CharityAdminHome() {
  const { t } = useCh();
  const q = useCharityOverview();
  const icon = "h-5 w-5";
  return (
    <Shell t={t} title={t("title")} intro={t("intro")} home>
      <Loaded q={q} t={t}>
        {(data) => (
          <>
            <nav aria-label={t("title")} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Link to="/admin/charity/statistics"><NavCard icon={<BarChart3 className={icon} />} title={t("nav_statistics")} text={t("nav_statistics_text")} /></Link>
              <Link to="/admin/charity/donations"><NavCard icon={<History className={icon} />} title={t("nav_donations")} text={t("nav_donations_text")} /></Link>
              <Link to="/admin/charity/collections"><NavCard icon={<PiggyBank className={icon} />} title={t("nav_collections")} text={t("nav_collections_text")} /></Link>
              <Link to="/admin/charity/reports"><NavCard icon={<FileText className={icon} />} title={t("nav_reports")} text={t("nav_reports_text")} /></Link>
              <Link to="/admin/charity/settings"><NavCard icon={<Settings className={icon} />} title={t("nav_settings")} text={t("nav_settings_text")} /></Link>
            </nav>
            <Availability settings={data.settings} t={t} />
            <Note>{t("separation_note")}</Note>
          </>
        )}
      </Loaded>
    </Shell>
  );
}

export function CharityStatisticsPage({ search, setSearch }: PageProps) {
  const { t, lang } = useCh();
  const load = useServerFn(loadCharityStatsFn);
  const range = rangeOf(search);
  const bounds = useMemo(() => rangeBounds(range, search.from ?? "", search.to ?? ""), [range, search.from, search.to]);
  const q = useCharityQuery(["stats", bounds.from, bounds.to], () => load({ data: bounds }));
  const n = (value: number) => credits(value, lang);
  return (
    <Shell t={t} title={t("nav_statistics")} intro={t("statistics_intro")}>
      <Loaded q={q} t={t}>
        {(data) => {
          const l = data.lifetime;
          const p = data.period;
          const target = data.current?.target_credits ?? data.settings.collection_target;
          const progress = data.current ? collectionProgress(data.current.collected_credits, target) : null;
          return (
            <>
              <section className="space-y-2" aria-label={t("accounting")}>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className={heading}>{t("accounting")}</h2>
                  <Badge tone={creditsReconcile(l) ? "good" : "bad"}>{t(creditsReconcile(l) ? "reconciled" : "not_reconciled")}</Badge>
                </div>
                <div className={tiles}>
                  <Tile label={t("st_current")} value={n(l.current_credits)} note={data.current ? `${t("collection")} №${data.current.number}` : undefined} />
                  <Tile label={t("st_awaiting")} value={n(l.awaiting_credits)} />
                  <Tile label={t("st_transferred")} value={n(l.transferred_credits)} />
                  <Tile label={t("st_total")} value={n(l.total_credits)} note={t("st_total_note")} />
                </div>
                {!creditsReconcile(l) && <p role="alert" className={`${card} text-sm text-destructive`}>{t("not_reconciled_text")}</p>}
              </section>

              <section className="space-y-2" aria-label={t("now")}>
                <h2 className={heading}>{t("now")}</h2>
                <div className={tiles}>
                  <Tile label={t("rate_label")} value={data.settings.rate_eur ? eur(data.settings.rate_eur) : t("not_set")} />
                  <Tile label={t("st_target")} value={target !== null ? n(target) : t("not_set")}
                    note={data.settings.collection_target !== null && data.settings.collection_target !== target ? `${t("next_target")}: ${n(data.settings.collection_target)}` : undefined} />
                  <Tile label={t("st_progress")} value={progress !== null ? `${progress}%` : t("not_set")}
                    note={data.current && target !== null ? `${n(data.current.collected_credits)} / ${n(target)}` : undefined} />
                  <Tile label={t("availability")}
                    value={<span className="text-base">{t(data.settings.enabled && data.settings.owner_authorized && data.settings.rate_eur !== null && data.settings.collection_target !== null ? "donations_open" : "donations_closed")}</span>} />
                </div>
              </section>

              <section className="space-y-2" aria-label={t("period")}>
                <h2 className={heading}>{t("period")}</h2>
                <RangeBar t={t} search={search} setSearch={setSearch} />
                <div className={tiles}>
                  <Tile label={t("st_donations")} value={n(p.donations)} />
                  <Tile label={t("st_donors")} value={n(p.donors)} />
                  <Tile label={t("st_credits")} value={n(p.credits)} />
                  <Tile label={t("st_eur")} value={<span className="text-xl">{eur(p.amount_eur)}</span>} note={t("st_eur_note")} />
                  <Tile label={t("st_purchased")} value={n(p.from_purchased)} note={eur(p.purchased_eur)} />
                  <Tile label={t("st_bonus")} value={n(p.from_bonus)} note={`${eur(p.bonus_eur)} · ${t("st_bonus_note")}`} />
                </div>
                <Note>{t("eur_disclaimer")}</Note>
              </section>

              <section className="space-y-2" aria-label={t("lifetime")}>
                <h2 className={heading}>{t("lifetime")}</h2>
                <div className={tiles}>
                  <Tile label={t("st_donations")} value={n(l.total_donations)} />
                  <Tile label={t("st_donors")} value={n(l.total_donors)} />
                  <Tile label={t("st_eur")} value={<span className="text-xl">{eur(l.total_amount_eur)}</span>} note={t("st_eur_note")} />
                  <Tile label={t("st_completed")} value={n(l.completed_collections)} />
                </div>
              </section>

              <section className="space-y-2" aria-label={t("test_title")}>
                <h2 className={heading}>{t("test_title")}</h2>
                <p className={hint}>{t("test_text")}</p>
                <div className={tiles}>
                  <Tile label={t("st_donations")} value={n(data.test.donations)} />
                  <Tile label={t("st_credits")} value={n(data.test.credits)} />
                  <Tile label={t("st_eur")} value={<span className="text-xl">{eur(data.test.amount_eur)}</span>} />
                </div>
              </section>
            </>
          );
        }}
      </Loaded>
    </Shell>
  );
}
