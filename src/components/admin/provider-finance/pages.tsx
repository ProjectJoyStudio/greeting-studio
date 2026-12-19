// Provider Finance Management: landing page, Financial Overview and Financial Warnings. Every
// value comes from recorded data; where nothing is recorded the page says so. Balances, expenses
// and top-ups are in ledger.tsx (order 33.1); the warnings are the recorded ones of order 33.2.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { BellRing, Building2, History, LayoutDashboard, Receipt, Settings, Wallet } from "lucide-react";
import type { Lang } from "@/lib/i18n/types";
import { loadProviderFinanceGrantsFn, loadProviderFinanceWarningsFn, setProviderFinanceGrantFn } from "@/lib/provider-finance/admin.functions";
import {
  accountStanding, type FinanceData, type FinanceGrantRow, type FinancePermission, type FinanceWarning, type WarningLevel,
} from "@/lib/provider-finance/model";
import {
  AccountName, Badge, Empty, FINANCE_QUERY_KEY, Loaded, MonitoringBadge, Shell, StageNote, StateBadge, Table, Tile, card, connectionText, fmt, heading, hint, link,
  money, readingText, td, tiles, useFinance, useFinanceRights, usePf, type Tr,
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

export function ProviderFinanceHome() {
  const { t } = usePf();
  const rights = useFinanceRights();
  const icon = "h-5 w-5";
  return (
    <Shell t={t} title={t("title")} intro={t("intro")} home>
      {rights === null && <p className={hint}>{t("loading")}</p>}
      {rights && !rights.view && <p role="alert" className={`${card} text-sm text-destructive`}>{t("forbidden")}</p>}
      {rights?.view && (
        <>
          <StageNote>{t("stage_note")}</StageNote>
          <nav aria-label={t("title")} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Link to="/admin/provider-finance/overview"><NavCard icon={<LayoutDashboard className={icon} />} title={t("nav_overview")} text={t("nav_overview_text")} /></Link>
            <Link to="/admin/provider-finance/balances"><NavCard icon={<Wallet className={icon} />} title={t("nav_balances")} text={t("nav_balances_text")} /></Link>
            <Link to="/admin/provider-finance/expenses"><NavCard icon={<Receipt className={icon} />} title={t("nav_expenses")} text={t("nav_expenses_text")} /></Link>
            <Link to="/admin/provider-finance/top-ups"><NavCard icon={<History className={icon} />} title={t("nav_topups")} text={t("nav_topups_text")} /></Link>
            <Link to="/admin/provider-finance/warnings"><NavCard icon={<BellRing className={icon} />} title={t("nav_warnings")} text={t("nav_warnings_text")} /></Link>
            <Link to="/admin/provider-finance/settings"><NavCard icon={<Settings className={icon} />} title={t("nav_settings")} text={t("nav_settings_text")} /></Link>
            <Link to="/admin/provider-finance/providers"><NavCard icon={<Building2 className={icon} />} title={t("nav_providers")} text={t("nav_providers_text")} /></Link>
          </nav>
        </>
      )}
      {rights?.superAdmin && <Permissions t={t} />}
    </Shell>
  );
}

function Permissions({ t }: { t: Tr }) {
  const load = useServerFn(loadProviderFinanceGrantsFn);
  const change = useServerFn(setProviderFinanceGrantFn);
  const [rows, setRows] = useState<FinanceGrantRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const reload = useCallback(async () => {
    try {
      const result = await load();
      setRows(result.ok ? result.rows : null);
      setFailed(!result.ok);
    } catch {
      setRows(null);
      setFailed(true);
    }
  }, [load]);
  useEffect(() => { void reload(); }, [reload]);
  async function toggle(userId: string, permission: FinancePermission, grant: boolean) {
    setPending(true);
    let ok = false;
    try { ok = (await change({ data: { userId, permission, grant } })).ok; } catch { ok = false; }
    // The ticks always show what is stored, never what was clicked.
    await reload();
    if (!ok) setFailed(true);
    setPending(false);
  }
  const box = (row: FinanceGrantRow, permission: FinancePermission, on: boolean, label: string) => (
    <label className="flex items-center gap-1.5 text-xs text-foreground">
      <input type="checkbox" checked={on} disabled={pending} onChange={(e) => void toggle(row.userId, permission, e.target.checked)} /> {label}
    </label>
  );
  return (
    <section className={card} aria-label={t("perm_title")}>
      <h2 className={heading}>{t("perm_title")}</h2>
      <p className={`${hint} mt-1`}>{t("perm_text")}</p>
      {failed && <p role="alert" className="mt-2 text-xs text-destructive">{t("perm_failed")}</p>}
      {rows && rows.length === 0 && <p className={`${hint} mt-2`}>{t("perm_none")}</p>}
      {rows && rows.length > 0 && (
        <ul className="mt-2 divide-y divide-border/40">
          {rows.map((row) => (
            <li key={row.userId} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-2">
              <span className="min-w-0 truncate text-sm text-foreground">{row.email ?? row.userId}</span>
              <span className="flex flex-wrap items-center gap-3">
                {box(row, "view_provider_finance", row.view, t("perm_view"))}
                {box(row, "manage_provider_finance", row.manage, t("perm_manage"))}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Loads the accounts and shows the page body, or the reason nothing can be shown. */
function Page({ title, intro, note, children }: { title: string; intro: string; note?: string; children: (data: FinanceData, t: Tr) => ReactNode }) {
  const { t } = usePf();
  const q = useFinance();
  return (
    <Shell t={t} title={t(title)} intro={t(intro)}>
      {note && <StageNote>{t(note)}</StageNote>}
      <Loaded q={q} t={t}>{(data) => (data.accounts.length === 0 ? <EmptyWithLink t={t} /> : children(data, t))}</Loaded>
    </Shell>
  );
}
const EmptyWithLink = ({ t }: { t: Tr }) => (
  <div className="space-y-2">
    <Empty t={t} />
    <Link to="/admin/provider-finance/providers" className={`${link} text-sm`}>{t("nav_providers")}</Link>
  </div>
);

export function FinanceOverviewPage() {
  const { lang } = usePf();
  return (
    <Page title="nav_overview" intro="overview_intro" note="overview_note">
      {(data, t) => {
        const standings = data.accounts.map((account) => ({ account, standing: accountStanding(account, data.now) }));
        const count = (test: (s: (typeof standings)[number]) => boolean) => standings.filter(test).length;
        return (
          <>
            <div className={tiles}>
              <Tile label={t("tile_accounts")} value={standings.length} />
              <Tile label={t("tile_monitored")} value={count((s) => s.account.monitoring)} />
              <Tile label={t("tile_with_data")} value={count((s) => s.standing.state !== "unknown" && s.standing.state !== "outdated")} />
              <Tile label={t("tile_outdated")} value={count((s) => s.standing.state === "outdated")} tone={count((s) => s.standing.state === "outdated") ? "warn" : undefined} />
              <Tile label={t("tile_unknown")} value={count((s) => s.standing.state === "unknown")} note={t("tile_unknown_note")} />
            </div>
            <Table head={[t("col_account"), t("col_billing"), t("col_source"), t("col_state"), t("col_value"), t("col_updated"), t("col_monitoring")]}>
              {standings.map(({ account, standing }) => (
                <tr key={account.id}>
                  <td className={td}><AccountName account={account} /></td>
                  <td className={td}>{t(`method_${account.billingMethod}`)}</td>
                  <td className={td}>{t(`source_${account.dataSource}`)}<span className={`${hint} block`}>{connectionText(account, data, t)}</span></td>
                  <td className={td}><StateBadge state={standing.state} t={t} /></td>
                  <td className={`${td} tabular-nums`}>{readingText(standing.reading, lang, t)}</td>
                  <td className={td}>{fmt(standing.reading?.observedAt, lang) ?? t("never")}</td>
                  <td className={td}><MonitoringBadge on={account.monitoring} t={t} /></td>
                </tr>
              ))}
            </Table>
            <p className={hint}>{t("currency_note")}</p>
          </>
        );
      }}
    </Page>
  );
}

// ---- Financial Warnings (order 33.2): the recorded warnings, their reliability and their history ----
const withN = (text: string, n: number | string) => text.replace("{n}", String(n));
const LEVEL_TONE: Record<WarningLevel, "bad" | "warn" | "muted"> = { critical: "bad", urgent: "bad", warning: "warn", attention: "muted" };

function WarningValue({ w, t, lang }: { w: FinanceWarning; t: Tr; lang: Lang }) {
  if (w.kind === "sync_failed") return <>{t(`sync_error_${w.errorCode ?? "provider_error"}`)}</>;
  if (w.kind === "incomplete_expenses") return <>{withN(t("warn_unknown_ops"), w.unknownCount ?? 0)}</>;
  // A value that was never recorded is named as such; it is not shown as a zero.
  if (w.amount === null) return <span className="text-muted-foreground">{t("warn_no_value")}</span>;
  const value = w.currency ? money(w.amount, w.currency, lang, t) : `${new Intl.NumberFormat(lang, { maximumFractionDigits: 2 }).format(w.amount)}${w.unit ? ` ${w.unit}` : ""}`;
  return <>{value}{w.remainingPercent !== null && <span className={`${hint} block`}>{withN(t("warn_remaining"), w.remainingPercent)}</span>}</>;
}
function WarningReference({ w, t, lang }: { w: FinanceWarning; t: Tr; lang: Lang }) {
  if (w.kind !== "balance" && w.kind !== "quota") return <span className="text-muted-foreground">—</span>;
  const reference = w.reference === null ? t("warn_no_reference")
    : w.currency ? money(w.reference, w.currency, lang, t) : `${new Intl.NumberFormat(lang, { maximumFractionDigits: 2 }).format(w.reference)}${w.unit ? ` ${w.unit}` : ""}`;
  return <>{reference}{w.thresholdPercent !== null && <span className={`${hint} block`}>{w.thresholdPercent === 0 ? t("level_critical_rule") : withN(t("warn_threshold"), w.thresholdPercent)}</span>}</>;
}
function WarningRows({ rows, resolved, t, lang }: { rows: FinanceWarning[]; resolved: boolean; t: Tr; lang: Lang }) {
  const head = [t("col_account"), t("col_warning"), t("col_warn_value"), t("col_reference"), t("col_reliability"), t("col_first"), t(resolved ? "col_resolved" : "col_latest"), t("col_history")];
  return (
    <Table head={head}>
      {rows.map((w) => (
        <tr key={w.id}>
          <td className={td}><span className="block font-medium">{w.providerName}</span><span className={`${hint} block`}>{w.serviceName}</span></td>
          <td className={td}>{t(`wkind_${w.kind}`)}<span className="mt-1 block"><Badge tone={LEVEL_TONE[w.level]}>{t(`level_${w.level}`)}</Badge></span></td>
          <td className={`${td} tabular-nums`}><WarningValue w={w} t={t} lang={lang} /></td>
          <td className={`${td} tabular-nums`}><WarningReference w={w} t={t} lang={lang} /></td>
          <td className={td}>
            {t(`rel_${w.reliability ?? "none"}`)}
            {w.outdated && <span className={`${hint} block`}>{t("rel_outdated")}</span>}
            {w.valueAt && <span className={`${hint} block`}>{fmt(w.valueAt, lang)}</span>}
          </td>
          <td className={td}>{fmt(w.openedAt, lang)}</td>
          <td className={td}>{fmt(resolved ? w.resolvedAt : w.updatedAt, lang)}</td>
          <td className={td}>
            <ul className="space-y-0.5">
              {w.events.map((e, i) => <li key={`${e.at}:${i}`} className={hint}>{fmt(e.at, lang)} · {t(`ev_${e.event}`)} · {t(`level_${e.level}`)}</li>)}
            </ul>
          </td>
        </tr>
      ))}
    </Table>
  );
}

export function FinanceWarningsPage() {
  const { t, lang } = usePf();
  const load = useServerFn(loadProviderFinanceWarningsFn);
  const warnings = useQuery({ queryKey: [...FINANCE_QUERY_KEY, "warnings"], queryFn: () => load(), staleTime: 15_000 });
  const accounts = useFinance();
  return (
    <Shell t={t} title={t("nav_warnings")} intro={t("warnings_intro")}>
      <StageNote>{t("warnings_note")}</StageNote>
      <Loaded q={warnings} t={t}>
        {(data) => (
          <>
            <section className="space-y-2" aria-label={t("warn_open_title")}>
              <h2 className={heading}>{t("warn_open_title")}</h2>
              {data.open.length === 0 ? <p className={`${card} text-sm text-muted-foreground`}>{t("warn_none_open")}</p> : <WarningRows rows={data.open} resolved={false} t={t} lang={lang} />}
            </section>
            <section className="space-y-2" aria-label={t("warn_history_title")}>
              <h2 className={heading}>{t("warn_history_title")}</h2>
              {data.resolved.length === 0 ? <p className={`${card} text-sm text-muted-foreground`}>{t("warn_none_resolved")}</p> : <WarningRows rows={data.resolved} resolved t={t} lang={lang} />}
            </section>
          </>
        )}
      </Loaded>
      <section className="space-y-2" aria-label={t("warn_thresholds_title")}>
        <h2 className={heading}>{t("warn_thresholds_title")}</h2>
        <Loaded q={accounts} t={t}>
          {(data) => (data.accounts.length === 0 ? <EmptyWithLink t={t} /> : (
            <Table head={[t("col_account"), t("reference_amount"), t("level_warning"), t("level_urgent"), t("level_critical"), t("col_monitoring")]}>
              {data.accounts.map((account) => (
                <tr key={account.id}>
                  <td className={td}><AccountName account={account} /></td>
                  <td className={`${td} tabular-nums`}>{account.referenceAmount === null ? t("not_set") : money(account.referenceAmount, account.currency, lang, t)}</td>
                  <td className={`${td} tabular-nums`}>{account.warningPercent} %</td>
                  <td className={`${td} tabular-nums`}>{account.urgentPercent} %</td>
                  <td className={td}>{t("level_critical_rule")}</td>
                  <td className={td}><MonitoringBadge on={account.monitoring} t={t} /></td>
                </tr>
              ))}
            </Table>
          ))}
        </Loaded>
      </section>
    </Shell>
  );
}
