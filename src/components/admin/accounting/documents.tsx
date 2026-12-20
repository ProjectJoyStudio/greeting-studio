// Accounting: Financial Documents (Order 35.4). One register of supporting documents for the whole of
// Accounting. The list is searched and paged in the database, so it stays quick however many documents
// there are; a document's file is never loaded for the list.
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";

import {
  DOCUMENT_SECURITY, DOCUMENT_STATUSES, DOCUMENT_TYPES, DOCUMENT_VIEWS, fileHeld, filterOf, hasFilters, securityTone, sizeText, statusTone,
  type DocumentRow, type DocumentsData, type DocumentsPatch, type DocumentsSearch,
} from "@/lib/accounting/documents";
import { loadDocumentsFn } from "@/lib/accounting/documents.functions";
import { hasAccounting } from "@/lib/accounting/model";
import type { Lang } from "@/lib/i18n/types";

import { DocumentPanel } from "./documents-detail";
import { DocumentUploadForm, Pages, typeName } from "./documents-forms";
import { Badge, Field, Loaded, Note, Shell, card, chip, heading, hint, plainButton, primaryButton, useAc, useAccountingQuery, wide, type Tr } from "./shared";

type Draft = Required<{ [K in "type" | "source" | "q" | "number" | "file" | "from" | "to" | "pfrom" | "pto" | "currency" | "status" | "linked" | "sec"]: string }>;
const draftOf = (s: DocumentsSearch): Draft => ({
  type: s.type ?? "", source: s.source ?? "", q: s.q ?? "", number: s.number ?? "", file: s.file ?? "", from: s.from ?? "", to: s.to ?? "",
  pfrom: s.pfrom ?? "", pto: s.pto ?? "", currency: s.currency ?? "", status: s.status ?? "", linked: s.linked ?? "", sec: s.sec ?? "",
});

function Filters({ search, setSearch, data, t }: { search: DocumentsSearch; setSearch: (patch: DocumentsPatch) => void; data: DocumentsData | null; t: Tr }) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(search));
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const apply = () => setSearch({
    ...Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, v.trim() === "" ? null : v.trim()])),
    currency: draft.currency.trim() === "" ? null : draft.currency.trim().toUpperCase(), page: null, doc: null,
  } as DocumentsPatch);
  const clear = () => setSearch({
    type: null, source: null, q: null, number: null, file: null, from: null, to: null, pfrom: null, pto: null, currency: null, status: null,
    linked: null, sec: null, tk: null, ti: null, tm: null, page: null,
  });
  const types: string[] = [...DOCUMENT_TYPES];
  if (draft.type !== "" && !types.includes(draft.type)) types.push(draft.type);
  return (
    <form className={`${card} space-y-3`} onSubmit={(e) => { e.preventDefault(); apply(); }}>
      <h2 className={heading}>{t("doc_search_title")}</h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label={t("doc_f_text")}><input className={wide} maxLength={100} value={draft.q} onChange={(e) => set({ q: e.target.value })} /></Field>
        <Field label={t("doc_field_number")}><input className={wide} maxLength={100} value={draft.number} onChange={(e) => set({ number: e.target.value })} /></Field>
        <Field label={t("doc_file_name")}><input className={wide} maxLength={100} value={draft.file} onChange={(e) => set({ file: e.target.value })} /></Field>
        <Field label={t("doc_field_type")}>
          <select className={wide} value={draft.type} onChange={(e) => set({ type: e.target.value })}>
            <option value="">{t("filter_all")}</option>
            {types.map((k) => <option key={k} value={k}>{typeName(t, k)}</option>)}
          </select>
        </Field>
        <Field label={t("doc_field_source")}>
          <select className={wide} value={draft.source} onChange={(e) => set({ source: e.target.value })}>
            <option value="">{t("filter_all")}</option>
            {(data?.sources ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
        <Field label={t("doc_f_status")}>
          <select className={wide} value={draft.status} onChange={(e) => set({ status: e.target.value })}>
            <option value="">{t("filter_all")}</option>
            {DOCUMENT_STATUSES.map((s) => <option key={s} value={s}>{t(`doc_status_${s}`)}</option>)}
          </select>
        </Field>
        <Field label={t("doc_sec_title")}>
          <select className={wide} value={draft.sec} onChange={(e) => set({ sec: e.target.value })}>
            <option value="">{t("filter_all")}</option>
            {DOCUMENT_SECURITY.map((s) => <option key={s} value={s}>{t(`doc_sec_${s}`)}</option>)}
          </select>
        </Field>
        <Field label={t("doc_f_linked")}>
          <select className={wide} value={draft.linked} onChange={(e) => set({ linked: e.target.value })}>
            <option value="">{t("filter_all")}</option>
            <option value="yes">{t("doc_f_linked_yes")}</option>
            <option value="no">{t("doc_f_linked_no")}</option>
          </select>
        </Field>
        <Field label={t("field_currency")}><input className={wide} maxLength={3} value={draft.currency} onChange={(e) => set({ currency: e.target.value.toUpperCase() })} /></Field>
        <Field label={t("doc_f_date_from")}><input type="date" className={wide} value={draft.from} onChange={(e) => set({ from: e.target.value })} /></Field>
        <Field label={t("doc_f_date_to")}><input type="date" className={wide} value={draft.to} onChange={(e) => set({ to: e.target.value })} /></Field>
        <Field label={t("doc_f_period_from")}><input type="date" className={wide} value={draft.pfrom} onChange={(e) => set({ pfrom: e.target.value })} /></Field>
        <Field label={t("doc_f_period_to")}><input type="date" className={wide} value={draft.pto} onChange={(e) => set({ pto: e.target.value })} /></Field>
      </div>
      {search.tk && search.ti && <p className={hint}>{t("doc_f_target")}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryButton}>{t("apply")}</button>
        {hasFilters(search) && <button type="button" className={plainButton} onClick={clear}>{t("doc_f_clear")}</button>}
      </div>
    </form>
  );
}

function RowCard({ d, open, onOpen, t }: { d: DocumentRow; open: boolean; onOpen: () => void; t: Tr }) {
  return (
    <li>
      <button type="button" onClick={onOpen} aria-current={open ? "true" : undefined}
        className={`w-full rounded-xl border p-3 text-left ${open ? "border-primary/60 bg-primary/5" : "border-border/60 bg-background/60 hover:border-border"}`}>
        <span className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
          <span className="min-w-0 break-words text-sm font-medium text-foreground">{d.title}</span>
          <span className="flex flex-wrap justify-end gap-1">
            <Badge tone={statusTone(d.status)}>{t(`doc_status_${d.status}`)}</Badge>
            {fileHeld(d.status) && <Badge tone={securityTone(d.security)}>{t(`doc_sec_${d.security}`)}</Badge>}
            {d.archivedAt && d.deletionState === null && <Badge tone="muted">{t("doc_archived")}</Badge>}
            {d.holds > 0 && <Badge tone="warn">{t("doc_hold_active")}</Badge>}
          </span>
        </span>
        <span className="mt-1 block break-words text-xs text-muted-foreground">
          {typeName(t, d.docType)}
          {d.number ? ` · ${d.number}` : ""}
          {d.documentDate ? ` · ${d.documentDate}` : ""}
          {d.sourceName ?? d.issuer ? ` · ${d.sourceName ?? d.issuer}` : ""}
          {d.amount !== null ? ` · ${d.amount} ${d.currency ?? ""}` : ""}
        </span>
        <span className="mt-1 block break-words text-xs text-muted-foreground">
          {d.fileName} · {sizeText(d.size)} · {d.links > 0 ? `${t("doc_links_count")}: ${d.links}` : t("doc_links_none")}
          {d.replacedById ? ` · ${t("doc_was_replaced")}` : ""}
          {d.movesPlanned > 0 ? ` · ${t("doc_moves_waiting_short")}: ${d.movesPlanned}` : ""}
        </span>
      </button>
    </li>
  );
}

function Body({ data, search, setSearch, t, lang }: { data: DocumentsData; search: DocumentsSearch; setSearch: (patch: DocumentsPatch) => void; t: Tr; lang: Lang }) {
  const [adding, setAdding] = useState(false);
  const open = (id: string | null) => setSearch({ doc: id });
  const view = search.view ?? "active";
  return (
    <>
      {hasAccounting(data.rights, "upload_documents") && (
        <section className={`${card} space-y-3`}>
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
            <h2 className={`${heading} min-w-0`}>{t("doc_upload_title")}</h2>
            {!adding && <button type="button" className={primaryButton} onClick={() => setAdding(true)}>{t("doc_upload_open")}</button>}
          </div>
          <p className={hint}>{t("doc_upload_rule")} {data.maxMb !== null ? `${t("doc_size_limit")} ${data.maxMb} MB.` : t("doc_size_none")}</p>
          {!data.antivirus && <p className={hint}>{t("doc_antivirus_off_note")}</p>}
          {adding && <DocumentUploadForm antivirus={data.antivirus} t={t} sources={data.sources} maxMb={data.maxMb} onDone={() => setAdding(false)} />}
        </section>
      )}
      <div className={`grid items-start gap-4 ${search.doc ? "lg:grid-cols-2" : ""}`}>
        <section className={`${card} space-y-3`}>
          <h2 className={heading}>{t("doc_list_title")}</h2>
          <div role="tablist" aria-label={t("doc_view_label")} className="flex flex-wrap gap-1.5">
            {DOCUMENT_VIEWS.map((v) => (
              <button key={v} type="button" role="tab" aria-selected={view === v} className={chip(view === v)}
                onClick={() => setSearch({ view: v === "active" ? null : v, page: null, doc: null })}>
                {t(`doc_view_${v}`)}
              </button>
            ))}
          </div>
          <p className={hint}>{t(`doc_view_note_${view}`)}</p>
          {data.rows.length === 0 ? <p className={hint}>{t(hasFilters(search) || view !== "active" ? "doc_none_found" : "doc_none_yet")}</p> : (
            <ul className="space-y-2">{data.rows.map((d) => <RowCard key={d.id} d={d} open={search.doc === d.id} onOpen={() => open(d.id)} t={t} />)}</ul>
          )}
          <Pages page={data.page} pageSize={data.pageSize} total={data.total} onPage={(next) => setSearch({ page: next })} label={t("doc_total")} t={t} />
        </section>
        {search.doc && <DocumentPanel key={search.doc} id={search.doc} data={data} t={t} lang={lang} onClose={() => open(null)} onOpen={open} />}
      </div>
    </>
  );
}

export function DocumentsPage({ search, setSearch }: { search: DocumentsSearch; setSearch: (patch: DocumentsPatch) => void }) {
  const { t, lang } = useAc();
  const load = useServerFn(loadDocumentsFn);
  const filter = filterOf(search);
  const page = search.page ?? 1;
  const q = useAccountingQuery(["documents", JSON.stringify(filter), page], () => load({ data: { filter, page } }));
  const data = q.data?.ok ? q.data.data : null;
  const filterKey = JSON.stringify({ ...search, page: undefined, doc: undefined });
  return (
    <Shell t={t} title={t("doc_title")} intro={t("doc_intro")}>
      <Note>{t("doc_rule")}</Note>
      <Link to="/admin/accounting/reports" className="text-xs text-primary underline-offset-2 hover:underline">{t("rep_title")}</Link>
      <Filters key={filterKey} search={search} setSearch={setSearch} data={data} t={t} />
      <Loaded q={q} t={t}>{(loaded) => <Body data={loaded} search={search} setSearch={setSearch} t={t} lang={lang} />}</Loaded>
    </Shell>
  );
}

