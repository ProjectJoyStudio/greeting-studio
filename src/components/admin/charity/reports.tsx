// Public Charity Reports: a simple publishing tool for reports about real external transfers. It is not
// a payment or accounting system. Visitors read only the last published version of a report; saving,
// publishing, unpublishing or archiving a report never confirms a transfer and never changes a collection.
import { useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Trash2 } from "lucide-react";

import { ReportCard } from "@/components/charity/ReportCard";
import {
  EMPTY_REPORT, REPORT_PAGE_SIZE, REPORT_PHOTOS_MAX, REPORT_PHOTO_MAX_BYTES, countryName, missingForPublication,
  type AdminReport, type CollectionOption, type ReportContent, type ReportStatus, type ReportsData,
} from "@/lib/charity/admin-model";
import { charityReportActionFn, loadCharityReportsFn, saveCharityReportFn, uploadCharityReportPhotoFn } from "@/lib/charity/admin.functions";
import { textIn } from "@/lib/charity/model";
import { codeOptions } from "@/lib/charity/reference-data";
import type { Lang } from "@/lib/i18n/types";

import { CodeSelect } from "./code-select";
import {
  Badge, Field, IDLE, LangTabs, LangText, Loaded, Note, Pager, Shell, StatusLine, card, credits, dangerButton, fileToBase64, fmt, heading, hint, plainButton, primaryButton,
  useCharityQuery, useCh, useRefreshCharity, wide, type PageProps, type Status, type Tr,
} from "./shared";

const statusTone = (status: ReportStatus) => (status === "published" ? "good" : status === "archived" ? "muted" : "warn");

type Draft = { id: string | null; version: number; content: ReportContent; collections: string[] };
const draftOf = (r: AdminReport): Draft => ({ id: r.id, version: r.version, content: r.content, collections: r.collections.map((c) => c.id) });
const NEW_DRAFT: Draft = { id: null, version: 0, content: EMPTY_REPORT, collections: [] };

function Editor({ report, options, urls, t, lang, onClose }: {
  report: AdminReport | null; options: CollectionOption[]; urls: Record<string, string>; t: Tr; lang: Lang; onClose: () => void;
}) {
  const save = useServerFn(saveCharityReportFn);
  const act = useServerFn(charityReportActionFn);
  const upload = useServerFn(uploadCharityReportPhotoFn);
  const refresh = useRefreshCharity();
  const [draft, setDraft] = useState<Draft>(report ? draftOf(report) : NEW_DRAFT);
  const [saved, setSaved] = useState<string>(JSON.stringify(report ? draftOf(report) : NEW_DRAFT));
  const [state, setState] = useState<{ status: ReportStatus; hasPublished: boolean; changed: boolean }>(
    { status: report?.status ?? "draft", hasPublished: report?.has_published ?? false, changed: report?.changed ?? false });
  const [tab, setTab] = useState<Lang>(lang);
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(IDLE);
  const [photoUrls, setPhotoUrls] = useState<Record<string, string>>(urls);
  const c = draft.content;
  const dirty = JSON.stringify(draft) !== saved;
  const archived = state.status === "archived";
  const missing = missingForPublication(c);
  const locked = new Set((report?.collections ?? []).filter((x) => x.confirmed_credits > 0).map((x) => x.id));
  // A value saved earlier stays in its list even when the reference list does not hold it.
  const countries = useMemo(() => codeOptions("country", lang, c.country), [lang, c.country]);
  const currencies = useMemo(() => codeOptions("currency", lang, c.currency), [lang, c.currency]);
  const set = (patch: Partial<ReportContent>) => setDraft((d) => ({ ...d, content: { ...d.content, ...patch } }));

  async function saveDraft(): Promise<Draft | null> {
    setBusy(true);
    setStatus(IDLE);
    try {
      const result = await save({ data: { id: draft.id, content: draft.content, collections: draft.collections, expectedVersion: draft.version } });
      if (!result.ok) { setStatus({ kind: "error", code: result.code }); return null; }
      const next: Draft = { ...draft, id: result.id, version: result.version };
      setDraft(next);
      setSaved(JSON.stringify(next));
      setState((s) => ({ ...s, changed: s.hasPublished }));
      setStatus({ kind: "saved" });
      await refresh();
      return next;
    } catch {
      setStatus({ kind: "error", code: "failed" });
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function action(name: "publish" | "unpublish" | "archive" | "restore") {
    if (!draft.id || dirty) return;
    setBusy(true);
    setStatus(IDLE);
    try {
      const result = await act({ data: { id: draft.id, action: name, expectedVersion: draft.version } });
      if (!result.ok) { setStatus({ kind: "error", code: result.code }); return; }
      const next: Draft = { ...draft, version: draft.version + 1 };
      setDraft(next);
      setSaved(JSON.stringify(next));
      setState((s) => name === "publish" ? { status: "published", hasPublished: true, changed: false }
        : name === "unpublish" ? { ...s, status: "unpublished" }
        : name === "archive" ? { ...s, status: "archived" }
        : { ...s, status: s.hasPublished ? "unpublished" : "draft" });
      setStatus({ kind: "saved" });
      await refresh();
    } catch {
      setStatus({ kind: "error", code: "failed" });
    } finally {
      setBusy(false);
    }
  }

  async function addPhoto(file: File | undefined) {
    if (!file) return;
    if (file.size > REPORT_PHOTO_MAX_BYTES) { setStatus({ kind: "error", code: "too_large" }); return; }
    setBusy(true);
    setStatus(IDLE);
    try {
      const result = await upload({ data: { dataBase64: await fileToBase64(file) } });
      if (!result.ok) { setStatus({ kind: "error", code: result.code }); return; }
      if (result.url) setPhotoUrls((u) => ({ ...u, [result.photo.path]: result.url ?? "" }));
      setDraft((d) => ({ ...d, content: { ...d.content, photos: [...d.content.photos, result.photo] } }));
    } catch {
      setStatus({ kind: "error", code: "failed" });
    } finally {
      setBusy(false);
    }
  }

  const toggleCollection = (id: string, on: boolean) =>
    setDraft((d) => ({ ...d, collections: on ? [...new Set([...d.collections, id])] : d.collections.filter((x) => x !== id) }));
  const numbers = options.filter((o) => draft.collections.includes(o.id)).map((o) => o.number).sort((a, b) => a - b);
  const filled = (code: Lang) => Boolean(c.titles[code] || c.purposes[code] || c.results[code]);

  return (
    <section className={`${card} space-y-4`} aria-label={t("report_editor")}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className={heading}>{draft.id ? t("report_edit") : t("report_new")}</h2>
        <Badge tone={statusTone(state.status)}>{t(`rep_${state.status}`)}</Badge>
        {state.status === "published" && state.changed && <Badge tone="warn">{t("rep_changed")}</Badge>}
        <button type="button" className={`${plainButton} ml-auto`} onClick={onClose}>{t("back_to_list")}</button>
      </div>
      {state.status === "published" && (state.changed || dirty) && <p className={hint}>{t("rep_changed_text")}</p>}
      {archived && <p className={hint}>{t("rep_archived_text")}</p>}

      <fieldset disabled={archived || busy} className="space-y-4">
        <div className="space-y-3 rounded-xl border border-border/60 p-3">
          <LangTabs value={tab} onChange={setTab} filled={filled} t={t} />
          <LangText t={t} label={t("r_title")} lang={tab} value={c.titles} onChange={(titles) => set({ titles })} max={200} />
          <LangText t={t} label={t("r_purpose")} note={t("r_purpose_note")} lang={tab} value={c.purposes} onChange={(purposes) => set({ purposes })} max={2000} rows={4} />
          <LangText t={t} label={t("r_result")} note={t("r_result_note")} lang={tab} value={c.results} onChange={(results) => set({ results })} max={2000} rows={4} />
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label={t("r_foundation")}><input className={wide} maxLength={200} value={c.foundation} onChange={(e) => set({ foundation: e.target.value })} /></Field>
          <Field label={t("r_country")} note={t("r_country_note")}>
            <CodeSelect label={t("r_country")} value={c.country} options={countries} onChange={(country) => set({ country })} t={t} />
          </Field>
          <Field label={t("r_date")} note={t("r_date_note")}><input type="date" className={wide} value={c.transfer_date} onChange={(e) => set({ transfer_date: e.target.value })} /></Field>
          <Field label={t("r_amount")} note={t("r_amount_note")}>
            <input className={wide} inputMode="decimal" maxLength={15} value={c.amount} onChange={(e) => set({ amount: e.target.value.replace(",", ".").replace(/[^0-9.]/g, "") })} />
          </Field>
          <Field label={t("r_currency")} note={t("r_currency_note")}>
            <CodeSelect label={t("r_currency")} value={c.currency} options={currencies} onChange={(currency) => set({ currency })} t={t} />
          </Field>
          <Field label={t("r_website")} note={t("r_website_note")}>
            <input className={wide} type="url" maxLength={300} value={c.website} onChange={(e) => set({ website: e.target.value.trim() })} placeholder="https://" />
          </Field>
        </div>

        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">{t("r_photos")} ({c.photos.length} / {REPORT_PHOTOS_MAX})</p>
          <p className={hint}>{t("r_photos_note")}</p>
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {c.photos.map((p) => (
              <li key={p.path} className="relative aspect-[4/3] overflow-hidden rounded-xl bg-muted">
                {photoUrls[p.path] ? <img src={photoUrls[p.path]} alt={t("r_photo")} className="h-full w-full object-cover" /> : null}
                <button type="button" aria-label={t("r_photo_remove")} className="absolute right-1 top-1 rounded-md bg-background/90 p-1.5 text-destructive"
                  onClick={() => set({ photos: c.photos.filter((x) => x.path !== p.path) })}>
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
          {c.photos.length < REPORT_PHOTOS_MAX && (
            <input type="file" accept="image/png,image/jpeg,image/webp" className="block text-xs text-muted-foreground" aria-label={t("r_photo_add")}
              onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; void addPhoto(file); }} />
          )}
        </div>

        <div className="space-y-1">
          <p className="text-xs text-muted-foreground">{t("r_collections")}</p>
          <p className={hint}>{t("r_collections_note")}</p>
          {options.length === 0 ? <p className={hint}>{t("empty_collections")}</p> : (
            <ul className="flex flex-wrap gap-x-4 gap-y-1">
              {options.map((o) => (
                <li key={o.id}>
                  <label className="flex items-center gap-1.5 text-sm text-foreground">
                    <input type="checkbox" checked={draft.collections.includes(o.id)} disabled={locked.has(o.id)} onChange={(e) => toggleCollection(o.id, e.target.checked)} />
                    №{o.number} · {credits(o.collected_credits, lang)} {t("credits_unit")}{locked.has(o.id) ? ` · ${t("r_collection_locked")}` : ""}
                  </label>
                </li>
              ))}
            </ul>
          )}
        </div>
      </fieldset>

      {missing.length > 0 && <p className={hint}>{t("r_missing")}: {missing.map((m) => t(`r_field_${m}`)).join(", ")}</p>}
      {dirty && <p className={hint}>{t("r_unsaved")}</p>}

      <div className="flex flex-wrap items-center gap-2">
        {!archived && <button type="button" className={primaryButton} disabled={busy || !dirty} onClick={() => void saveDraft()}>{t(state.hasPublished ? "r_save_changes" : "r_save_draft")}</button>}
        <button type="button" className={plainButton} onClick={() => setPreview((v) => !v)}>{t(preview ? "r_preview_hide" : "r_preview")}</button>
        {!archived && (
          <button type="button" className={plainButton} disabled={busy || dirty || !draft.id || missing.length > 0 || (state.status === "published" && !state.changed)}
            onClick={() => void action("publish")}>
            {t(state.status === "published" ? "r_publish_update" : "r_publish")}
          </button>
        )}
        {state.status === "published" && <button type="button" className={plainButton} disabled={busy || dirty} onClick={() => void action("unpublish")}>{t("r_unpublish")}</button>}
        {!archived && draft.id && <button type="button" className={dangerButton} disabled={busy || dirty} onClick={() => void action("archive")}>{t("r_archive")}</button>}
        {archived && <button type="button" className={plainButton} disabled={busy} onClick={() => void action("restore")}>{t("r_restore")}</button>}
      </div>
      <StatusLine status={status} t={t} />

      {preview && (
        <div className="space-y-2 border-t border-border/60 pt-3">
          <p className={hint}>{t("r_preview_note")}</p>
          <ReportCard content={c} photoUrls={c.photos.map((p) => photoUrls[p.path]).filter((u): u is string => Boolean(u))} collections={numbers}
            updatedAt={report?.published_at ?? null} />
        </div>
      )}
    </section>
  );
}

function ReportList({ data, t, lang, onOpen }: { data: ReportsData; t: Tr; lang: Lang; onOpen: (id: string | "new") => void }) {
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={primaryButton} onClick={() => onOpen("new")}>{t("report_new")}</button>
        <a href="/charity-reports" target="_blank" rel="noopener" className={plainButton}>{t("open_public_page")}</a>
      </div>
      {data.reports.length === 0 ? <p className={`${card} ${hint}`}>{t("empty_reports")}</p> : (
        <ul className="space-y-3">
          {data.reports.map((r) => (
            <li key={r.id} className={`${card} grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3`}>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 truncate text-sm font-medium text-foreground">{textIn(r.content.titles, lang) || r.content.foundation || t("report_untitled")}</span>
                  <Badge tone={statusTone(r.status)}>{t(`rep_${r.status}`)}</Badge>
                  {r.status === "published" && r.changed && <Badge tone="warn">{t("rep_changed")}</Badge>}
                </div>
                <p className={`${hint} mt-1`}>
                  {[r.content.foundation, r.content.country ? countryName(r.content.country, lang) : "", r.content.transfer_date,
                    r.content.amount ? `${r.content.amount} ${r.content.currency}` : ""].filter(Boolean).join(" · ") || t("rep_empty_fields")}
                </p>
                <p className={`${hint} mt-0.5`}>
                  {t("r_published_at")}: {fmt(r.first_published_at, lang) ?? t("never")} · {t("r_updated_at")}: {fmt(r.published_at, lang) ?? t("never")}
                  {r.collections.length > 0 ? ` · ${t("collection")}: ${r.collections.map((c) => `№${c.number}`).join(", ")}` : ""}
                </p>
              </div>
              <button type="button" className={plainButton} onClick={() => onOpen(r.id)}>{t("open")}</button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function CharityReportsAdminPage({ search, setSearch }: PageProps) {
  const { t, lang } = useCh();
  const load = useServerFn(loadCharityReportsFn);
  const page = search.page ?? 1;
  const q = useCharityQuery(["reports", page], () => load({ data: { page } }));
  const [open, setOpen] = useState<string | "new" | null>(null);
  return (
    <Shell t={t} title={t("nav_reports")} intro={t("reports_intro")}>
      <Note>{t("reports_note")}</Note>
      <Loaded q={q} t={t}>
        {(data) => {
          if (open === null) {
            return (
              <>
                <ReportList data={data} t={t} lang={lang} onOpen={setOpen} />
                <Pager t={t} page={page} pageSize={REPORT_PAGE_SIZE} total={data.total} onPage={(next) => setSearch({ page: next > 1 ? next : undefined })} />
              </>
            );
          }
          const report = open === "new" ? null : data.reports.find((r) => r.id === open) ?? null;
          // The editor keeps its own working copy; it is opened afresh for each report.
          return <Editor key={open} report={report} options={data.collection_options} urls={data.photo_urls} t={t} lang={lang} onClose={() => setOpen(null)} />;
        }}
      </Loaded>
    </Shell>
  );
}
