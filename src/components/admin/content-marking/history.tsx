// AI Content Marking Management: Marking History and the page of one record (order 31).
// Read-only. Filters and pages are applied in the database. The pages show identifiers, states,
// checksums and sizes only: no customer names or emails, no prompts, no storage paths and no
// links to private files.
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft } from "lucide-react";
import { CAL_UUID, pickOne } from "@/lib/greeting-calendar/admin-model";
import { MARK_REF, RECORD_OUTCOMES, RECORD_STATUSES, RULE_MEDIA, type MarkJobRow, type MarkRecordRow } from "@/lib/content-marking/admin-model";
import { MARKING_PRODUCTS } from "@/lib/content-marking/model";
import { confirmMarkReviewFn, listMarkRecordsFn, loadMarkRecordFn } from "@/lib/content-marking/admin.functions";
import type { Lang } from "@/lib/i18n/types";
import {
  Badge, F, Fields, Id, Loaded, Pager, RangeBar, Shell, Table, card, coded, duration, field, fmt, heading, hint, link, money, plainButton, primaryButton, td,
  useBounds, useMark, useMarkQuery, useMarkRights, type PageProps, type Tr,
} from "./shared";

const statusTone = (status: string) =>
  status === "verified" ? "good" : status === "failed" ? "bad" : status === "needs_review" || status === "applied" ? "warn" : "muted";

export function RecordCard({ r, t, lang }: { r: MarkRecordRow; t: Tr; lang: Lang }) {
  return (
    <li className={card}>
      <div className="flex flex-wrap items-center gap-2">
        <Link to="/admin/content-marking/history/$recordId" params={{ recordId: r.id }} className={`text-sm font-medium ${link}`}>
          {coded(t, "product", r.product)} · {coded(t, "media", r.media) ?? t("na")}
        </Link>
        <Badge tone={statusTone(r.status)}>{coded(t, "status", r.status)}</Badge>
        <Badge tone="muted">{coded(t, "outcome", r.outcome)}</Badge>
        {r.uncertain && <Badge tone="warn">{t("uncertain")}</Badge>}
      </div>
      <Fields>
        <F label={t("when")}>{fmt(r.created_at, lang)}</F>
        <F label={t("origin")}>{coded(t, "origin", r.origin)}</F>
        <F label={t("provider")}>{r.provider ?? t("na")}{r.generator ? ` · ${r.generator}` : ""}</F>
        <F label={t("required")}>{[["visible", r.visible], ["watermark", r.watermark], ["credentials", r.credentials]].filter(([, v]) => v === "required" || v === "present").map(([c]) => t(`ch_${c}`)).join(", ") || t("none")}</F>
        <F label={t("user_id")}>{r.user_id ? <Id value={r.user_id} /> : t("na")}</F>
        <F label={t("project_id")}>{r.project_id || r.order_id ? <Id value={[r.project_id, r.order_id].filter(Boolean).join(" · ")} /> : t("na")}</F>
        <F label={t("attempts")}>{r.attempts}</F>
        <F label={t("rule_version")}>{r.rule_version}</F>
        {r.failure_reason && <F label={t("failure")}>{r.failure_reason}</F>}
      </Fields>
    </li>
  );
}

export function MarkingHistoryPage({ search, setSearch }: PageProps) {
  const { t, lang } = useMark();
  const bounds = useBounds(search, "all");
  const page = search.page ?? 1;
  const filters = {
    user: search.user ?? null, ref: search.ref ?? null, product: search.product ?? null, provider: search.provider ?? null, model: search.model ?? null,
    media: search.media ?? null, status: pickOne(search.status, RECORD_STATUSES), outcome: pickOne(search.outcome, RECORD_OUTCOMES), from: bounds.from, to: bounds.to,
  };
  const load = useServerFn(listMarkRecordsFn);
  const q = useMarkQuery(["history", filters, page], () => load({ data: { ...filters, page } }));

  // Typed filters are applied on "Apply", so a half-typed identifier is never sent.
  const [user, setUser] = useState(search.user ?? "");
  const [ref, setRef] = useState(search.ref ?? "");
  const [provider, setProvider] = useState(search.provider ?? "");
  const [model, setModel] = useState(search.model ?? "");
  useEffect(() => { setUser(search.user ?? ""); setRef(search.ref ?? ""); setProvider(search.provider ?? ""); setModel(search.model ?? ""); }, [search.user, search.ref, search.provider, search.model]);
  const bad = (user !== "" && !CAL_UUID.test(user.trim())) || [ref, provider, model].some((v) => v.trim() !== "" && !MARK_REF.test(v.trim()));
  const apply = (e: FormEvent) => {
    e.preventDefault();
    if (bad) return;
    setSearch({ user: user.trim() || undefined, ref: ref.trim() || undefined, provider: provider.trim() || undefined, model: model.trim() || undefined, page: undefined });
  };
  const label = "flex min-w-0 flex-col gap-1 text-xs text-muted-foreground";
  const pick = (key: "product" | "media" | "status" | "outcome", prefix: string, values: readonly string[]) => (
    <label className={label}>
      {t(key)}
      <select className={field} value={search[key] ?? ""} onChange={(e) => setSearch({ [key]: e.target.value || undefined, page: undefined })}>
        <option value="">{t("any")}</option>
        {values.map((v) => <option key={v} value={v}>{coded(t, prefix, v)}</option>)}
      </select>
    </label>
  );
  return (
    <Shell t={t} title={t("nav_history")} intro={t("hist_intro")}>
      <RangeBar t={t} search={search} setSearch={setSearch} fallback="all" />
      <form onSubmit={apply} className={`${card} grid gap-3 sm:grid-cols-2 lg:grid-cols-4`}>
        {pick("product", "product", MARKING_PRODUCTS)}
        {pick("media", "media", RULE_MEDIA)}
        {pick("status", "status", RECORD_STATUSES)}
        {pick("outcome", "outcome", RECORD_OUTCOMES)}
        <label className={label}>{t("user_id")}<input className={field} value={user} onChange={(e) => setUser(e.target.value)} placeholder="00000000-0000-…" /></label>
        <label className={label}>{t("project_id")}<input className={field} value={ref} onChange={(e) => setRef(e.target.value)} /></label>
        <label className={label}>{t("provider")}<input className={field} value={provider} onChange={(e) => setProvider(e.target.value)} /></label>
        <label className={label}>{t("model")}<input className={field} value={model} onChange={(e) => setModel(e.target.value)} /></label>
        <div className="flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-4">
          <button type="submit" className={primaryButton} disabled={bad}>{t("apply")}</button>
          <button type="button" className={plainButton}
            onClick={() => setSearch({ user: undefined, ref: undefined, provider: undefined, model: undefined, product: undefined, media: undefined, status: undefined, outcome: undefined, page: undefined })}>
            {t("clear")}
          </button>
          {bad && <span role="alert" className="text-xs text-destructive">{t("hist_bad_filter")}</span>}
        </div>
      </form>
      <Loaded q={q} t={t}>
        {(data) => (
          <div className="space-y-3">
            {data.rows.length === 0 ? <p className={`${card} ${hint}`}>{t("empty")}</p>
              : <ul className="space-y-3">{data.rows.map((r) => <RecordCard key={r.id} r={r} t={t} lang={lang} />)}</ul>}
            <Pager t={t} page={data.page} pageSize={data.pageSize} total={data.total} onPage={(next) => setSearch({ page: next > 1 ? next : undefined })} />
          </div>
        )}
      </Loaded>
    </Shell>
  );
}

export function JobCard({ j, t, lang, children }: { j: MarkJobRow; t: Tr; lang: Lang; children?: ReactNode }) {
  return (
    <li className={card}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-foreground">{coded(t, "product", j.product)}</span>
        <Badge tone={j.status === "failed" ? "bad" : j.status === "done" ? "good" : "muted"}>{coded(t, "job", j.status)}</Badge>
        {j.requested_at && <Badge tone="good">{t("job_customer")}</Badge>}
        {j.backlog_batch_id && <Badge tone="muted">{t("job_in_batch")}</Badge>}
      </div>
      <Fields>
        <F label={t("content_ref")}><Id value={j.content_ref} /></F>
        <F label={t("user_id")}>{j.user_id ? <Id value={j.user_id} /> : t("na")}</F>
        <F label={t("project_id")}>{j.project_id ? <Id value={j.project_id} /> : t("na")}</F>
        <F label={t("attempts")}>{j.attempts} / {j.max_attempts}</F>
        <F label={t("job_enqueued")}>{fmt(j.enqueued_at, lang)}</F>
        <F label={t("job_updated")}>{fmt(j.updated_at, lang)}</F>
        <F label={t("job_content_date")}>{fmt(j.content_created_at, lang) ?? t("unknown")}</F>
        <F label={t("failure")}>{coded(t, "reason", j.last_error) ?? t("none")}</F>
        <F label={t("job_id")}><Id value={j.id} /></F>
      </Fields>
      {j.history.length > 0 && (
        <div className="mt-3 border-t border-border/60 pt-2">
          <p className="text-[11px] font-medium text-muted-foreground">{t("attempt_history")}</p>
          <ul className="mt-1 space-y-1 text-xs text-foreground">
            {j.history.slice(-10).map((h, i) => (
              <li key={i}>#{h.attempt ?? "?"} · {fmt(h.at ?? null, lang) ?? t("na")} · {coded(t, "job", h.outcome ?? null) ?? t("na")}{h.note ? ` · ${h.note}` : ""}</li>
            ))}
          </ul>
        </div>
      )}
      {children}
    </li>
  );
}

export function MarkingRecordPage({ recordId }: { recordId: string }) {
  const { t, lang } = useMark();
  const load = useServerFn(loadMarkRecordFn);
  const q = useMarkQuery(["record", recordId], () => load({ data: { recordId } }));
  // Confirming a review by rule: Admin and Super Admin only, checked again on the server.
  const rights = useMarkRights();
  const client = useQueryClient();
  const confirmReview = useServerFn(confirmMarkReviewFn);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewNote, setReviewNote] = useState<string | null>(null);
  const confirm = async () => {
    if (reviewBusy) return;
    setReviewBusy(true);
    setReviewNote(null);
    try {
      const result = await confirmReview({ data: { recordId } });
      setReviewNote(result.ok ? "act_done" : `act_${result.code}`);
    } catch {
      setReviewNote("act_failed");
    } finally {
      await client.invalidateQueries({ queryKey: ["content-marking-admin", "record", recordId] });
      setReviewBusy(false);
    }
  };
  return (
    <Shell t={t} title={t("rec_title")} intro={t("rec_intro")}
      back={<Link to="/admin/content-marking/history" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"><ArrowLeft className="h-3.5 w-3.5" /> {t("nav_history")}</Link>}>
      <Loaded q={q} t={t}>
        {(d) => {
          if (!d) return <p className={`${card} ${hint}`}>{t("not_found")}</p>;
          const r = d.record;
          return (
            <div className="space-y-5">
              <ul><RecordCard r={r} t={t} lang={lang} /></ul>
              {r.reviewByRule && (
                <section className={`${card} border-amber-500/40`}>
                  <h2 className={heading}>{t("rec_review_title")}</h2>
                  <p className={`${hint} mt-1 max-w-3xl`}>{t("rec_review_hint")}</p>
                  {rights?.manage && <button type="button" className={`${primaryButton} mt-3`} disabled={reviewBusy} onClick={() => void confirm()}>{t("rec_review_confirm")}</button>}
                  {reviewNote && <p role="status" className={`mt-2 text-xs ${reviewNote === "act_done" ? "text-muted-foreground" : "text-destructive"}`}>{t(reviewNote) === reviewNote ? t("act_failed") : t(reviewNote)}</p>}
                </section>
              )}
              <section className={card}>
                <h2 className={heading}>{t("rec_marking")}</h2>
                <Table head={[t("rec_channel"), t("rec_decision"), t("rec_verified"), t("rec_by"), t("eng_engine")]}>
                  {(["visible", "watermark", "credentials"] as const).map((c) => {
                    const v = r.verification[c];
                    return (
                      <tr key={c}>
                        <td className={td}>{t(`ch_${c}`)}</td>
                        <td className={td}>{coded(t, "dec", r[c])}</td>
                        <td className={td}>{v?.verified ? t("yes") : t("no")}</td>
                        <td className={td}>{coded(t, "by", v?.by ?? null) ?? "—"}</td>
                        <td className={td}>{v?.engine ?? "—"}</td>
                      </tr>
                    );
                  })}
                </Table>
                <Fields>
                  <F label={t("rule_version")}>{r.rule_version}</F>
                  <F label={t("rec_origin_version")}>{r.provenance_version}</F>
                  <F label={t("rec_reasons")}>{r.reasons.length ? r.reasons.join(", ") : t("none")}</F>
                  <F label={t("rec_output")}><Id value={r.output_ref} /></F>
                  <F label={t("rec_marked_copy")}>{r.marked ? `${t("yes")}${r.marked.size ? ` · ${r.marked.size} B` : ""}` : t("no")}</F>
                  {r.marked?.sha256 && <F label={t("rec_checksum")}><Id value={r.marked.sha256} /></F>}
                  <F label={t("rec_provider_marking")}>{coded(t, "pm", r.providerMarking) ?? t("na")}</F>
                </Fields>
              </section>
              <section className={card}>
                <h2 className={heading}>{t("rec_times")}</h2>
                <Fields>
                  <F label={t("rec_created")}>{fmt(r.created_at, lang)}</F>
                  <F label={t("rec_applied")}>{fmt(r.applied_at, lang) ?? t("never")}</F>
                  <F label={t("rec_verified_at")}>{fmt(r.verified_at, lang) ?? t("never")}</F>
                  <F label={t("job_updated")}>{fmt(r.updated_at, lang)}</F>
                  <F label={t("rec_duration")}>{duration(r.duration_ms, t)}</F>
                  <F label={t("attempts")}>{r.attempts}</F>
                  <F label={t("rec_cost")}>{r.cost === null ? t("exp_not_reported") : money(r.cost, r.cost_currency, lang)}</F>
                  <F label={t("rec_mode")}>{coded(t, "mode", r.mode) ?? t("na")}</F>
                  <F label={t("rec_appearance_version")}>{r.appearanceVersion === null ? t("na") : r.appearanceVersion === 0 ? t("rec_appearance_default") : r.appearanceVersion}</F>
                </Fields>
              </section>
              <section className="space-y-2">
                <h2 className={heading}>{t("rec_steps")}</h2>
                {r.steps.length === 0 ? <p className={`${card} ${hint}`}>{t("rec_no_steps")}</p> : (
                  <Table head={[t("rec_channel"), t("eng_engine"), t("rec_role"), t("rec_result"), t("failure"), t("rec_fallback"), t("rec_duration")]}>
                    {r.steps.map((s, i) => (
                      <tr key={i}>
                        <td className={td}>{t(`ch_${s.channel}`)}</td><td className={td}>{s.engine ?? "—"}</td>
                        <td className={td}>{s.role ? t(`role_${s.role}`) : "—"}</td>
                        <td className={td}>{coded(t, "step", s.result)}</td><td className={td}>{s.reason ?? "—"}</td>
                        <td className={`${td} break-all`}>{s.fallbackFrom ? `${t("rec_fallback_from")} ${s.fallbackFrom}${s.fallbackReason ? ` (${s.fallbackReason})` : ""}` : "—"}</td>
                        <td className={td}>{duration(s.ms, t)}</td>
                      </tr>
                    ))}
                  </Table>
                )}
                {(r.errors.length > 0 || r.failure_reason) && (
                  <p role="alert" className={`${card} break-words text-xs text-destructive`}>{t("rec_errors")}: {[r.failure_reason, ...r.errors].filter(Boolean).join(" · ")}</p>
                )}
              </section>
              <section className="space-y-2">
                <h2 className={heading}>{t("rec_provenance")}</h2>
                {!d.provenance ? <p className={`${card} ${hint}`}>{t("not_found")}</p> : (
                  <div className={card}>
                    <Fields>
                      <F label={t("origin")}>{coded(t, "origin", d.provenance.origin)}{d.provenance.uncertain ? ` · ${t("uncertain")}` : ""}</F>
                      <F label={t("media")}>{coded(t, "media", d.provenance.media)}</F>
                      <F label={t("provider")}>{d.provenance.provider ?? t("na")}{d.provenance.generator ? ` · ${d.provenance.generator}` : ""}</F>
                      <F label={t("rec_origin_version")}>{d.provenance.version}</F>
                      <F label={t("content_ref")}><Id value={d.provenance.content_ref} /></F>
                      <F label={t("rec_created")}>{fmt(d.provenance.created_at, lang)}</F>
                      <F label={t("rec_inspected")}>{fmt(d.provenance.inspected_at, lang) ?? t("never")}</F>
                      <F label={t("rec_existing")}>
                        {Object.entries(d.provenance.existing).map(([c, m]) => `${t(`ch_${c}`)}: ${coded(t, "mark", m.status ?? null) ?? t("na")}`).join(", ") || t("none")}
                      </F>
                    </Fields>
                  </div>
                )}
                {d.operations.length > 0 && (
                  <Table head={[t("when"), t("rec_operation"), t("provider"), t("model"), t("rec_origin_after")]}>
                    {d.operations.map((o) => (
                      <tr key={o.id}>
                        <td className={td}>{fmt(o.created_at, lang)}</td><td className={td}>{coded(t, "op", o.kind)}</td>
                        <td className={td}>{o.provider ?? "—"}</td><td className={td}>{o.generator ?? "—"}</td>
                        <td className={td}>{coded(t, "origin", o.origin_after)}{o.uncertain_after ? ` · ${t("uncertain")}` : ""}{o.sourceUnestablished ? ` · ${t("rec_source_unestablished")}` : ""}</td>
                      </tr>
                    ))}
                  </Table>
                )}
              </section>
              <section className="space-y-2">
                <h2 className={heading}>{t("rec_jobs")}</h2>
                {d.jobs.length === 0 ? <p className={`${card} ${hint}`}>{t("empty")}</p>
                  : <ul className="space-y-3">{d.jobs.map((j) => <JobCard key={j.id} j={j} t={t} lang={lang} />)}</ul>}
              </section>
              {d.copies.length > 0 && (
                <section className="space-y-2">
                  <h2 className={heading}>{t("rec_copies")}</h2>
                  <Table head={[t("when"), t("rec_copy_state"), t("rec_size"), t("rec_checksum")]}>
                    {d.copies.map((c) => (
                      <tr key={c.id}>
                        <td className={td}>{fmt(c.created_at, lang)}</td><td className={td}>{coded(t, "copy", c.state)}</td>
                        <td className={td}>{c.size ?? "—"}</td><td className={td}>{c.sha256 ? <Id value={c.sha256} /> : "—"}</td>
                      </tr>
                    ))}
                  </Table>
                </section>
              )}
            </div>
          );
        }}
      </Loaded>
    </Shell>
  );
}
