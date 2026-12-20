// Accounting: single income records (Order 35.1). Loaded only when the person asks, filtered and paged
// on the server. A manual record still in force can be corrected by a person holding that right; the
// correction is a new linked record, the original stays. Automatic records cannot be corrected here.
import { useMemo, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { correctIncomeFn, loadIncomeRecordsFn } from "@/lib/accounting/income.functions";
import {
  INCOME_NATURES, correctable, isIncomeNature,
  type IncomeData, type IncomeNature, type IncomeRecord, type IncomeRecordsPage,
} from "@/lib/accounting/income";
import { recordTarget } from "@/lib/accounting/documents";
import { hasAccounting, type AccountingRead } from "@/lib/accounting/model";
import type { Lang } from "@/lib/i18n/types";

import { EntryFields, entryOf, type EntryValue } from "./income-entry";
import { ConversionLine } from "./conversion";
import { DocsScope, SupportingDocs } from "./record-docs";
import {
  ACCOUNTING_KEY, Badge, Field, IDLE, StatusLine, area, card, heading, hint, plainButton, primaryButton,
  useRefreshAccounting, wide, type Status, type Tr,
} from "./shared";

type Origin = "manual" | "imported";
type Cursor = { at: string; id: string } | null;

export function when(iso: string, lang: Lang, timeZone: string): string {
  try { return new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short", timeZone }).format(new Date(iso)); } catch { return iso; }
}
/** The record's calendar day in the accounting time zone, as the date field wants it. */
export function dayOf(iso: string, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(iso));
    const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
    return `${pick("year")}-${pick("month")}-${pick("day")}`;
  } catch { return iso.slice(0, 10); }
}

function CorrectForm({ record, data, timeZone, t, lang, onDone }: { record: IncomeRecord; data: IncomeData; timeZone: string; t: Tr; lang: Lang; onDone: () => void }) {
  const save = useServerFn(correctIncomeFn);
  const refresh = useRefreshAccounting();
  const [action, setAction] = useState<"replace" | "cancel">("replace");
  const [value, setValue] = useState<EntryValue>({
    sourceId: record.sourceId ?? "", categoryId: record.categoryId ?? "", amount: record.amount ?? "", currency: record.currency ?? data.reportingCurrency,
    date: dayOf(record.occurredAt, timeZone), reference: record.sourceRef ?? "", note: record.note ?? "",
  });
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(IDLE);
  const automatic = useMemo(() => new Set(data.connections.map((c) => c.sourceId).filter((id): id is string => Boolean(id))), [data.connections]);
  const sources = useMemo(() => data.sources.filter((s) => (s.active && !automatic.has(s.id)) || s.id === record.sourceId), [data.sources, automatic, record.sourceId]);
  const categories = useMemo(() => data.categories.filter((c) => c.active || c.id === record.categoryId), [data.categories, record.categoryId]);
  const entry = action === "replace" ? entryOf(value) : null;
  const ready = reason.trim().length >= 3 && confirmed && (action === "cancel" || entry !== null);
  async function submit() {
    if (!ready) return;
    setBusy(true);
    setStatus(IDLE);
    try {
      const result = await save({ data: { recordId: record.id, action, reason: reason.trim(), entry } });
      if (result.ok) { await refresh(); onDone(); } else { setStatus({ kind: "error", code: result.code }); }
    } catch {
      setStatus({ kind: "error", code: "failed" });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mt-3 space-y-3 rounded-xl border border-border/60 bg-background/60 p-3">
      <div className="space-y-1.5">
        {(["replace", "cancel"] as const).map((a) => (
          <label key={a} className="flex items-start gap-2 text-sm text-foreground">
            <input type="radio" name={`correct-${record.id}`} className="mt-0.5 h-4 w-4 shrink-0" checked={action === a} onChange={() => { setAction(a); setConfirmed(false); }} />
            <span className="min-w-0">{t(`correct_${a}`)}</span>
          </label>
        ))}
      </div>
      {action === "replace" && <EntryFields value={value} onChange={(next) => { setValue(next); setConfirmed(false); }} sources={sources} categories={categories} t={t} lang={lang} />}
      <Field label={t("correct_reason")}>
        <textarea className={area} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <label className="flex items-start gap-2 text-sm text-foreground">
        <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
        <span className="min-w-0">{t("correct_confirm")}</span>
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={primaryButton} disabled={busy || !ready} onClick={() => void submit()}>{t("correct_save")}</button>
        <button type="button" className={plainButton} disabled={busy} onClick={onDone}>{t("cancel")}</button>
        <StatusLine status={status} t={t} />
      </div>
    </div>
  );
}

function RecordCard({ record, data, timeZone, t, lang }: { record: IncomeRecord; data: IncomeData; timeZone: string; t: Tr; lang: Lang }) {
  const [correcting, setCorrecting] = useState(false);
  const source = data.sources.find((s) => s.id === record.sourceId)?.name ?? null;
  const category = data.categories.find((c) => c.id === record.categoryId)?.name ?? null;
  const out = record.isVoid || record.correctedBy !== null;
  const mayCorrect = correctable(record) && hasAccounting(data.rights, "correct_records");
  return (
    <li className={`rounded-xl border border-border/60 bg-background/60 p-3 ${out ? "opacity-70" : ""}`}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
        <div className="min-w-0">
          <p className={`text-sm font-medium tabular-nums text-foreground ${out ? "line-through" : ""}`}>
            {record.amount !== null && record.currency ? `${record.amount} ${record.currency}` : t("amount_unknown")}
          </p>
          <p className={hint}>{when(record.occurredAt, lang, timeZone)} · {source ?? t("no_source")}{category ? ` · ${category}` : ""}</p>
        </div>
        <div className="flex flex-wrap justify-end gap-1">
          <Badge tone={record.nature === "monetary_income" ? "good" : "muted"}>{t(`nature_${record.nature}`)}</Badge>
          <Badge tone="muted">{t(record.origin === "manual" ? "origin_manual" : "origin_imported")}</Badge>
          {record.isVoid && <Badge tone="warn">{t("rec_cancellation")}</Badge>}
          {!record.isVoid && record.correctsId && <Badge tone="warn">{t("rec_correction")}</Badge>}
          {record.correctedBy && <Badge tone="bad">{t("rec_corrected")}</Badge>}
        </div>
      </div>
      <dl className="mt-2 grid gap-x-4 gap-y-1 text-xs text-muted-foreground sm:grid-cols-2">
        {record.sourceRef && <div className="min-w-0 break-words"><dt className="inline">{t("rec_reference")}: </dt><dd className="inline text-foreground">{record.sourceRef}</dd></div>}
        {record.taxAmount !== null && record.currency && <div><dt className="inline">{t("rec_tax")}: </dt><dd className="inline text-foreground">{record.taxAmount} {record.currency}</dd></div>}
        {record.customerId && <div className="min-w-0 break-all"><dt className="inline">{t("rec_customer")}: </dt><dd className="inline text-foreground">{record.customerId}</dd></div>}
        <div className="min-w-0 break-words"><dt className="inline">{t("rec_by")}: </dt><dd className="inline text-foreground">{record.createdBy ?? t("rec_system")} · {when(record.createdAt, lang, timeZone)}</dd></div>
        {record.reason && <div className="min-w-0 break-words sm:col-span-2"><dt className="inline">{t("rec_reason")}: </dt><dd className="inline text-foreground">{record.reason}</dd></div>}
        {record.note && <div className="min-w-0 break-words sm:col-span-2"><dd className="text-foreground">{record.note}</dd></div>}
      </dl>
      {!record.isVoid && record.correctedBy === null && (
        <ConversionLine recordId={record.id} amount={record.amount} currency={record.currency} reportingCurrency={data.reportingCurrency}
          today={data.today} timeZone={timeZone} t={t} lang={lang} />
      )}
      <SupportingDocs target={recordTarget(record.id)} rights={data.rights} sources={data.sources} t={t}
        defaults={{ sourceId: record.sourceId ?? "", documentDate: dayOf(record.occurredAt, timeZone), amount: record.amount ?? "", currency: record.currency ?? "", number: record.sourceRef ?? "" }} />
      {mayCorrect && !correcting && <button type="button" className={`${plainButton} mt-2`} onClick={() => setCorrecting(true)}>{t("correct_open")}</button>}
      {mayCorrect && correcting && <CorrectForm record={record} data={data} timeZone={timeZone} t={t} lang={lang} onDone={() => setCorrecting(false)} />}
    </li>
  );
}

export function IncomeRecords({ data, t, lang }: { data: IncomeData; t: Tr; lang: Lang }) {
  const load = useServerFn(loadIncomeRecordsFn);
  const [open, setOpen] = useState(false);
  const [nature, setNature] = useState<IncomeNature | null>(null);
  const [origin, setOrigin] = useState<Origin | null>(null);
  const q = useInfiniteQuery({
    queryKey: [...ACCOUNTING_KEY, "income-records", data.from, data.to, nature, origin],
    queryFn: ({ pageParam }): Promise<AccountingRead<IncomeRecordsPage>> => load({ data: {
      from: data.from, to: data.to, nature, origin, sourceId: null, categoryId: null, currency: null, before: pageParam,
    } }),
    initialPageParam: null as Cursor,
    getNextPageParam: (last): Cursor | undefined => {
      if (!last.ok || !last.data.more) return undefined;
      const tail = last.data.rows[last.data.rows.length - 1];
      return tail ? { at: tail.occurredAt, id: tail.id } : undefined;
    },
    enabled: open, staleTime: 0, retry: false,
  });
  const pages = q.data?.pages ?? [];
  const failed = pages.find((p) => !p.ok);
  const rows = pages.flatMap((p) => (p.ok ? p.data.rows : []));
  const first = pages[0];
  const timeZone = first && first.ok ? first.data.timeZone : data.timeZone;
  return (
    <section className={`${card} space-y-3`}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
        <h2 className={heading}>{t("details_title")}</h2>
        <button type="button" className={plainButton} aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? t("details_hide") : t("details_show")}</button>
      </div>
      {open && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("filter_type")}>
              <select className={wide} value={nature ?? ""} onChange={(e) => setNature(isIncomeNature(e.target.value) ? e.target.value : null)}>
                <option value="">{t("filter_all")}</option>
                {INCOME_NATURES.map((n) => <option key={n} value={n}>{t(`nature_${n}`)}</option>)}
              </select>
            </Field>
            <Field label={t("filter_origin")}>
              <select className={wide} value={origin ?? ""} onChange={(e) => setOrigin(e.target.value === "manual" || e.target.value === "imported" ? e.target.value : null)}>
                <option value="">{t("filter_all")}</option>
                <option value="manual">{t("origin_manual")}</option>
                <option value="imported">{t("origin_imported")}</option>
              </select>
            </Field>
          </div>
          <p className={hint}>{data.from} — {data.to} · {t("correct_auto_note")}</p>
          {q.isPending ? <p className={hint}>{t("loading")}</p>
            : q.isError || failed ? (
              <div role="alert" className="text-sm text-destructive">
                <p>{t(failed && !failed.ok && failed.code === "forbidden" ? "forbidden" : "unavailable")}</p>
                <button type="button" className={`${plainButton} mt-2`} onClick={() => void q.refetch()}>{t("retry")}</button>
              </div>
            ) : rows.length === 0 ? <p className={hint}>{t("details_none")}</p> : (
              <>
                <ul className="space-y-2">
                  <DocsScope targets={rows.map((r) => recordTarget(r.id))}>
                    {rows.map((r) => <RecordCard key={r.id} record={r} data={data} timeZone={timeZone} t={t} lang={lang} />)}
                  </DocsScope>
                </ul>
                {q.hasNextPage && (
                  <button type="button" className={plainButton} disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
                    {q.isFetchingNextPage ? t("loading") : t("load_more")}
                  </button>
                )}
              </>
            )}
        </>
      )}
    </section>
  );
}
