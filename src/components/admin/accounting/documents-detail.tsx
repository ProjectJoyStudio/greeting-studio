// Accounting: one financial document, its storage and security state, its links and its history (Orders 35.4, 35.4.1).
// The original file is never opened on the page: it can only be downloaded, by a person who holds that right.
import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Download, X } from "lucide-react";

import {
  downloadOpen, fileHeld, securityTone, sizeText, statusTone, type CopyState, type DocumentDetail, type DocumentLink, type DocumentsData, type HistoryValues,
} from "@/lib/accounting/documents";
import {
  documentDownloadPassFn, linkDocumentFn, loadDocumentFn, loadDocumentHistoryFn, recoverDocumentFn, scanDocumentFn,
} from "@/lib/accounting/documents.functions";
import { hasAccounting } from "@/lib/accounting/model";
import type { Lang } from "@/lib/i18n/types";

import { CorrectDocumentForm, DocumentUploadForm, Pages, linkText, typeName } from "./documents-forms";
import { CancelUpload, Lifecycle } from "./documents-lifecycle";
import { when } from "./income-records";
import {
  Badge, Field, IDLE, Loaded, Note, StatusLine, area, card, dangerButton, heading, hint, plainButton, primaryButton,
  useAccountingQuery, useRefreshAccounting, type Status, type Tr,
} from "./shared";

/**
 * Saves the original file to the person's device. The server gives a one-time pass after reading the
 * person's rights; the browser then saves the file straight to disk, so even a very large file is never
 * held in the page's memory. The pass works once, for a minute.
 */
function saveWithPass(pass: string): void {
  const a = document.createElement("a");
  a.href = `/api/accounting/document?pass=${encodeURIComponent(pass)}`;
  a.rel = "noopener";
  a.download = "";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

const label = (t: Tr, prefix: string, key: string): string => {
  const text = t(`${prefix}${key}`);
  return text === `${prefix}${key}` ? key : text;
};

function Row({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)] gap-2 text-xs">
      <dt className="text-muted-foreground">{name}</dt>
      <dd className="min-w-0 break-words text-foreground">{children}</dd>
    </div>
  );
}

function Copy({ name, copy, t, lang, timeZone }: { name: string; copy: CopyState | null; t: Tr; lang: Lang; timeZone: string }) {
  const good = copy?.status === "present" && copy.matches;
  return (
    <Row name={name}>
      {copy === null ? t("doc_copy_none") : (
        <>
          <Badge tone={good ? "good" : copy.status === "present" || copy.status === "pending" ? "warn" : "bad"}>
            {good ? t("doc_copy_verified") : copy.status === "present" ? t("doc_copy_unverified") : label(t, "doc_copy_", copy.status)}
          </Badge>
          {copy.verifiedAt && <span className="ml-2 text-muted-foreground">{when(copy.verifiedAt, lang, timeZone)}</span>}
        </>
      )}
    </Row>
  );
}

function LinkLine({ link, documentId, mayLink, t, lang, timeZone }: { link: DocumentLink; documentId: string; mayLink: boolean; t: Tr; lang: Lang; timeZone: string }) {
  const save = useServerFn(linkDocumentFn);
  const refresh = useRefreshAccounting();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(IDLE);
  async function end() {
    if (!link.id) return;
    if (reason.trim().length < 3) { setStatus({ kind: "error", code: "reason_required" }); return; }
    setBusy(true);
    try {
      const result = await save({ data: { documentId, target: { kind: link.kind, id: link.id, month: link.month }, active: false, reason: reason.trim() } });
      setStatus(result.ok ? { kind: "saved" } : { kind: "error", code: result.code });
      if (result.ok) { setOpen(false); await refresh(); }
    } catch {
      setStatus({ kind: "error", code: "failed" });
    } finally {
      setBusy(false);
    }
  }
  const what = link.kind === "provider_month" ? `${t("doc_target_provider_month")} ${(link.month ?? "").slice(0, 7)}`
    : link.kind === "provider_topup" ? t("doc_target_provider_topup")
    : link.nature ? label(t, "doc_nature_", link.nature) : t("doc_target_record");
  return (
    <li className="space-y-2 rounded-lg border border-border/50 bg-background/60 p-2 text-xs">
      {!link.visible ? <p className="text-muted-foreground">{t("doc_link_hidden")}</p> : (
        <p className="min-w-0 break-words text-foreground">
          {what}
          {link.sourceName ? ` · ${link.sourceName}` : ""}
          {link.kind !== "provider_month" && ` · ${link.amount !== null ? `${link.amount} ${link.currency ?? ""}` : t("amount_unknown")}`}
          {link.occurredAt ? ` · ${when(link.occurredAt, lang, timeZone)}` : ""}
          {link.reference ? ` · ${link.reference}` : ""}
          {link.out && <span className="ml-2"><Badge tone="warn">{t("doc_link_out")}</Badge></span>}
        </p>
      )}
      <p className="text-muted-foreground">
        {t("doc_linked_at")}: {when(link.linkedAt, lang, timeZone)}{link.linkedBy ? ` · ${link.linkedBy}` : ""}
        {!link.active && link.endedAt && <> · {t("doc_link_ended")}: {when(link.endedAt, lang, timeZone)}{link.endedBy ? ` · ${link.endedBy}` : ""}{link.endReason ? ` · ${link.endReason}` : ""}</>}
      </p>
      {link.active && link.visible && mayLink && !open && <button type="button" className={plainButton} onClick={() => setOpen(true)}>{t("doc_unlink")}</button>}
      {open && (
        <div className="space-y-2">
          <Field label={t("doc_field_reason")}>
            <textarea className={area} rows={2} maxLength={500} value={reason} onChange={(e) => { setReason(e.target.value); setStatus(IDLE); }} />
          </Field>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={dangerButton} disabled={busy} onClick={() => void end()}>{t("doc_unlink_save")}</button>
            <button type="button" className={plainButton} disabled={busy} onClick={() => setOpen(false)}>{t("cancel")}</button>
          </div>
        </div>
      )}
      <StatusLine status={status} t={t} />
    </li>
  );
}

const FIELDS: [string, string][] = [
  ["docType", "doc_field_type"], ["title", "doc_field_title"], ["number", "doc_field_number"], ["issuer", "doc_field_issuer"],
  ["sourceId", "doc_field_source"], ["documentDate", "doc_field_date"], ["periodStart", "doc_field_period_from"], ["periodEnd", "doc_field_period_to"],
  ["amount", "doc_field_amount"], ["currency", "field_currency"], ["note", "field_note"],
];
const shown = (value: unknown): string => (value === null || value === undefined || value === "" ? "—" : String(value));
/** What a correction changed, field by field, from the saved previous and new values. */
function Changes({ previous: before, next: after, sourceName, t }: { previous: HistoryValues; next: HistoryValues; sourceName: (id: unknown) => string; t: Tr }) {
  const rows = FIELDS.filter(([key]) => shown(before[key]) !== shown(after[key]));
  if (rows.length === 0) return null;
  const text = (key: string, value: unknown) => (key === "sourceId" ? sourceName(value) : key === "docType" && value ? typeName(t, String(value)) : shown(value));
  return (
    <ul className="mt-1 space-y-0.5 text-muted-foreground">
      {rows.map(([key, name]) => <li key={key} className="break-words">{t(name)}: {text(key, before[key])} → {text(key, after[key])}</li>)}
    </ul>
  );
}

/** The whole action history of one document, a page at a time, newest first. */
function History({ id, data, t, lang }: { id: string; data: DocumentsData; t: Tr; lang: Lang }) {
  const load = useServerFn(loadDocumentHistoryFn);
  const [page, setPage] = useState(1);
  const q = useAccountingQuery(["document-history", id, page], () => load({ data: { id, page } }));
  const sourceName = (value: unknown) => (value ? data.sources.find((s) => s.id === value)?.name ?? "—" : "—");
  return (
    <section className="space-y-2">
      <h3 className={heading}>{t("doc_history_title")}</h3>
      <Loaded q={q} t={t}>{(history) => (history.rows.length === 0 ? <p className={hint}>{t("doc_history_none")}</p> : (
        <>
          <ul className="space-y-1.5 text-xs">
            {history.rows.map((h, i) => (
              <li key={`${h.at}:${i}`} className="break-words">
                <span className="text-foreground">{label(t, "doc_act_", h.action.replace(/^accounting\./, ""))}</span>
                <span className="text-muted-foreground"> · {when(h.at, lang, data.timeZone)}{h.by ? ` · ${h.by}` : ""}</span>
                {h.next?.["reason"] && <span className="text-muted-foreground"> · {h.next["reason"]}</span>}
                {h.next?.["engine"] && <span className="text-muted-foreground"> · {h.next["engine"]}</span>}
                {h.next?.["detail"] && <span className="text-muted-foreground"> · {h.next["detail"]}</span>}
                {h.action === "accounting.document_corrected" && h.previous && h.next && <Changes previous={h.previous} next={h.next} sourceName={sourceName} t={t} />}
              </li>
            ))}
          </ul>
          <Pages page={history.page} pageSize={history.pageSize} total={history.total} onPage={setPage} label={t("doc_history_total")} t={t} />
        </>
      ))}</Loaded>
    </section>
  );
}

function Detail({ detail, data, t, lang, onOpen }: { detail: DocumentDetail; data: DocumentsData; t: Tr; lang: Lang; onOpen: (id: string) => void }) {
  const recover = useServerFn(recoverDocumentFn);
  const scan = useServerFn(scanDocumentFn);
  const pass = useServerFn(documentDownloadPassFn);
  const refresh = useRefreshAccounting();
  const d = detail.document;
  const [form, setForm] = useState<"none" | "correct" | "replace" | "file">("none");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(IDLE);
  const can = (p: Parameters<typeof hasAccounting>[1]) => hasAccounting(data.rights, p);
  const stored = fileHeld(d.status);
  const awaiting = d.status === "awaiting_upload" || d.status === "verifying" || d.status === "verification_interrupted";
  // Once a permanent deletion has begun, nothing is stored, repaired, attached or downloaded any more.
  const closed = d.deletionState !== null;
  const open = !closed && downloadOpen(d.status, d.security);
  const [progress, setProgress] = useState<string | null>(null);

  async function run(action: () => Promise<string | null>) {
    setBusy(true);
    setStatus(IDLE);
    try {
      const code = await action();
      setStatus(code ? { kind: "error", code } : { kind: "saved" });
    } catch {
      setStatus({ kind: "error", code: "failed" });
    } finally {
      setBusy(false);
    }
  }
  // The repair runs in bounded steps: each call does a part of the work, and the next one continues it.
  const doRecover = () => run(async () => {
    try {
      for (let step = 0; step < 100_000; step += 1) {
        const result = await recover({ data: { id: d.id } });
        if (!result.ok) return result.code;
        if (result.done) return null;
        setProgress(result.bytes > 0 ? `${sizeText(result.bytes)} / ${sizeText(result.total)}` : t("doc_step_continues"));
        if (step % 5 === 4) await refresh();
      }
      return "doc_step_unfinished";
    } finally {
      setProgress(null);
      await refresh();
    }
  });
  const doScan = () => run(async () => {
    const result = await scan({ data: { id: d.id } });
    await refresh();
    // The scan ran; whether the file passed is shown by its security state, never by "saved".
    return result.ok ? (result.security === "clean" ? null : `doc_scan_${result.security}`) : result.code;
  });
  const doDownload = () => run(async () => {
    const result = await pass({ data: { id: d.id } });
    if (!result.ok) return result.code;
    saveWithPass(result.pass);
    return null;
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={statusTone(d.status)}>{t(`doc_status_${d.status}`)}</Badge>
        {stored && <Badge tone={securityTone(d.security)}>{t(`doc_sec_${d.security}`)}</Badge>}
        {d.archivedAt && !closed && <Badge tone="muted">{t("doc_archived")}</Badge>}
        {d.holds > 0 && <Badge tone="warn">{t("doc_hold_active")}</Badge>}
        <span className={hint}>{typeName(t, d.docType)}</span>
      </div>
      <p className={hint}>{t(`doc_status_note_${d.status}`)}{d.status === "rejected" && d.stateReason ? ` (${label(t, "doc_reason_", d.stateReason)})` : ""}</p>
      <dl className="space-y-1.5">
        <Row name={t("doc_field_number")}>{d.number ?? "—"}</Row>
        <Row name={t("doc_field_date")}>{d.documentDate ?? "—"}</Row>
        <Row name={t("doc_field_source")}>{d.sourceName ?? "—"}</Row>
        <Row name={t("doc_field_issuer")}>{d.issuer ?? "—"}</Row>
        <Row name={t("doc_period")}>{d.periodStart && d.periodEnd ? `${d.periodStart} — ${d.periodEnd}` : "—"}</Row>
        <Row name={t("doc_field_amount")}>{d.amount !== null ? `${d.amount} ${d.currency ?? ""}` : "—"}</Row>
        <Row name={t("field_note")}>{d.note ?? "—"}</Row>
        <Row name={t("doc_file_name")}>{d.fileName} · {sizeText(d.size)}</Row>
        <Row name="SHA-256"><span className="break-all font-mono text-[11px]">{d.sha256}</span></Row>
        <Row name={t("doc_uploaded")}>{when(d.createdAt, lang, data.timeZone)}{d.createdBy ? ` · ${d.createdBy}` : ""}</Row>
        <Copy name={t("doc_copy_primary")} copy={detail.primary} t={t} lang={lang} timeZone={data.timeZone} />
        <Copy name={t("doc_copy_backup")} copy={detail.backup} t={t} lang={lang} timeZone={data.timeZone} />
        {detail.check && !detail.check.done && (
          <Row name={t("doc_check_progress")}>
            {sizeText(detail.check.bytes)} / {sizeText(detail.check.size)} · {t(detail.check.busy ? "doc_step_running" : "doc_step_paused")}
            {detail.check.updatedAt ? ` · ${when(detail.check.updatedAt, lang, data.timeZone)}` : ""}
            {detail.check.restarts > 0 ? ` · ${t("doc_check_restarts")}: ${detail.check.restarts}` : ""}
          </Row>
        )}
        {stored && detail.backupProgress && detail.backupProgress.status !== "present" && (
          <Row name={t("doc_backup_progress")}>
            {label(t, "doc_backup_stage_", detail.backupProgress.stage ?? detail.backupProgress.status)}
            {detail.backupProgress.copiedBytes !== null ? ` · ${t("doc_backup_copied")} ${sizeText(detail.backupProgress.copiedBytes)} / ${sizeText(d.size)}` : ""}
            {detail.backupProgress.verifiedBytes ? ` · ${t("doc_backup_verified")} ${sizeText(detail.backupProgress.verifiedBytes)} / ${sizeText(d.size)}` : ""}
            {` · ${t(detail.backupProgress.busy ? "doc_step_running" : "doc_step_paused")}`}
            {detail.backupProgress.updatedAt ? ` · ${when(detail.backupProgress.updatedAt, lang, data.timeZone)}` : ""}
            {detail.backupProgress.status === "failed" && detail.backupProgress.error ? ` · ${detail.backupProgress.error}` : ""}
          </Row>
        )}
        {stored && (
          <Row name={t("doc_sec_title")}>
            {t(`doc_sec_note_${d.security}`)}
            {d.scanAt ? ` · ${when(d.scanAt, lang, data.timeZone)}` : ""}{d.scanEngine ? ` · ${d.scanEngine}` : ""}{d.scanDetail ? ` · ${d.scanDetail}` : ""}
          </Row>
        )}
        {d.replaceReason && <Row name={t("doc_replace_reason")}>{d.replaceReason}</Row>}
        {detail.replaces && <Row name={t("doc_replaces")}><button type="button" className="text-primary underline-offset-4 hover:underline" onClick={() => onOpen(detail.replaces!.id)}>{detail.replaces.title}</button></Row>}
        {detail.replacedBy && <Row name={t("doc_replaced_by")}><button type="button" className="text-primary underline-offset-4 hover:underline" onClick={() => onOpen(detail.replacedBy!.id)}>{detail.replacedBy.title}</button></Row>}
      </dl>

      <div className="flex flex-wrap items-center gap-2">
        {open && can("download_documents") && (
          <button type="button" className={primaryButton} disabled={busy} onClick={() => void doDownload()}>
            <Download className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />{t("doc_download")}
          </button>
        )}
        {stored && !closed && detail.antivirus && d.security !== "clean" && d.security !== "scanning" && d.security !== "infected" && can("upload_documents") && (
          <button type="button" className={plainButton} disabled={busy} onClick={() => void doScan()}>{t(d.scanAttempts > 0 ? "doc_scan_again" : "doc_scan_run")}</button>
        )}
        {form === "none" && d.status !== "rejected" && !closed && can("correct_documents") && <button type="button" className={plainButton} onClick={() => setForm("correct")}>{t("doc_correct")}</button>}
        {form === "none" && stored && !closed && !detail.replacedBy && can("correct_documents") && can("upload_documents") && <button type="button" className={plainButton} onClick={() => setForm("replace")}>{t("doc_replace")}</button>}
        {form === "none" && awaiting && !closed && can("upload_documents") && <button type="button" className={plainButton} onClick={() => setForm("file")}>{t("doc_send_file")}</button>}
        {d.status !== "rejected" && d.status !== "protected" && !closed && can("upload_documents") && <button type="button" className={plainButton} disabled={busy} onClick={() => void doRecover()}>{t("doc_recover")}</button>}
        {awaiting && !closed && form === "none" && can("upload_documents") && <CancelUpload id={d.id} t={t} />}
        <StatusLine status={status} t={t} />
        {progress && <span className={hint} role="status">{progress}</span>}
      </div>
      {open && d.security === "not_scanned" && <Note>{t("doc_not_scanned_warning")}</Note>}
      {stored && !open && !closed && <p className={hint}>{t(d.security === "infected" ? "doc_threat_closed" : "doc_download_closed")}</p>}
      {d.status !== "rejected" && d.status !== "protected" && !closed && can("upload_documents") && <p className={hint}>{t("doc_recover_note")}</p>}
      {form === "correct" && <CorrectDocumentForm doc={d} sources={data.sources} t={t} onDone={() => setForm("none")} />}
      {form === "replace" && <DocumentUploadForm antivirus={detail.antivirus} t={t} sources={data.sources} maxMb={data.maxMb} replaces={{ id: d.id, links: detail.links, mayMove: can("link_documents") }} defaults={{
        docType: d.docType, title: d.title, number: d.number ?? "", issuer: d.issuer ?? "", sourceId: d.sourceId ?? "", documentDate: d.documentDate ?? "",
        periodStart: d.periodStart ?? "", periodEnd: d.periodEnd ?? "", amount: d.amount ?? "", currency: d.currency ?? "", note: d.note ?? "",
      }} onDone={() => setForm("none")} />}
      {form === "file" && <ResumeFile detail={detail} data={data} t={t} onDone={() => setForm("none")} />}

      <section className="space-y-2">
        <h3 className={heading}>{t("doc_links_title")}</h3>
        <p className={hint}>{t("doc_links_note")}</p>
        {detail.links.length === 0 ? <p className={hint}>{t("doc_links_none")}</p> : (
          <ul className="space-y-2">
            {detail.links.map((l, i) => <LinkLine key={`${l.kind}:${l.id ?? i}:${l.month ?? ""}:${l.linkedAt}`} link={l} documentId={d.id} mayLink={can("link_documents")} t={t} lang={lang} timeZone={data.timeZone} />)}
          </ul>
        )}
      </section>

      {detail.moves.length > 0 && (
        <section className="space-y-2">
          <h3 className={heading}>{t("doc_moves_title")}</h3>
          <p className={hint}>{t(detail.movesAppliedAt ? "doc_moves_done" : "doc_moves_waiting")}{detail.movesAppliedAt ? ` ${when(detail.movesAppliedAt, lang, data.timeZone)}` : ""}</p>
          <ul className="space-y-1 text-xs">
            {detail.moves.map((m, i) => (
              <li key={`${m.kind}:${m.id ?? i}:${m.month ?? ""}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
                <span className="min-w-0 break-words text-foreground">{m.visible ? linkText(m, t) : t("doc_link_hidden")}</span>
                <Badge tone={m.state === "moved" ? "good" : m.state === "planned" ? "warn" : "bad"}>{label(t, "doc_move_state_", m.state)}</Badge>
              </li>
            ))}
          </ul>
        </section>
      )}

      <Lifecycle detail={detail} data={data} t={t} lang={lang} />

      <History id={d.id} data={data} t={t} lang={lang} />
    </div>
  );
}

/** Sending the file of a registration that never received it. The server accepts only the very file that was registered. */
function ResumeFile({ detail, data, t, onDone }: { detail: DocumentDetail; data: DocumentsData; t: Tr; onDone: () => void }) {
  const d = detail.document;
  return (
    <div className="space-y-2">
      <Note>{t("doc_send_file_note")} {d.fileName} · {sizeText(d.size)}</Note>
      <DocumentUploadForm antivirus={detail.antivirus} t={t} sources={data.sources} maxMb={data.maxMb} defaults={{
        docType: d.docType, title: d.title, number: d.number ?? "", issuer: d.issuer ?? "", sourceId: d.sourceId ?? "", documentDate: d.documentDate ?? "",
        periodStart: d.periodStart ?? "", periodEnd: d.periodEnd ?? "", amount: d.amount ?? "", currency: d.currency ?? "", note: d.note ?? "",
      }} onDone={onDone} />
    </div>
  );
}

export function DocumentPanel({ id, data, t, lang, onClose, onOpen }: { id: string; data: DocumentsData; t: Tr; lang: Lang; onClose: () => void; onOpen: (id: string) => void }) {
  const load = useServerFn(loadDocumentFn);
  const q = useAccountingQuery(["document", id], () => load({ data: { id } }));
  return (
    <section className={`${card} space-y-3`}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
        <h2 className={`${heading} min-w-0 break-words`}>{q.data?.ok ? q.data.data.document.title : t("doc_detail_title")}</h2>
        <button type="button" className={plainButton} onClick={onClose} aria-label={t("doc_close")}><X className="h-3.5 w-3.5" aria-hidden="true" /></button>
      </div>
      <Loaded q={q} t={t}>{(detail) => <Detail key={`${detail.document.id}:${detail.document.version}`} detail={detail} data={data} t={t} lang={lang} onOpen={onOpen} />}</Loaded>
    </section>
  );
}
