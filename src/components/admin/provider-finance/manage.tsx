// Provider Finance Management: Financial Settings and Provider Management. The forms only collect
// values; the server and the database check the administrator and the permitted values again.
// Saving a reference amount or a threshold never creates a top-up and never changes a balance.
import { useState, type FormEvent, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ExternalLink } from "lucide-react";
import { saveProviderFinanceAccountFn } from "@/lib/provider-finance/admin.functions";
import {
  BILLING_METHODS, DATA_SOURCES, DEFAULT_URGENT_PERCENT, DEFAULT_WARNING_PERCENT, REFRESH_CHOICES, identitySchema, providerKeyOf, settingsSchema,
  type BillingMethod, type DataSource, type FinanceAccount, type FinanceData, type FinanceSaveResult,
} from "@/lib/provider-finance/model";
import {
  AccountName, Empty, FINANCE_QUERY_KEY, Loaded, MonitoringBadge, Shell, StageNote, card, field, heading, hint, link, plainButton, primaryButton,
  useFinance, useFinanceRights, usePf, type Tr,
} from "./shared";

function Field({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <label className="block min-w-0 text-xs text-muted-foreground">
      <span className="mb-1 block">{label}</span>
      {children}
      {note && <span className="mt-1 block text-[11px]">{note}</span>}
    </label>
  );
}
const wide = `${field} w-full`;
type Status = { kind: "idle" } | { kind: "saved" } | { kind: "error"; code: string };
const StatusLine = ({ status, t }: { status: Status; t: Tr }) =>
  status.kind === "saved" ? <p role="status" className="text-xs text-primary">{t("saved")}</p>
    : status.kind === "error" ? <p role="alert" className="text-xs text-destructive">{t(`err_${status.code}`)}</p> : null;

/** Sends one save and refreshes every page of the section from the stored values. */
function useSave() {
  const save = useServerFn(saveProviderFinanceAccountFn);
  const client = useQueryClient();
  return async (id: string | null, part: "identity" | "settings", value: Record<string, unknown>, expectedVersion: number): Promise<FinanceSaveResult> => {
    let result: FinanceSaveResult;
    try { result = await save({ data: { id, part, value, expectedVersion } }); } catch { result = { ok: false, code: "failed" }; }
    await client.invalidateQueries({ queryKey: FINANCE_QUERY_KEY });
    return result;
  };
}

// ---- Financial Settings ----
function SettingsForm({ account, t, canManage }: { account: FinanceAccount; t: Tr; canManage: boolean }) {
  const send = useSave();
  const [reference, setReference] = useState(account.referenceAmount === null ? "" : String(account.referenceAmount));
  const [warning, setWarning] = useState(String(account.warningPercent));
  const [urgent, setUrgent] = useState(String(account.urgentPercent));
  const [refresh, setRefresh] = useState(String(account.refreshMinutes));
  const [monitoring, setMonitoring] = useState(account.monitoring);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [busy, setBusy] = useState(false);
  const refreshChoices = [...new Set([...REFRESH_CHOICES, account.refreshMinutes])].sort((a, b) => a - b);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const value = {
      referenceAmount: reference.trim() === "" ? null : Number(reference.replace(",", ".")),
      warningPercent: Number(warning.replace(",", ".")), urgentPercent: Number(urgent.replace(",", ".")),
      refreshMinutes: Number(refresh), monitoring,
    };
    if (!settingsSchema.safeParse(value).success) { setStatus({ kind: "error", code: "invalid_settings" }); return; }
    setBusy(true);
    const result = await send(account.id, "settings", value, account.version);
    setStatus(result.ok ? { kind: "saved" } : { kind: "error", code: result.code });
    setBusy(false);
  }
  return (
    <form onSubmit={(e) => void submit(e)} className={card} aria-label={`${account.providerName} ${account.serviceName}`}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
        <AccountName account={account} />
        <MonitoringBadge on={account.monitoring} t={t} />
      </div>
      <fieldset disabled={!canManage || busy} className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label={`${t("reference_amount")} (${account.currency})`} note={t("reference_note")}>
          <input className={wide} inputMode="decimal" value={reference} onChange={(e) => setReference(e.target.value)} placeholder={t("not_set")} />
        </Field>
        <Field label={`${t("level_warning")}, %`} note={t("warning_note")}>
          <input className={wide} inputMode="decimal" value={warning} onChange={(e) => setWarning(e.target.value)} />
        </Field>
        <Field label={`${t("level_urgent")}, %`} note={t("urgent_note")}>
          <input className={wide} inputMode="decimal" value={urgent} onChange={(e) => setUrgent(e.target.value)} />
        </Field>
        <Field label={t("refresh_interval")}>
          <select className={wide} value={refresh} onChange={(e) => setRefresh(e.target.value)}>
            {refreshChoices.map((m) => <option key={m} value={m}>{REFRESH_CHOICES.includes(m as (typeof REFRESH_CHOICES)[number]) ? t(`refresh_${m}`) : `${m} ${t("minutes")}`}</option>)}
          </select>
        </Field>
        <label className="flex items-center gap-2 text-sm text-foreground sm:col-span-2 lg:col-span-4">
          <input type="checkbox" checked={monitoring} onChange={(e) => setMonitoring(e.target.checked)} /> {t("monitoring_label")}
        </label>
      </fieldset>
      <p className={`${hint} mt-2`}>{t("critical_note")}</p>
      {canManage && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button type="submit" className={primaryButton} disabled={busy}>{t("save")}</button>
          <StatusLine status={status} t={t} />
        </div>
      )}
    </form>
  );
}

export function FinanceSettingsPage() {
  const { t } = usePf();
  const q = useFinance();
  const rights = useFinanceRights();
  return (
    <Shell t={t} title={t("nav_settings")} intro={t("settings_intro")}>
      <StageNote>{t("settings_note")}</StageNote>
      {rights && rights.view && !rights.manage && <p className={hint}>{t("read_only")}</p>}
      <Loaded q={q} t={t}>
        {(data) => (data.accounts.length === 0 ? <Empty t={t} /> : (
          <div className="space-y-3">
            {/* The version in the key resets a form to the stored values after every save. */}
            {data.accounts.map((account) => <SettingsForm key={`${account.id}:${account.version}`} account={account} t={t} canManage={Boolean(rights?.manage)} />)}
          </div>
        ))}
      </Loaded>
    </Shell>
  );
}

// ---- Provider Management ----
function IdentityForm({ account, data, t, onDone }: { account: FinanceAccount | null; data: FinanceData; t: Tr; onDone: () => void }) {
  const send = useSave();
  const [providerName, setProviderName] = useState(account?.providerName ?? "");
  const [serviceName, setServiceName] = useState(account?.serviceName ?? "");
  const [dashboardUrl, setDashboardUrl] = useState(account?.dashboardUrl ?? "");
  const [accountRef, setAccountRef] = useState(account?.accountRef ?? "");
  const [currency, setCurrency] = useState(account?.currency ?? "");
  const [billingUnit, setBillingUnit] = useState(account?.billingUnit ?? "");
  const [billingMethod, setBillingMethod] = useState<BillingMethod>(account?.billingMethod ?? "prepaid");
  const [dataSource, setDataSource] = useState<DataSource>(account?.dataSource ?? "manual");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [busy, setBusy] = useState(false);
  const listId = `pf-providers-${account?.id ?? "new"}`;
  async function submit(e: FormEvent) {
    e.preventDefault();
    const value = {
      providerName, serviceName, dashboardUrl: dashboardUrl.trim() || null, accountRef: accountRef.trim() || null,
      currency: currency.trim().toUpperCase(), billingUnit, billingMethod, dataSource,
    };
    if (!identitySchema.safeParse(value).success || (!account && !providerKeyOf(providerName))) { setStatus({ kind: "error", code: "invalid_identity" }); return; }
    setBusy(true);
    const result = await send(account?.id ?? null, "identity", value, account?.version ?? 0);
    setBusy(false);
    if (result.ok) onDone(); else setStatus({ kind: "error", code: result.code });
  }
  return (
    <form onSubmit={(e) => void submit(e)} className={card} aria-label={t(account ? "edit_account" : "add_account")}>
      <h2 className={heading}>{t(account ? "edit_account" : "add_account")}</h2>
      <fieldset disabled={busy} className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label={t("f_provider")} note={t("f_provider_note")}>
          <input className={wide} list={listId} value={providerName} onChange={(e) => setProviderName(e.target.value)} maxLength={80} required />
          <datalist id={listId}>{data.knownProviders.map((p) => <option key={p} value={p} />)}</datalist>
        </Field>
        <Field label={t("f_service")} note={t("f_service_note")}>
          <input className={wide} value={serviceName} onChange={(e) => setServiceName(e.target.value)} maxLength={80} required />
        </Field>
        <Field label={t("f_dashboard")} note={t("f_dashboard_note")}>
          <input className={wide} type="url" value={dashboardUrl} onChange={(e) => setDashboardUrl(e.target.value)} placeholder="https://" />
        </Field>
        <Field label={t("f_account")} note={t("f_account_note")}>
          <input className={wide} value={accountRef} onChange={(e) => setAccountRef(e.target.value)} maxLength={120} autoComplete="off" />
        </Field>
        <Field label={t("col_currency")} note={t("f_currency_note")}>
          <input className={wide} value={currency} onChange={(e) => setCurrency(e.target.value)} maxLength={3} required />
        </Field>
        <Field label={t("col_unit")} note={t("f_unit_note")}>
          <input className={wide} value={billingUnit} onChange={(e) => setBillingUnit(e.target.value)} maxLength={40} required />
        </Field>
        <Field label={t("col_billing")}>
          <select className={wide} value={billingMethod} onChange={(e) => setBillingMethod(e.target.value as BillingMethod)}>
            {BILLING_METHODS.map((m) => <option key={m} value={m}>{t(`method_${m}`)}</option>)}
          </select>
        </Field>
        <Field label={t("col_source")} note={dataSource === "api" ? t("conn_api_none") : dataSource === "manual" ? t("conn_manual") : t("conn_calculated")}>
          <select className={wide} value={dataSource} onChange={(e) => setDataSource(e.target.value as DataSource)}>
            {DATA_SOURCES.map((s) => <option key={s} value={s}>{t(`source_${s}`)}</option>)}
          </select>
        </Field>
      </fieldset>
      {!account && <p className={`${hint} mt-2`}>{t("new_defaults_note").replace("{warning}", String(DEFAULT_WARNING_PERCENT)).replace("{urgent}", String(DEFAULT_URGENT_PERCENT))}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="submit" className={primaryButton} disabled={busy}>{t("save")}</button>
        <button type="button" className={plainButton} disabled={busy} onClick={onDone}>{t("cancel")}</button>
        <StatusLine status={status} t={t} />
      </div>
    </form>
  );
}

export function FinanceProvidersPage() {
  const { t } = usePf();
  const q = useFinance();
  const rights = useFinanceRights();
  // "new" = the form for a new account; an id = the form of that account; null = no form open.
  const [open, setOpen] = useState<string | null>(null);
  const canManage = Boolean(rights?.manage);
  return (
    <Shell t={t} title={t("nav_providers")} intro={t("providers_intro")}>
      <StageNote>{t("providers_note")}</StageNote>
      {rights && rights.view && !rights.manage && <p className={hint}>{t("read_only")}</p>}
      <Loaded q={q} t={t}>
        {(data) => (
          <div className="space-y-3">
            {canManage && open !== "new" && <button type="button" className={primaryButton} onClick={() => setOpen("new")}>{t("add_account")}</button>}
            {canManage && open === "new" && <IdentityForm account={null} data={data} t={t} onDone={() => setOpen(null)} />}
            {data.accounts.length === 0 && <Empty t={t} />}
            {data.accounts.map((account) => (open === account.id && canManage
              ? <IdentityForm key={`${account.id}:${account.version}`} account={account} data={data} t={t} onDone={() => setOpen(null)} />
              : (
                <section key={account.id} className={card} aria-label={`${account.providerName} ${account.serviceName}`}>
                  <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
                    <AccountName account={account} />
                    <MonitoringBadge on={account.monitoring} t={t} />
                  </div>
                  <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3 lg:grid-cols-4">
                    <Item label={t("f_account")}>{account.accountRef ?? t("not_set")}</Item>
                    <Item label={t("col_currency")}>{account.currency}</Item>
                    <Item label={t("col_unit")}>{account.billingUnit}</Item>
                    <Item label={t("col_billing")}>{t(`method_${account.billingMethod}`)}</Item>
                    <Item label={t("col_source")}>{t(`source_${account.dataSource}`)}</Item>
                    <Item label={t("refresh_interval")}>{REFRESH_CHOICES.includes(account.refreshMinutes as (typeof REFRESH_CHOICES)[number]) ? t(`refresh_${account.refreshMinutes}`) : `${account.refreshMinutes} ${t("minutes")}`}</Item>
                    <Item label={t("f_dashboard")}>
                      {account.dashboardUrl
                        ? <a href={account.dashboardUrl} target="_blank" rel="noopener noreferrer" className={`${link} inline-flex items-center gap-1 break-all`}>{t("open_dashboard")} <ExternalLink className="h-3 w-3 shrink-0" /></a>
                        : t("not_set")}
                    </Item>
                  </dl>
                  {canManage && <button type="button" className={`${plainButton} mt-3`} onClick={() => setOpen(account.id)}>{t("edit")}</button>}
                </section>
              )))}
            <p className={hint}>{t("no_delete_note")}</p>
          </div>
        )}
      </Loaded>
    </Shell>
  );
}
function Item({ label, children }: { label: string; children: ReactNode }) {
  return <div className="min-w-0"><dt className="text-[11px] text-muted-foreground">{label}</dt><dd className="break-words text-foreground">{children}</dd></div>;
}
