// Accounting: the documented conversion of one record into the reporting currency (Order 35.5). A person
// enters the rate, its date and its source from a document; the converted amount follows from them. Nothing
// is looked up or assumed, the record itself never changes, and every earlier entry stays in the history.
import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";

import { isDateText } from "@/lib/accounting/income";
import { RATE_TEXT, convertedAmount, type ConversionData } from "@/lib/accounting/overview";
import { loadConversionFn, setConversionFn } from "@/lib/accounting/overview.functions";
import type { Lang } from "@/lib/i18n/types";

import { when } from "./income-records";
import { Field, IDLE, Loaded, StatusLine, area, dangerButton, hint, plainButton, primaryButton, useAccountingQuery, useRefreshAccounting, wide, type Status, type Tr } from "./shared";

function Panel({ recordId, data, today, timeZone, t, lang }: { recordId: string; data: ConversionData; today: string; timeZone: string; t: Tr; lang: Lang }) {
  const save = useServerFn(setConversionFn);
  const refresh = useRefreshAccounting();
  const [rate, setRate] = useState("");
  const [rateDate, setRateDate] = useState(today);
  const [source, setSource] = useState("");
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(IDLE);
  const has = data.current !== null;
  const may = data.inForce && data.amount !== null && (has ? data.canCorrect : data.canEnter);
  const value = rate.trim().replace(",", ".");
  const result = data.amount !== null && RATE_TEXT.test(value) ? convertedAmount(data.amount, value) : null;
  const reasonOk = !has || reason.trim().length >= 3;
  const ready = result !== null && isDateText(rateDate) && rateDate <= today && source.trim().length > 0 && reasonOk && confirmed;
  const touch = () => setConfirmed(false);
  async function send(action: "set" | "cancel") {
    setBusy(true);
    setStatus(IDLE);
    try {
      const answer = await save({ data: {
        recordId, action, rate: action === "set" ? value : null, rateDate: action === "set" ? rateDate : null,
        rateSource: action === "set" ? source.trim() : null, reason: reason.trim() || null,
      } });
      setStatus(answer.ok ? { kind: "saved" } : { kind: "error", code: answer.code });
      if (answer.ok) await refresh();
    } catch {
      setStatus({ kind: "error", code: "failed" });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-2 rounded-xl border border-border/60 bg-background/60 p-3">
      {data.current ? (
        <p className="text-sm text-foreground">
          {data.amount} {data.currency} = {data.current.amount} {data.current.currency}
          <span className={hint}> · {t("conv_rate")} {data.current.rate} · {data.current.rateDate} · {data.current.rateSource}</span>
        </p>
      ) : <p className={hint}>{t("conv_none")}</p>}
      {!data.inForce && <p className={hint}>{t("err_conv_not_in_force")}</p>}
      {may && (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={`${t("conv_rate_field")} (1 ${data.currency ?? ""} = ? ${data.reportingCurrency})`}>
              <input className={wide} inputMode="decimal" maxLength={21} value={rate} onChange={(e) => { setRate(e.target.value); touch(); }} />
            </Field>
            <Field label={t("conv_rate_date")}>
              <input type="date" className={wide} max={today} value={rateDate} onChange={(e) => { setRateDate(e.target.value); touch(); }} />
            </Field>
            <Field label={t("conv_rate_source")}>
              <input className={wide} maxLength={200} value={source} onChange={(e) => { setSource(e.target.value); touch(); }} />
            </Field>
          </div>
          {has && (
            <Field label={t("conv_reason")}>
              <textarea className={area} rows={2} maxLength={500} value={reason} onChange={(e) => { setReason(e.target.value); touch(); }} />
            </Field>
          )}
          <p className={hint}>
            {result !== null ? `${t("conv_result")}: ${result} ${data.reportingCurrency}. ` : ""}{t("conv_rule")}
          </p>
          <label className="flex items-start gap-2 text-sm text-foreground">
            <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
            <span className="min-w-0">{t("conv_confirm")}</span>
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={primaryButton} disabled={busy || !ready} onClick={() => void send("set")}>{t(has ? "conv_replace" : "conv_save")}</button>
            {has && <button type="button" className={dangerButton} disabled={busy || reason.trim().length < 3 || !confirmed} onClick={() => void send("cancel")}>{t("conv_cancel")}</button>}
          </div>
        </>
      )}
      <StatusLine status={status} t={t} />
      {data.history.length > 0 && (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">{t("conv_history")} ({data.history.length})</summary>
          <ul className="mt-1 space-y-1">
            {data.history.map((h) => (
              <li key={h.id} className="break-words">
                {when(h.createdAt, lang, timeZone)} · {h.createdBy ?? "—"} · {h.isVoid ? t("conv_cancelled") : `${h.amount ?? "?"} ${h.currency ?? ""} · ${t("conv_rate")} ${h.rate ?? "?"} · ${h.rateDate ?? ""} · ${h.rateSource ?? ""}`}
                {h.reason ? ` · ${t("rec_reason")}: ${h.reason}` : ""}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/** Shown under a record whose amount is in another currency than the reporting one. Loads only when opened. */
export function ConversionLine({ recordId, amount, currency, reportingCurrency, today, timeZone, t, lang }: {
  recordId: string; amount: string | null; currency: string | null; reportingCurrency: string; today: string; timeZone: string; t: Tr; lang: Lang;
}) {
  const load = useServerFn(loadConversionFn);
  const [open, setOpen] = useState(false);
  const q = useAccountingQuery(["conversion", recordId], () => load({ data: { recordId } }), open);
  if (amount === null || currency === null || currency === reportingCurrency) return null;
  return (
    <div className="mt-2 space-y-2">
      <button type="button" className={plainButton} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {t("conv_open")} {reportingCurrency}
      </button>
      {open && <Loaded q={q} t={t}>{(data) => <Panel key={data.history[0]?.id ?? "none"} recordId={recordId} data={data} today={today} timeZone={timeZone} t={t} lang={lang} />}</Loaded>}
    </div>
  );
}
