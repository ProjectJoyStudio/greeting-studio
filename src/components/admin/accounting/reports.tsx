// Accounting: financial reports (Order 35.5), next to the document register. A report is the same figures
// the Accounting pages show, arranged for review and export. Exporting needs its own right, is written to
// the action history, and happens in the person's browser: nothing is sent to a service or by e-mail.
import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";

import type { TransferRecord } from "@/lib/accounting/charity";
import type { ExpenseRecord, TopupRecord } from "@/lib/accounting/expenses";
import type { IncomeRecord } from "@/lib/accounting/income";
import { hasAccounting, type AccountingPermission } from "@/lib/accounting/model";
import {
  EXPORT_MAX_ROWS, REPORT_DETAILS, REPORT_FORMATS, REPORT_KINDS, reportOpen,
  type DetailKind, type FinancialsData, type ReportDoc, type ReportFormat, type ReportKind, type ReportTable, type ReportsPatch, type ReportsSearch,
} from "@/lib/accounting/overview";
import { loadExportDetailsFn, loadFinancialsFn, startReportExportFn } from "@/lib/accounting/overview.functions";
import { PDF_TABLE_ROWS, downloadBlob, toCsv, toPdf, toXlsx } from "@/lib/accounting/report-export";
import type { Lang } from "@/lib/i18n/types";

import { PeriodBar } from "./income";
import { buildReport, charityDetailTable, expenseDetailTable, incomeDetailTable, topupDetailTable } from "./report-build";
import { Loaded, Note, Shell, card, chip, heading, hint, plainButton, primaryButton, useAccountingQuery, useAc, type Tr } from "./shared";

const DETAIL_RIGHT: Record<DetailKind, AccountingPermission> = {
  income: "view_income_details", expenses: "view_expense_details", topups: "view_expense_details", charity: "view_charity_details",
};

function TableView({ table }: { table: ReportTable }) {
  return (
    <div className="space-y-1">
      <h3 className="text-sm font-medium text-foreground">{table.title}</h3>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[28rem] text-sm">
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              {table.columns.map((c, i) => <th key={`${c}-${i}`} className={`py-1 pr-3 font-normal ${table.numeric[i] ? "text-right" : ""}`}>{c}</th>)}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, r) => (
              <tr key={r} className="border-t border-border/40">
                {row.map((cell, i) => <td key={i} className={`py-1.5 pr-3 align-top text-foreground ${table.numeric[i] ? "text-right tabular-nums" : "break-words"}`}>{cell}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

type ExportState =
  | { step: "idle" } | { step: "working"; rows: number } | { step: "ready"; blob: Blob; name: string; rows: number } | { step: "error"; code: string };

function Export({ kind, doc, data, details, setDetails, t }: {
  kind: ReportKind; doc: ReportDoc; data: FinancialsData; details: boolean; setDetails: (on: boolean) => void; t: Tr;
}) {
  const start = useServerFn(startReportExportFn);
  const page = useServerFn(loadExportDetailsFn);
  const [state, setState] = useState<ExportState>({ step: "idle" });
  // Single records are offered only for the kinds this person may see one by one.
  const allowed = (REPORT_DETAILS[kind] ?? []).filter((d) => hasAccounting(data.rights, DETAIL_RIGHT[d]));
  async function collect(detail: DetailKind, already: number, onRows: (n: number) => void): Promise<ReportTable | null> {
    const income: IncomeRecord[] = []; const expenses: ExpenseRecord[] = []; const topups: TopupRecord[] = []; const charity: TransferRecord[] = [];
    let before: { at: string; id: string } | null = null;
    let total = already;
    for (;;) {
      const answer = await page({ data: { detail, from: data.from, to: data.to, before } });
      if (!answer.ok) throw new Error(answer.code);
      const p = answer.data;
      if (p.detail === "income") income.push(...p.rows); else if (p.detail === "expenses") expenses.push(...p.rows);
      else if (p.detail === "topups") topups.push(...p.rows); else charity.push(...p.rows);
      total += p.rows.length;
      onRows(total);
      // More than one export may carry: refused as a whole, never cut short.
      if (total > EXPORT_MAX_ROWS) throw new Error("export_too_large");
      const last = p.rows[p.rows.length - 1];
      if (!p.more || !last) break;
      before = { at: last.occurredAt, id: last.id };
    }
    if (detail === "income") return data.income ? incomeDetailTable(income, data.income, t) : null;
    if (detail === "expenses") return data.expenses ? expenseDetailTable(expenses, data.expenses, t) : null;
    if (detail === "topups") return data.expenses ? topupDetailTable(topups, data.expenses, t) : null;
    return data.charity ? charityDetailTable(charity, data.charity, t) : null;
  }
  async function prepare(format: ReportFormat) {
    // A PDF is the compact summary; single records belong in CSV or Excel.
    const withDetails = details && allowed.length > 0 && format !== "pdf";
    setState({ step: "working", rows: 0 });
    try {
      const started = await start({ data: { kind, format, period: data.period, from: data.from, to: data.to, details: withDetails } });
      if (!started.ok) { setState({ step: "error", code: started.code }); return; }
      const tables = [...doc.tables];
      let rows = 0;
      if (withDetails) {
        for (const detail of allowed) {
          const extra = await collect(detail, rows, (n) => setState({ step: "working", rows: n }));
          if (extra) { rows += extra.rows.length; if (extra.rows.length > 0) tables.push(extra); }
        }
      }
      const full: ReportDoc = { ...doc, tables };
      const blob = format === "csv" ? new Blob([toCsv(full)], { type: "text/csv;charset=utf-8" })
        : format === "xlsx" ? toXlsx(full) : await toPdf(full, (left) => `${t("rep_pdf_shortened")}: ${left}`);
      setState({ step: "ready", blob, name: `project-joy-${kind}-${data.from}_${data.to}.${format}`, rows });
    } catch (err) {
      setState({ step: "error", code: err instanceof Error && /^[a-z_]+$/.test(err.message) ? err.message : "failed" });
    }
  }
  const errorText = (code: string) => { const key = `err_${code}`; const text = t(key); return text === key ? t("err_failed") : text; };
  return (
    <section className={`${card} space-y-3`}>
      <h2 className={heading}>{t("rep_export_title")}</h2>
      {allowed.length > 0 && (
        <label className="flex items-start gap-2 text-sm text-foreground">
          <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={details} onChange={(e) => { setDetails(e.target.checked); setState({ step: "idle" }); }} />
          <span className="min-w-0">{t("rep_details")} <span className={hint}>({allowed.map((d) => t(`rep_detail_${d}`)).join(", ")})</span></span>
        </label>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {REPORT_FORMATS.map((f) => (
          <button key={f} type="button" className={plainButton} disabled={state.step === "working"} onClick={() => void prepare(f)}>{t(`rep_format_${f}`)}</button>
        ))}
      </div>
      {state.step === "working" && <p className={hint} role="status">{t("rep_preparing")}{state.rows > 0 ? ` · ${state.rows}` : ""}</p>}
      {state.step === "error" && <p role="alert" className="text-sm text-destructive">{errorText(state.code)}</p>}
      {state.step === "ready" && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={primaryButton} onClick={() => downloadBlob(state.blob, state.name)}>{t("rep_download")}</button>
          <span className={`${hint} break-all`}>{state.name}{state.rows > 0 ? ` · ${t("rep_rows")}: ${state.rows}` : ""}</span>
        </div>
      )}
      <p className={hint}>{t("rep_export_rule")} {t("rep_limits").replace("{rows}", String(EXPORT_MAX_ROWS)).replace("{pdf}", String(PDF_TABLE_ROWS))}</p>
    </section>
  );
}

function Report({ kind, data, details, setDetails, t, lang }: {
  kind: ReportKind; data: FinancialsData; details: boolean; setDetails: (on: boolean) => void; t: Tr; lang: Lang;
}) {
  const doc = useMemo(() => buildReport(kind, data, { t, lang }), [kind, data, t, lang]);
  return (
    <>
      <section className={`${card} space-y-3`}>
        <h2 className={heading}>{doc.title}</h2>
        <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
          {doc.meta.map(([label, value]) => (
            <div key={label} className="min-w-0 text-sm"><dt className={`${hint} inline`}>{label}: </dt><dd className="inline break-words text-foreground">{value}</dd></div>
          ))}
        </dl>
        <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">{doc.notes.map((n) => <li key={n}>{n}</li>)}</ul>
        {doc.tables.length === 0 ? <p className={hint}>{t("rep_empty")}</p> : doc.tables.map((x, i) => <TableView key={`${x.title}-${i}`} table={x} />)}
      </section>
      {data.scope.exportReports ? <Export key={`${kind}|${data.from}|${data.to}`} kind={kind} doc={doc} data={data} details={details} setDetails={setDetails} t={t} />
        : <Note>{t("rep_no_export")}</Note>}
    </>
  );
}

export function ReportsPage({ search, setSearch }: { search: ReportsSearch; setSearch: (patch: ReportsPatch) => void }) {
  const { t, lang } = useAc();
  const load = useServerFn(loadFinancialsFn);
  const period = search.period ?? "month";
  const from = search.from ?? null;
  const to = search.to ?? null;
  const askable = period !== "custom" || (from !== null && to !== null && from <= to);
  const q = useAccountingQuery(["reports", period, from, to], () => load({ data: { period, from, to, compare: false, purpose: "report" } }), askable);
  return (
    <Shell t={t} title={t("rep_title")} intro={t("rep_intro")}>
      <Link to="/admin/accounting/documents" className="text-xs text-primary underline-offset-2 hover:underline">{t("sec_documents")}</Link>
      <PeriodBar key={`${period}|${from ?? ""}|${to ?? ""}`} search={search} setSearch={setSearch} t={t} />
      {!askable ? <p className={hint}>{t("choose_dates")}</p> : (
        <Loaded q={q} t={t}>
          {(data) => {
            const kinds = REPORT_KINDS.filter((k) => reportOpen(data.scope, k));
            const kind = kinds.find((k) => k === (search.kind ?? "overview")) ?? kinds[0];
            return (
              <>
                <p className={hint}>{data.from} — {data.to} · {t("period_zone")}: {data.timeZone}</p>
                <div className="flex flex-wrap items-center gap-1.5">
                  {kinds.map((k) => <button key={k} type="button" aria-pressed={k === kind} className={chip(k === kind)} onClick={() => setSearch({ kind: k })}>{t(`rep_kind_${k}`)}</button>)}
                </div>
                {kind ? <Report kind={kind} data={data} details={search.details === true} setDetails={(on) => setSearch({ details: on ? true : null })} t={t} lang={lang} />
                  : <Note>{t("rep_none_open")}</Note>}
              </>
            );
          }}
        </Loaded>
      )}
    </Shell>
  );
}
