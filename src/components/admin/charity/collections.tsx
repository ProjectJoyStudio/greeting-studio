// Collection Management: the current collection, the completed ones and the manual confirmations that an
// external transfer covered their credits. These are internal accounting notes only: nothing here pays
// anyone, moves credits or changes a customer's balance.
import { useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";

import {
  COLLECTION_PAGE_SIZE, parseConfirmedCredits, type CollectionStatus, type CompletedCollection, type CurrentCollection, type ReportRef,
  type TransferConfirmation,
} from "@/lib/charity/admin-model";
import { closeCharityCollectionFn, confirmCharityTransferFn, correctCharityTransferFn, loadCharityCollectionsFn } from "@/lib/charity/admin.functions";
import { collectionProgress, collectionRemaining, textIn } from "@/lib/charity/model";
import type { Lang } from "@/lib/i18n/types";

import {
  Badge, F, Field, Fields, IDLE, Loaded, Note, Pager, Shell, StatusLine, area, card, credits, dangerButton, eur, fmt, heading, hint, link, plainButton,
  primaryButton, useCharityQuery, useCh, useRefreshCharity, wide, type Status, type Tr,
} from "./shared";

const statusTone = (status: CollectionStatus) => (status === "transferred" ? "good" : status === "active" ? "muted" : "warn");
const reportName = (r: ReportRef, lang: Lang, t: Tr): string => textIn(r.titles ?? {}, lang) || r.foundation || t("report_untitled");

function Current({ c, nextTarget, t, lang }: { c: CurrentCollection; nextTarget: number | null; t: Tr; lang: Lang }) {
  const close = useServerFn(closeCharityCollectionFn);
  const refresh = useRefreshCharity();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(IDLE);
  const n = (value: number) => credits(value, lang);
  const remaining = collectionRemaining(c.collected_credits, c.target_credits);
  const progress = collectionProgress(c.collected_credits, c.target_credits);

  async function submit() {
    if (reason.trim().length < 3) { setStatus({ kind: "error", code: "invalid_reason" }); return; }
    setBusy(true);
    let code: string | null = null;
    try {
      const result = await close({ data: { collectionId: c.id, reason: reason.trim() } });
      if (!result.ok) code = result.code;
    } catch { code = "failed"; }
    await refresh();
    setBusy(false);
    if (code) { setStatus({ kind: "error", code }); return; }
    setOpen(false); setReason(""); setSure(false); setStatus(IDLE);
  }

  return (
    <section className={card} aria-label={t("current_collection")}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className={heading}>{t("current_collection")} №{c.number}</h2>
        <Badge tone="muted">{t("col_active")}</Badge>
      </div>
      <Fields>
        <F label={t("collection_id")}><code className="break-all text-[11px]">{c.id}</code></F>
        <F label={t("opened_at")}>{fmt(c.opened_at, lang)}</F>
        <F label={t("target")}>{c.target_credits !== null ? n(c.target_credits) : t("not_set")}</F>
        <F label={t("collected")}>{n(c.collected_credits)}</F>
        <F label={t("remaining")}>{remaining !== null ? n(remaining) : t("not_set")}</F>
        <F label={t("st_progress")}>{progress !== null ? `${progress}%` : t("not_set")}</F>
        <F label={t("equivalent")}>{eur(c.amount_eur)}</F>
        <F label={t("donations_count")}>{n(c.donations)}</F>
        <F label={t("next_target")}>{nextTarget !== null ? n(nextTarget) : t("not_set")}</F>
      </Fields>
      {progress !== null && (
        <div role="progressbar" aria-label={t("st_progress")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} className="mt-3 h-2 w-full overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-primary" style={{ width: `${progress}%` }} />
        </div>
      )}
      <p className={`${hint} mt-3`}>{t("threshold_note")}</p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Link to="/admin/charity/donations" search={{ collection: c.id }} className={`${link} text-sm`}>{t("show_donations")}</Link>
        {!open && (
          <button type="button" className={dangerButton} disabled={c.collected_credits <= 0} onClick={() => setOpen(true)} title={c.collected_credits <= 0 ? t("err_empty") : undefined}>
            {t("close_early")}
          </button>
        )}
      </div>
      {open && (
        <div className="mt-3 space-y-2 rounded-xl border border-destructive/30 p-3">
          <p className="text-sm text-foreground">{t("close_early_text")}</p>
          <Field label={t("close_reason")}>
            <textarea className={area} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <label className="flex items-start gap-2 text-xs text-foreground">
            <input type="checkbox" className="mt-0.5" checked={sure} onChange={(e) => setSure(e.target.checked)} /> {t("close_confirm")} ({n(c.collected_credits)} {t("credits_unit")})
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={dangerButton} disabled={busy || !sure} onClick={() => void submit()}>{t("close_early_do")}</button>
            <button type="button" className={plainButton} disabled={busy} onClick={() => { setOpen(false); setStatus(IDLE); }}>{t("cancel")}</button>
          </div>
          <StatusLine status={status} t={t} />
        </div>
      )}
    </section>
  );
}

/** Marks credits of one completed collection as covered by an external transfer the accounting department confirmed. */
function ConfirmTransfer({ c, reports, t, lang }: { c: CompletedCollection; reports: ReportRef[]; t: Tr; lang: Lang }) {
  const confirm = useServerFn(confirmCharityTransferFn);
  const refresh = useRefreshCharity();
  const remaining = c.collected_credits - c.transferred_credits;
  const [open, setOpen] = useState(false);
  const [raw, setRaw] = useState("");
  const [reportId, setReportId] = useState("");
  const [note, setNote] = useState("");
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(IDLE);
  // One key per confirmation: a repeated click or a retry after a lost answer is never counted twice.
  const attempt = useRef<{ key: string; signature: string } | null>(null);

  if (remaining <= 0) return null;
  if (!open) return <button type="button" className={plainButton} onClick={() => setOpen(true)}>{t("confirm_transfer")}</button>;

  async function submit() {
    const parsed = parseConfirmedCredits(raw, remaining);
    if (!parsed.ok) { setStatus({ kind: "error", code: `credits_${parsed.error}` }); return; }
    if (!reportId) { setStatus({ kind: "error", code: "report_missing" }); return; }
    const signature = `${c.id}:${reportId}:${parsed.credits}`;
    const requestKey = attempt.current?.signature === signature ? attempt.current.key : crypto.randomUUID();
    attempt.current = { key: requestKey, signature };
    setBusy(true);
    let code: string | null = null;
    try {
      const result = await confirm({ data: { collectionId: c.id, reportId, credits: parsed.credits, note: note.trim(), requestKey } });
      if (!result.ok) code = result.code;
    } catch { code = "failed"; }
    await refresh();
    setBusy(false);
    if (code) {
      // A refusal is final for this key; only a lost answer keeps it for the retry.
      if (code !== "failed") attempt.current = null;
      setStatus({ kind: "error", code });
      return;
    }
    attempt.current = null;
    setOpen(false); setRaw(""); setNote(""); setSure(false); setStatus(IDLE);
  }

  return (
    <div className="space-y-2 rounded-xl border border-border/60 p-3">
      <p className="text-sm font-medium text-foreground">{t("confirm_transfer")}</p>
      <p className={hint}>{t("confirm_text")}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label={`${t("confirm_credits")} (${t("unconfirmed")}: ${credits(remaining, lang)})`} note={t("confirm_credits_note")}>
          <span className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
            <input className={wide} inputMode="numeric" value={raw} onChange={(e) => setRaw(e.target.value)} />
            <button type="button" className={plainButton} onClick={() => setRaw(String(remaining))}>{t("confirm_whole")}</button>
          </span>
        </Field>
        <Field label={t("confirm_report")} note={reports.length === 0 ? t("confirm_report_none") : t("confirm_report_note")}>
          <select className={wide} value={reportId} onChange={(e) => setReportId(e.target.value)}>
            <option value="">{t("choose")}</option>
            {reports.map((r) => <option key={r.id} value={r.id}>{reportName(r, lang, t)} · {t(`rep_${r.status}`)}</option>)}
          </select>
        </Field>
      </div>
      <Field label={t("confirm_note")}>
        <input className={wide} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <label className="flex items-start gap-2 text-xs text-foreground">
        <input type="checkbox" className="mt-0.5" checked={sure} onChange={(e) => setSure(e.target.checked)} /> {t("confirm_sure")}
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={primaryButton} disabled={busy || !sure} onClick={() => void submit()}>{t("confirm_do")}</button>
        <button type="button" className={plainButton} disabled={busy} onClick={() => { setOpen(false); setStatus(IDLE); }}>{t("cancel")}</button>
        <Link to="/admin/charity/reports" className={`${link} text-xs`}>{t("nav_reports")}</Link>
      </div>
      <StatusLine status={status} t={t} />
    </div>
  );
}

/**
 * One recorded confirmation. A mistaken one is reversed by a separate correction record: the confirmation
 * itself stays, its credits return to "awaiting transfer", and the right amount can be confirmed again.
 */
function Confirmation({ x, report, t, lang }: { x: TransferConfirmation; report: ReportRef | undefined; t: Tr; lang: Lang }) {
  const correct = useServerFn(correctCharityTransferFn);
  const refresh = useRefreshCharity();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(IDLE);

  async function submit() {
    if (reason.trim().length < 3) { setStatus({ kind: "error", code: "invalid_reason" }); return; }
    if (!sure) { setStatus({ kind: "error", code: "confirmation_required" }); return; }
    setBusy(true);
    let code: string | null = null;
    try {
      const result = await correct({ data: { confirmationId: x.id, reason: reason.trim(), confirmed: true } });
      if (!result.ok) code = result.code;
    } catch { code = "failed"; }
    await refresh();
    setBusy(false);
    if (code) { setStatus({ kind: "error", code }); return; }
    setOpen(false); setReason(""); setSure(false); setStatus(IDLE);
  }

  return (
    <li className="space-y-1">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className={x.correction ? "text-muted-foreground line-through" : ""}>
          {fmt(x.confirmed_at, lang)} · {credits(x.credits, lang)} {t("credits_unit")}{report ? ` · ${reportName(report, lang, t)}` : ""}{x.note ? ` · ${x.note}` : ""}
        </span>
        {x.correction && <Badge tone="warn">{t("corrected_badge")}</Badge>}
        {!x.correction && !open && <button type="button" className={`${link} text-xs`} onClick={() => setOpen(true)}>{t("correct_open")}</button>}
      </p>
      {x.correction && <p className={hint}>{t("corrected_at")}: {fmt(x.correction.corrected_at, lang)} · {t("correct_reason")}: {x.correction.reason}</p>}
      {x.report_review && (
        <p role="note" className="rounded-md border border-border/60 bg-muted/40 p-2 text-xs text-foreground">
          {t("correct_report_notice")} <Link to="/admin/charity/reports" className={link}>{t("nav_reports")}</Link>
        </p>
      )}
      {open && (
        <div className="space-y-2 rounded-xl border border-destructive/30 p-3">
          <p className="text-xs text-foreground">{t("correct_text")}</p>
          <Field label={t("correct_reason")}>
            <textarea className={area} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <label className="flex items-start gap-2 text-xs text-foreground">
            <input type="checkbox" className="mt-0.5" checked={sure} onChange={(e) => setSure(e.target.checked)} /> {t("correct_sure")} ({credits(x.credits, lang)} {t("credits_unit")})
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={dangerButton} disabled={busy || !sure} onClick={() => void submit()}>{t("correct_do")}</button>
            <button type="button" className={plainButton} disabled={busy} onClick={() => { setOpen(false); setStatus(IDLE); }}>{t("cancel")}</button>
          </div>
          <StatusLine status={status} t={t} />
        </div>
      )}
    </li>
  );
}

function Completed({ c, reports, t, lang }: { c: CompletedCollection; reports: ReportRef[]; t: Tr; lang: Lang }) {
  const n = (value: number) => credits(value, lang);
  const remaining = c.collected_credits - c.transferred_credits;
  return (
    <li className={card}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className={heading}>{t("collection")} №{c.number}</h3>
        <Badge tone={statusTone(c.status)}>{t(`col_${c.status}`)}</Badge>
        <span className={hint}>{t(c.close_kind === "early" ? "closed_early" : "closed_target")}</span>
      </div>
      <Fields>
        <F label={t("collection_id")}><code className="break-all text-[11px]">{c.id}</code></F>
        <F label={t("opened_at")}>{fmt(c.opened_at, lang)}</F>
        <F label={t("closed_at")}>{fmt(c.closed_at, lang)}</F>
        <F label={t("target")}>{c.target_credits !== null ? n(c.target_credits) : t("not_set")}</F>
        <F label={t("collected")}>{n(c.collected_credits)}</F>
        <F label={t("equivalent_hist")}>{eur(c.amount_eur)}</F>
        <F label={t("donations_count")}>{n(c.donations)}</F>
        <F label={t("transferred")}>{n(c.transferred_credits)}</F>
        <F label={t("unconfirmed")}>{n(remaining)}</F>
      </Fields>
      {c.close_reason && <p className={`${hint} mt-2`}>{t("close_reason")}: {c.close_reason}</p>}

      <div className="mt-3 border-t border-border/60 pt-2">
        <p className="text-[11px] font-medium text-muted-foreground">{t("linked_reports")}</p>
        {c.reports.length === 0 ? <p className={hint}>{t("none")}</p> : (
          <ul className="mt-1 space-y-0.5 text-sm text-foreground">
            {c.reports.map((r) => <li key={r.id}>{reportName(r, lang, t)} <Badge tone={r.status === "published" ? "good" : "muted"}>{t(`rep_${r.status}`)}</Badge></li>)}
          </ul>
        )}
      </div>
      <div className="mt-3 border-t border-border/60 pt-2">
        <p className="text-[11px] font-medium text-muted-foreground">{t("confirmations")}</p>
        {c.confirmations.length === 0 ? <p className={hint}>{t("none")}</p> : (
          <ul className="mt-1 space-y-2 text-xs text-foreground">
            {c.confirmations.map((x) => (
              <Confirmation key={x.id} x={x} report={[...c.reports, ...reports].find((r) => r.id === x.report_id)} t={t} lang={lang} />
            ))}
          </ul>
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-start gap-3">
        <Link to="/admin/charity/donations" search={{ collection: c.id }} className={`${link} text-sm`}>{t("show_donations")}</Link>
      </div>
      <div className="mt-3"><ConfirmTransfer c={c} reports={reports} t={t} lang={lang} /></div>
    </li>
  );
}

export function CharityCollectionsPage() {
  const { t, lang } = useCh();
  const load = useServerFn(loadCharityCollectionsFn);
  const [page, setPage] = useState(1);
  const q = useCharityQuery(["collections", page], () => load({ data: { page } }));
  return (
    <Shell t={t} title={t("nav_collections")} intro={t("collections_intro")}>
      <Note>{t("separation_note")}</Note>
      <Loaded q={q} t={t}>
        {(data) => (
          <>
            {data.current ? <Current c={data.current} nextTarget={data.next_target} t={t} lang={lang} /> : <p className={`${card} ${hint}`}>{t("no_current")}</p>}
            <section className="space-y-3" aria-label={t("completed_collections")}>
              <h2 className={heading}>{t("completed_collections")}</h2>
              {data.completed.length === 0 ? <p className={`${card} ${hint}`}>{t("empty_collections")}</p>
                : <ul className="space-y-3">{data.completed.map((c) => <Completed key={c.id} c={c} reports={data.report_options} t={t} lang={lang} />)}</ul>}
              <Pager t={t} page={page} pageSize={COLLECTION_PAGE_SIZE} total={data.total} onPage={setPage} />
            </section>
          </>
        )}
      </Loaded>
    </Shell>
  );
}
