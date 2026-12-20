// Accounting: the place of one financial document in the register and the end of its life (Order 35.4.2):
// archive, retention, protection against deletion, and permanent deletion. Archiving changes only where
// the document is listed. Permanent deletion is shown to the Super Administrator alone, is always started
// by hand for one document, and needs a reason and the typed word DELETE; the server checks all of it again.
import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";

import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DELETE_WORD, HOLD_KINDS, sizeText, type DocumentDetail, type DocumentHold, type DocumentsData } from "@/lib/accounting/documents";
import {
  archiveDocumentFn, cancelDocumentUploadFn, deleteDocumentFn, releaseDocumentHoldFn, setDocumentHoldFn,
} from "@/lib/accounting/documents.functions";
import { hasAccounting } from "@/lib/accounting/model";
import type { Lang } from "@/lib/i18n/types";

import { linkText, typeName } from "./documents-forms";
import { when } from "./income-records";
import {
  Badge, Field, IDLE, Note, StatusLine, area, dangerButton, heading, hint, plainButton, useRefreshAccounting, wide, type Status, type Tr,
} from "./shared";

const named = (t: Tr, prefix: string, key: string): string => {
  const text = t(`${prefix}${key}`);
  return text === `${prefix}${key}` ? key : text;
};

function useAction() {
  const refresh = useRefreshAccounting();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(IDLE);
  async function run(action: () => Promise<{ ok: true } | { ok: false; code: string }>): Promise<boolean> {
    setBusy(true);
    setStatus(IDLE);
    try {
      const result = await action();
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
  return { busy, status, setStatus, run };
}

/** Cancelling an upload that never finished: only that upload's unfinished parts, after an explicit confirmation. */
export function CancelUpload({ id, t }: { id: string; t: Tr }) {
  const cancel = useServerFn(cancelDocumentUploadFn);
  const { busy, status, run } = useAction();
  const [open, setOpen] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  if (!open) return <button type="button" className={plainButton} onClick={() => setOpen(true)}>{t("doc_cancel_upload")}</button>;
  return (
    <div className="w-full space-y-2 rounded-lg border border-border/50 p-2">
      <p className={hint}>{t("doc_cancel_upload_note")}</p>
      <label className="flex items-start gap-2 text-xs text-foreground">
        <input type="checkbox" className="mt-0.5" checked={confirmed} disabled={busy} onChange={(e) => setConfirmed(e.target.checked)} />
        <span>{t("doc_cancel_upload_confirm")}</span>
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={dangerButton} disabled={busy || !confirmed} onClick={() => void run(() => cancel({ data: { id, confirmed } }))}>{t("doc_cancel_upload_do")}</button>
        <button type="button" className={plainButton} disabled={busy} onClick={() => setOpen(false)}>{t("cancel")}</button>
        <StatusLine status={status} t={t} />
      </div>
    </div>
  );
}

function HoldLine({ hold, superAdmin, t, lang, timeZone }: { hold: DocumentHold; superAdmin: boolean; t: Tr; lang: Lang; timeZone: string }) {
  const release = useServerFn(releaseDocumentHoldFn);
  const { busy, status, run } = useAction();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const active = hold.releasedAt === null;
  return (
    <li className="space-y-1.5 rounded-lg border border-border/50 bg-background/60 p-2 text-xs">
      <p className="min-w-0 break-words text-foreground">
        <Badge tone={active ? "warn" : "muted"}>{active ? t("doc_hold_active") : t("doc_hold_released")}</Badge>
        <span className="ml-2">{named(t, "doc_hold_kind_", hold.kind)} · {hold.reason}</span>
      </p>
      <p className="text-muted-foreground">
        {when(hold.placedAt, lang, timeZone)}{hold.placedBy ? ` · ${hold.placedBy}` : ""}
        {hold.releasedAt && <> · {t("doc_hold_released")}: {when(hold.releasedAt, lang, timeZone)}{hold.releasedBy ? ` · ${hold.releasedBy}` : ""}{hold.releaseReason ? ` · ${hold.releaseReason}` : ""}</>}
      </p>
      {active && superAdmin && !open && <button type="button" className={plainButton} onClick={() => setOpen(true)}>{t("doc_hold_release")}</button>}
      {open && (
        <div className="space-y-2">
          <Field label={t("doc_field_reason")}>
            <textarea className={area} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={plainButton} disabled={busy || reason.trim().length < 3} onClick={() => void run(() => release({ data: { holdId: hold.id, reason: reason.trim() } }))}>{t("doc_hold_release_save")}</button>
            <button type="button" className={plainButton} disabled={busy} onClick={() => setOpen(false)}>{t("cancel")}</button>
          </div>
        </div>
      )}
      <StatusLine status={status} t={t} />
    </li>
  );
}

function HoldForm({ id, t }: { id: string; t: Tr }) {
  const place = useServerFn(setDocumentHoldFn);
  const { busy, status, run } = useAction();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState("");
  const [reason, setReason] = useState("");
  const chosen = HOLD_KINDS.find((k) => k === kind);
  if (!open) return <button type="button" className={plainButton} onClick={() => setOpen(true)}>{t("doc_hold_add")}</button>;
  return (
    <div className="space-y-2 rounded-lg border border-border/50 p-2">
      <Field label={t("doc_hold_kind")}>
        <select className={wide} value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">{t("choose")}</option>
          {HOLD_KINDS.map((k) => <option key={k} value={k}>{t(`doc_hold_kind_${k}`)}</option>)}
        </select>
      </Field>
      <Field label={t("doc_field_reason")}>
        <textarea className={area} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={plainButton} disabled={busy || !chosen || reason.trim().length < 3}
          onClick={() => { if (chosen) void run(() => place({ data: { id, kind: chosen, reason: reason.trim() } })).then((ok) => { if (ok) { setOpen(false); setReason(""); setKind(""); } }); }}>
          {t("doc_hold_save")}
        </button>
        <button type="button" className={plainButton} disabled={busy} onClick={() => setOpen(false)}>{t("cancel")}</button>
        <StatusLine status={status} t={t} />
      </div>
    </div>
  );
}

/**
 * The window of a permanent deletion. It names the document, its file and its links, warns that both copies
 * go, and asks for a reason and the typed word DELETE; the field starts empty and the final button works
 * only when both are there. One press of that button starts the deletion; nothing before it does.
 */
function DeleteDialog({ detail, retry, t, onClose }: { detail: DocumentDetail; retry: boolean; t: Tr; onClose: () => void }) {
  const remove = useServerFn(deleteDocumentFn);
  const refresh = useRefreshAccounting();
  const d = detail.document;
  const [reason, setReason] = useState("");
  const [word, setWord] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(IDLE);
  const [blocked, setBlocked] = useState<string | null>(null);
  const ready = reason.trim().length >= 5 && word === DELETE_WORD;
  const seen = detail.links.filter((l) => l.visible);
  const hidden = detail.links.length - seen.length;
  async function confirm() {
    if (!ready || busy) return;
    setBusy(true);
    setStatus(IDLE);
    setBlocked(null);
    try {
      const result = await remove({ data: { id: d.id, reason: reason.trim(), confirmation: word } });
      if (result.ok) { await refresh(); onClose(); return; }
      setStatus({ kind: "error", code: result.code });
      setBlocked(result.reason ?? null);
      await refresh();
    } catch {
      setStatus({ kind: "error", code: "failed" });
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(next) => { if (!next && !busy) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t(retry ? "doc_delete_retry_title" : "doc_delete_title")}</DialogTitle>
          <DialogDescription>{t("doc_delete_warning")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-xs">
          <dl className="space-y-1">
            <div><dt className="inline text-muted-foreground">{t("doc_field_title")}: </dt><dd className="inline break-words text-foreground">{d.title}</dd></div>
            <div><dt className="inline text-muted-foreground">{t("doc_field_type")}: </dt><dd className="inline text-foreground">{typeName(t, d.docType)}{d.number ? ` · ${d.number}` : ""}{d.documentDate ? ` · ${d.documentDate}` : ""}</dd></div>
            <div><dt className="inline text-muted-foreground">{t("doc_file_name")}: </dt><dd className="inline break-all text-foreground">{d.fileName} · {sizeText(d.size)}</dd></div>
          </dl>
          <div>
            <p className="font-medium text-foreground">{t("doc_links_title")}</p>
            {detail.links.length === 0 ? <p className={hint}>{t("doc_links_none")}</p> : (
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
                {seen.slice(0, 20).map((l, i) => <li key={`${l.kind}:${l.id ?? i}:${l.month ?? ""}:${l.linkedAt}`} className="break-words">{linkText(l, t)}{l.active ? "" : ` · ${t("doc_link_ended")}`}</li>)}
                {seen.length > 20 && <li>+ {seen.length - 20}</li>}
                {hidden > 0 && <li>{t("doc_link_hidden")}: {hidden}</li>}
              </ul>
            )}
          </div>
          <Note>{t("doc_delete_keeps")}</Note>
          <Field label={t("doc_delete_reason")}>
            <textarea className={area} rows={2} maxLength={500} value={reason} disabled={busy} onChange={(e) => { setReason(e.target.value); setStatus(IDLE); }} />
          </Field>
          <Field label={`${t("doc_delete_word")} ${DELETE_WORD}`}>
            <input className={wide} value={word} disabled={busy} autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} maxLength={40}
              onChange={(e) => { setWord(e.target.value); setStatus(IDLE); }} />
          </Field>
          <StatusLine status={status} t={t} />
          {blocked && <p role="alert" className="text-destructive">{named(t, "doc_block_", blocked)}</p>}
        </div>
        <DialogFooter>
          <button type="button" className={plainButton} disabled={busy} onClick={onClose}>{t("cancel")}</button>
          <button type="button" className={dangerButton} disabled={!ready || busy} onClick={() => void confirm()}>{t(busy ? "doc_delete_running" : "doc_delete_final")}</button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function Lifecycle({ detail, data, t, lang }: { detail: DocumentDetail; data: DocumentsData; t: Tr; lang: Lang }) {
  const archive = useServerFn(archiveDocumentFn);
  const { busy, status, run } = useAction();
  const [deleting, setDeleting] = useState(false);
  const d = detail.document;
  const superAdmin = data.rights.superAdmin;
  const gone = d.deletionState === "deleted";
  const unfinished = d.deletionState === "deleting" || d.deletionState === "partial";
  const eligible = d.deletionBlock === null && !gone;
  const r = d.retention;
  const retention = !r.ruleActive && !r.fixed ? t("doc_ret_none")
    : r.indefinite ? t("doc_ret_indefinite")
    : r.until ? `${t("doc_ret_until")} ${r.until}` : t("doc_ret_start_unknown");
  const area_ = (state: string, at: string | null) => (
    <>
      <Badge tone={state === "verified_absent" ? "good" : state === "pending" ? "muted" : "bad"}>{t(`doc_del_area_${state}`)}</Badge>
      {at && <span className="ml-2 text-muted-foreground">{when(at, lang, data.timeZone)}</span>}
    </>
  );
  return (
    <section className="space-y-3">
      <h3 className={heading}>{t("doc_life_title")}</h3>
      <dl className="space-y-1.5 text-xs">
        <div className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)] gap-2">
          <dt className="text-muted-foreground">{t("doc_life_place")}</dt>
          <dd className="min-w-0 break-words text-foreground">
            {gone ? t("doc_view_deleted") : d.archivedAt ? `${t("doc_archived")} · ${when(d.archivedAt, lang, data.timeZone)}${detail.archivedBy ? ` · ${detail.archivedBy}` : ""}` : t("doc_view_active")}
          </dd>
        </div>
        <div className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)] gap-2">
          <dt className="text-muted-foreground">{t("doc_ret_title")}</dt>
          <dd className="min-w-0 break-words text-foreground">{retention}{r.ruleActive || !r.fixed ? "" : ` · ${t("doc_ret_rule_off")}`}</dd>
        </div>
        {!gone && (
          <div className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)] gap-2">
            <dt className="text-muted-foreground">{t("doc_del_title")}</dt>
            <dd className="min-w-0 break-words text-foreground">
              <Badge tone={eligible ? "warn" : "muted"}>{t(eligible ? "doc_del_eligible" : "doc_del_not_eligible")}</Badge>
              <span className="ml-2">{eligible ? t("doc_del_eligible_note") : named(t, "doc_block_", d.deletionBlock ?? "unknown")}</span>
            </dd>
          </div>
        )}
      </dl>
      {!gone && hasAccounting(data.rights, "correct_documents") && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={plainButton} disabled={busy} onClick={() => void run(() => archive({ data: { id: d.id, archive: d.archivedAt === null, reason: null } }))}>
            {t(d.archivedAt === null ? "doc_archive" : "doc_unarchive")}
          </button>
          <span className={hint}>{t("doc_archive_note")}</span>
          <StatusLine status={status} t={t} />
        </div>
      )}

      <div className="space-y-2">
        <h4 className="text-xs font-medium text-foreground">{t("doc_hold_title")}</h4>
        <p className={hint}>{t("doc_hold_note")}</p>
        {detail.holds.length > 0 && (
          <ul className="space-y-2">{detail.holds.map((h) => <HoldLine key={h.id} hold={h} superAdmin={superAdmin} t={t} lang={lang} timeZone={data.timeZone} />)}</ul>
        )}
        {superAdmin && !gone && !unfinished && <HoldForm id={d.id} t={t} />}
      </div>

      {detail.deletion && (
        <div className="space-y-1.5 rounded-lg border border-border/50 bg-background/60 p-2 text-xs">
          <p className="font-medium text-foreground">{t(gone ? "doc_del_done" : "doc_del_unfinished")}</p>
          <p className="break-words text-muted-foreground">
            {t("doc_delete_reason")}: {detail.deletion.reason} · {when(detail.deletion.lastAuthorizedAt ?? detail.deletion.authorizedAt, lang, data.timeZone)}
            {detail.deletion.lastAuthorizedBy ?? detail.deletion.authorizedBy ? ` · ${detail.deletion.lastAuthorizedBy ?? detail.deletion.authorizedBy}` : ""}
            {detail.deletion.attempts > 1 ? ` · ${t("doc_del_attempts")}: ${detail.deletion.attempts}` : ""}
          </p>
          <p>{t("doc_copy_primary")}: {area_(detail.deletion.primary, detail.deletion.primaryAt)}</p>
          <p>{t("doc_copy_backup")}: {area_(detail.deletion.backup, detail.deletion.backupAt)}</p>
          {detail.deletion.completedAt && <p className="text-muted-foreground">{t("doc_del_completed")}: {when(detail.deletion.completedAt, lang, data.timeZone)}</p>}
          {!gone && detail.deletion.error && <p className="break-words text-destructive">{t("doc_del_error")}: {detail.deletion.error}</p>}
          {!gone && <p className={hint}>{t("doc_del_unfinished_note")}</p>}
        </div>
      )}
      {gone && <Note>{t("doc_del_done_note")}</Note>}

      {superAdmin && !gone && (
        <div className="space-y-2">
          <p className={hint}>{t("doc_delete_rule")}</p>
          {eligible && !detail.deletion?.busy && (
            <button type="button" className={dangerButton} onClick={() => setDeleting(true)}>{t(unfinished ? "doc_delete_retry" : "doc_delete_open")}</button>
          )}
        </div>
      )}
      {deleting && <DeleteDialog detail={detail} retry={unfinished} t={t} onClose={() => setDeleting(false)} />}
    </section>
  );
}
