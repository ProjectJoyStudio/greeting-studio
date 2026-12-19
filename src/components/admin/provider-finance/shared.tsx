// Shared pieces of the Provider Finance Management pages (orders 33 and 33.1). The generic admin
// building blocks are the ones the Greeting Calendar administration already uses; only the frame,
// the texts and the state badges are this section's own.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, Info } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import type { Lang } from "@/lib/i18n/types";
import { Badge, card, hint } from "@/components/admin/greeting-calendar/shared";
import { loadMyProviderFinanceRights, loadProviderFinanceFn, recordProviderFinanceEntryFn } from "@/lib/provider-finance/admin.functions";
import {
  NO_FINANCE_RIGHTS,
  type AccountState, type AdapterInfo, type FinanceAccount, type FinanceData, type FinanceEntry, type FinanceEntryResult, type FinanceReading, type FinanceRights,
} from "@/lib/provider-finance/model";
import { pf } from "./i18n";

export { Badge, F, Fields, Loaded, Tile, card, field, fmt, hint, link, tiles } from "@/components/admin/greeting-calendar/shared";

export type Tr = (key: string) => string;
export function usePf(): { t: Tr; lang: Lang } {
  const { lang } = useI18n();
  const t = useCallback((key: string) => pf(lang as Lang, key), [lang]);
  return { t, lang: lang as Lang };
}

const backClass = "inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground";
export function Shell({ t, title, intro, home, children }: { t: Tr; title: string; intro: string; home?: boolean; children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-6xl space-y-4">
      {!home && <Link to="/admin/provider-finance" className={backClass}><ArrowLeft className="h-3.5 w-3.5" /> {t("title")}</Link>}
      <div className="min-w-0">
        <h1 className="font-[Fraunces] text-2xl font-semibold text-foreground">{title}</h1>
        <p className={`${hint} mt-1 max-w-3xl`}>{intro}</p>
      </div>
      {children}
    </div>
  );
}

/** One request serves every page of the section: the list of accounts is short. */
export const FINANCE_QUERY_KEY = ["provider-finance-admin"] as const;
export function useFinance() {
  const load = useServerFn(loadProviderFinanceFn);
  return useQuery({ queryKey: FINANCE_QUERY_KEY, queryFn: () => load(), staleTime: 15_000 });
}

/** The caller's rights, for showing controls only. Every action is authorized again on the server. */
export function useFinanceRights(): FinanceRights | null {
  const load = useServerFn(loadMyProviderFinanceRights);
  const [rights, setRights] = useState<FinanceRights | null>(null);
  useEffect(() => {
    let active = true;
    void load().then((r) => { if (active) setRights(r); }).catch(() => { if (active) setRights(NO_FINANCE_RIGHTS); });
    return () => { active = false; };
  }, [load]);
  return rights;
}

export const heading = "text-sm font-semibold text-foreground";
export const primaryButton = "h-9 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-40";
export const plainButton = "rounded-md border border-border/60 bg-background px-3 py-1.5 text-xs text-foreground disabled:opacity-40";
export const td = "px-2 py-1.5 align-top text-sm text-foreground";
const th = "px-2 py-1.5 text-left text-[11px] font-medium text-muted-foreground";

/** A compact table that scrolls sideways on a narrow screen instead of squeezing its columns. */
export function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-border/60 bg-card/90">
      <table className="w-full min-w-[40rem] border-collapse">
        <thead><tr className="border-b border-border/60">{head.map((h) => <th key={h} scope="col" className={th}>{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-border/40">{children}</tbody>
      </table>
    </div>
  );
}

/** Says which later order connects what this page cannot do yet. */
export function StageNote({ children }: { children: ReactNode }) {
  return <p className={`${card} flex items-start gap-2 text-xs text-muted-foreground`}><Info className="mt-0.5 h-3.5 w-3.5 shrink-0" /> <span>{children}</span></p>;
}
export const Empty = ({ t }: { t: Tr }) => <p className={`${card} text-sm text-muted-foreground`}>{t("no_accounts")}</p>;

export function AccountName({ account }: { account: FinanceAccount }) {
  return (
    <span className="block min-w-0">
      <span className="block font-medium text-foreground">{account.providerName}</span>
      <span className={`${hint} block`}>{account.serviceName}</span>
    </span>
  );
}

/** An amount in its own currency. A missing amount is "no data", never a zero. */
export const money = (amount: number | null, currency: string | null, lang: Lang, t: Tr): string => {
  if (amount === null) return t("no_data");
  const value = new Intl.NumberFormat(lang, { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(amount);
  return currency ? `${value} ${currency}` : value;
};
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
/** A recorded reading as text: a balance, or the recorded subscription or quota details. */
export function readingText(reading: FinanceReading | null, lang: Lang, t: Tr): string {
  if (!reading) return t("no_data");
  if (reading.kind !== "subscription" && reading.kind !== "quota") return money(reading.amount, reading.currency, lang, t);
  const plan = typeof reading.details["plan"] === "string" ? reading.details["plan"] : null;
  const total = num(reading.details["quotaTotal"]);
  const used = num(reading.details["quotaUsed"]);
  const parts = [plan, used !== null && total !== null ? `${used} / ${total}${reading.unit ? ` ${reading.unit}` : ""}` : null].filter(Boolean);
  return parts.length ? parts.join(" · ") : reading.amount !== null ? money(reading.amount, reading.currency, lang, t) : t("no_data");
}

const stateTone = (state: AccountState) => (state === "unknown" ? "muted" : state === "outdated" ? "warn" : state === "reported" || state === "manual" ? "good" : "muted");
export const StateBadge = ({ state, t }: { state: AccountState; t: Tr }) => <Badge tone={stateTone(state)}>{t(`state_${state}`)}</Badge>;
export const MonitoringBadge = ({ on, t }: { on: boolean; t: Tr }) => <Badge tone={on ? "good" : "muted"}>{t(on ? "monitoring_on" : "monitoring_off")}</Badge>;

// ---- Forms (order 33.1) ----
export function Field({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <label className="block min-w-0 text-xs text-muted-foreground">
      <span className="mb-1 block">{label}</span>
      {children}
      {note && <span className="mt-1 block text-[11px]">{note}</span>}
    </label>
  );
}
export const wide = "h-9 w-full rounded-md border border-border/60 bg-background px-2 text-sm text-foreground";
export type Status = { kind: "idle" } | { kind: "saved" } | { kind: "error"; code: string };
export const StatusLine = ({ status, t }: { status: Status; t: Tr }) =>
  status.kind === "saved" ? <p role="status" className="text-xs text-primary">{t("saved")}</p>
    : status.kind === "error" ? <p role="alert" className="text-xs text-destructive">{t(`err_${status.code}`)}</p> : null;

/** The adapter of an account, by the rule the server uses: the chosen one, or the only compatible one. */
export function adapterOf(account: FinanceAccount, data: FinanceData): AdapterInfo | null {
  if (account.adapterKey) return data.adapters.find((a) => a.key === account.adapterKey && a.providerKeys.includes(account.providerKey)) ?? null;
  const fit = data.adapters.filter((a) => a.providerKeys.includes(account.providerKey));
  return fit.length === 1 ? (fit[0] ?? null) : null;
}
export const adapterReads = (adapter: AdapterInfo | null): boolean => Boolean(adapter && (adapter.balance || adapter.plan || adapter.expenses));
/** How the account's chosen data source is connected today. */
export function connectionText(account: FinanceAccount, data: FinanceData, t: Tr): string {
  if (account.dataSource === "manual") return t("conn_manual");
  if (account.dataSource === "calculated") return t("conn_calculated");
  const adapter = adapterOf(account, data);
  if (!adapter) return t("conn_api_none");
  return adapterReads(adapter) ? adapter.label : `${adapter.label}: ${t("conn_api_manual_only")}`;
}

/** Records one entry and refreshes every page of the section from the stored values. */
export function useRecord() {
  const record = useServerFn(recordProviderFinanceEntryFn);
  const client = useQueryClient();
  return async (entry: FinanceEntry): Promise<FinanceEntryResult> => {
    let result: FinanceEntryResult;
    try { result = await record({ data: entry }); } catch { result = { ok: false, code: "failed" }; }
    await client.invalidateQueries({ queryKey: FINANCE_QUERY_KEY });
    return result;
  };
}

/** The current moment for a date-and-time field, in the administrator's own time zone. Call it in the browser only. */
export function localNow(): string {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}
export const toIso = (local: string): string | null => {
  const ms = Date.parse(local);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
};
/** A typed amount, or null when the field is empty or not a number. An empty field is never 0. */
export const toNumber = (value: string): number | null => {
  const v = value.trim().replace(",", ".");
  if (v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
export const emptyToNull = (value: string): string | null => value.trim() || null;

/** Cancels a mistaken top-up or expense total. The entry stays in the history with the reason. */
export function CancelEntry({ kind, id, t }: { kind: "topup" | "summary"; id: string; t: Tr }) {
  const record = useRecord();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  if (!open) return <button type="button" className={plainButton} onClick={() => setOpen(true)}>{t("entry_cancel")}</button>;
  async function submit() {
    if (reason.trim().length < 3) { setStatus({ kind: "error", code: "invalid_reason" }); return; }
    setBusy(true);
    const result = await record({ type: "cancel", value: { kind, id, reason: reason.trim() } });
    setBusy(false);
    if (!result.ok) setStatus({ kind: "error", code: result.code });
  }
  return (
    <span className="block min-w-[14rem] space-y-1">
      <input className={wide} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder={t("entry_cancel_reason")} aria-label={t("entry_cancel_reason")} />
      <span className="flex flex-wrap items-center gap-2">
        <button type="button" className={plainButton} disabled={busy} onClick={() => void submit()}>{t("entry_cancel_confirm")}</button>
        <button type="button" className={plainButton} disabled={busy} onClick={() => setOpen(false)}>{t("cancel")}</button>
      </span>
      <StatusLine status={status} t={t} />
    </span>
  );
}

/** A choice of the registered accounts, for the entry forms. */
export function AccountSelect({ accounts, value, onChange, all, t }: { accounts: FinanceAccount[]; value: string; onChange: (id: string) => void; all?: boolean; t: Tr }) {
  return (
    <select className={wide} value={value} onChange={(e) => onChange(e.target.value)}>
      {all && <option value="">{t("all_accounts")}</option>}
      {accounts.map((a) => <option key={a.id} value={a.id}>{a.providerName} · {a.serviceName}</option>)}
    </select>
  );
}
