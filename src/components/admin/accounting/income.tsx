// Accounting: Income (Order 35.1). A compact summary per currency read from the period totals, the
// breakdowns, the real state of every income source, and — for people holding the rights — manual income
// and single records. The page only reflects the server: every read and change is authorized there.
import { useMemo, useRef, useState, type ReactNode } from "react";
import { useServerFn } from "@tanstack/react-start";

import { addIncomeFn, loadIncomeFn, prepareIncomeTotalsFn } from "@/lib/accounting/income.functions";
import {
  BREAKDOWNS, INCOME_AVAILABILITY, INCOME_PERIODS, breakdownOf, connectionState, isDateText, isIncomeNature,
  summarizeIncome,
  type Breakdown, type CurrencySummary, type IncomeData, type IncomePatch, type IncomePeriod, type IncomeSearch, type Money,
} from "@/lib/accounting/income";
import { hasAccounting, type AccountingRights } from "@/lib/accounting/model";
import type { Lang } from "@/lib/i18n/types";

import { EntryFields, emptyEntry, entryOf, type EntryValue } from "./income-entry";
import { IncomeRecords } from "./income-records";
import {
  Badge, IDLE, Loaded, Note, Shell, StatusLine, card, chip, heading, hint, plainButton, primaryButton,
  useAccountingQuery, useAc, useRefreshAccounting, wide, type Status, type Tr,
} from "./shared";

const money = (amount: string, currency: string) => `${amount} ${currency}`;

export function MoneyText({ m, currency, t }: { m: Money; currency: string; t: Tr }) {
  if (m.count === 0) return <span className="text-muted-foreground">—</span>;
  const known = m.count - m.unknown;
  if (known <= 0 || m.amount === null) return <span className="text-muted-foreground">{t("amount_unknown")} ({m.count})</span>;
  return (
    <span>
      {money(m.amount, currency)}
      {m.unknown > 0 && <span className={hint}> · {m.unknown} {t("unknown_more")}</span>}
    </span>
  );
}

export function Line({ label, children, strong, indent }: { label: string; children: ReactNode; strong?: boolean; indent?: boolean }) {
  return (
    <div className={`flex flex-wrap items-baseline justify-between gap-x-3 py-1 ${strong ? "border-t border-border/60 pt-2 font-semibold" : ""}`}>
      <dt className={`text-sm ${indent ? "pl-4 text-muted-foreground" : "text-foreground"}`}>{label}</dt>
      <dd className="ml-auto min-w-0 text-right text-sm tabular-nums text-foreground">{children}</dd>
    </div>
  );
}

function SummaryCard({ s, t }: { s: CurrencySummary; t: Tr }) {
  const c = s.currency;
  if (c === "") {
    return (
      <section className={card}>
        <h3 className={heading}>{t("currency_unknown")}</h3>
        <dl className="mt-2">
          <Line label={t("line_income_total")}><MoneyText m={s.income} currency="" t={t} /></Line>
          <Line label={t("line_refunds")}><MoneyText m={s.refunds} currency="" t={t} /></Line>
          <Line label={t("line_fees")}><MoneyText m={s.fees} currency="" t={t} /></Line>
        </dl>
      </section>
    );
  }
  return (
    <section className={card} aria-label={c}>
      <h3 className={heading}>{c}</h3>
      <dl className="mt-2">
        <Line label={t("line_customer_payments")}><MoneyText m={s.customerPayments} currency={c} t={t} /></Line>
        <Line label={t("line_credit_sales")} indent><MoneyText m={s.creditSales} currency={c} t={t} /></Line>
        {s.otherPayments.count > 0 && <Line label={t("line_other_payments")} indent><MoneyText m={s.otherPayments} currency={c} t={t} /></Line>}
        <Line label={t("line_gift_cards")} indent><span className={hint}>{t("gift_cards_note")}</span></Line>
        <Line label={t("line_subscription")}><MoneyText m={s.subscription} currency={c} t={t} /></Line>
        <Line label={t("line_advertising")}><MoneyText m={s.advertising} currency={c} t={t} /></Line>
        <Line label={t("line_other")}><MoneyText m={s.other} currency={c} t={t} /></Line>
        <Line label={t("line_income_total")} strong><MoneyText m={s.income} currency={c} t={t} /></Line>
        {s.tax.count > 0 && s.tax.amount !== null && (
          <Line label={t("line_tax")} indent>{money(s.tax.amount, c)} <span className={hint}>({s.tax.count} / {s.income.count})</span></Line>
        )}
        {s.unconfirmed.count > 0 && <Line label={t("line_unconfirmed")}><MoneyText m={s.unconfirmed} currency={c} t={t} /></Line>}
        <Line label={t("line_refunds")}><MoneyText m={s.refunds} currency={c} t={t} /></Line>
        <Line label={t("line_fees")}><MoneyText m={s.fees} currency={c} t={t} /></Line>
        <Line label={t("line_net")} strong>
          {s.net.known ? money(s.net.amount, c)
            : s.net.reason === "nothing" ? <span className="text-muted-foreground">—</span>
              : <span className="text-xs font-normal text-muted-foreground">{t(`net_${s.net.reason}`)}</span>}
        </Line>
        {s.payouts.count > 0 && <Line label={t("line_payouts")}><MoneyText m={s.payouts} currency={c} t={t} /></Line>}
      </dl>
    </section>
  );
}

export function PeriodBar({ search, setSearch, t }: {
  search: { period?: IncomePeriod; from?: string; to?: string };
  setSearch: (patch: { period?: IncomePeriod | null; from?: string | null; to?: string | null }) => void; t: Tr;
}) {
  const period = search.period ?? "month";
  const [from, setFrom] = useState(search.from ?? "");
  const [to, setTo] = useState(search.to ?? "");
  const usable = isDateText(from) && isDateText(to) && from <= to;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {INCOME_PERIODS.map((p) => (
          <button key={p} type="button" aria-pressed={period === p} className={chip(period === p)}
            onClick={() => setSearch(p === "custom" ? { period: p } : { period: p, from: null, to: null })}>
            {t(`period_${p}`)}
          </button>
        ))}
      </div>
      {period === "custom" && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs text-muted-foreground">
            <span className="mb-1 block">{t("date_from")}</span>
            <input type="date" className={`${wide} w-40`} value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="text-xs text-muted-foreground">
            <span className="mb-1 block">{t("date_to")}</span>
            <input type="date" className={`${wide} w-40`} value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
          <button type="button" className={plainButton} disabled={!usable} onClick={() => setSearch({ period: "custom", from, to })}>{t("apply")}</button>
        </div>
      )}
    </div>
  );
}

/** Shown instead of figures when the totals are not prepared for the accounting time zone. */
export function NotReady({ data, t }: { data: { rights: AccountingRights }; t: Tr }) {
  const step = useServerFn(prepareIncomeTotalsFn);
  const refresh = useRefreshAccounting();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(IDLE);
  const may = hasAccounting(data.rights, "manage_settings");
  async function run() {
    setBusy(true);
    setStatus(IDLE);
    try {
      // Bounded steps: each call prepares a limited number of records.
      for (let i = 0; i < 400; i += 1) {
        const result = await step();
        if (!result.ok) { setStatus({ kind: "error", code: result.code }); break; }
        if (result.done) break;
      }
    } catch {
      setStatus({ kind: "error", code: "failed" });
    } finally {
      setBusy(false);
      await refresh();
    }
  }
  return (
    <div role="alert" className={`${card} space-y-2 border-amber-500/50`}>
      <p className="text-sm text-foreground">{t("not_ready")}</p>
      {may ? <button type="button" className={primaryButton} disabled={busy} onClick={() => void run()}>{busy ? t("preparing") : t("prepare")}</button>
        : <p className={hint}>{t("prepare_needs_right")}</p>}
      <StatusLine status={status} t={t} />
    </div>
  );
}

export function bucketLabel(bucket: string, byDay: boolean, lang: Lang): string {
  try {
    const date = new Date(`${bucket}T00:00:00Z`);
    return new Intl.DateTimeFormat(lang, byDay ? { dateStyle: "medium", timeZone: "UTC" } : { month: "long", year: "numeric", timeZone: "UTC" }).format(date);
  } catch { return bucket; }
}

function BreakdownTable({ data, by, setBy, t, lang }: { data: IncomeData; by: Breakdown; setBy: (by: Breakdown) => void; t: Tr; lang: Lang }) {
  const lines = useMemo(() => breakdownOf(data, by), [data, by]);
  const sourceName = useMemo(() => new Map(data.sources.map((s) => [s.id, s.name] as const)), [data.sources]);
  const categoryName = useMemo(() => new Map(data.categories.map((c) => [c.id, c.name] as const)), [data.categories]);
  const label = (key: string): string => {
    if (by === "type") return t(`nature_${key}`);
    if (by === "source") return key ? sourceName.get(key) ?? key : t("no_source");
    if (by === "category") return key ? categoryName.get(key) ?? key : t("no_category");
    const [bucket = "", nature = ""] = key.split("|");
    return `${bucketLabel(bucket, data.byDay, lang)} · ${isIncomeNature(nature) ? t(`nature_${nature}`) : nature}`;
  };
  return (
    <section className={`${card} space-y-3`}>
      <div className="flex flex-wrap items-center gap-1.5">
        <h2 className={`${heading} mr-2`}>{t("breakdown")}</h2>
        {BREAKDOWNS.map((b) => <button key={b} type="button" aria-pressed={by === b} className={chip(by === b)} onClick={() => setBy(b)}>{t(`by_${b}`)}</button>)}
      </div>
      {lines.length === 0 ? <p className={hint}>{t("no_records")}</p> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[26rem] text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th className="py-1 pr-3 font-normal">{t("col_what")}</th>
                <th className="py-1 pr-3 text-right font-normal">{t("col_amount")}</th>
                <th className="py-1 text-right font-normal">{t("records_n")}</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line) => (
                <tr key={`${line.key}|${line.currency}`} className="border-t border-border/40">
                  <td className="py-1.5 pr-3 text-foreground">{label(line.key)}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums text-foreground"><MoneyText m={line.money} currency={line.currency} t={t} /></td>
                  <td className="py-1.5 text-right tabular-nums text-muted-foreground">{line.money.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** Every income source with its real state: connected and waiting, not money, or not existing on the site. */
function Availability({ data, t }: { data: IncomeData; t: Tr }) {
  return (
    <section className={card}>
      <h2 className={heading}>{t("sources_title")}</h2>
      <ul className="mt-2 divide-y divide-border/40">
        {INCOME_AVAILABILITY.map((item) => {
          const connection = item.connection ? data.connections.find((c) => c.key === item.connection) : undefined;
          const state = item.kind === "connection" ? connectionState(connection, data.importsEnabled) : null;
          const badge = state === "recording" ? <Badge tone="good">{t("conn_recording")}</Badge>
            : state === "error" ? <Badge tone="bad">{t("conn_error")}</Badge>
              : state === "locked" ? <Badge tone="warn">{t("conn_locked")}</Badge>
                : item.kind === "credits_only" ? <Badge tone="muted">{t("conn_credits_only")}</Badge>
                  : <Badge tone="muted">{t("conn_none")}</Badge>;
          const note = state === "locked" ? t("conn_locked_note") : item.kind === "credits_only" ? t("conn_credits_only_note")
            : item.kind === "none" ? t("conn_none_note") : null;
          return (
            <li key={item.key} className="py-2">
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
                <span className="min-w-0 text-sm text-foreground">{t(`avail_${item.key}`)}</span>
                {badge}
              </div>
              {note && <p className={`${hint} mt-0.5`}>{note}</p>}
              {connection && connection.waiting > 0 && <p className={`${hint} mt-0.5`}>{connection.waiting} {t("conn_waiting")}</p>}
              {state === "error" && connection?.lastError && <p className="mt-0.5 break-words text-xs text-destructive">{connection.lastError}</p>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function ManualIncome({ data, t, lang }: { data: IncomeData; t: Tr; lang: Lang }) {
  const save = useServerFn(addIncomeFn);
  const refresh = useRefreshAccounting();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState<EntryValue>(() => emptyEntry(data.reportingCurrency, data.today));
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(IDLE);
  // One key per distinct entry: sending the same entry again gives the same record, never a second one.
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  const automatic = useMemo(() => new Set(data.connections.map((c) => c.sourceId).filter((id): id is string => Boolean(id))), [data.connections]);
  const sources = useMemo(() => data.sources.filter((s) => s.active && !automatic.has(s.id)), [data.sources, automatic]);
  const categories = useMemo(() => data.categories.filter((c) => c.active), [data.categories]);
  const entry = entryOf(value);
  async function submit() {
    if (!entry || !confirmed) return;
    const signature = JSON.stringify(entry);
    if (attempt.current?.signature !== signature) attempt.current = { signature, key: crypto.randomUUID() };
    setBusy(true);
    setStatus(IDLE);
    try {
      const result = await save({ data: { ...entry, clientKey: attempt.current.key } });
      if (result.ok) {
        attempt.current = null;
        setValue(emptyEntry(data.reportingCurrency, data.today));
        setConfirmed(false);
        setStatus({ kind: "saved" });
        await refresh();
      } else {
        setStatus({ kind: "error", code: result.code });
      }
    } catch {
      setStatus({ kind: "error", code: "failed" });
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className={`${card} space-y-3`}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
        <h2 className={heading}>{t("manual_title")}</h2>
        <button type="button" className={plainButton} aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? t("cancel") : t("manual_open")}</button>
      </div>
      <StatusLine status={status} t={t} />
      {open && (sources.length === 0 || categories.length === 0 ? <p className={hint}>{t("manual_need_setup")}</p> : (
        <>
          <EntryFields value={value} onChange={(next) => { setValue(next); setConfirmed(false); }} sources={sources} categories={categories} t={t} lang={lang} />
          <p className={hint}>{t("manual_note")}</p>
          <label className="flex items-start gap-2 text-sm text-foreground">
            <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={confirmed} disabled={!entry} onChange={(e) => setConfirmed(e.target.checked)} />
            <span className="min-w-0">{t("manual_confirm")}</span>
          </label>
          <button type="button" className={primaryButton} disabled={busy || !entry || !confirmed} onClick={() => void submit()}>{t("manual_save")}</button>
        </>
      ))}
    </section>
  );
}

export function IncomePage({ search, setSearch }: { search: IncomeSearch; setSearch: (patch: IncomePatch) => void }) {
  const { t, lang } = useAc();
  const load = useServerFn(loadIncomeFn);
  const period = search.period ?? "month";
  const from = search.from ?? null;
  const to = search.to ?? null;
  const askable = period !== "custom" || (from !== null && to !== null && from <= to);
  const q = useAccountingQuery(["income", period, from, to], () => load({ data: { period, from, to } }), askable);
  return (
    <Shell t={t} title={t("sec_income")} intro={t("income_intro")}>
      <PeriodBar key={`${period}|${from ?? ""}|${to ?? ""}`} search={search} setSearch={setSearch} t={t} />
      {!askable ? <p className={hint}>{t("choose_dates")}</p> : (
        <Loaded q={q} t={t}>
          {(data) => {
            const summaries = summarizeIncome(data);
            return (
              <>
                <p className={hint}>{data.from} — {data.to} · {t("period_zone")}: {data.timeZone}</p>
                {!data.ready && <NotReady data={data} t={t} />}
                {data.ready && (summaries.length === 0 ? <Note>{t("no_records")}</Note> : (
                  <>
                    <div className="grid gap-3 lg:grid-cols-2">{summaries.map((s) => <SummaryCard key={s.currency} s={s} t={t} />)}</div>
                    <p className={hint}>{t("currencies_apart")}</p>
                    <BreakdownTable data={data} by={search.by ?? "period"} setBy={(by) => setSearch({ by })} t={t} lang={lang} />
                  </>
                ))}
                <Availability data={data} t={t} />
                {hasAccounting(data.rights, "edit_records") && <ManualIncome data={data} t={t} lang={lang} />}
                {hasAccounting(data.rights, "view_income_details") && <IncomeRecords data={data} t={t} lang={lang} />}
              </>
            );
          }}
        </Loaded>
      )}
    </Shell>
  );
}
