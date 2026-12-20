// Accounting: registering a financial document and correcting its details (Order 35.4). The file is read in
// the browser only to measure it (size, SHA-256, first bytes); it is sent to the server once, unchanged.
// Uploading never creates a transaction, changes an amount or confirms an expense.
import { useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";

import {
  DOCUMENT_ACCEPT, DOCUMENT_HARD_MAX_MB, DOCUMENT_TYPES, MB, contentFits, extOf, sha256Hex, sizeText,
  type DocTarget, type DocumentMeta, type DocumentRow,
} from "@/lib/accounting/documents";
import { linkDocumentFn, registerDocumentFn, storeDocumentFileFn, updateDocumentFn } from "@/lib/accounting/documents.functions";
import { AMOUNT_TEXT, isDateText } from "@/lib/accounting/income";

import { Field, IDLE, StatusLine, area, hint, plainButton, primaryButton, useRefreshAccounting, wide, type Status, type Tr } from "./shared";

export interface SourceOption { id: string; name: string; active?: boolean }
export interface MetaForm {
  docType: string; title: string; number: string; issuer: string; sourceId: string; documentDate: string;
  periodStart: string; periodEnd: string; amount: string; currency: string; note: string;
}
export const emptyMeta = (defaults?: Partial<MetaForm>): MetaForm => ({
  docType: "", title: "", number: "", issuer: "", sourceId: "", documentDate: "", periodStart: "", periodEnd: "", amount: "", currency: "", note: "",
  ...defaults,
});
export const metaFormOf = (d: DocumentMeta): MetaForm => ({
  docType: d.docType, title: d.title, number: d.number ?? "", issuer: d.issuer ?? "", sourceId: d.sourceId ?? "",
  documentDate: d.documentDate ?? "", periodStart: d.periodStart ?? "", periodEnd: d.periodEnd ?? "",
  amount: d.amount ?? "", currency: d.currency ?? "", note: d.note ?? "",
});
/** The form as the server wants it, or the reason it cannot be sent. Nothing is filled in for the person. */
export function metaOf(f: MetaForm): { ok: true; meta: DocumentMeta } | { ok: false; code: string } {
  const amount = f.amount.trim().replace(",", ".");
  const currency = f.currency.trim().toUpperCase();
  if (!/^[a-z][a-z0-9_]{1,39}$/.test(f.docType)) return { ok: false, code: "doc_invalid_type" };
  if (f.title.trim().length < 1) return { ok: false, code: "doc_invalid_title" };
  if (f.documentDate !== "" && !isDateText(f.documentDate)) return { ok: false, code: "doc_invalid_date" };
  if ((f.periodStart === "") !== (f.periodEnd === "") || (f.periodStart !== "" && (!isDateText(f.periodStart) || !isDateText(f.periodEnd) || f.periodStart > f.periodEnd))) {
    return { ok: false, code: "doc_invalid_period" };
  }
  if ((amount === "") !== (currency === "") || (amount !== "" && (!AMOUNT_TEXT.test(amount) || !/^[A-Z]{3}$/.test(currency)))) {
    return { ok: false, code: "doc_invalid_amount" };
  }
  return { ok: true, meta: {
    docType: f.docType, title: f.title.trim(), number: f.number.trim() || null, issuer: f.issuer.trim() || null, sourceId: f.sourceId || null,
    documentDate: f.documentDate || null, periodStart: f.periodStart || null, periodEnd: f.periodEnd || null,
    amount: amount || null, currency: currency || null, note: f.note.trim() || null,
  } };
}

/** The name of a kind of document; a key added later without its text is shown as it is stored. */
export const typeName = (t: Tr, key: string): string => {
  const label = t(`doc_type_${key}`);
  return label === `doc_type_${key}` ? key : label;
};

export function MetaFields({ value, onChange, sources, t }: { value: MetaForm; onChange: (next: MetaForm) => void; sources: SourceOption[]; t: Tr }) {
  const set = (patch: Partial<MetaForm>) => onChange({ ...value, ...patch });
  const types: string[] = [...DOCUMENT_TYPES];
  if (value.docType !== "" && !types.includes(value.docType)) types.push(value.docType);
  const choices = sources.filter((s) => s.active !== false || s.id === value.sourceId);
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("doc_field_type")}>
          <select className={wide} value={value.docType} onChange={(e) => set({ docType: e.target.value })}>
            <option value="">{t("choose")}</option>
            {types.map((k) => <option key={k} value={k}>{typeName(t, k)}</option>)}
          </select>
        </Field>
        <Field label={t("doc_field_title")}>
          <input className={wide} maxLength={200} value={value.title} onChange={(e) => set({ title: e.target.value })} />
        </Field>
        <Field label={t("doc_field_number")}>
          <input className={wide} maxLength={120} value={value.number} onChange={(e) => set({ number: e.target.value })} />
        </Field>
        <Field label={t("doc_field_date")}>
          <input type="date" className={wide} value={value.documentDate} onChange={(e) => set({ documentDate: e.target.value })} />
        </Field>
        <Field label={t("doc_field_source")} note={t("doc_field_source_note")}>
          <select className={wide} value={value.sourceId} onChange={(e) => set({ sourceId: e.target.value })}>
            <option value="">{t("doc_none")}</option>
            {choices.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
        <Field label={t("doc_field_issuer")}>
          <input className={wide} maxLength={200} value={value.issuer} onChange={(e) => set({ issuer: e.target.value })} />
        </Field>
        <Field label={t("doc_field_period_from")}>
          <input type="date" className={wide} value={value.periodStart} onChange={(e) => set({ periodStart: e.target.value })} />
        </Field>
        <Field label={t("doc_field_period_to")}>
          <input type="date" className={wide} value={value.periodEnd} onChange={(e) => set({ periodEnd: e.target.value })} />
        </Field>
        <Field label={t("doc_field_amount")} note={t("doc_field_amount_note")}>
          <input className={wide} inputMode="decimal" maxLength={18} value={value.amount} onChange={(e) => set({ amount: e.target.value })} />
        </Field>
        <Field label={t("field_currency")}>
          <input className={wide} maxLength={3} value={value.currency} onChange={(e) => set({ currency: e.target.value.toUpperCase() })} />
        </Field>
      </div>
      <Field label={t("field_note")}>
        <textarea className={area} rows={2} maxLength={2000} value={value.note} onChange={(e) => set({ note: e.target.value })} />
      </Field>
    </div>
  );
}

type Phase = "idle" | "reading" | "registering" | "sending";

/**
 * One document: its details and its file. `targets` attaches it to the records the person came from;
 * `replacesId` stores it as the replacement of another document, which stays as it is.
 */
export function DocumentUploadForm({ t, sources, maxMb, targets, defaults, replacesId, onDone }: {
  t: Tr; sources: SourceOption[]; maxMb?: number | undefined; targets?: DocTarget[] | undefined; defaults?: Partial<MetaForm> | undefined;
  replacesId?: string | undefined; onDone?: (() => void) | undefined;
}) {
  const register = useServerFn(registerDocumentFn);
  const store = useServerFn(storeDocumentFileFn);
  const link = useServerFn(linkDocumentFn);
  const refresh = useRefreshAccounting();
  const [meta, setMeta] = useState<MetaForm>(() => emptyMeta(defaults));
  const [file, setFile] = useState<File | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [status, setStatus] = useState<Status>(IDLE);
  const [limit, setLimit] = useState(maxMb ?? DOCUMENT_HARD_MAX_MB);
  const [duplicate, setDuplicate] = useState<string | null>(null);
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  const ext = file ? extOf(file.name) : null;
  const tooLarge = file !== null && file.size > limit * MB;
  const fileProblem = file === null ? null : ext === null ? "doc_bad_type" : file.size < 1 ? "doc_invalid_file" : tooLarge ? "doc_too_large" : null;
  const busy = phase !== "idle";

  function choose(next: File | null) {
    setFile(next);
    setStatus(IDLE);
    setDuplicate(null);
    if (next && meta.title.trim() === "") setMeta((m) => ({ ...m, title: next.name.replace(/\.[A-Za-z0-9]{2,5}$/, "").slice(0, 200) }));
  }

  async function submit() {
    if (!file || !ext || fileProblem) return;
    const checked = metaOf(meta);
    if (!checked.ok) { setStatus({ kind: "error", code: checked.code }); return; }
    setStatus(IDLE);
    setDuplicate(null);
    try {
      setPhase("reading");
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!contentFits(bytes, ext)) { setStatus({ kind: "error", code: "doc_bad_content" }); return; }
      const sha256 = await sha256Hex(bytes);
      // The same details and the same file are one attempt: a repeated click or a retry registers nothing twice.
      const signature = `${sha256}|${JSON.stringify(checked.meta)}|${replacesId ?? ""}`;
      if (attempt.current?.signature !== signature) attempt.current = { signature, key: crypto.randomUUID() };
      setPhase("registering");
      const registered = await register({ data: {
        meta: checked.meta, fileName: file.name.slice(0, 255), ext, size: file.size, sha256, replacesId: replacesId ?? null,
        targets: targets ?? [], clientKey: attempt.current.key,
      } });
      if (!registered.ok) {
        if (registered.maxMb) setLimit(registered.maxMb);
        if (registered.code === "doc_duplicate" && registered.documentId) setDuplicate(registered.documentId);
        setStatus({ kind: "error", code: registered.code });
        return;
      }
      if (!registered.stored) {
        setPhase("sending");
        const body = new FormData();
        body.set("id", registered.id);
        body.set("file", file);
        const stored = await store({ data: body });
        if (!stored.ok) { setStatus({ kind: "error", code: stored.code }); await refresh(); return; }
      }
      setStatus({ kind: "saved" });
      setFile(null);
      setMeta(emptyMeta(defaults));
      attempt.current = null;
      await refresh();
      onDone?.();
    } catch {
      setStatus({ kind: "error", code: "failed" });
    } finally {
      setPhase("idle");
    }
  }

  async function attachExisting() {
    if (!duplicate || !targets || targets.length === 0) return;
    setPhase("registering");
    try {
      let failed: string | null = null;
      for (const target of targets) {
        const result = await link({ data: { documentId: duplicate, target, active: true, reason: null } });
        if (!result.ok) failed = result.code;
      }
      setStatus(failed ? { kind: "error", code: failed } : { kind: "saved" });
      if (!failed) { setDuplicate(null); setFile(null); }
      await refresh();
      if (!failed) onDone?.();
    } catch {
      setStatus({ kind: "error", code: "failed" });
    } finally {
      setPhase("idle");
    }
  }

  return (
    <div className="space-y-3 rounded-xl border border-border/60 bg-background/60 p-3">
      <Field label={t("doc_field_file")} note={`${t("doc_file_note")} ${limit} MB.`}>
        <input type="file" accept={DOCUMENT_ACCEPT} disabled={busy} className="block w-full text-sm text-foreground file:mr-3 file:rounded-md file:border file:border-border/60 file:bg-background file:px-3 file:py-1.5 file:text-xs file:text-foreground"
          onChange={(e) => choose(e.target.files?.[0] ?? null)} />
      </Field>
      {file && <p className={hint}>{file.name} · {sizeText(file.size)}</p>}
      {fileProblem && <p role="alert" className="text-xs text-destructive">{t(`err_${fileProblem}`)}{fileProblem === "doc_too_large" ? ` (${limit} MB)` : ""}</p>}
      <MetaFields value={meta} onChange={(next) => { setMeta(next); setStatus(IDLE); }} sources={sources} t={t} />
      <p className={hint}>{t(replacesId ? "doc_replace_note" : targets && targets.length > 0 ? "doc_upload_attach_note" : "doc_upload_note")}</p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={primaryButton} disabled={busy || !file || fileProblem !== null} onClick={() => void submit()}>
          {busy ? t(`doc_phase_${phase}`) : t(replacesId ? "doc_replace_save" : "doc_upload_save")}
        </button>
        {onDone && <button type="button" className={plainButton} disabled={busy} onClick={onDone}>{t("cancel")}</button>}
        <StatusLine status={status} t={t} />
      </div>
      {duplicate && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Link to="/admin/accounting/documents" search={{ doc: duplicate }} className="text-primary underline-offset-4 hover:underline">{t("doc_duplicate_open")}</Link>
          {targets && targets.length > 0 && <button type="button" className={plainButton} disabled={busy} onClick={() => void attachExisting()}>{t("doc_duplicate_attach")}</button>}
        </div>
      )}
    </div>
  );
}

export function CorrectDocumentForm({ doc, sources, t, onDone }: { doc: DocumentRow; sources: SourceOption[]; t: Tr; onDone: () => void }) {
  const save = useServerFn(updateDocumentFn);
  const refresh = useRefreshAccounting();
  const [meta, setMeta] = useState<MetaForm>(() => metaFormOf(doc));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(IDLE);
  async function submit() {
    const checked = metaOf(meta);
    if (!checked.ok) { setStatus({ kind: "error", code: checked.code }); return; }
    if (reason.trim().length < 3) { setStatus({ kind: "error", code: "reason_required" }); return; }
    setBusy(true);
    setStatus(IDLE);
    try {
      const result = await save({ data: { id: doc.id, meta: checked.meta, reason: reason.trim(), expectedVersion: doc.version } });
      setStatus(result.ok ? { kind: "saved" } : { kind: "error", code: result.code });
      if (result.ok) { await refresh(); onDone(); }
    } catch {
      setStatus({ kind: "error", code: "failed" });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-3 rounded-xl border border-border/60 bg-background/60 p-3">
      <p className={hint}>{t("doc_correct_note")}</p>
      <MetaFields value={meta} onChange={(next) => { setMeta(next); setStatus(IDLE); }} sources={sources} t={t} />
      <Field label={t("doc_field_reason")}>
        <textarea className={area} rows={2} maxLength={500} value={reason} onChange={(e) => { setReason(e.target.value); setStatus(IDLE); }} />
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={primaryButton} disabled={busy} onClick={() => void submit()}>{t("doc_correct_save")}</button>
        <button type="button" className={plainButton} disabled={busy} onClick={onDone}>{t("cancel")}</button>
        <StatusLine status={status} t={t} />
      </div>
    </div>
  );
}
