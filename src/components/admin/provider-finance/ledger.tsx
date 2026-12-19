// Provider Finance Management: Provider Balances, Expenses and Top-up History (order 33.1).
// Everything shown was recorded: by an administrator, by a product when an operation happened, or
// by a provider connection. A missing value is "no data" and never a zero. The forms only collect
// values; the server and the database check the administrator again and write the audit record.
// Recording a top-up or a balance starts no payment and changes no customer credit.
import { useState, type FormEvent, type ReactNode } from "react";
import { Link, getRouteApi } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import type { Lang } from "@/lib/i18n/types";
import {
  loadProviderFinanceExpensesFn, loadProviderFinanceLedgerFn, loadProviderFinanceTopUpsFn, refreshProviderFinanceAccountFn, setProviderFinanceSyncFn,
} from "@/lib/provider-finance/admin.functions";
import {
  EXPENSE_GROUPINGS, EXPENSE_PERIODS, READING_KINDS, accountStanding, calcDoubts, expenseKey, groupExpenses, readingOf, remainingPercent,
  type CalcInfo, type ExpenseGroup, type ExpenseGrouping, type ExpenseMoney, type ExpensePeriod, type ExpenseReport, type FinanceAccount, type FinanceData,
  type FinanceTopUp,
} from "@/lib/provider-finance/model";
import {
  AccountName, AccountSelect, Badge, CancelEntry, Empty, F, FINANCE_QUERY_KEY, Field, Fields, Loaded, Shell, StageNote, StateBadge, StatusLine, Table,
  Tile, adapterOf, adapterReads, card, connectionText, emptyToNull, fmt, heading, hint, link, localNow, money, plainButton, primaryButton, readingText,
  td, tiles, toIso, toNumber, useFinance, useFinanceRights, usePf, useRecord, wide, type Status, type Tr,
} from "./shared";

const chip = (on: boolean) =>
  `rounded-full border px-3 py-1 text-xs transition ${on ? "border-primary bg-primary/10 text-primary" : "border-border/60 bg-background text-muted-foreground hover:text-foreground"}`;
const withCount = (text: string, n: number) => text.replace("{n}", String(n));
const number = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const EmptyWithLink = ({ t }: { t: Tr }) => (
  <div className="space-y-2">
    <Empty t={t} />
    <Link to="/admin/provider-finance/providers" className={`${link} text-sm`}>{t("nav_providers")}</Link>
  </div>
);

// =====================================================================================
// Provider Balances
// =====================================================================================
function ConfirmForm({ account, t, onDone }: { account: FinanceAccount; t: Tr; onDone: () => void }) {
  const record = useRecord();
  const [value, setValue] = useState("");
  const [at, setAt] = useState(localNow);
  const [note, setNote] = useState("");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const amount = toNumber(value);
    const observedAt = toIso(at);
    if (amount === null || !observedAt || Date.parse(observedAt) > Date.now() + 300_000) { setStatus({ kind: "error", code: "invalid_balance" }); return; }
    setBusy(true);
    const result = await record({ type: "balance", value: { accountId: account.id, amount, observedAt, note: emptyToNull(note) } });
    setBusy(false);
    if (result.ok) onDone(); else setStatus({ kind: "error", code: result.code === "duplicate" ? "duplicate_balance" : result.code });
  }
  return (
    <form onSubmit={(e) => void submit(e)} className="mt-3 rounded-xl border border-border/60 p-3" aria-label={t("confirm_title")}>
      <h3 className={heading}>{t("confirm_title")}</h3>
      <p className={`${hint} mt-1`}>{t("confirm_text")}</p>
      <fieldset disabled={busy} className="mt-3 grid gap-3 sm:grid-cols-3">
        <Field label={`${t("confirm_amount")} (${account.currency})`} note={t("confirm_amount_note")}>
          <input className={wide} inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} required />
        </Field>
        <Field label={t("confirm_at")} note={t("confirm_at_note")}>
          <input className={wide} type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} required />
        </Field>
        <Field label={t("f_note")}><input className={wide} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></Field>
      </fieldset>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="submit" className={primaryButton} disabled={busy}>{t("confirm_save")}</button>
        <button type="button" className={plainButton} disabled={busy} onClick={onDone}>{t("cancel")}</button>
        <StatusLine status={status} t={t} />
      </div>
    </form>
  );
}

function AdjustForm({ account, t, onDone }: { account: FinanceAccount; t: Tr; onDone: () => void }) {
  const record = useRecord();
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  const [at, setAt] = useState(localNow);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const amount = toNumber(value);
    const effectiveAt = toIso(at);
    if (amount === null || amount === 0 || !effectiveAt || reason.trim().length < 3 || Date.parse(effectiveAt) > Date.now() + 300_000) {
      setStatus({ kind: "error", code: "invalid_adjustment" });
      return;
    }
    setBusy(true);
    const result = await record({ type: "adjustment", value: { accountId: account.id, amount, reason: reason.trim(), effectiveAt } });
    setBusy(false);
    if (result.ok) onDone(); else setStatus({ kind: "error", code: result.code === "duplicate" ? "duplicate_adjustment" : result.code });
  }
  return (
    <form onSubmit={(e) => void submit(e)} className="mt-3 rounded-xl border border-border/60 p-3" aria-label={t("adjust_title")}>
      <h3 className={heading}>{t("adjust_title")}</h3>
      <p className={`${hint} mt-1`}>{t("adjust_text")}</p>
      <fieldset disabled={busy} className="mt-3 grid gap-3 sm:grid-cols-3">
        <Field label={`${t("adjust_amount")} (${account.currency})`} note={t("adjust_amount_note")}>
          <input className={wide} inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} required />
        </Field>
        <Field label={t("adjust_at")} note={t("adjust_at_note")}>
          <input className={wide} type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} required />
        </Field>
        <Field label={t("adjust_reason")}><input className={wide} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} required /></Field>
      </fieldset>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="submit" className={primaryButton} disabled={busy}>{t("adjust_save")}</button>
        <button type="button" className={plainButton} disabled={busy} onClick={onDone}>{t("cancel")}</button>
        <StatusLine status={status} t={t} />
      </div>
    </form>
  );
}

/** Confirmed balances and corrections of one account: the history behind its calculated balance. */
function History({ account, t, lang }: { account: FinanceAccount; t: Tr; lang: Lang }) {
  const load = useServerFn(loadProviderFinanceLedgerFn);
  const q = useQuery({ queryKey: [...FINANCE_QUERY_KEY, "ledger", account.id], queryFn: () => load({ data: { accountId: account.id } }), staleTime: 15_000 });
  return (
    <div className="mt-3 space-y-3">
      <Loaded q={q} t={t}>
        {(ledger) => (
          <>
            <h3 className={heading}>{t("history_adjustments")}</h3>
            {ledger.adjustments.length === 0 ? <p className={hint}>{t("history_none")}</p> : (
              <Table head={[t("adjust_at"), t("adjust_amount"), t("adjust_reason"), t("col_recorded")]}>
                {ledger.adjustments.map((row) => (
                  <tr key={row.id}>
                    <td className={td}>{fmt(row.effectiveAt, lang)}</td>
                    <td className={`${td} tabular-nums`}>{row.amount > 0 ? "+" : ""}{money(row.amount, row.currency, lang, t)}</td>
                    <td className={td}>{row.reason}</td>
                    <td className={td}>{fmt(row.createdAt, lang)}</td>
                  </tr>
                ))}
              </Table>
            )}
            <h3 className={heading}>{t("history_confirmations")}</h3>
            {ledger.confirmations.length === 0 ? <p className={hint}>{t("history_none")}</p> : (
              <Table head={[t("confirm_at"), t("confirm_amount"), t("f_note")]}>
                {ledger.confirmations.map((row) => (
                  <tr key={row.observedAt}>
                    <td className={td}>{fmt(row.observedAt, lang)}</td>
                    <td className={`${td} tabular-nums`}>{money(row.amount, row.currency, lang, t)}</td>
                    <td className={td}>{row.note ?? ""}</td>
                  </tr>
                ))}
              </Table>
            )}
          </>
        )}
      </Loaded>
    </div>
  );
}

/** How the calculated balance was reached, part by part, and why it may not be exact. */
function Calculation({ account, calc, t, lang }: { account: FinanceAccount; calc: CalcInfo; t: Tr; lang: Lang }) {
  const doubts = calcDoubts(calc);
  const line = (sign: string, label: string, amount: number, n?: number) => (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 py-1 text-sm">
      <span className="min-w-0 text-muted-foreground">{label}{n !== undefined ? ` (${n})` : ""}</span>
      <span className="tabular-nums text-foreground">{sign} {money(Math.abs(amount), account.currency, lang, t)}</span>
    </div>
  );
  const doubtText = (doubt: (typeof doubts)[number]) =>
    doubt === "unknown" ? withCount(t("doubt_unknown"), calc.unknownCount)
      : doubt === "estimated" ? withCount(t("doubt_estimated"), calc.estimatedCount)
        : doubt === "other_currency" ? withCount(t("doubt_other_currency"), calc.otherCount + calc.topupsOther + calc.summariesOther)
          : t("doubt_not_linked");
  return (
    <div className="mt-3 rounded-xl border border-border/60 p-3">
      <h3 className={heading}>{t("calc_title")}</h3>
      <div className="mt-1 divide-y divide-border/40">
        {line(calc.baseAmount < 0 ? "−" : "", `${t(`kind_${calc.baseKind}`)}, ${fmt(calc.baseAt, lang) ?? ""}`, calc.baseAmount)}
        {line("+", t("calc_topups"), calc.topups, calc.topupsCount)}
        {line(calc.adjustments < 0 ? "−" : "+", t("calc_adjustments"), calc.adjustments, calc.adjustmentsCount)}
        {line("−", t("calc_summaries"), calc.summaries, calc.summariesCount)}
        {line("−", t("calc_operations"), calc.operations, calc.operationsCount)}
        <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 py-1 text-sm font-semibold">
          <span className="min-w-0 text-foreground">{t("kind_calculated")}</span>
          <span className="tabular-nums text-foreground">{money(calc.amount, account.currency, lang, t)}</span>
        </div>
      </div>
      <p className={`${hint} mt-2`}>{t("calc_rule")}</p>
      {doubts.length > 0 && (
        <ul role="note" className="mt-2 list-disc space-y-1 pl-5 text-xs text-amber-700">
          {doubts.map((doubt) => <li key={doubt}>{doubtText(doubt)}</li>)}
        </ul>
      )}
    </div>
  );
}

/** The provider connection of an account: its state, its recorded errors and the manual refresh. */
function Connection({ account, data, canManage, t, lang }: { account: FinanceAccount; data: FinanceData; canManage: boolean; t: Tr; lang: Lang }) {
  const refresh = useServerFn(refreshProviderFinanceAccountFn);
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const sync = account.sync;
  const switchSync = useServerFn(setProviderFinanceSyncFn);
  const possible = data.syncEnabled && account.syncEnabled && account.dataSource === "api" && account.monitoring && adapterReads(adapterOf(account, data));
  /** Switches the provider updates of this account on or off; the server checks the right and writes the audit record. */
  async function toggle() {
    setBusy(true);
    let code: string | null;
    try {
      const result = await switchSync({ data: { id: account.id, enabled: !account.syncEnabled, expectedVersion: account.version } });
      code = result.ok ? null : result.code;
    } catch { code = "failed"; }
    await client.invalidateQueries({ queryKey: FINANCE_QUERY_KEY });
    setStatus(code === null ? { kind: "saved" } : { kind: "error", code });
    setBusy(false);
  }
  async function run() {
    setBusy(true);
    let code: string | null;
    try {
      const result = await refresh({ data: { accountId: account.id } });
      code = result.ok ? null : result.code;
    } catch { code = "failed"; }
    await client.invalidateQueries({ queryKey: FINANCE_QUERY_KEY });
    setStatus(code === null ? { kind: "saved" } : { kind: "error", code: `sync_${code}` });
    setBusy(false);
  }
  return (
    <div className="mt-3 rounded-xl border border-border/60 p-3">
      <h3 className={heading}>{t("sync_title")}</h3>
      <Fields>
        <F label={t("col_source")}>{t(`source_${account.dataSource}`)}<span className={`${hint} block`}>{connectionText(account, data, t)}</span></F>
        {account.dataSource === "api" && <F label={t("sync_account")}>{t(account.syncEnabled ? "sync_account_on" : "sync_account_off")}</F>}
        <F label={t("sync_state")}>{t(`sync_status_${sync?.status ?? "never"}`)}</F>
        <F label={t("col_updated")}>{fmt(sync?.lastSuccessAt, lang) ?? t("never")}</F>
        <F label={t("sync_last_error")}>
          {sync?.lastErrorAt ? <>{t(`sync_error_${sync.lastErrorCode ?? "provider_error"}`)}<span className={`${hint} block`}>{fmt(sync.lastErrorAt, lang)} · {withCount(t("sync_errors_total"), sync.errorsTotal)}</span></> : t("sync_no_errors")}
        </F>
        {sync?.nextRetryAt && <F label={t("sync_next_retry")}>{fmt(sync.nextRetryAt, lang)}</F>}
      </Fields>
      {account.usage && (
        <p className="mt-2 text-sm text-foreground">
          {t("usage_records")}: {withCount(t("usage_files"), account.usage.files)}
          {account.usage.bytes !== null ? `, ${new Intl.NumberFormat(lang, { maximumFractionDigits: 2 }).format(account.usage.bytes / 1_000_000_000)} GB` : ""}
          <span className={`${hint} block`}>{t("usage_note")}</span>
        </p>
      )}
      <p className={`${hint} mt-2`}>{t(data.syncEnabled ? "sync_on_note" : "sync_off_note")}</p>
      {canManage && account.dataSource === "api" && (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <button type="button" className={plainButton} disabled={!possible || busy} onClick={() => void run()}>{t("sync_refresh")}</button>
          <button type="button" className={plainButton} disabled={busy} onClick={() => void toggle()}>{t(account.syncEnabled ? "sync_switch_off" : "sync_switch_on")}</button>
          <StatusLine status={status} t={t} />
        </div>
      )}
    </div>
  );
}

function BalanceCard({ account, data, canManage, t, lang }: { account: FinanceAccount; data: FinanceData; canManage: boolean; t: Tr; lang: Lang }) {
  const [open, setOpen] = useState<null | "confirm" | "adjust" | "history">(null);
  const standing = accountStanding(account, data.now);
  const balance = standing.reading && standing.reading.kind !== "subscription" && standing.reading.kind !== "quota" ? standing.reading.amount : null;
  const share = remainingPercent(account.referenceAmount, balance);
  const uncertain = standing.state === "calculated" && account.calculated !== null && calcDoubts(account.calculated).length > 0;
  const reported = readingOf(account, "reported");
  const held = number(reported?.details["held"]);
  const total = number(reported?.details["total"]);
  return (
    <section className={card} aria-label={`${account.providerName} ${account.serviceName}`}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
        <AccountName account={account} />
        <span className="flex flex-wrap justify-end gap-1">
          <StateBadge state={standing.state} t={t} />
          {uncertain && <Badge tone="warn">{t("uncertain")}</Badge>}
        </span>
      </div>
      <Fields>
        {READING_KINDS.map((kind) => {
          const reading = readingOf(account, kind);
          return (
            <F key={kind} label={t(`kind_${kind}`)}>
              <span className="tabular-nums">{readingText(reading, lang, t)}</span>
              {reading && kind !== "calculated" && <span className={`${hint} block`}>{fmt(reading.observedAt, lang)}</span>}
              {kind === "calculated" && !reading && <span className={`${hint} block`}>{t("calc_none")}</span>}
              {kind === "reported" && reading && (held !== null || total !== null) && (
                <span className={`${hint} block`}>
                  {held !== null ? `${t("reported_held")}: ${money(held, reading.currency, lang, t)}` : ""}{held !== null && total !== null ? " · " : ""}
                  {total !== null ? `${t("reported_total")}: ${money(total, reading.currency, lang, t)}` : ""}
                </span>
              )}
            </F>
          );
        })}
        <F label={t("reference_amount")}>{account.referenceAmount === null ? t("not_set") : money(account.referenceAmount, account.currency, lang, t)}</F>
        <F label={t("reference_share")}>{share === null ? t("no_data") : `${share} %`}</F>
      </Fields>
      {account.calculated && <Calculation account={account} calc={account.calculated} t={t} lang={lang} />}
      <Connection account={account} data={data} canManage={canManage} t={t} lang={lang} />
      <div className="mt-3 flex flex-wrap gap-2">
        {canManage && <button type="button" className={plainButton} onClick={() => setOpen(open === "confirm" ? null : "confirm")}>{t("confirm_title")}</button>}
        {canManage && <button type="button" className={plainButton} onClick={() => setOpen(open === "adjust" ? null : "adjust")}>{t("adjust_title")}</button>}
        <button type="button" className={plainButton} onClick={() => setOpen(open === "history" ? null : "history")}>{t("history_title")}</button>
        <Link to="/admin/provider-finance/top-ups" search={{ account: account.id }} className={`${plainButton} inline-flex items-center`}>{t("nav_topups")}</Link>
      </div>
      {open === "confirm" && canManage && <ConfirmForm account={account} t={t} onDone={() => setOpen(null)} />}
      {open === "adjust" && canManage && <AdjustForm account={account} t={t} onDone={() => setOpen(null)} />}
      {open === "history" && <History account={account} t={t} lang={lang} />}
    </section>
  );
}

export function FinanceBalancesPage() {
  const { t, lang } = usePf();
  const q = useFinance();
  const rights = useFinanceRights();
  return (
    <Shell t={t} title={t("nav_balances")} intro={t("balances_intro")}>
      <StageNote>{t("balances_note")}</StageNote>
      {rights && rights.view && !rights.manage && <p className={hint}>{t("read_only")}</p>}
      <Loaded q={q} t={t}>
        {(data) => (data.accounts.length === 0 ? <EmptyWithLink t={t} /> : (
          <div className="space-y-3">
            {data.accounts.map((account) => <BalanceCard key={account.id} account={account} data={data} canManage={Boolean(rights?.manage)} t={t} lang={lang} />)}
            <p className={hint}>{t("currency_note")}</p>
          </div>
        ))}
      </Loaded>
    </Shell>
  );
}

// =====================================================================================
// Expenses
// =====================================================================================
const expensesRoute = getRouteApi("/admin/provider-finance/expenses");
const isPeriod = (v: unknown): v is ExpensePeriod => (EXPENSE_PERIODS as readonly unknown[]).includes(v);
const isGrouping = (v: unknown): v is ExpenseGrouping => (EXPENSE_GROUPINGS as readonly unknown[]).includes(v);

/** One line per currency: amounts of different currencies are never added together. */
function MoneyCell({ list, pick, t, lang }: { list: ExpenseMoney[]; pick: "reported" | "estimated"; t: Tr; lang: Lang }) {
  const lines = list.filter((m) => m[pick] !== null);
  if (lines.length === 0) return <span className="text-muted-foreground">—</span>;
  return <>{lines.map((m) => <span key={m.currency ?? ""} className="block tabular-nums">{money(m[pick], m.currency, lang, t)}{m.currency === null ? ` (${t("exp_no_currency")})` : ""}</span>)}</>;
}
const translated = (t: Tr, key: string, fallback: string) => {
  const label = t(key);
  return label === key ? fallback : label;
};

function SummaryForm({ accounts, t, onDone }: { accounts: FinanceAccount[]; t: Tr; onDone: () => void }) {
  const record = useRecord();
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const account = accounts.find((a) => a.id === accountId) ?? null;
  const [from, setFrom] = useState("");
  const [until, setUntil] = useState("");
  const [value, setValue] = useState("");
  const [currency, setCurrency] = useState("");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const amount = toNumber(value);
    const code = (currency.trim() || account?.currency || "").toUpperCase();
    // Whole days in UTC: the first day from its start, the last day to its end.
    const start = /^\d{4}-\d{2}-\d{2}$/.test(from) ? `${from}T00:00:00.000Z` : null;
    const end = /^\d{4}-\d{2}-\d{2}$/.test(until) ? new Date(Date.parse(`${until}T00:00:00.000Z`) + 86_400_000).toISOString() : null;
    if (!account || amount === null || amount < 0 || !/^[A-Z]{3}$/.test(code) || !start || !end || Date.parse(end) <= Date.parse(start)) {
      setStatus({ kind: "error", code: "invalid_summary" });
      return;
    }
    setBusy(true);
    const result = await record({ type: "summary", value: { accountId: account.id, from: start, to: end, amount, currency: code, reference: emptyToNull(reference), note: emptyToNull(note) } });
    setBusy(false);
    if (result.ok) onDone(); else setStatus({ kind: "error", code: result.code === "duplicate" ? "duplicate_summary" : result.code });
  }
  return (
    <form onSubmit={(e) => void submit(e)} className={card} aria-label={t("sum_add")}>
      <h3 className={heading}>{t("sum_add")}</h3>
      <p className={`${hint} mt-1`}>{t("sum_add_text")}</p>
      <fieldset disabled={busy} className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label={t("col_account")}><AccountSelect accounts={accounts} value={accountId} onChange={setAccountId} t={t} /></Field>
        <Field label={t("sum_from")}><input className={wide} type="date" value={from} onChange={(e) => setFrom(e.target.value)} required /></Field>
        <Field label={t("sum_until")} note={t("sum_until_note")}><input className={wide} type="date" value={until} onChange={(e) => setUntil(e.target.value)} required /></Field>
        <Field label={t("col_amount")}><input className={wide} inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} required /></Field>
        <Field label={t("col_currency")} note={t("f_currency_note")}>
          <input className={wide} value={currency} onChange={(e) => setCurrency(e.target.value)} maxLength={3} placeholder={account?.currency ?? ""} />
        </Field>
        <Field label={t("sum_reference")}><input className={wide} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={200} /></Field>
        <Field label={t("f_note")}><input className={wide} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></Field>
      </fieldset>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="submit" className={primaryButton} disabled={busy}>{t("save")}</button>
        <button type="button" className={plainButton} disabled={busy} onClick={onDone}>{t("cancel")}</button>
        <StatusLine status={status} t={t} />
      </div>
    </form>
  );
}

function ExpenseBody({ report, data, by, canManage, t, lang }: { report: ExpenseReport; data: FinanceData; by: ExpenseGrouping; canManage: boolean; t: Tr; lang: Lang }) {
  const [adding, setAdding] = useState(false);
  const groups = groupExpenses(report.rows, by);
  const all = groupExpenses(report.rows.map((r) => ({ ...r, product: "" })), "product")[0] ?? null;
  // Groups holding operations of a provider that has no account to charge them to.
  const unlinked = new Set(report.rows.filter((r) => r.accountId === null).map((r) => expenseKey(r, by)));
  const providerName = (key: string) => (key === "" ? t("exp_no_provider") : data.accounts.find((a) => a.providerKey === key)?.providerName ?? key);
  const label = (group: ExpenseGroup): ReactNode => {
    if (by === "product") return group.key === "" ? t("exp_no_product") : translated(t, `product_${group.key}`, group.key);
    if (by === "provider") return providerName(group.key);
    const row = report.rows.find((r) => expenseKey(r, by) === group.key);
    return <>{providerName(row?.providerKey ?? "")}<span className={`${hint} block break-all`}>{row?.service || t("exp_no_service")}</span></>;
  };
  const accountName = (id: string) => {
    const account = data.accounts.find((a) => a.id === id);
    return account ? <AccountName account={account} /> : id;
  };
  return (
    <div className="space-y-3">
      <div className={tiles}>
        <Tile label={t("exp_operations")} value={all?.operations ?? 0} />
        <Tile label={t("exp_reported")} value={<span className="text-base"><MoneyCell list={all?.money ?? []} pick="reported" t={t} lang={lang} /></span>} note={t("exp_reported_note")} />
        <Tile label={t("exp_estimated")} value={<span className="text-base"><MoneyCell list={all?.money ?? []} pick="estimated" t={t} lang={lang} /></span>} note={t("exp_estimated_note")} />
        <Tile label={t("exp_unknown")} value={all?.unknown ?? 0} tone={all?.unknown ? "warn" : undefined} note={t("exp_unknown_note")} />
      </div>
      {groups.length === 0 ? <p className={`${card} text-sm text-muted-foreground`}>{t("exp_none")}</p> : (
        <Table head={[t(`exp_by_${by}`), t("exp_operations"), t("exp_reported"), t("exp_estimated"), t("exp_unknown"), t("exp_covered"), t("exp_usage")]}>
          {groups.map((group) => (
            <tr key={group.key}>
              <td className={td}>{label(group)}{by !== "product" && unlinked.has(group.key) && <span className="mt-1 block"><Badge tone="muted">{t("exp_unlinked")}</Badge></span>}</td>
              <td className={`${td} tabular-nums`}>{group.operations}</td>
              <td className={td}><MoneyCell list={group.money} pick="reported" t={t} lang={lang} /></td>
              <td className={td}><MoneyCell list={group.money} pick="estimated" t={t} lang={lang} /></td>
              <td className={`${td} tabular-nums`}>{group.unknown}</td>
              <td className={`${td} tabular-nums`}>{group.covered}</td>
              <td className={td}>
                {group.quantities.length === 0 ? <span className="text-muted-foreground">—</span>
                  : group.quantities.map((q) => <span key={q.unit} className="block tabular-nums">{new Intl.NumberFormat(lang, { maximumFractionDigits: 1 }).format(q.quantity)} {translated(t, `unit_${q.unit}`, q.unit)}</span>)}
              </td>
            </tr>
          ))}
        </Table>
      )}
      <p className={hint}>{t("exp_rule")}</p>
      <p className={hint}>{t("currency_note")}</p>

      <h2 className={`${heading} pt-2`}>{t("sum_title")}</h2>
      <p className={hint}>{t("sum_text")}</p>
      {canManage && !adding && <button type="button" className={primaryButton} onClick={() => setAdding(true)}>{t("sum_add")}</button>}
      {canManage && adding && <SummaryForm accounts={data.accounts} t={t} onDone={() => setAdding(false)} />}
      {report.summaries.length === 0 ? <p className={`${card} text-sm text-muted-foreground`}>{t("sum_none")}</p> : (
        <Table head={[t("col_account"), t("sum_period"), t("col_amount"), t("sum_source"), t("sum_reference"), ""]}>
          {report.summaries.map((s) => (
            <tr key={s.id}>
              <td className={td}>{accountName(s.accountId)}</td>
              <td className={td}>{fmt(s.from, lang)} – {fmt(s.to, lang)}</td>
              <td className={`${td} tabular-nums`}>{money(s.amount, s.currency, lang, t)}</td>
              <td className={td}>{t(`sum_source_${s.source}`)}</td>
              <td className={td}>{s.reference ?? ""}{s.note && <span className={`${hint} block`}>{s.note}</span>}</td>
              <td className={td}>{canManage && <CancelEntry kind="summary" id={s.id} t={t} />}</td>
            </tr>
          ))}
        </Table>
      )}
    </div>
  );
}

export function FinanceExpensesPage() {
  const { t, lang } = usePf();
  const rights = useFinanceRights();
  const search = expensesRoute.useSearch();
  const navigate = expensesRoute.useNavigate();
  const period: ExpensePeriod = isPeriod(search.period) ? search.period : "30d";
  const by: ExpenseGrouping = isGrouping(search.by) ? search.by : "provider";
  const accounts = useFinance();
  const load = useServerFn(loadProviderFinanceExpensesFn);
  const q = useQuery({ queryKey: [...FINANCE_QUERY_KEY, "expenses", period], queryFn: () => load({ data: { period } }), staleTime: 15_000 });
  return (
    <Shell t={t} title={t("nav_expenses")} intro={t("expenses_intro")}>
      <StageNote>{t("expenses_note")}</StageNote>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t("exp_period")}>
        <span className={hint}>{t("exp_period")}:</span>
        {EXPENSE_PERIODS.map((p) => (
          <button key={p} type="button" aria-pressed={p === period} className={chip(p === period)} onClick={() => void navigate({ to: ".", search: (prev) => ({ ...prev, period: p }) })}>{t(`period_${p}`)}</button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t("exp_group")}>
        <span className={hint}>{t("exp_group")}:</span>
        {EXPENSE_GROUPINGS.map((g) => (
          <button key={g} type="button" aria-pressed={g === by} className={chip(g === by)} onClick={() => void navigate({ to: ".", search: (prev) => ({ ...prev, by: g }) })}>{t(`exp_by_${g}`)}</button>
        ))}
      </div>
      <Loaded q={accounts} t={t}>
        {(data) => <Loaded q={q} t={t}>{(report) => <ExpenseBody report={report} data={data} by={by} canManage={Boolean(rights?.manage)} t={t} lang={lang} />}</Loaded>}
      </Loaded>
    </Shell>
  );
}

// =====================================================================================
// Top-up History
// =====================================================================================
const topUpsRoute = getRouteApi("/admin/provider-finance/top-ups");

function TopUpForm({ accounts, initial, t, onDone }: { accounts: FinanceAccount[]; initial: string; t: Tr; onDone: () => void }) {
  const record = useRecord();
  const [accountId, setAccountId] = useState(accounts.some((a) => a.id === initial) ? initial : accounts[0]?.id ?? "");
  const account = accounts.find((a) => a.id === accountId) ?? null;
  const [value, setValue] = useState("");
  const [currency, setCurrency] = useState("");
  const [at, setAt] = useState(localNow);
  const [reference, setReference] = useState("");
  const [receipt, setReceipt] = useState("");
  const [note, setNote] = useState("");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const amount = toNumber(value);
    const occurredAt = toIso(at);
    const code = (currency.trim() || account?.currency || "").toUpperCase();
    if (!account || amount === null || amount <= 0 || !/^[A-Z]{3}$/.test(code) || !occurredAt || Date.parse(occurredAt) > Date.now() + 300_000 || reference.trim() === "") {
      setStatus({ kind: "error", code: "invalid_topup" });
      return;
    }
    setBusy(true);
    const result = await record({
      type: "topup",
      value: { accountId: account.id, amount, currency: code, occurredAt, transactionRef: reference.trim(), receiptRef: emptyToNull(receipt), note: emptyToNull(note) },
    });
    setBusy(false);
    if (result.ok) onDone(); else setStatus({ kind: "error", code: result.code === "duplicate" ? "duplicate_topup" : result.code });
  }
  return (
    <form onSubmit={(e) => void submit(e)} className={card} aria-label={t("topup_add")}>
      <h2 className={heading}>{t("topup_add")}</h2>
      <p className={`${hint} mt-1`}>{t("topup_add_text")}</p>
      <fieldset disabled={busy} className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label={t("col_account")}><AccountSelect accounts={accounts} value={accountId} onChange={setAccountId} t={t} /></Field>
        <Field label={t("col_amount")}><input className={wide} inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} required /></Field>
        <Field label={t("col_currency")} note={t("topup_currency_note")}>
          <input className={wide} value={currency} onChange={(e) => setCurrency(e.target.value)} maxLength={3} placeholder={account?.currency ?? ""} />
        </Field>
        <Field label={t("topup_at")}><input className={wide} type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} required /></Field>
        <Field label={t("topup_reference")} note={t("topup_reference_note")}>
          <input className={wide} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} required autoComplete="off" />
        </Field>
        <Field label={t("topup_receipt")} note={t("optional")}><input className={wide} value={receipt} onChange={(e) => setReceipt(e.target.value)} maxLength={200} autoComplete="off" /></Field>
        <Field label={t("f_note")} note={t("optional")}><input className={wide} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></Field>
      </fieldset>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="submit" className={primaryButton} disabled={busy}>{t("topup_save")}</button>
        <button type="button" className={plainButton} disabled={busy} onClick={onDone}>{t("cancel")}</button>
        <StatusLine status={status} t={t} />
      </div>
    </form>
  );
}

function TopUpList({ data, accountId, canManage, t, lang }: { data: FinanceData; accountId: string | null; canManage: boolean; t: Tr; lang: Lang }) {
  const load = useServerFn(loadProviderFinanceTopUpsFn);
  const q = useQuery({ queryKey: [...FINANCE_QUERY_KEY, "topups", accountId], queryFn: () => load({ data: { accountId, before: null } }), staleTime: 15_000 });
  // Older pages, shown after the first one. They are dropped whenever the first page is read again.
  const [older, setOlder] = useState<{ stamp: number; rows: FinanceTopUp[]; more: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const extra = older && older.stamp === q.dataUpdatedAt ? older : null;
  return (
    <Loaded q={q} t={t}>
      {(first) => {
        const rows = [...first.rows, ...(extra?.rows ?? [])];
        const more = extra ? extra.more : first.more;
        async function loadOlder() {
          const last = rows[rows.length - 1];
          if (!last) return;
          setBusy(true);
          try {
            const next = await load({ data: { accountId, before: last.occurredAt } });
            if (next.ok) { setOlder({ stamp: q.dataUpdatedAt, rows: [...(extra?.rows ?? []), ...next.data.rows], more: next.data.more }); setFailed(false); } else setFailed(true);
          } catch { setFailed(true); }
          setBusy(false);
        }
        if (rows.length === 0) return <p className={`${card} text-sm text-muted-foreground`}>{t("topups_empty")}</p>;
        return (
          <div className="space-y-2">
            <Table head={[t("topup_at"), t("col_account"), t("col_amount"), t("topup_reference"), t("topup_receipt"), t("col_state"), ""]}>
              {rows.map((row) => {
                const account = data.accounts.find((a) => a.id === row.accountId);
                return (
                  <tr key={row.id} className={row.cancelledAt ? "opacity-60" : undefined}>
                    <td className={td}>{fmt(row.occurredAt, lang)}<span className={`${hint} block`}>{t("col_recorded")}: {fmt(row.createdAt, lang)}</span></td>
                    <td className={td}>{account ? <AccountName account={account} /> : row.accountId}</td>
                    <td className={`${td} tabular-nums`}>{money(row.amount, row.currency, lang, t)}{account && account.currency !== row.currency && <span className={`${hint} block`}>{t("topup_other_currency")}</span>}</td>
                    <td className={`${td} break-all`}>{row.transactionRef}</td>
                    <td className={`${td} break-all`}>{row.receiptRef ?? ""}{row.note && <span className={`${hint} block`}>{row.note}</span>}</td>
                    <td className={td}>
                      {row.cancelledAt
                        ? <><Badge tone="muted">{t("topup_cancelled")}</Badge><span className={`${hint} block`}>{fmt(row.cancelledAt, lang)} · {row.cancelReason}</span></>
                        : <Badge tone="good">{t("topup_recorded")}</Badge>}
                    </td>
                    <td className={td}>{canManage && !row.cancelledAt && <CancelEntry kind="topup" id={row.id} t={t} />}</td>
                  </tr>
                );
              })}
            </Table>
            {more && <button type="button" className={plainButton} disabled={busy} onClick={() => void loadOlder()}>{t("show_older")}</button>}
            {failed && <p role="alert" className="text-xs text-destructive">{t("unavailable")}</p>}
          </div>
        );
      }}
    </Loaded>
  );
}

export function FinanceTopUpsPage() {
  const { t, lang } = usePf();
  const rights = useFinanceRights();
  const accounts = useFinance();
  const search = topUpsRoute.useSearch();
  const navigate = topUpsRoute.useNavigate();
  const [adding, setAdding] = useState(false);
  const canManage = Boolean(rights?.manage);
  return (
    <Shell t={t} title={t("nav_topups")} intro={t("topups_intro")}>
      <StageNote>{t("topups_note")}</StageNote>
      {rights && rights.view && !rights.manage && <p className={hint}>{t("read_only")}</p>}
      <Loaded q={accounts} t={t}>
        {(data) => {
          if (data.accounts.length === 0) return <EmptyWithLink t={t} />;
          const filter = data.accounts.some((a) => a.id === search.account) ? search.account ?? "" : "";
          return (
            <div className="space-y-3">
              {canManage && !adding && <button type="button" className={primaryButton} onClick={() => setAdding(true)}>{t("topup_add")}</button>}
              {canManage && adding && <TopUpForm accounts={data.accounts} initial={filter} t={t} onDone={() => setAdding(false)} />}
              <div className="max-w-sm">
                <Field label={t("topup_filter")}>
                  <AccountSelect accounts={data.accounts} value={filter} all t={t}
                    onChange={(id) => void navigate({ to: ".", search: id ? { account: id } : {} })} />
                </Field>
              </div>
              <TopUpList data={data} accountId={filter || null} canManage={canManage} t={t} lang={lang} />
              <p className={hint}>{t("currency_note")}</p>
            </div>
          );
        }}
      </Loaded>
    </Shell>
  );
}
