// Accounting: registering a financial document and correcting its details (Orders 35.4 and 35.4.1). The file
// is read in the browser only to measure it (size, SHA-256, first bytes), piece by piece, and is then sent
// in parts straight to the private storage. Uploading never creates a transaction, changes an amount or
// confirms an expense.
import { useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";

import { hashFile, headOf, sendParts } from "@/lib/accounting/document-upload";
import {
  DOCUMENT_ACCEPT, DOCUMENT_STORAGE_MAX_BYTES, DOCUMENT_TYPES, MB, contentFits, extOf, sizeText, targetKey,
  type DocTarget, type DocumentLink, type DocumentMeta, type DocumentRow,
} from "@/lib/accounting/documents";
import {
  assembleDocumentUploadFn, beginDocumentUploadFn, documentPartUrlsFn, linkDocumentFn, registerDocumentFn, scanDocumentFn,
  updateDocumentFn, verifyDocumentUploadFn,
} from "@/lib/accounting/documents.functions";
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

type Phase = "idle" | "reading" | "registering" | "sending" | "assembling" | "verifying" | "scanning";

/** Page controls shared by the register, the picker and the history. */
export function Pages({ page, pageSize, total, onPage, label, t }: { page: number; pageSize: number; total: number; onPage: (page: number) => void; label: string; t: Tr }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
      <span>{label}: {total} · {Math.min(page, pages)} / {pages}</span>
      <span className="flex gap-2">
        <button type="button" className={plainButton} disabled={page <= 1} onClick={() => onPage(page - 1)}>{t("doc_page_prev")}</button>
        <button type="button" className={plainButton} disabled={page >= pages} onClick={() => onPage(page + 1)}>{t("doc_page_next")}</button>
      </span>
    </div>
  );
}

/** What a linked record is, in one line, for a person who may see it. */
export function linkText(link: Pick<DocumentLink, "kind" | "month" | "nature" | "sourceName" | "amount" | "currency" | "reference">, t: Tr): string {
  const nature = link.nature ? t(`doc_nature_${link.nature}`) : "";
  const what = link.kind === "provider_month" ? `${t("doc_target_provider_month")} ${(link.month ?? "").slice(0, 7)}`
    : link.kind === "provider_topup" ? t("doc_target_provider_topup")
    : link.nature && nature !== `doc_nature_${link.nature}` ? nature : t("doc_target_record");
  return [what, link.sourceName, link.kind !== "provider_month" ? (link.amount !== null ? `${link.amount} ${link.currency ?? ""}`.trim() : t("amount_unknown")) : null, link.reference]
    .filter((part): part is string => Boolean(part)).join(" · ");
}

/** The document being replaced and its links as they are now. */
export interface Replaced { id: string; links: DocumentLink[]; mayMove: boolean }

/**
 * One document: its details and its file. `targets` attaches it to the records the person came from;
 * `replaces` stores it as the replacement of another document, which stays as it is. Of the replaced
 * document's links only the ones the person ticks move, and only once the replacement is stored and has
 * passed the security check.
 */
export function DocumentUploadForm({ t, sources, maxMb, targets, defaults, replaces, onDone, antivirus }: {
  /** Whether antivirus scanning is switched on, when the page already knows; otherwise the registration tells. */
  antivirus?: boolean | undefined;
  t: Tr; sources: SourceOption[]; maxMb?: number | null | undefined; targets?: DocTarget[] | undefined; defaults?: Partial<MetaForm> | undefined;
  replaces?: Replaced | undefined; onDone?: (() => void) | undefined;
}) {
  const register = useServerFn(registerDocumentFn);
  const begin = useServerFn(beginDocumentUploadFn);
  const partUrls = useServerFn(documentPartUrlsFn);
  const assemble = useServerFn(assembleDocumentUploadFn);
  const verify = useServerFn(verifyDocumentUploadFn);
  const scan = useServerFn(scanDocumentFn);
  const link = useServerFn(linkDocumentFn);
  const refresh = useRefreshAccounting();
  const [meta, setMeta] = useState<MetaForm>(() => emptyMeta(defaults));
  const [file, setFile] = useState<File | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [share, setShare] = useState<number | null>(null);
  const [status, setStatus] = useState<Status>(IDLE);
  const [limit, setLimit] = useState<number | null>(maxMb ?? null);
  const [duplicate, setDuplicate] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [moves, setMoves] = useState<string[]>([]);
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  const ext = file ? extOf(file.name) : null;
  const tooLarge = file !== null && limit !== null && file.size > limit * MB;
  const fileProblem = file === null ? null : ext === null ? "doc_bad_type" : file.size < 1 ? "doc_invalid_file"
    : tooLarge ? "doc_too_large" : file.size > DOCUMENT_STORAGE_MAX_BYTES ? "doc_too_large_storage" : null;
  const busy = phase !== "idle";
  const movable = replaces ? replaces.links.filter((l) => l.active && l.visible && l.id !== null) : [];
  const hidden = replaces ? replaces.links.filter((l) => l.active && !l.visible).length : 0;
  const keyOf = (l: DocumentLink) => targetKey({ kind: l.kind, id: l.id ?? "", month: l.month });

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
    if (replaces && reason.trim().length < 3) { setStatus({ kind: "error", code: "reason_required" }); return; }
    if (replaces && !confirmed) { setStatus({ kind: "error", code: "confirmation_required" }); return; }
    setStatus(IDLE);
    setDuplicate(null);
    try {
      setPhase("reading");
      setShare(0);
      if (!contentFits(await headOf(file), ext)) { setStatus({ kind: "error", code: "doc_bad_content" }); return; }
      const sha256 = await hashFile(file, setShare);
      setShare(null);
      const chosen: DocTarget[] = movable.filter((l) => moves.includes(keyOf(l))).map((l) => ({ kind: l.kind, id: l.id ?? "", month: l.month }));
      // The same details and the same file are one attempt: a repeated click or a retry registers nothing twice.
      const signature = `${sha256}|${JSON.stringify(checked.meta)}|${replaces?.id ?? ""}|${reason.trim()}|${chosen.map(targetKey).join(",")}`;
      if (attempt.current?.signature !== signature) attempt.current = { signature, key: crypto.randomUUID() };
      setPhase("registering");
      const registered = await register({ data: {
        meta: checked.meta, fileName: file.name.slice(0, 255), ext, size: file.size, sha256, replacesId: replaces?.id ?? null,
        replaceReason: replaces ? reason.trim() : null, confirmed: replaces ? confirmed : false, moves: chosen,
        targets: targets ?? [], clientKey: attempt.current.key,
      } });
      if (!registered.ok) {
        if (registered.maxMb) setLimit(registered.maxMb);
        if (registered.code === "doc_duplicate" && registered.documentId) setDuplicate(registered.documentId);
        setStatus({ kind: "error", code: registered.code });
        return;
      }
      const id = registered.id;
      if (!registered.stored) {
        // Continues where an earlier attempt stopped: parts the storage holds are not sent again.
        const plan = await begin({ data: { id } });
        if (!plan.ok) { setStatus({ kind: "error", code: plan.code }); await refresh(); return; }
        if (!plan.stored) {
          if (!plan.assembled) {
            setPhase("sending");
            setShare(0);
            const sent = await sendParts({
              file, partSize: plan.partSize, partCount: plan.partCount, done: plan.done,
              urlFor: (number) => partUrls({ data: { id, parts: [number] } }), onProgress: setShare,
            });
            setShare(null);
            if (!sent.ok) { setStatus({ kind: "error", code: sent.code }); await refresh(); return; }
            setPhase("assembling");
            const assembled = await assemble({ data: { id } });
            if (!assembled.ok) { setStatus({ kind: "error", code: assembled.code }); await refresh(); return; }
          }
          // The server checks the whole stored file in bounded steps; each call continues where the last one stopped.
          setPhase("verifying");
          setShare(0);
          let checked = false;
          for (let step = 0; step < 100_000 && !checked; step += 1) {
            const verified = await verify({ data: { id } });
            if (!verified.ok) { setStatus({ kind: "error", code: verified.code }); await refresh(); return; }
            checked = verified.done;
            setShare(verified.total > 0 ? verified.bytes / verified.total : null);
          }
          setShare(null);
          if (!checked) { setStatus({ kind: "error", code: "doc_step_unfinished" }); await refresh(); return; }
        }
      }
      // With scanning switched on, the security check is asked for at once and its outcome is shown on the document;
      // without a passed scan the file then stays closed. Switched off, no scan is asked for.
      if (antivirus ?? registered.antivirus) {
        setPhase("scanning");
        try { await scan({ data: { id } }); } catch { /* the document shows that it still awaits its scan */ }
      }
      setStatus({ kind: "saved" });
      setFile(null);
      setMeta(emptyMeta(defaults));
      setReason("");
      setConfirmed(false);
      setMoves([]);
      attempt.current = null;
      await refresh();
      onDone?.();
    } catch {
      setStatus({ kind: "error", code: "failed" });
    } finally {
      setPhase("idle");
      setShare(null);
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

  const percent = share === null ? null : Math.floor(share * 100);
  return (
    <div className="space-y-3 rounded-xl border border-border/60 bg-background/60 p-3">
      <Field label={t("doc_field_file")} note={`${t("doc_file_types")} ${limit !== null ? `${t("doc_size_limit")} ${limit} MB.` : t("doc_size_none")}`}>
        <input type="file" accept={DOCUMENT_ACCEPT} disabled={busy} className="block w-full text-sm text-foreground file:mr-3 file:rounded-md file:border file:border-border/60 file:bg-background file:px-3 file:py-1.5 file:text-xs file:text-foreground"
          onChange={(e) => choose(e.target.files?.[0] ?? null)} />
      </Field>
      {file && <p className={hint}>{file.name} · {sizeText(file.size)}</p>}
      {fileProblem && <p role="alert" className="text-xs text-destructive">{t(`err_${fileProblem}`)}{fileProblem === "doc_too_large" && limit !== null ? ` (${limit} MB)` : ""}</p>}
      <MetaFields value={meta} onChange={(next) => { setMeta(next); setStatus(IDLE); }} sources={sources} t={t} />
      {replaces && (
        <div className="space-y-2 rounded-lg border border-border/50 p-2">
          <p className={hint}>{t("doc_replace_note")}</p>
          {movable.length > 0 && (
            <fieldset className="space-y-1" disabled={busy || !replaces.mayMove}>
              <legend className="text-xs font-medium text-foreground">{t("doc_move_title")}</legend>
              {movable.map((l) => {
                const key = keyOf(l);
                return (
                  <label key={key} className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-2 text-xs text-foreground">
                    <input type="checkbox" className="mt-0.5" checked={moves.includes(key)}
                      onChange={(e) => { setMoves((m) => (e.target.checked ? [...m, key] : m.filter((k) => k !== key))); setStatus(IDLE); }} />
                    <span className="min-w-0 break-words">{linkText(l, t)}</span>
                  </label>
                );
              })}
              <p className={hint}>{t(replaces.mayMove ? "doc_move_note" : "doc_move_no_right")}</p>
            </fieldset>
          )}
          {movable.length === 0 && hidden === 0 && <p className={hint}>{t("doc_move_none")}</p>}
          {hidden > 0 && <p className={hint}>{t("doc_move_hidden")}: {hidden}</p>}
          <Field label={t("doc_replace_reason")}>
            <textarea className={area} rows={2} maxLength={500} disabled={busy} value={reason} onChange={(e) => { setReason(e.target.value); setStatus(IDLE); }} />
          </Field>
          <label className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-2 text-xs text-foreground">
            <input type="checkbox" className="mt-0.5" disabled={busy} checked={confirmed} onChange={(e) => { setConfirmed(e.target.checked); setStatus(IDLE); }} />
            <span>{t("doc_replace_confirm")}</span>
          </label>
        </div>
      )}
      {!replaces && <p className={hint}>{t(targets && targets.length > 0 ? "doc_upload_attach_note" : "doc_upload_note")}</p>}
      {busy && percent !== null && (
        <div className="space-y-1" role="status">
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-border/60">
            <div className="h-full bg-primary transition-[width]" style={{ width: `${percent}%` }} />
          </div>
          <p className={hint}>{t(`doc_phase_${phase}`)} {percent}%</p>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={primaryButton} disabled={busy || !file || fileProblem !== null} onClick={() => void submit()}>
          {busy ? t(`doc_phase_${phase}`) : t(replaces ? "doc_replace_save" : "doc_upload_save")}
        </button>
        {onDone && <button type="button" className={plainButton} disabled={busy} onClick={onDone}>{t("cancel")}</button>}
        <StatusLine status={status} t={t} />
      </div>
      {status.kind === "error" && status.code === "doc_upload_interrupted" && <p className={hint}>{t("doc_resume_note")}</p>}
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
