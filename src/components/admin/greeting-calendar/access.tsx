// Greeting Calendar administration: "Access and Renewal" (order 18). Admin and
// Super Admin only, checked on the server. Lists are read-only; the one change
// possible here is the price and duration for new activations and renewals.
import { useEffect, useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ACCESS_FILTERS, ACCESS_VIEWS, TERMS_MONTHS_MAX, TERMS_PRICE_MAX, type AccessStats } from "@/lib/greeting-calendar/access-model";
import { loadCalendarAccessAdminFn, saveCalendarAccessTermsFn } from "@/lib/greeting-calendar/access.functions";
import { pickOne } from "@/lib/greeting-calendar/admin-model";
import {
  Badge, F, Fields, Id, Loaded, Pager, Shell, Tile, card, chip, coded, field, fmt, hint, link, tiles, useCal, useCalQuery, type PageProps, type Tr,
} from "./shared";

const terms = (t: Tr, price: number | null, months: number | null) =>
  price === null || months === null ? t("na") : `${price === 0 ? t("a_free") : `${price} ${t("a_credits")}`} · ${months} ${t("a_months")}`;

function User({ id }: { id: string }) {
  return <Link to="/admin/greeting-calendar/customers/$userId" params={{ userId: id }} className={link}><Id value={id} /></Link>;
}

export function CalendarAccessPage({ search, setSearch }: PageProps) {
  const { t, lang } = useCal();
  const view = pickOne(search.view, ACCESS_VIEWS) ?? "customers";
  const filter = pickOne(search.status, ACCESS_FILTERS);
  const page = search.page ?? 1;
  const onPage = (next: number) => setSearch({ page: next > 1 ? next : undefined });
  const load = useServerFn(loadCalendarAccessAdminFn);
  const q = useCalQuery(["access", view, filter, page], () => load({ data: { view, filter, page } }));
  const forbidden = q.data && !q.data.ok && q.data.code === "forbidden";

  return (
    <Shell t={t} title={t("nav_access")} intro={t("access_intro")}>
      {forbidden ? <p role="alert" className={`${card} text-sm text-destructive`}>{t("access_forbidden")}</p> : (
        <Loaded q={q} t={t}>
          {(data) => (
            <div className="space-y-4">
              <div className={tiles}>
                <Tile label={t("ac_active")} value={data.stats.active} />
                <Tile label={t("ac_expired")} value={data.stats.expired} />
                <Tile label={t("ac_free_act")} value={data.stats.free_activations} />
                <Tile label={t("ac_paid_act")} value={data.stats.paid_activations} />
                <Tile label={t("ac_free_ren")} value={data.stats.free_renewals} />
                <Tile label={t("ac_paid_ren")} value={data.stats.paid_renewals} />
                <Tile label={t("ac_auto")} value={data.stats.auto_renew} note={data.stats.consent_outdated > 0 ? `${t("ac_stale")}: ${data.stats.consent_outdated}` : undefined} />
                <Tile label={t("ac_failed")} value={data.stats.failed} tone={data.stats.failed > 0 ? "warn" : undefined} />
              </div>
              <TermsForm t={t} stats={data.stats} updated={fmt(data.stats.updated_at, lang)} />

              <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("view")}>
                {ACCESS_VIEWS.map((v) => (
                  <button key={v} type="button" aria-pressed={view === v} className={chip(view === v)}
                    onClick={() => setSearch({ view: v, status: undefined, page: undefined })}>{t(`av_${v}`)}</button>
                ))}
              </div>

              {data.customers && (
                <>
                  <div className="flex flex-wrap gap-1.5">
                    {([null, ...ACCESS_FILTERS] as const).map((f) => (
                      <button key={f ?? "all"} type="button" aria-pressed={filter === f} className={chip(filter === f)}
                        onClick={() => setSearch({ status: f ?? undefined, page: undefined })}>{t(`af_${f ?? "all"}`)}</button>
                    ))}
                  </div>
                  {data.customers.rows.length === 0 ? <p className={`${card} ${hint}`}>{t("empty")}</p> : (
                    <ul className="space-y-3">
                      {data.customers.rows.map((r) => {
                        const active = new Date(r.expires_at).getTime() > Date.now();
                        const stale = r.auto_renew && data.stats.price > 0 && (r.consent_price !== data.stats.price || r.consent_months !== data.stats.months);
                        return (
                          <li key={r.user_id} className={card}>
                            <div className="flex flex-wrap items-center gap-2">
                              <User id={r.user_id} />
                              <Badge tone={active ? "good" : "bad"}>{t(active ? "af_active" : "af_expired")}</Badge>
                              {r.auto_renew && <Badge tone={stale ? "warn" : "muted"}>{t(stale ? "ac_stale" : "ac_auto")}</Badge>}
                              {r.renewal_error && <Badge tone="bad">{coded(t, "afail", r.renewal_error)}</Badge>}
                            </div>
                            <Fields>
                              <F label={t("a_activated")}>{fmt(r.activated_at, lang)}</F>
                              <F label={t("a_expires")}>{fmt(r.expires_at, lang)}</F>
                              <F label={t("a_terms")}>{terms(t, r.price_credits, r.duration_months)}</F>
                              <F label={t("a_last_renewal")}>{fmt(r.renewed_at, lang) ?? t("none")}</F>
                              <F label={t("a_auto")}>{t(r.auto_renew ? "a_on" : "a_off")}</F>
                              <F label={t("a_consent")}>
                                {r.consent_at ? `${terms(t, r.consent_price, r.consent_months)} · ${fmt(r.consent_at, lang)}` : t("none")}
                              </F>
                              <F label={t("a_last_attempt")}>{fmt(r.renewal_attempt_at, lang) ?? t("none")}</F>
                              <F label={t("a_failures")}>{r.renewal_failures}</F>
                            </Fields>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  <Pager t={t} page={data.customers.page} pageSize={data.customers.pageSize} total={data.customers.total} onPage={onPage} />
                </>
              )}

              {data.transactions && (
                <>
                  {data.transactions.rows.length === 0 ? <p className={`${card} ${hint}`}>{t("empty")}</p> : (
                    <ul className="space-y-3">
                      {data.transactions.rows.map((x) => (
                        <li key={x.id} className={card}>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold tabular-nums text-foreground">{x.amount}</span>
                            <Badge tone="muted">{coded(t, "tx_bucket", x.bucket)}</Badge>
                            {x.metadata?.period_kind && <span className={hint}>{coded(t, "akind", x.metadata.period_kind)}</span>}
                            {x.metadata?.initiated_by && <span className={hint}>{coded(t, "aby", x.metadata.initiated_by)}</span>}
                          </div>
                          <Fields>
                            <F label={t("user_id")}><User id={x.user_id} /></F>
                            <F label={t("tx_when")}>{fmt(x.created_at, lang)}</F>
                            <F label={t("tx_after")}>{x.balance_after}</F>
                            <F label={t("tx_id")}><Id value={x.id} /></F>
                            <F label={t("tx_period")}>{x.reference_id ? <Id value={x.reference_id} /> : t("na")}</F>
                          </Fields>
                        </li>
                      ))}
                    </ul>
                  )}
                  <Pager t={t} page={data.transactions.page} pageSize={data.transactions.pageSize} total={data.transactions.total} onPage={onPage} />
                </>
              )}

              {data.failures && (
                <>
                  {data.failures.rows.length === 0 ? <p className={`${card} ${hint}`}>{t("empty")}</p> : (
                    <ul className="space-y-3">
                      {data.failures.rows.map((r) => (
                        <li key={r.id} className={card}>
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge tone="bad">{coded(t, "afail", r.failure_reason) ?? t("na")}</Badge>
                            <span className={hint}>{coded(t, "akind", r.kind)} · {coded(t, "aby", r.initiated_by)}</span>
                          </div>
                          <Fields>
                            <F label={t("user_id")}><User id={r.user_id} /></F>
                            <F label={t("fr_terms")}>{terms(t, r.price_credits, r.duration_months)}</F>
                            <F label={t("fr_attempts")}>{r.attempts}</F>
                            <F label={t("fr_first")}>{fmt(r.created_at, lang)}</F>
                            <F label={t("fr_last")}>{fmt(r.updated_at, lang)}</F>
                          </Fields>
                        </li>
                      ))}
                    </ul>
                  )}
                  <Pager t={t} page={data.failures.page} pageSize={data.failures.pageSize} total={data.failures.total} onPage={onPage} />
                </>
              )}
            </div>
          )}
        </Loaded>
      )}
    </Shell>
  );
}

function TermsForm({ t, stats, updated }: { t: Tr; stats: AccessStats; updated: string | null }) {
  const client = useQueryClient();
  const save = useServerFn(saveCalendarAccessTermsFn);
  const [price, setPrice] = useState(String(stats.price));
  const [months, setMonths] = useState(String(stats.months));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<"saved" | "error" | null>(null);
  // The fields follow what is stored whenever it changes.
  useEffect(() => { setPrice(String(stats.price)); setMonths(String(stats.months)); }, [stats.price, stats.months, stats.version]);

  const p = Number(price);
  const m = Number(months);
  const valid = /^\d+$/.test(price) && /^\d+$/.test(months) && p <= TERMS_PRICE_MAX && m >= 1 && m <= TERMS_MONTHS_MAX;
  const changed = p !== stats.price || m !== stats.months;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !valid || !changed) return;
    setBusy(true);
    setNote(null);
    try {
      const result = await save({ data: { price: p, months: m } });
      setNote(result.ok ? "saved" : "error");
    } catch {
      setNote("error");
    } finally {
      await client.invalidateQueries({ queryKey: ["greeting-calendar-admin", "access"] });
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} className={card}>
      <h2 className="text-sm font-semibold text-foreground">{t("terms_title")}</h2>
      <p className={`${hint} mt-1 max-w-3xl`}>{t("terms_note")}</p>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {t("terms_price")}
          <input type="number" inputMode="numeric" min={0} max={TERMS_PRICE_MAX} step={1} className={`${field} w-40`} value={price} disabled={busy} onChange={(e) => setPrice(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {t("terms_months")}
          <input type="number" inputMode="numeric" min={1} max={TERMS_MONTHS_MAX} step={1} className={`${field} w-40`} value={months} disabled={busy} onChange={(e) => setMonths(e.target.value)} />
        </label>
        <button type="submit" disabled={busy || !valid || !changed}
          className="h-9 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-40">{t("terms_save")}</button>
      </div>
      {note && <p role="status" className={`mt-2 text-xs ${note === "error" ? "text-destructive" : "text-muted-foreground"}`}>{t(note === "saved" ? "terms_saved" : "terms_error")}</p>}
      {updated && <p className={`${hint} mt-2`}>{t("terms_updated")}: {updated}</p>}
    </form>
  );
}
