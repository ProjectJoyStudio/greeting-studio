// Accounting: the supporting documents of a financial record, shown where the record is shown (Order 35.4).
// A list asks once for the records it displays; each record then tells whether a document is attached and
// how far its storage has come. Attaching a document never changes the record, its amount or its status.
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useQueries } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Paperclip } from "lucide-react";

import {
  DOCUMENT_TYPES, recordSupport, targetKey, type DocTarget, type DocumentFilter, type RecordSupport, type TargetDocs,
} from "@/lib/accounting/documents";
import { linkDocumentFn, loadDocumentsFn, loadRecordDocumentsFn } from "@/lib/accounting/documents.functions";
import { hasAccounting, type AccountingRights } from "@/lib/accounting/model";

import { DocumentUploadForm, Pages, typeName, type MetaForm, type SourceOption } from "./documents-forms";
import {
  ACCOUNTING_KEY, Badge, Field, IDLE, StatusLine, hint, plainButton, useAccountingQuery, useRefreshAccounting, wide, type Status, type Tr,
} from "./shared";

interface Scope { byKey: Map<string, TargetDocs["docs"]>; pending: boolean }
const DocsContext = createContext<Scope | null>(null);
const CHUNK = 25;

/** Asks for the documents of all records of a list, 25 at a time, so a longer list never repeats earlier requests. */
export function DocsScope({ targets, children }: { targets: DocTarget[]; children: ReactNode }) {
  const load = useServerFn(loadRecordDocumentsFn);
  const signature = targets.map(targetKey).join("|");
  const chunks = useMemo(() => {
    const out: DocTarget[][] = [];
    for (let at = 0; at < targets.length; at += CHUNK) out.push(targets.slice(at, at + CHUNK));
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);
  const results = useQueries({ queries: chunks.map((chunk) => ({
    queryKey: [...ACCOUNTING_KEY, "record-docs", chunk.map(targetKey).join("|")],
    queryFn: () => load({ data: { targets: chunk } }), staleTime: 0, retry: false,
  })) });
  const scope = useMemo<Scope>(() => {
    const byKey = new Map<string, TargetDocs["docs"]>();
    for (const result of results) {
      if (!result.data?.ok) continue;
      for (const row of result.data.data) byKey.set(targetKey(row), row.docs);
    }
    return { byKey, pending: results.some((r) => r.isPending) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [results.map((r) => r.dataUpdatedAt).join("|"), results.some((r) => r.isPending)]);
  return <DocsContext.Provider value={scope}>{children}</DocsContext.Provider>;
}

const TONE: Record<RecordSupport, "good" | "warn" | "bad" | "muted"> = {
  none: "muted", deleted: "muted", threat: "bad", incomplete: "bad", unchecked: "warn", backup_pending: "warn", protected: "good",
};

const EMPTY_FILTER: DocumentFilter = {
  docType: null, sourceId: null, q: null, number: null, fileName: null, from: null, to: null, periodFrom: null, periodTo: null,
  currency: null, status: null, linked: null, security: null, target: null, view: null,
};

/**
 * Finding a document that is already in the register. The search, the filters and the pages run in the
 * database of the one register, in a fixed order (newest upload first), so any document the person may see
 * can be reached, however old. Documents the person may not see never appear.
 */
function Picker({ target, attached, sources, t, onDone }: { target: DocTarget; attached: readonly (string | null)[]; sources: SourceOption[]; t: Tr; onDone: () => void }) {
  const load = useServerFn(loadDocumentsFn);
  const link = useServerFn(linkDocumentFn);
  const refresh = useRefreshAccounting();
  const [draft, setDraft] = useState({ q: "", type: "", source: "", from: "", to: "" });
  const [asked, setAsked] = useState<typeof draft | null>(null);
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(IDLE);
  const filter: DocumentFilter = { ...EMPTY_FILTER, q: asked?.q.trim() || null, docType: asked?.type || null, sourceId: asked?.source || null, from: asked?.from || null, to: asked?.to || null };
  const q = useAccountingQuery(["documents-pick", JSON.stringify(asked), page], () => load({ data: { filter, page } }), asked !== null);
  const find = () => { setAsked({ ...draft }); setPage(1); };
  async function attach(documentId: string) {
    setBusy(true);
    setStatus(IDLE);
    try {
      const result = await link({ data: { documentId, target, active: true, reason: null } });
      setStatus(result.ok ? { kind: "saved" } : { kind: "error", code: result.code });
      if (result.ok) { await refresh(); onDone(); }
    } catch {
      setStatus({ kind: "error", code: "failed" });
    } finally {
      setBusy(false);
    }
  }
  const rows = q.data?.ok ? q.data.data.rows.filter((r) => r.status !== "rejected" && r.deletionState === null) : [];
  return (
    <form className="space-y-2 rounded-xl border border-border/60 bg-background/60 p-3" onSubmit={(e) => { e.preventDefault(); find(); }}>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        <Field label={t("doc_pick_search")}>
          <input className={wide} maxLength={100} value={draft.q} onChange={(e) => setDraft((d) => ({ ...d, q: e.target.value }))} />
        </Field>
        <Field label={t("doc_field_type")}>
          <select className={wide} value={draft.type} onChange={(e) => setDraft((d) => ({ ...d, type: e.target.value }))}>
            <option value="">{t("filter_all")}</option>
            {DOCUMENT_TYPES.map((k) => <option key={k} value={k}>{typeName(t, k)}</option>)}
          </select>
        </Field>
        <Field label={t("doc_field_source")}>
          <select className={wide} value={draft.source} onChange={(e) => setDraft((d) => ({ ...d, source: e.target.value }))}>
            <option value="">{t("filter_all")}</option>
            {sources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
        <Field label={t("doc_f_date_from")}><input type="date" className={wide} value={draft.from} onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value }))} /></Field>
        <Field label={t("doc_f_date_to")}><input type="date" className={wide} value={draft.to} onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value }))} /></Field>
        <div className="flex items-end"><button type="submit" className={plainButton}>{t("doc_pick_find")}</button></div>
      </div>
      {asked !== null && (q.isPending ? <p className={hint}>{t("loading")}</p>
        : !q.data?.ok ? <p role="alert" className="text-xs text-destructive">{t(q.data?.code === "forbidden" ? "forbidden" : "unavailable")}</p>
        : q.data.data.total === 0 ? <p className={hint}>{t("doc_pick_none")}</p> : (
          <>
            <ul className="space-y-1">
              {rows.map((r) => (
                <li key={r.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 text-xs">
                  <span className="min-w-0 break-words text-foreground">{r.title}<span className="text-muted-foreground"> · {typeName(t, r.docType)}{r.number ? ` · ${r.number}` : ""}{r.documentDate ? ` · ${r.documentDate}` : ""}{r.sourceName ?? r.issuer ? ` · ${r.sourceName ?? r.issuer}` : ""}</span></span>
                  {attached.includes(r.id) ? <span className={hint}>{t("doc_pick_attached")}</span>
                    : <button type="button" className={plainButton} disabled={busy} onClick={() => void attach(r.id)}>{t("doc_attach")}</button>}
                </li>
              ))}
            </ul>
            <Pages page={q.data.data.page} pageSize={q.data.data.pageSize} total={q.data.data.total} onPage={setPage} label={t("doc_total")} t={t} />
          </>
        ))}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={plainButton} disabled={busy} onClick={onDone}>{t("cancel")}</button>
        <StatusLine status={status} t={t} />
      </div>
    </form>
  );
}

/**
 * The line under a record: whether a supporting document is attached and how far its storage has come,
 * the attached documents by name (only with the right to view documents), and attaching or uploading one.
 * A record the reader may not see gets no line at all.
 */
export function SupportingDocs({ target, rights, sources, defaults, t }: {
  target: DocTarget; rights: AccountingRights; sources: SourceOption[]; defaults?: Partial<MetaForm> | undefined; t: Tr;
}) {
  const scope = useContext(DocsContext);
  const [form, setForm] = useState<"none" | "pick" | "upload">("none");
  if (!scope) return null;
  const docs = scope.byKey.get(targetKey(target));
  if (!docs) return scope.pending ? <p className={`${hint} mt-2`}>{t("loading")}</p> : null;
  const support = recordSupport(docs);
  const mayView = hasAccounting(rights, "view_documents");
  const mayLink = mayView && hasAccounting(rights, "link_documents");
  const mayUpload = hasAccounting(rights, "upload_documents") && hasAccounting(rights, "link_documents");
  return (
    <div className="mt-2 space-y-2 border-t border-border/40 pt-2">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Paperclip className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <Badge tone={TONE[support]}>{t(`doc_support_${support}`)}</Badge>
        {docs.length > 0 && !mayView && <span className={hint}>{docs.length}</span>}
        {mayView && docs.map((d) => d.id && (
          <Link key={d.id} to="/admin/accounting/documents" search={{ doc: d.id }} className="min-w-0 break-words text-primary underline-offset-4 hover:underline">
            {d.title}{d.status === "deleted" ? ` (${t("doc_status_deleted")})` : ""}
          </Link>
        ))}
        {!mayView && docs.some((d) => d.status === "deleted") && <span className={hint}>{t("doc_support_deleted")}</span>}
        {form === "none" && mayLink && <button type="button" className={plainButton} onClick={() => setForm("pick")}>{t("doc_attach_existing")}</button>}
        {form === "none" && mayUpload && <button type="button" className={plainButton} onClick={() => setForm("upload")}>{t("doc_attach_new")}</button>}
      </div>
      {form === "pick" && mayLink && <Picker target={target} attached={docs.map((d) => d.id)} sources={sources} t={t} onDone={() => setForm("none")} />}
      {form === "upload" && mayUpload && <DocumentUploadForm t={t} sources={sources} targets={[target]} defaults={defaults} onDone={() => setForm("none")} />}
    </div>
  );
}
