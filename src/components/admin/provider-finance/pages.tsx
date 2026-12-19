// Provider Finance Management: landing page and the read-only pages (overview, balances,
// expenses, top-up history, warnings). Every value comes from recorded data; where nothing is
// recorded the page says so. Stage 1 connects no provider data (orders 33.1 and 33.2).
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { BellRing, Building2, History, LayoutDashboard, Receipt, Settings, Wallet } from "lucide-react";
import { loadProviderFinanceGrantsFn, setProviderFinanceGrantFn } from "@/lib/provider-finance/admin.functions";
import {
  READING_KINDS, accountStanding, readingOf, remainingPercent,
  type FinanceAccount, type FinanceData, type FinanceGrantRow, type FinancePermission,
} from "@/lib/provider-finance/model";
import {
  AccountName, Empty, F, Fields, Loaded, MonitoringBadge, Shell, StageNote, StateBadge, Table, Tile, card, fmt, heading, hint, link,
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

/** How the account's chosen data source is connected today. */
function connection(account: FinanceAccount, data: FinanceData, t: Tr): string {
  if (account.dataSource === "manual") return t("conn_manual");
  if (account.dataSource === "calculated") return t("conn_calculated");
  const adapter = data.adapters.find((a) => (account.adapterKey ? a.key === account.adapterKey : false));
  return adapter ? adapter.label : t("conn_api_none");
}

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
                  <td className={td}>{t(`source_${account.dataSource}`)}<span className={`${hint} block`}>{connection(account, data, t)}</span></td>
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

export function FinanceBalancesPage() {
  const { lang } = usePf();
  return (
    <Page title="nav_balances" intro="balances_intro" note="balances_note">
      {(data, t) => (
        <div className="space-y-3">
          {data.accounts.map((account) => {
            const standing = accountStanding(account, data.now);
            const share = remainingPercent(account.referenceAmount, standing.reading && standing.reading.kind !== "subscription" && standing.reading.kind !== "quota" ? standing.reading.amount : null);
            return (
              <section key={account.id} className={card} aria-label={`${account.providerName} ${account.serviceName}`}>
                <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
                  <AccountName account={account} />
                  <StateBadge state={standing.state} t={t} />
                </div>
                <Fields>
                  {READING_KINDS.map((kind) => {
                    const reading = readingOf(account, kind);
                    return (
                      <F key={kind} label={t(`kind_${kind}`)}>
                        <span className="tabular-nums">{readingText(reading, lang, t)}</span>
                        {reading && <span className={`${hint} block`}>{fmt(reading.observedAt, lang)}</span>}
                      </F>
                    );
                  })}
                  <F label={t("reference_amount")}>{account.referenceAmount === null ? t("not_set") : money(account.referenceAmount, account.currency, lang, t)}</F>
                  <F label={t("reference_share")}>{share === null ? t("no_data") : `${share} %`}</F>
                  <F label={t("col_updated")}>{fmt(standing.reading?.observedAt, lang) ?? t("never")}</F>
                </Fields>
              </section>
            );
          })}
          <p className={hint}>{t("currency_note")}</p>
        </div>
      )}
    </Page>
  );
}

export function FinanceExpensesPage() {
  return (
    <Page title="nav_expenses" intro="expenses_intro" note="expenses_note">
      {(data, t) => (
        <Table head={[t("col_account"), t("col_currency"), t("col_unit"), t("col_billing"), t("col_expenses")]}>
          {data.accounts.map((account) => (
            <tr key={account.id}>
              <td className={td}><AccountName account={account} /></td>
              <td className={td}>{account.currency}</td>
              <td className={td}>{account.billingUnit}</td>
              <td className={td}>{t(`method_${account.billingMethod}`)}</td>
              <td className={`${td} text-muted-foreground`}>{t("not_connected")}</td>
            </tr>
          ))}
        </Table>
      )}
    </Page>
  );
}

export function FinanceTopUpsPage() {
  const { t } = usePf();
  const rights = useFinanceRights();
  return (
    <Shell t={t} title={t("nav_topups")} intro={t("topups_intro")}>
      {rights === null && <p className={hint}>{t("loading")}</p>}
      {rights && !rights.view && <p role="alert" className={`${card} text-sm text-destructive`}>{t("forbidden")}</p>}
      {rights?.view && (
        <>
          <StageNote>{t("topups_note")}</StageNote>
          <p className={`${card} text-sm text-muted-foreground`}>{t("topups_empty")}</p>
        </>
      )}
    </Shell>
  );
}

export function FinanceWarningsPage() {
  const { lang } = usePf();
  return (
    <Page title="nav_warnings" intro="warnings_intro" note="warnings_note">
      {(data, t) => (
        <Table head={[t("col_account"), t("reference_amount"), t("level_warning"), t("level_urgent"), t("level_critical"), t("col_monitoring"), t("col_warning_state")]}>
          {data.accounts.map((account) => (
            <tr key={account.id}>
              <td className={td}><AccountName account={account} /></td>
              <td className={`${td} tabular-nums`}>{account.referenceAmount === null ? t("not_set") : money(account.referenceAmount, account.currency, lang, t)}</td>
              <td className={`${td} tabular-nums`}>{account.warningPercent} %</td>
              <td className={`${td} tabular-nums`}>{account.urgentPercent} %</td>
              <td className={td}>{t("level_critical_rule")}</td>
              <td className={td}><MonitoringBadge on={account.monitoring} t={t} /></td>
              <td className={`${td} text-muted-foreground`}>{t("not_evaluated")}</td>
            </tr>
          ))}
        </Table>
      )}
    </Page>
  );
}
