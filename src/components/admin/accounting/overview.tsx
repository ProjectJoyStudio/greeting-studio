// Accounting: Financial Overview (Order 35.5). One compact picture of the period, put together from the
// very answers the Income, Expenses and Charity pages show — nothing is calculated a second time. Costs,
// money that actually moved, internal credits and estimates are shown apart; the result names what it is
// made of and is never a taxable profit; whatever is not known is said to be unavailable.
import { useMemo, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";

import { charityDifference } from "@/lib/accounting/charity";
import { monthsBetween } from "@/lib/accounting/expenses";
import type { Money } from "@/lib/accounting/income";
import {
  buildOverview, compareOverview, completeness, creditLines,
  type Consolidated, type FinancialsData, type OverviewCurrency, type OverviewPatch, type OverviewSearch, type OverviewView,
} from "@/lib/accounting/overview";
import { consolidateCreditsFn, loadFinancialsFn } from "@/lib/accounting/overview.functions";
import type { Lang } from "@/lib/i18n/types";

import { Line, MoneyText, NotReady, PeriodBar } from "./income";
import { when } from "./income-records";
import {
  Badge, IDLE, Loaded, Note, Shell, StatusLine, card, chip, heading, hint, plainButton,
  useAccountingQuery, useAc, useRefreshAccounting, type Status, type Tr,
} from "./shared";

const none = <span className="text-muted-foreground">—</span>;
const plain = (amount: string | null, currency: string): ReactNode => (amount === null ? none : `${amount} ${currency}`);
const Sub = ({ children }: { children: ReactNode }) => <p className="mt-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">{children}</p>;

function CurrencyCard({ c, data, t }: { c: OverviewCurrency; data: FinancialsData; t: Tr }) {
  const cur = c.currency;
  const m = (x: Money) => <MoneyText m={x} currency={cur} t={t} />;
  return (
    <section className={card} aria-label={cur || t("currency_unknown")}>
      <h3 className={heading}>{cur || t("currency_unknown")}</h3>
      {data.scope.income && (
        <>
          <Sub>{t("ov_group_income")}</Sub>
          <dl>
            <Line label={t("ov_income")}>{m(c.income)}</Line>
            <Line label={t("line_refunds")}>{m(c.refunds)}</Line>
            <Line label={t("line_fees")}>{m(c.fees)}</Line>
            <Line label={t("ov_tax")} indent>
              {c.tax.count > 0 && c.tax.amount !== null ? <>{c.tax.amount} {cur} <span className={hint}>({c.tax.count})</span></> : <span className="text-xs text-muted-foreground">{t("ov_tax_unavailable")}</span>}
            </Line>
          </dl>
        </>
      )}
      {data.scope.expenses && (
        <>
          <Sub>{t("ov_group_costs")}</Sub>
          <dl>
            <Line label={t("ov_expenses")}>{m(c.expenses)}</Line>
            <Line label={t("ov_provider_confirmed")}>{plain(c.providerConfirmed, cur)}</Line>
            <Line label={t("ov_provider_reported")}>{plain(c.providerReported, cur)}</Line>
            <Line label={t("ov_provider_estimated")} indent>{plain(c.providerEstimated, cur)}</Line>
            <Line label={t("ov_unpaid")} indent>{plain(c.unpaid, cur)}</Line>
          </dl>
          <Sub>{t("ov_group_money")}</Sub>
          <dl>
            <Line label={t("ov_payments")}>{m(c.payments)}</Line>
            <Line label={t("ov_topups")}>{plain(c.topups, cur)}</Line>
          </dl>
        </>
      )}
      {data.scope.charity && <dl><Line label={t("ov_charity_transfers")}>{m(c.charityTransfers)}</Line></dl>}
      {cur !== "" && (
        <dl>
          <Line label={t("ov_result")} strong>
            {c.result.amount !== null ? <>{c.result.amount} {cur}</> : <span className="text-xs font-normal text-muted-foreground">{t("ov_unavailable")}</span>}
            {" "}<Badge tone={c.result.state === "full" ? "good" : c.result.state === "partial" ? "warn" : "muted"}>{t(`ov_result_${c.result.state}`)}</Badge>
          </Line>
        </dl>
      )}
    </section>
  );
}

function ConsolidatedCard({ view, data, t }: { view: OverviewView; data: FinancialsData; t: Tr }) {
  const c = view.consolidated;
  if (!c) return null;
  const rc = data.reportingCurrency;
  const all = [c.income, c.refunds, c.fees, c.expenses, c.payments, c.charity];
  if (all.every((x) => x.missing === 0 && x.currencies.length === 0) && view.currencies.every((x) => x.currency === rc || x.currency === "")) return null;
  const row = (label: string, x: Consolidated) => (
    <Line label={label}>
      {x.amount !== null ? `${x.amount} ${rc}` : none}
      {x.missing > 0 && <span className={hint}> · {t("ov_incomplete")}: {x.missing} {t("ov_not_converted")} ({x.currencies.join(", ")})</span>}
    </Line>
  );
  return (
    <section className={card}>
      <h2 className={heading}>{t("ov_consolidated")} ({rc})</h2>
      <dl className="mt-2">
        {data.scope.income && row(t("ov_income"), c.income)}
        {data.scope.income && row(t("line_refunds"), c.refunds)}
        {row(t("line_fees"), c.fees)}
        {data.scope.expenses && row(t("ov_expenses"), c.expenses)}
        {data.scope.expenses && row(t("ov_payments"), c.payments)}
        {data.scope.charity && row(t("ov_charity_transfers"), c.charity)}
      </dl>
      <p className={`${hint} mt-2`}>{t("ov_consolidated_rule")}</p>
    </section>
  );
}

function Comparison({ view, data, t }: { view: OverviewView; data: FinancialsData; t: Tr }) {
  const prev = data.previous;
  const lines = useMemo(() => (prev ? compareOverview(view, buildOverview({ ...data, income: prev.income, expenses: prev.expenses, charity: null })) : []), [view, data, prev]);
  if (!prev) return null;
  const label: Record<string, string> = {
    income: t("ov_income"), refunds: t("line_refunds"), fees: t("line_fees"), expenses: t("ov_expenses"), provider: t("ov_provider"), payments: t("ov_payments"),
  };
  return (
    <section className={`${card} space-y-2`}>
      <h2 className={heading}>{t("ov_compare_title")}</h2>
      <p className={hint}>{prev.from} — {prev.to}</p>
      {lines.length === 0 ? <p className={hint}>{t("ov_compare_none")}</p> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[30rem] text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th className="py-1 pr-3 font-normal">{t("col_what")}</th>
                <th className="py-1 pr-3 text-right font-normal">{t("ov_compare_now")}</th>
                <th className="py-1 pr-3 text-right font-normal">{t("ov_compare_before")}</th>
                <th className="py-1 text-right font-normal">{t("ov_compare_change")}</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr key={`${l.key}|${l.currency}`} className="border-t border-border/40">
                  <td className="py-1.5 pr-3 text-foreground">{label[l.key]} · {l.currency}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{l.now ?? "—"}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{l.before ?? "—"}</td>
                  <td className="py-1.5 text-right tabular-nums">{l.change ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className={hint}>{t("ov_compare_rule")}</p>
    </section>
  );
}

function Credits({ data, t, lang }: { data: FinancialsData; t: Tr; lang: Lang }) {
  const run = useServerFn(consolidateCreditsFn);
  const refresh = useRefreshAccounting();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(IDLE);
  const c = data.credits;
  if (!c) return null;
  const lines = creditLines(c.rows);
  const last = data.to < data.today ? data.to : data.today;
  const months = monthsBetween(`${data.from.slice(0, 7)}-01`, `${last.slice(0, 7)}-01`);
  async function update() {
    setBusy(true);
    setStatus(IDLE);
    try {
      // A limited number of months per request; each month is worked out on its own.
      for (let i = 0; i < months.length; i += 12) {
        const result = await run({ data: { months: months.slice(i, i + 12) } });
        if (!result.ok) { setStatus({ kind: "error", code: result.code }); return; }
      }
      setStatus({ kind: "saved" });
    } catch {
      setStatus({ kind: "error", code: "failed" });
    } finally {
      setBusy(false);
      await refresh();
    }
  }
  const b = c.balances;
  return (
    <section className={`${card} space-y-2`}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
        <h2 className={heading}>{t("ov_credits")}</h2>
        {months.length > 0 && months.length <= 120 && <button type="button" className={plainButton} disabled={busy} onClick={() => void update()}>{busy ? t("preparing") : t("cr_update")}</button>}
      </div>
      <StatusLine status={status} t={t} />
      {c.missingMonths.length > 0 && <p role="alert" className="text-xs text-amber-700">{t("cr_missing")}: {c.missingMonths.map((m) => m.slice(0, 7)).join(", ")}</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        <div>
          <Sub>{t("cr_movements")}</Sub>
          {lines.length === 0 ? <p className={hint}>{t("cr_none")}</p> : (
            <dl>
              {lines.map((l) => (
                <Line key={l.group} label={t(`cr_group_${l.group}`)}>
                  {l.added > 0 && <span>+{l.added}</span>}{l.added > 0 && l.taken > 0 && " / "}{l.taken > 0 && <span>−{l.taken}</span>}
                  <span className={hint}> · {t("cr_bucket_purchased")} {l.purchasedBucket} · {t("cr_bucket_bonus")} {l.bonusBucket}</span>
                </Line>
              ))}
            </dl>
          )}
          {c.computedAt && <p className={hint}>{t("exp_prov_computed")}: {when(c.computedAt, lang, data.timeZone)}</p>}
        </div>
        <div>
          <Sub>{t("cr_balances")}{b.at ? ` · ${when(b.at, lang, data.timeZone)}` : ""}</Sub>
          <dl>
            <Line label={t("cr_balance_purchased")}>{b.purchased}</Line>
            <Line label={t("cr_balance_bonus")}>{b.bonus}</Line>
            <Line label={t("cr_balance_total")} strong>{b.purchased + b.bonus}</Line>
            <Line label={t("cr_balance_reserved")} indent>{b.reserved}</Line>
          </dl>
        </div>
      </div>
      <p className={hint}>{t("cr_rule")}</p>
    </section>
  );
}

function Charity({ data, t }: { data: FinancialsData; t: Tr }) {
  const d = data.charity;
  if (!d) return null;
  const s = d.state;
  const diff = charityDifference(s, d.lifetime);
  const eur = (amount: string) => `${amount} EUR`;
  return (
    <section className={`${card} space-y-2`}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
        <h2 className={heading}>{t("sec_charity")}</h2>
        <Link to="/admin/accounting/charity" className="text-xs text-primary underline-offset-2 hover:underline">{t("ov_open")}</Link>
      </div>
      <dl>
        <Line label={t("ov_ch_donated_period")}>{d.donated.credits} {t("ch_credits")}</Line>
        <Line label={t("ch_equivalent")} indent>{eur(d.donated.equivalent)}</Line>
        <Line label={t("ov_ch_awaiting")}>{s.awaitingCredits} {t("ch_credits")}</Line>
        <Line label={t("ov_ch_confirmed")}>{s.confirmedCredits} {t("ch_credits")}</Line>
        <Line label={t("ch_equivalent")} indent>
          {s.confirmedCredits === 0 ? none : s.awaitingCredits === 0 ? eur(s.completedEquivalent) : <span className="text-xs text-muted-foreground">{t("ch_col_equivalent_unavailable")}</span>}
        </Line>
        <Line label={t("ov_ch_transfers_period")}>
          {d.transfers.length === 0 ? none : d.transfers.map((x) => `${x.amount ?? "?"} ${x.currency}`).join(" · ")}
        </Line>
        <Line label={t("ov_ch_difference")} strong>
          {diff.difference !== null ? eur(diff.difference) : <span className="text-xs font-normal text-muted-foreground">{t("ov_unavailable")}</span>}
        </Line>
      </dl>
      <p className={hint}>{t("ov_ch_rule")}</p>
    </section>
  );
}

function Completeness({ data, view, t }: { data: FinancialsData; view: OverviewView; t: Tr }) {
  const items = completeness(data, view);
  return (
    <section className={`${card} space-y-2`}>
      <h2 className={heading}>{t("ov_completeness")}</h2>
      <ul className="divide-y divide-border/40">
        {items.map((i) => (
          <li key={i.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-1.5">
            <span className="min-w-0 text-sm text-foreground">{t(`ind_${i.key}`)}</span>
            {i.count === null ? <Badge tone="muted">{t("ind_no_access")}</Badge> : <Badge tone={i.count === 0 ? "good" : "warn"}>{i.count}</Badge>}
          </li>
        ))}
      </ul>
      <p className={hint}>{t("ind_rule")}</p>
    </section>
  );
}

export function OverviewPage({ search, setSearch }: { search: OverviewSearch; setSearch: (patch: OverviewPatch) => void }) {
  const { t, lang } = useAc();
  const load = useServerFn(loadFinancialsFn);
  const period = search.period ?? "month";
  const from = search.from ?? null;
  const to = search.to ?? null;
  const compare = search.cmp === true;
  const askable = period !== "custom" || (from !== null && to !== null && from <= to);
  const q = useAccountingQuery(["overview", period, from, to, compare], () => load({ data: { period, from, to, compare, purpose: "overview" } }), askable);
  return (
    <Shell t={t} title={t("sec_overview")} intro={t("ov_intro")}>
      <PeriodBar key={`${period}|${from ?? ""}|${to ?? ""}`} search={search} setSearch={setSearch} t={t} />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" aria-pressed={compare} className={chip(compare)} onClick={() => setSearch({ cmp: compare ? null : true })}>{t("ov_compare")}</button>
        <Link to="/admin/accounting/reports" className="text-xs text-primary underline-offset-2 hover:underline">{t("rep_title")}</Link>
      </div>
      {!askable ? <p className={hint}>{t("choose_dates")}</p> : (
        <Loaded q={q} t={t}>
          {(data) => {
            const view = buildOverview(data);
            const limited = !(data.scope.income && data.scope.expenses && data.scope.charity);
            const notReady = (data.income && !data.income.ready) || (data.expenses && !data.expenses.ready);
            const shown = view.currencies;
            return (
              <>
                <p className={hint}>{data.from} — {data.to} · {t("period_zone")}: {data.timeZone}</p>
                {limited && <Note>{t("rep_limited_scope")}</Note>}
                {notReady && <NotReady data={data} t={t} />}
                {!notReady && (shown.length === 0 ? <Note>{t("ov_nothing")}</Note> : (
                  <div className="grid gap-3 lg:grid-cols-2">{shown.map((c) => <CurrencyCard key={c.currency} c={c} data={data} t={t} />)}</div>
                ))}
                <section className={card}>
                  <h2 className={heading}>{t("ov_result")}</h2>
                  <p className="mt-1 text-sm text-foreground">{t("ov_result_basis")}</p>
                  {view.gaps.length > 0 && (
                    <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
                      {view.gaps.map((g) => <li key={g}>{t(`gap_${g}`)}</li>)}
                    </ul>
                  )}
                  <p className={`${hint} mt-2`}>{t("rep_not_statutory")} {t("currencies_apart")}</p>
                </section>
                <ConsolidatedCard view={view} data={data} t={t} />
                <Comparison view={view} data={data} t={t} />
                <div className="grid gap-3 lg:grid-cols-2">
                  <Charity data={data} t={t} />
                  <Completeness data={data} view={view} t={t} />
                </div>
                <Credits data={data} t={t} lang={lang} />
              </>
            );
          }}
        </Loaded>
      )}
    </Shell>
  );
}
