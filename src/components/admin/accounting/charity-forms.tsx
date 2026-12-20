// Accounting: entering and correcting an actual charity bank transfer (Order 35.3). The transfer is made
// outside the website, through the company's bank; here it is only written down by an authorized person.
// Nothing is paid, no bank is contacted, and no collection, confirmation, wallet or public report changes.
// The server checks the right and every value again and keeps the original record of a correction.
import { useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";

import { CodeSelect } from "@/components/admin/charity/code-select";
import { addCharityTransferFn, correctCharityTransferFn } from "@/lib/accounting/charity.functions";
import { allocationsFit, type CharityFoundation, type CharityTransferFields, type TransferRecord } from "@/lib/accounting/charity";
import { AMOUNT_TEXT, isDateText } from "@/lib/accounting/income";
import { codeOptions } from "@/lib/charity/reference-data";
import type { Lang } from "@/lib/i18n/types";

import { dayOf, when } from "./income-records";
import {
  Field, IDLE, StatusLine, area, card, heading, hint, plainButton, primaryButton, useRefreshAccounting, wide, type Status, type Tr,
} from "./shared";

const box = "mt-3 space-y-3 rounded-xl border border-border/60 bg-background/60 p-3";
const amountOf = (text: string): string | null => {
  const amount = text.trim().replace(",", ".");
  return AMOUNT_TEXT.test(amount) && !/^0+(\.0+)?$/.test(amount) ? amount : null;
};

/** A completed collection the transfer may belong to, with its confirmations in force. */
export interface CollectionChoice { id: string; number: number; confirmations: { id: string; credits: number; confirmedAt: string }[] }
export interface TransferValue {
  sourceId: string; country: string; date: string; amount: string; currency: string; reference: string; purpose: string; note: string;
  documentRef: string;
  /** Collection id → the part of the transfer that belongs to it, as typed. */
  parts: Record<string, string>;
  confirmations: string[];
}
export const emptyTransfer = (currency: string, date: string): TransferValue => ({
  sourceId: "", country: "", date, amount: "", currency, reference: "", purpose: "", note: "", documentRef: "", parts: {}, confirmations: [],
});

/** The entry as the server takes it, or null while something required is missing or does not fit. */
export function transferOf(v: TransferValue, confirmSimilar: boolean): CharityTransferFields | null {
  const amount = amountOf(v.amount);
  if (!v.sourceId || amount === null || !/^[A-Z]{3}$/.test(v.currency) || !isDateText(v.date)) return null;
  if (!v.reference.trim() || !v.purpose.trim() || (v.country !== "" && !/^[A-Z]{2}$/.test(v.country))) return null;
  const allocations: { collectionId: string; amount: string }[] = [];
  for (const [collectionId, text] of Object.entries(v.parts)) {
    const part = amountOf(text);
    if (part === null) return null;
    allocations.push({ collectionId, amount: part });
  }
  if (!allocationsFit(amount, allocations)) return null;
  return {
    sourceId: v.sourceId, country: v.country || null, date: v.date, amount, currency: v.currency, reference: v.reference.trim(),
    purpose: v.purpose.trim(), note: v.note.trim() || null, documentRef: v.documentRef.trim() || null, allocations,
    confirmations: v.confirmations, confirmSimilar,
  };
}

function Tick({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <label className="flex items-start gap-2 text-sm text-foreground">
      <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="min-w-0">{label}</span>
    </label>
  );
}

export function TransferFields({ value, onChange, foundations, collections, timeZone, t, lang }: {
  value: TransferValue; onChange: (next: TransferValue) => void; foundations: Pick<CharityFoundation, "id" | "name">[];
  collections: CollectionChoice[]; timeZone: string; t: Tr; lang: Lang;
}) {
  const set = (patch: Partial<TransferValue>) => onChange({ ...value, ...patch });
  const currencies = useMemo(() => codeOptions("currency", lang, value.currency), [lang, value.currency]);
  const countries = useMemo(() => codeOptions("country", lang, value.country), [lang, value.country]);
  const toggle = (c: CollectionChoice, on: boolean) => {
    const parts = { ...value.parts };
    if (on) {
      // The first collection chosen starts with the whole transfer; the person changes it for a transfer of several collections.
      parts[c.id] = Object.keys(parts).length === 0 ? value.amount.trim() : "";
      set({ parts });
    } else {
      delete parts[c.id];
      const own = new Set(c.confirmations.map((k) => k.id));
      set({ parts, confirmations: value.confirmations.filter((id) => !own.has(id)) });
    }
  };
  const tickConfirmation = (id: string, on: boolean) =>
    set({ confirmations: on ? [...value.confirmations.filter((x) => x !== id), id] : value.confirmations.filter((x) => x !== id) });
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("ch_f_foundation")}>
          <select className={wide} value={value.sourceId} onChange={(e) => set({ sourceId: e.target.value })}>
            <option value="">{t("choose")}</option>
            {foundations.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </Field>
        <Field label={t("ch_f_country")}>
          <CodeSelect label={t("ch_f_country")} value={value.country} options={countries} onChange={(country) => set({ country })} t={t} />
        </Field>
        <Field label={t("ch_f_date")}>
          <input type="date" className={wide} value={value.date} onChange={(e) => set({ date: e.target.value })} />
        </Field>
        <Field label={t("ch_f_reference")}>
          <input className={wide} maxLength={200} value={value.reference} onChange={(e) => set({ reference: e.target.value })} />
        </Field>
        <Field label={t("ch_f_amount")}>
          <input className={wide} inputMode="decimal" maxLength={18} value={value.amount} onChange={(e) => set({ amount: e.target.value })} />
        </Field>
        <Field label={t("field_currency")}>
          <CodeSelect label={t("field_currency")} value={value.currency} options={currencies} onChange={(currency) => set({ currency })} t={t} />
        </Field>
      </div>
      <Field label={t("ch_f_purpose")}>
        <textarea className={area} rows={2} maxLength={500} value={value.purpose} onChange={(e) => set({ purpose: e.target.value })} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("ch_f_document")} note={t("ch_f_document_note")}>
          <input className={wide} maxLength={200} value={value.documentRef} onChange={(e) => set({ documentRef: e.target.value })} />
        </Field>
        <Field label={t("field_note")}>
          <textarea className={area} rows={2} maxLength={1000} value={value.note} onChange={(e) => set({ note: e.target.value })} />
        </Field>
      </div>
      <fieldset className="space-y-2">
        <legend className="text-xs text-muted-foreground">{t("ch_f_collections")}</legend>
        <p className={hint}>{t("ch_f_collections_note")}</p>
        {collections.length === 0 ? <p className={hint}>{t("ch_no_collections")}</p> : (
          <ul className="space-y-2">
            {collections.map((c) => {
              const chosen = c.id in value.parts;
              return (
                <li key={c.id} className="rounded-lg border border-border/60 p-2">
                  <Tick checked={chosen} onChange={(on) => toggle(c, on)} label={`${t("ch_collection")} №${c.number}`} />
                  {chosen && (
                    <div className="mt-2 space-y-2 pl-6">
                      <div className="sm:max-w-xs">
                        <Field label={`${t("ch_f_part")}${value.currency ? ` (${value.currency})` : ""}`}>
                          <input className={wide} inputMode="decimal" maxLength={18} value={value.parts[c.id] ?? ""}
                            onChange={(e) => set({ parts: { ...value.parts, [c.id]: e.target.value } })} />
                        </Field>
                      </div>
                      {c.confirmations.length > 0 && (
                        <div className="space-y-1">
                          <p className={hint}>{t("ch_f_confirmations")}</p>
                          {c.confirmations.map((k) => (
                            <Tick key={k.id} checked={value.confirmations.includes(k.id)} onChange={(on) => tickConfirmation(k.id, on)}
                              label={`${when(k.confirmedAt, lang, timeZone)} · ${k.credits} ${t("ch_credits")}`} />
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </fieldset>
    </div>
  );
}

/** A new charity bank transfer record. One key per distinct entry: sending it again gives the same record. */
export function NewTransfer({ foundations, collections, currency, today, timeZone, t, lang }: {
  foundations: CharityFoundation[]; collections: CollectionChoice[]; currency: string; today: string; timeZone: string; t: Tr; lang: Lang;
}) {
  const save = useServerFn(addCharityTransferFn);
  const refresh = useRefreshAccounting();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState<TransferValue>(() => emptyTransfer(currency, today));
  const [confirmed, setConfirmed] = useState(false);
  // Set after the server found a transfer with the same foundation, day and amount: the person must say it is another one.
  const [similar, setSimilar] = useState<"no" | "ask" | "yes">("no");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(IDLE);
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  const active = useMemo(() => foundations.filter((f) => f.active), [foundations]);
  const entry = transferOf(value, similar === "yes");
  const ready = entry !== null && confirmed && similar !== "ask";
  const change = (next: TransferValue) => { setValue(next); setConfirmed(false); setSimilar("no"); };
  async function submit() {
    if (!entry || !ready) return;
    const signature = JSON.stringify({ ...entry, confirmSimilar: false });
    if (attempt.current?.signature !== signature) attempt.current = { signature, key: crypto.randomUUID() };
    setBusy(true);
    setStatus(IDLE);
    try {
      const result = await save({ data: { ...entry, clientKey: attempt.current.key } });
      if (result.ok) {
        attempt.current = null;
        setValue(emptyTransfer(currency, today));
        setConfirmed(false);
        setSimilar("no");
        setStatus({ kind: "saved" });
        await refresh();
      } else {
        if (result.code === "similar_exists") setSimilar("ask");
        setStatus({ kind: "error", code: result.code });
      }
    } catch {
      setStatus({ kind: "error", code: "failed" });
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className={`${card} space-y-3`}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
        <h2 className={heading}>{t("ch_new_title")}</h2>
        <button type="button" className={plainButton} aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? t("cancel") : t("ch_new_open")}</button>
      </div>
      <StatusLine status={status} t={t} />
      {open && (active.length === 0 ? <p className={hint}>{t("ch_need_foundation")}</p> : (
        <>
          <TransferFields value={value} onChange={change} foundations={active} collections={collections} timeZone={timeZone} t={t} lang={lang} />
          <p className={hint}>{t("ch_new_note")}</p>
          {similar !== "no" && <Tick checked={similar === "yes"} onChange={(on) => setSimilar(on ? "yes" : "ask")} label={t("ch_similar_confirm")} />}
          <Tick checked={confirmed} disabled={!entry} onChange={setConfirmed} label={t("ch_new_confirm")} />
          <button type="button" className={primaryButton} disabled={busy || !ready} onClick={() => void submit()}>{t("ch_new_save")}</button>
        </>
      ))}
    </section>
  );
}

/** A correction or a cancellation of a transfer entry by a new linked record, with a reason. */
export function CorrectTransferForm({ record, foundations, collections, timeZone, t, lang, onDone }: {
  record: TransferRecord; foundations: CharityFoundation[]; collections: CollectionChoice[]; timeZone: string; t: Tr; lang: Lang; onDone: () => void;
}) {
  const save = useServerFn(correctCharityTransferFn);
  const refresh = useRefreshAccounting();
  const [action, setAction] = useState<"replace" | "cancel">("replace");
  const [value, setValue] = useState<TransferValue>(() => ({
    sourceId: record.sourceId ?? "", country: record.details?.country ?? "", date: dayOf(record.occurredAt, timeZone),
    amount: record.amount ?? "", currency: record.currency ?? "", reference: record.sourceRef ?? "", purpose: record.details?.purpose ?? "",
    note: record.note ?? "", documentRef: record.details?.documentRef ?? "",
    parts: Object.fromEntries((record.details?.allocations ?? []).map((a) => [a.collectionId, a.amount])),
    // A confirmation corrected since is not carried over: the person chooses again what this transfer answers.
    confirmations: (record.details?.confirmations ?? []).filter((k) => k.correctedAt === null).map((k) => k.id),
  }));
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [similar, setSimilar] = useState<"no" | "ask" | "yes">("no");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(IDLE);
  // The record's own foundation and collections stay choosable, even when deactivated or on another page of the list.
  const choices = useMemo(() => foundations.filter((f) => f.active || f.id === record.sourceId), [foundations, record.sourceId]);
  const all = useMemo(() => {
    const known = new Set(collections.map((c) => c.id));
    const own: CollectionChoice[] = (record.details?.allocations ?? []).filter((a) => !known.has(a.collectionId)).map((a) => ({
      id: a.collectionId, number: a.number,
      confirmations: (record.details?.confirmations ?? []).filter((k) => k.collectionId === a.collectionId && k.correctedAt === null)
        .map((k) => ({ id: k.id, credits: k.credits, confirmedAt: k.confirmedAt })),
    }));
    return [...collections, ...own].sort((a, b) => b.number - a.number);
  }, [collections, record.details]);
  const entry = action === "replace" ? transferOf(value, similar === "yes") : null;
  const ready = reason.trim().length >= 3 && confirmed && similar !== "ask" && (action === "cancel" || entry !== null);
  async function submit() {
    if (!ready) return;
    setBusy(true);
    setStatus(IDLE);
    try {
      const result = await save({ data: { recordId: record.id, action, reason: reason.trim(), entry } });
      if (result.ok) { await refresh(); onDone(); } else {
        if (result.code === "similar_exists") setSimilar("ask");
        setStatus({ kind: "error", code: result.code });
      }
    } catch {
      setStatus({ kind: "error", code: "failed" });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={box}>
      <div className="space-y-1.5">
        {(["replace", "cancel"] as const).map((a) => (
          <label key={a} className="flex items-start gap-2 text-sm text-foreground">
            <input type="radio" name={`ch-correct-${record.id}`} className="mt-0.5 h-4 w-4 shrink-0" checked={action === a} onChange={() => { setAction(a); setConfirmed(false); }} />
            <span className="min-w-0">{t(`correct_${a}`)}</span>
          </label>
        ))}
      </div>
      {action === "replace" && (
        <TransferFields value={value} onChange={(next) => { setValue(next); setConfirmed(false); setSimilar("no"); }} foundations={choices}
          collections={all} timeZone={timeZone} t={t} lang={lang} />
      )}
      <Field label={t("correct_reason")}>
        <textarea className={area} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <p className={hint}>{t("ch_correct_note")}</p>
      {similar !== "no" && action === "replace" && <Tick checked={similar === "yes"} onChange={(on) => setSimilar(on ? "yes" : "ask")} label={t("ch_similar_confirm")} />}
      <Tick checked={confirmed} onChange={setConfirmed} label={t("correct_confirm")} />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={primaryButton} disabled={busy || !ready} onClick={() => void submit()}>{t("correct_save")}</button>
        <button type="button" className={plainButton} disabled={busy} onClick={onDone}>{t("cancel")}</button>
        <StatusLine status={status} t={t} />
      </div>
    </div>
  );
}
