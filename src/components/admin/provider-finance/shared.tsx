// Shared pieces of the Provider Finance Management pages (order 33, stage 1). The generic admin
// building blocks are the ones the Greeting Calendar administration already uses; only the frame,
// the texts and the state badges are this section's own.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, Info } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import type { Lang } from "@/lib/i18n/types";
import { Badge, card, hint } from "@/components/admin/greeting-calendar/shared";
import { loadMyProviderFinanceRights, loadProviderFinanceFn } from "@/lib/provider-finance/admin.functions";
import { NO_FINANCE_RIGHTS, type AccountState, type FinanceAccount, type FinanceReading, type FinanceRights } from "@/lib/provider-finance/model";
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
