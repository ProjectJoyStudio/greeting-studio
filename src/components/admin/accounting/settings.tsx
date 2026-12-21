// Accounting: Settings and Access (Order 35). General settings, categories, financial sources and tax
// details for people holding "manage financial settings"; the access tab for the Super Admin only.
// The page only reflects the server: every read and every save is authorized and recorded there.
import { useMemo, useState, type ReactNode } from "react";
import { useServerFn } from "@tanstack/react-start";

import { CodeSelect } from "@/components/admin/charity/code-select";
import {
  loadAccountingSettingsFn, saveAccountingCategoryFn, saveAccountingDepartmentFn, saveAccountingSettingsFn, saveAccountingSourceFn,
} from "@/lib/accounting/accounting.functions";
import {
  CATEGORY_KINDS, SETTINGS_TABS, SOURCE_TYPES, VAT_STATUSES,
  type AccountingCategory, type AccountingDepartment, type AccountingSave, type AccountingSettingsData, type AccountingSource, type AccountingTax,
  type CategoryKind, type SettingsTab,
} from "@/lib/accounting/model";
import { DOCUMENT_LIMIT_MAX_MB } from "@/lib/accounting/documents";
import { saveDocumentLimitFn } from "@/lib/accounting/documents.functions";
import { codeOptions } from "@/lib/charity/reference-data";
import type { Lang } from "@/lib/i18n/types";

import { AccessTab } from "./access";
import { AntivirusSwitch, RetentionTab } from "./settings-documents";
import { ProcessesTab } from "./settings-processes";
import {
  Badge, Field, IDLE, Loaded, Note, Shell, StatusLine, area, card, chip, dangerButton, heading, hint, plainButton, primaryButton,
  useAccountingQuery, useAc, useRefreshAccounting, wide, type Status, type Tr,
} from "./shared";

/** Runs one save and reports the server's answer; an exception is a failure, never a success. */
function useSave() {
  const refresh = useRefreshAccounting();
  const [status, setStatus] = useState<Status>(IDLE);
  const [busy, setBusy] = useState(false);
  async function run(save: () => Promise<AccountingSave>): Promise<boolean> {
    setBusy(true);
    setStatus(IDLE);
    try {
      const result = await save();
      setStatus(result.ok ? { kind: "saved" } : { kind: "error", code: result.code });
      await refresh();
      return result.ok;
    } catch {
      setStatus({ kind: "error", code: "failed" });
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { status, busy, run };
}

/** The time zones the browser knows, with the saved one always present. */
function timeZoneOptions(saved: string) {
  let zones: string[] = [];
  try {
    zones = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];
  } catch { zones = []; }
  const all = new Set<string>(["UTC", ...zones, saved]);
  return [...all].filter(Boolean).sort().map((zone) => ({ code: zone, name: (zone.split("/").pop() ?? zone).split("_").join(" ") }));
}
const monthName = (month: number, lang: Lang): string => {
  try { return new Intl.DateTimeFormat(lang, { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2024, month - 1, 1))); } catch { return String(month); }
};
const orNull = (value: string): string | null => (value.trim() ? value.trim() : null);

/**
 * The optional size limit of accounting documents: empty = the site imposes none. Saved on its own, so it
 * never collides with the other settings.
 */
function DocumentLimit({ current, t }: { current: number | null; t: Tr }) {
  const save = useServerFn(saveDocumentLimitFn);
  const { status, busy, run } = useSave();
  const [value, setValue] = useState(current === null ? "" : String(current));
  const maxMb = value === "" ? null : Number(value);
  const valid = maxMb === null || (Number.isInteger(maxMb) && maxMb >= 1 && maxMb <= DOCUMENT_LIMIT_MAX_MB);
  return (
    <section className={`${card} space-y-3`}>
      <div className="sm:max-w-xs">
        <Field label={t("doc_limit")} note={t("doc_limit_note")}>
          <input className={wide} inputMode="numeric" maxLength={7} placeholder={t("doc_limit_empty")} value={value} onChange={(e) => setValue(e.target.value.replace(/\D/g, ""))} />
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={primaryButton} disabled={busy || !valid || maxMb === current} onClick={() => void run(() => save({ data: { maxMb } }))}>{t("save")}</button>
        <StatusLine status={status} t={t} />
      </div>
    </section>
  );
}

function GeneralTab({ data, t, lang }: { data: AccountingSettingsData; t: Tr; lang: Lang }) {
  const save = useServerFn(saveAccountingSettingsFn);
  const { status, busy, run } = useSave();
  const s = data.settings;
  const [currency, setCurrency] = useState(s.reportingCurrency);
  const [zone, setZone] = useState(s.timeZone);
  const [month, setMonth] = useState<number | null>(s.fiscalYearStartMonth);
  const currencies = useMemo(() => codeOptions("currency", lang, currency), [lang, currency]);
  const zones = useMemo(() => timeZoneOptions(zone), [zone]);
  return (
    <section className={`${card} space-y-4`}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("reporting_currency")} note={t("currency_note")}>
          <CodeSelect label={t("reporting_currency")} value={currency} options={currencies} onChange={setCurrency} t={t} />
        </Field>
        <Field label={t("time_zone")} note={t("time_zone_note")}>
          <CodeSelect label={t("time_zone")} value={zone} options={zones} onChange={setZone} t={t} />
        </Field>
        <Field label={t("fiscal_month")} note={t("fiscal_month_note")}>
          <select className={wide} value={month ?? ""} onChange={(e) => setMonth(e.target.value ? Number(e.target.value) : null)}>
            <option value="">{t("not_set")}</option>
            {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => <option key={m} value={m}>{monthName(m, lang)}</option>)}
          </select>
        </Field>
        <div className="min-w-0 text-xs text-muted-foreground">
          <span className="mb-1 block">{t("imports")}</span>
          <Badge tone="muted">{t("state_unavailable")}</Badge>
          <span className="mt-1 block text-[11px]">{t("imports_off")}</span>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={primaryButton} disabled={busy || !currency || !zone}
          onClick={() => void run(() => save({ data: { reportingCurrency: currency, timeZone: zone, fiscalYearStartMonth: month, tax: s.tax, expectedVersion: s.version } }))}>
          {t("save")}
        </button>
        <StatusLine status={status} t={t} />
      </div>
    </section>
  );
}

function TaxTab({ data, t, lang }: { data: AccountingSettingsData; t: Tr; lang: Lang }) {
  const save = useServerFn(saveAccountingSettingsFn);
  const { status, busy, run } = useSave();
  const s = data.settings;
  const [country, setCountry] = useState(s.tax.country ?? "");
  const [taxNumber, setTaxNumber] = useState(s.tax.taxNumber ?? "");
  const [vatNumber, setVatNumber] = useState(s.tax.vatNumber ?? "");
  const [vatStatus, setVatStatus] = useState<AccountingTax["vatStatus"]>(s.tax.vatStatus);
  const [note, setNote] = useState(s.tax.note ?? "");
  const countries = useMemo(() => codeOptions("country", lang, country), [lang, country]);
  const tax: AccountingTax = { country: orNull(country), taxNumber: orNull(taxNumber), vatNumber: orNull(vatNumber), vatStatus, note: orNull(note) };
  return (
    <section className={`${card} space-y-4`}>
      <p className={hint}>{t("tax_note")}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("tax_country")}>
          <CodeSelect label={t("tax_country")} value={country} options={countries} onChange={setCountry} t={t} />
        </Field>
        <Field label={t("vat_status")}>
          <select className={wide} value={vatStatus ?? ""} onChange={(e) => setVatStatus(VAT_STATUSES.find((v) => v === e.target.value) ?? null)}>
            <option value="">{t("not_set")}</option>
            {VAT_STATUSES.map((v) => <option key={v} value={v}>{t(`vat_${v}`)}</option>)}
          </select>
        </Field>
        <Field label={t("tax_number")}>
          <input className={wide} maxLength={60} value={taxNumber} onChange={(e) => setTaxNumber(e.target.value)} />
        </Field>
        <Field label={t("vat_number")}>
          <input className={wide} maxLength={60} value={vatNumber} onChange={(e) => setVatNumber(e.target.value)} />
        </Field>
      </div>
      <Field label={t("tax_notes")}>
        <textarea className={area} rows={4} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={primaryButton} disabled={busy}
          onClick={() => void run(() => save({ data: {
            reportingCurrency: s.reportingCurrency, timeZone: s.timeZone, fiscalYearStartMonth: s.fiscalYearStartMonth, tax, expectedVersion: s.version,
          } }))}>
          {t("save")}
        </button>
        <StatusLine status={status} t={t} />
      </div>
    </section>
  );
}

/** Deactivation asks twice; reactivation is one click. */
function ActiveSwitch({ active, busy, t, onChange }: { active: boolean; busy: boolean; t: Tr; onChange: (next: boolean) => void }) {
  const [asking, setAsking] = useState(false);
  if (!active) return <button type="button" className={plainButton} disabled={busy} onClick={() => onChange(true)}>{t("reactivate")}</button>;
  if (!asking) return <button type="button" className={plainButton} disabled={busy} onClick={() => setAsking(true)}>{t("deactivate")}</button>;
  return (
    <>
      <button type="button" className={dangerButton} disabled={busy} onClick={() => { setAsking(false); onChange(false); }}>{t("confirm_deactivate")}</button>
      <button type="button" className={plainButton} disabled={busy} onClick={() => setAsking(false)}>{t("cancel")}</button>
    </>
  );
}

function Row({ title, sub, active, t, children }: { title: string; sub?: ReactNode; active: boolean; t: Tr; children: ReactNode }) {
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2 py-2 sm:flex sm:items-center">
      <span className="min-w-0 sm:flex-1">
        <span className={`block truncate text-sm ${active ? "text-foreground" : "text-muted-foreground line-through"}`}>{title}</span>
        {sub && <span className={`${hint} block`}>{sub}</span>}
      </span>
      <Badge tone={active ? "good" : "muted"}>{t(active ? "active" : "inactive")}</Badge>
      <span className="col-span-2 flex flex-wrap items-center gap-2">{children}</span>
    </li>
  );
}

function CategoryRow({ category, t }: { category: AccountingCategory; t: Tr }) {
  const save = useServerFn(saveAccountingCategoryFn);
  const { status, busy, run } = useSave();
  const [name, setName] = useState<string | null>(null);
  const send = (next: { name: string; active: boolean }) =>
    run(() => save({ data: { id: category.id, kind: category.kind, name: next.name, active: next.active, expectedVersion: category.version } }));
  return (
    <Row title={category.name} active={category.active} t={t}>
      {name === null ? (
        <button type="button" className={plainButton} disabled={busy} onClick={() => setName(category.name)}>{t("rename")}</button>
      ) : (
        <>
          <input className={`${wide} max-w-56`} maxLength={80} value={name} aria-label={t("name")} onChange={(e) => setName(e.target.value)} />
          <button type="button" className={primaryButton} disabled={busy || !name.trim()}
            onClick={() => void send({ name: name.trim(), active: category.active }).then((ok) => { if (ok) setName(null); })}>{t("save")}</button>
          <button type="button" className={plainButton} disabled={busy} onClick={() => setName(null)}>{t("cancel")}</button>
        </>
      )}
      <ActiveSwitch active={category.active} busy={busy} t={t} onChange={(active) => void send({ name: category.name, active })} />
      <StatusLine status={status} t={t} />
    </Row>
  );
}

function CategoryGroup({ kind, rows, t }: { kind: CategoryKind; rows: AccountingCategory[]; t: Tr }) {
  const save = useServerFn(saveAccountingCategoryFn);
  const { status, busy, run } = useSave();
  const [name, setName] = useState("");
  return (
    <section className={card}>
      <h2 className={heading}>{t(`kind_${kind}`)}</h2>
      {rows.length === 0 ? <p className={`${hint} mt-2`}>{t("empty_list")}</p> : (
        <ul className="mt-1 divide-y divide-border/40">{rows.map((c) => <CategoryRow key={c.id} category={c} t={t} />)}</ul>
      )}
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1 basis-56">
          <Field label={t("category_new")}>
            <input className={wide} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
        </div>
        <button type="button" className={primaryButton} disabled={busy || !name.trim()}
          onClick={() => void run(() => save({ data: { id: null, kind, name: name.trim(), active: true, expectedVersion: 0 } })).then((ok) => { if (ok) setName(""); })}>
          {t("add")}
        </button>
        <StatusLine status={status} t={t} />
      </div>
    </section>
  );
}

function DepartmentRow({ department, t }: { department: AccountingDepartment; t: Tr }) {
  const save = useServerFn(saveAccountingDepartmentFn);
  const { status, busy, run } = useSave();
  const [name, setName] = useState<string | null>(null);
  const send = (next: { name: string; active: boolean }) =>
    run(() => save({ data: { id: department.id, name: next.name, active: next.active, expectedVersion: department.version } }));
  return (
    <Row title={department.name} active={department.active} t={t}>
      {name === null ? (
        <button type="button" className={plainButton} disabled={busy} onClick={() => setName(department.name)}>{t("rename")}</button>
      ) : (
        <>
          <input className={`${wide} max-w-56`} maxLength={80} value={name} aria-label={t("name")} onChange={(e) => setName(e.target.value)} />
          <button type="button" className={primaryButton} disabled={busy || !name.trim()}
            onClick={() => void send({ name: name.trim(), active: department.active }).then((ok) => { if (ok) setName(null); })}>{t("save")}</button>
          <button type="button" className={plainButton} disabled={busy} onClick={() => setName(null)}>{t("cancel")}</button>
        </>
      )}
      <ActiveSwitch active={department.active} busy={busy} t={t} onChange={(active) => void send({ name: department.name, active })} />
      <StatusLine status={status} t={t} />
    </Row>
  );
}

/** Departments and business directions: an optional label for expenses. None exists until the owner adds one. */
function DepartmentsTab({ data, t }: { data: AccountingSettingsData; t: Tr }) {
  const save = useServerFn(saveAccountingDepartmentFn);
  const { status, busy, run } = useSave();
  const [name, setName] = useState("");
  return (
    <div className="space-y-3">
      <Note>{t("departments_note")}</Note>
      <section className={card}>
        <h2 className={heading}>{t("tab_departments")}</h2>
        {data.departments.length === 0 ? <p className={`${hint} mt-2`}>{t("empty_list")}</p> : (
          <ul className="mt-1 divide-y divide-border/40">{data.departments.map((d) => <DepartmentRow key={`${d.id}:${d.version}`} department={d} t={t} />)}</ul>
        )}
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1 basis-56">
            <Field label={t("department_new")}>
              <input className={wide} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
          </div>
          <button type="button" className={primaryButton} disabled={busy || !name.trim()}
            onClick={() => void run(() => save({ data: { id: null, name: name.trim(), active: true, expectedVersion: 0 } })).then((ok) => { if (ok) setName(""); })}>
            {t("add")}
          </button>
          <StatusLine status={status} t={t} />
        </div>
      </section>
    </div>
  );
}

const typeLabel = (t: Tr, type: string): string => {
  const label = t(`type_${type}`);
  return label === `type_${type}` ? type : label;
};

/** The fields of a source; the type is chosen once, at creation. */
function SourceForm({ data, source, t, onDone }: { data: AccountingSettingsData; source: AccountingSource | null; t: Tr; onDone?: () => void }) {
  const save = useServerFn(saveAccountingSourceFn);
  const { status, busy, run } = useSave();
  const [type, setType] = useState<string>(source?.sourceType ?? SOURCE_TYPES[0]);
  const [name, setName] = useState(source?.name ?? "");
  const [account, setAccount] = useState(source?.providerAccountId ?? "");
  const [ref, setRef] = useState(source?.externalRef ?? "");
  // An account already linked to another source cannot be linked twice.
  const taken = new Set(data.sources.filter((s) => s.id !== source?.id && s.providerAccountId).map((s) => s.providerAccountId));
  const submit = () => run(() => save({ data: {
    id: source?.id ?? null, sourceType: type, name: name.trim(), providerAccountId: account || null, externalRef: orNull(ref),
    active: source?.active ?? true, expectedVersion: source?.version ?? 0,
  } })).then((ok) => {
    if (!ok) return;
    if (!source) { setName(""); setAccount(""); setRef(""); }
    onDone?.();
  });
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        {!source && (
          <Field label={t("source_type")}>
            <select className={wide} value={type} onChange={(e) => setType(e.target.value)}>
              {SOURCE_TYPES.map((k) => <option key={k} value={k}>{t(`type_${k}`)}</option>)}
            </select>
          </Field>
        )}
        <Field label={t("name")}>
          <input className={wide} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t("linked_account")}>
          <select className={wide} value={account} onChange={(e) => setAccount(e.target.value)}>
            <option value="">{t("linked_none")}</option>
            {data.providerAccounts.filter((a) => !taken.has(a.id)).map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
          </select>
        </Field>
        <Field label={t("external_ref")} note={t("external_ref_note")}>
          <input className={wide} maxLength={200} value={ref} onChange={(e) => setRef(e.target.value)} />
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={primaryButton} disabled={busy || !name.trim()} onClick={() => void submit()}>{t(source ? "save" : "add")}</button>
        {source && onDone && <button type="button" className={plainButton} disabled={busy} onClick={onDone}>{t("cancel")}</button>}
        <StatusLine status={status} t={t} />
      </div>
    </div>
  );
}

function SourceRow({ data, source, t }: { data: AccountingSettingsData; source: AccountingSource; t: Tr }) {
  const save = useServerFn(saveAccountingSourceFn);
  const { status, busy, run } = useSave();
  const [editing, setEditing] = useState(false);
  const account = data.providerAccounts.find((a) => a.id === source.providerAccountId);
  const sub = [typeLabel(t, source.sourceType), account?.label ?? null, source.externalRef, t("import_off")].filter(Boolean).join(" · ");
  return (
    <>
      <Row title={source.name} sub={sub} active={source.active} t={t}>
        {!editing && <button type="button" className={plainButton} disabled={busy} onClick={() => setEditing(true)}>{t("edit")}</button>}
        <ActiveSwitch active={source.active} busy={busy} t={t} onChange={(active) => void run(() => save({ data: {
          id: source.id, sourceType: source.sourceType, name: source.name, providerAccountId: source.providerAccountId,
          externalRef: source.externalRef, active, expectedVersion: source.version,
        } }))} />
        <StatusLine status={status} t={t} />
      </Row>
      {editing && <li className="py-3"><SourceForm data={data} source={source} t={t} onDone={() => setEditing(false)} /></li>}
    </>
  );
}

function SourcesTab({ data, t }: { data: AccountingSettingsData; t: Tr }) {
  return (
    <div className="space-y-3">
      <Note>{t("sources_note")}</Note>
      <section className={card}>
        <h2 className={heading}>{t("tab_sources")}</h2>
        {data.sources.length === 0 ? <p className={`${hint} mt-2`}>{t("empty_list")}</p> : (
          <ul className="mt-1 divide-y divide-border/40">{data.sources.map((s) => <SourceRow key={`${s.id}:${s.version}`} data={data} source={s} t={t} />)}</ul>
        )}
      </section>
      <section className={card}>
        <h2 className={`${heading} mb-3`}>{t("source_new")}</h2>
        <SourceForm data={data} source={null} t={t} />
      </section>
    </div>
  );
}

export function AccountingSettingsPage({ tab, setTab }: { tab: SettingsTab; setTab: (tab: SettingsTab) => void }) {
  const { t, lang } = useAc();
  const load = useServerFn(loadAccountingSettingsFn);
  const q = useAccountingQuery(["settings"], () => load());
  return (
    <Shell t={t} title={t("sec_settings")} intro={t("settings_intro")}>
      <Loaded q={q} t={t}>
        {(data) => {
          // The access and automatic-processes tabs exist for the Super Admin only; the server refuses everyone else anyway.
          const tabs = SETTINGS_TABS.filter((k) => (k !== "access" && k !== "processes") || data.rights.superAdmin);
          const current = tabs.includes(tab) ? tab : "general";
          const version = data.settings.version;
          return (
            <>
              <div role="tablist" aria-label={t("sec_settings")} className="flex flex-wrap gap-1.5">
                {tabs.map((k) => (
                  <button key={k} type="button" role="tab" aria-selected={current === k} className={chip(current === k)} onClick={() => setTab(k)}>
                    {t(`tab_${k}`)}
                  </button>
                ))}
              </div>
              {current === "general" && (
                <>
                  <GeneralTab key={version} data={data} t={t} lang={lang} />
                  <DocumentLimit key={`limit:${data.settings.documentMaxMb ?? "none"}`} current={data.settings.documentMaxMb} t={t} />
                  <AntivirusSwitch key={`av:${data.settings.antivirusEnabled}`} enabled={data.settings.antivirusEnabled} superAdmin={data.rights.superAdmin} t={t} />
                </>
              )}
              {current === "categories" && (
                <div className="space-y-3">
                  <Note>{t("categories_note")} {t("history_kept")}</Note>
                  {CATEGORY_KINDS.map((kind) => <CategoryGroup key={kind} kind={kind} rows={data.categories.filter((c) => c.kind === kind)} t={t} />)}
                </div>
              )}
              {current === "departments" && <DepartmentsTab data={data} t={t} />}
              {current === "sources" && <SourcesTab data={data} t={t} />}
              {current === "tax" && <TaxTab key={version} data={data} t={t} lang={lang} />}
              {current === "retention" && <RetentionTab superAdmin={data.rights.superAdmin} t={t} />}
              {current === "processes" && data.rights.superAdmin && <ProcessesTab t={t} lang={lang} />}
              {current === "access" && data.rights.superAdmin && <AccessTab t={t} />}
            </>
          );
        }}
      </Loaded>
    </Shell>
  );
}
