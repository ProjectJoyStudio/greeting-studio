// AI Content Marking Management: Technical Failures and Queue Management, and Security and
// Activation (order 31). Lists are read-only. The actions (retry of a failed job, approval and
// pause of a historical batch, batch limits) are offered only to Admin and Super Admin and go
// through the existing database functions, which check the administrator again, keep the
// duplicate protection, retry rules and limits, and write the audit log. Nothing here charges
// customer credits or switches processing on.
import { useEffect, useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Lock } from "lucide-react";
import { pickOne } from "@/lib/greeting-calendar/admin-model";
import { BACKLOG_BOUNDS, QUEUE_VIEWS, engineState, type ActionResult, type BatchRow, type MarkQueueData, type MarkState } from "@/lib/content-marking/admin-model";
import { MARKING_PRODUCTS } from "@/lib/content-marking/model";
import {
  approveMarkBatchFn, checkMarkWorkerFn, loadMarkCatalogOriginsFn, loadMarkQueueFn, loadMarkSecurityFn, pauseMarkBatchFn,
  recoverMarkCatalogOriginsFn, retryMarkJobFn, saveMarkBacklogLimitsFn,
} from "@/lib/content-marking/admin.functions";
import type { CatalogOriginSummary } from "@/lib/content-marking/catalog-origins";
import type { Lang } from "@/lib/i18n/types";
import { JobCard } from "./history";
import {
  Badge, F, Fields, Id, Loaded, Pager, Shell, StateBadge, Table, Tile, card, chip, coded, field, fmt, heading, hint, link, money, plainButton, primaryButton, td, tiles,
  useMark, useMarkQuery, useMarkRights, type PageProps, type Tr,
} from "./shared";

/** Runs one action, shows its real outcome and reloads what is stored. */
function useAction() {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const run = async (action: () => Promise<ActionResult>) => {
    if (busy) return;
    setBusy(true);
    setNote(null);
    try {
      const result = await action();
      setNote(result.ok ? "act_done" : `act_${result.code}`);
    } catch {
      setNote("act_failed");
    } finally {
      await client.invalidateQueries({ queryKey: ["content-marking-admin", "queue"] });
      setBusy(false);
    }
  };
  return { busy, note, run };
}
const ActionNote = ({ note, t }: { note: string | null; t: Tr }) => {
  if (!note) return null;
  const text = t(note);
  return <p role="status" className={`text-xs ${note === "act_done" ? "text-muted-foreground" : "text-destructive"}`}>{text === note ? t("act_failed") : text}</p>;
};

/**
 * Historical catalog pictures without a link to the card they were copied from (order 32.1).
 * The button compares stored file fingerprints only; it labels nothing by guess, changes no file
 * and starts no processing. Offered to Admin and Super Admin; the server checks again.
 */
function CatalogOrigins({ t, manage }: { t: Tr; manage: boolean }) {
  const client = useQueryClient();
  const load = useServerFn(loadMarkCatalogOriginsFn);
  const recover = useServerFn(recoverMarkCatalogOriginsFn);
  const q = useMarkQuery(["catalog-origins"], () => load());
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CatalogOriginSummary | null>(null);
  const [failed, setFailed] = useState(false);
  const run = async () => {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    setResult(null);
    try {
      const answer = await recover();
      if (answer.ok) setResult(answer.data); else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      await client.invalidateQueries({ queryKey: ["content-marking-admin", "catalog-origins"] });
      setBusy(false);
    }
  };
  return (
    <section className={`${card} space-y-2`}>
      <h2 className={heading}>{t("cat_title")}</h2>
      <p className={`${hint} max-w-3xl`}>{t("cat_hint")}</p>
      <Loaded q={q} t={t}>
        {(state) => (
          <Fields>
            <F label={t("cat_unlinked")}>{state.unlinked}</F>
            <F label={t("cat_linked")}>{state.linked}</F>
          </Fields>
        )}
      </Loaded>
      {manage && <button type="button" className={plainButton} disabled={busy} onClick={() => void run()}>{t("cat_run")}</button>}
      {result && (
        <div role="status">
          <Fields>
            <F label={t("cat_checked")}>{result.checked}</F>
            <F label={t("cat_linked_now")}>{result.linked}</F>
            <F label={t("cat_no_fingerprint")}>{result.noFingerprint}</F>
            <F label={t("cat_no_source")}>{result.noSource}</F>
            <F label={t("cat_failed")}>{result.failed}</F>
          </Fields>
        </div>
      )}
      {failed && <p role="alert" className="text-xs text-destructive">{t("act_failed")}</p>}
    </section>
  );
}

export function MarkingFailuresPage({ search, setSearch }: PageProps) {
  const { t, lang } = useMark();
  const rights = useMarkRights();
  const manage = rights?.manage === true;
  const view = pickOne(search.view, QUEUE_VIEWS) ?? "jobs";
  const page = search.page ?? 1;
  const onPage = (next: number) => setSearch({ page: next > 1 ? next : undefined });
  const load = useServerFn(loadMarkQueueFn);
  const q = useMarkQuery(["queue", view, page], () => load({ data: { view, page } }));
  const retry = useServerFn(retryMarkJobFn);
  const action = useAction();
  return (
    <Shell t={t} title={t("nav_failures")} intro={t("q_intro")}>
      <Loaded q={q} t={t}>
        {(data) => (
          <div className="space-y-4">
            <div className={tiles}>
              <Tile label={t("job_failed")} value={data.failedJobs} tone={data.failedJobs > 0 ? "bad" : undefined} />
              <Tile label={t("mon_origin")} value={data.originPending} tone={data.originPending > 0 ? "warn" : undefined} />
              <Tile label={t("mon_backlog")} value={data.backlogTotal} />
              <Link to="/admin/content-marking/history" search={{ status: "failed" }}><Tile label={t("q_failed_records")} value="→" note={t("q_failed_records_note")} /></Link>
            </div>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("view")}>
              {QUEUE_VIEWS.map((v) => (
                <button key={v} type="button" aria-pressed={view === v} className={chip(view === v)} onClick={() => setSearch({ view: v, page: undefined })}>{t(`qv_${v}`)}</button>
              ))}
            </div>
            {rights && !manage && <p className={hint}>{t("read_only")}</p>}
            <ActionNote note={action.note} t={t} />

            {view === "jobs" && data.jobs && (
              <>
                <p className={hint}>{t("q_jobs_hint")}</p>
                {data.jobs.rows.length === 0 ? <p className={`${card} ${hint}`}>{t("empty")}</p> : (
                  <ul className="space-y-3">
                    {data.jobs.rows.map((j) => (
                      <JobCard key={j.id} j={j} t={t} lang={lang}>
                        {manage && (
                          <div className="mt-3">
                            <button type="button" className={plainButton} disabled={action.busy} onClick={() => void action.run(() => retry({ data: { jobId: j.id } }))}>{t("q_retry")}</button>
                          </div>
                        )}
                      </JobCard>
                    ))}
                  </ul>
                )}
                <Pager t={t} page={data.jobs.page} pageSize={data.jobs.pageSize} total={data.jobs.total} onPage={onPage} />
              </>
            )}

            {view === "origin" && data.origin && (
              <>
                <p className={hint}>{t("q_origin_hint")}</p>
                {data.origin.rows.length === 0 ? <p className={`${card} ${hint}`}>{t("empty")}</p> : (
                  <ul className="space-y-3">
                    {data.origin.rows.map((f) => (
                      <li key={f.id} className={card}>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium text-foreground">{coded(t, "product", f.product)}</span>
                          <Badge tone="warn">{coded(t, "op", f.kind)}</Badge>
                        </div>
                        <Fields>
                          <F label={t("content_ref")}><Id value={f.content_ref} /></F>
                          <F label={t("when")}>{fmt(f.created_at, lang)}</F>
                          <F label={t("attempts")}>{f.attempts}</F>
                          <F label={t("failure")}>{f.error ?? t("na")}</F>
                        </Fields>
                      </li>
                    ))}
                  </ul>
                )}
                <Pager t={t} page={data.origin.page} pageSize={data.origin.pageSize} total={data.origin.total} onPage={onPage} />
                <CatalogOrigins t={t} manage={manage} />
              </>
            )}

            {view === "backlog" && (
              <>
                <p className={`${hint} max-w-3xl`}>{t("q_backlog_hint")}</p>
                {data.backlog.length === 0 ? <p className={`${card} ${hint}`}>{t("empty")}</p> : (
                  <Table head={[t("product"), t("q_jobs"), t("q_oldest"), t("q_newest")]}>
                    {data.backlog.map((b) => (
                      <tr key={b.product}>
                        <td className={td}>{coded(t, "product", b.product)}</td><td className={td}>{b.jobs}</td>
                        <td className={td}>{fmt(b.oldest, lang) ?? "—"}</td><td className={td}>{fmt(b.newest, lang) ?? "—"}</td>
                      </tr>
                    ))}
                  </Table>
                )}
                {manage && <ApproveForm t={t} data={data} action={action} />}
                {manage && <LimitsForm t={t} data={data} action={action} lang={lang} />}
              </>
            )}

            {(view === "batches" || view === "backlog") && data.batches && (
              <>
                <h2 className={heading}>{t("qv_batches")}</h2>
                {data.batches.rows.length === 0 ? <p className={`${card} ${hint}`}>{t("empty")}</p> : (
                  <ul className="space-y-3">{data.batches.rows.map((b) => <BatchCard key={b.id} b={b} t={t} lang={lang} manage={manage} action={action} />)}</ul>
                )}
                <Pager t={t} page={data.batches.page} pageSize={data.batches.pageSize} total={data.batches.total} onPage={onPage} />
              </>
            )}
          </div>
        )}
      </Loaded>
    </Shell>
  );
}

type Action = ReturnType<typeof useAction>;

function BatchCard({ b, t, lang, manage, action }: { b: BatchRow; t: Tr; lang: Lang; manage: boolean; action: Action }) {
  const pause = useServerFn(pauseMarkBatchFn);
  const costStop = b.pause_reason === "cost_limit_reached" || b.pause_reason === "cost_currency_mismatch";
  return (
    <li className={card}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-foreground">{b.product ? coded(t, "product", b.product) : t("q_all_products")} · {b.job_count}</span>
        <Badge tone={b.status === "approved" ? "good" : b.status === "paused" ? "warn" : "muted"}>{coded(t, "batch", b.status)}</Badge>
        {b.pause_reason && <span className={hint}>{coded(t, "reason", b.pause_reason)}</span>}
      </div>
      <Fields>
        <F label={t("q_approved_at")}>{fmt(b.approved_at, lang)}</F>
        <F label={t("q_approved_by")}><Id value={b.approved_by} /></F>
        <F label={t("q_concurrency")}>{b.max_concurrency}</F>
        <F label={t("q_cost")}>{money(b.cost_spent, b.cost_currency, lang)} / {money(b.cost_limit, b.cost_currency, lang)}</F>
        <F label={t("q_finished")}>{fmt(b.finished_at, lang) ?? t("never")}</F>
        {b.note && <F label={t("q_note")}>{b.note}</F>}
        <F label={t("q_batch_id")}><Id value={b.id} /></F>
      </Fields>
      {manage && b.status !== "completed" && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {b.status === "approved"
            ? <button type="button" className={plainButton} disabled={action.busy} onClick={() => void action.run(() => pause({ data: { batchId: b.id, paused: true } }))}>{t("q_pause")}</button>
            : <button type="button" className={plainButton} disabled={action.busy || costStop} onClick={() => void action.run(() => pause({ data: { batchId: b.id, paused: false } }))}>{t("q_continue")}</button>}
          {costStop && <span className={hint}>{t("q_cost_stop")}</span>}
        </div>
      )}
    </li>
  );
}

const whole = (text: string, max: number): number | null => (/^\d+$/.test(text) && Number(text) >= 1 && Number(text) <= max ? Number(text) : null);
const amount = (text: string, max: number): number | null => {
  const n = Number(text);
  return text.trim() !== "" && Number.isFinite(n) && n >= 0 && n <= max ? n : null;
};
const label = "flex flex-col gap-1 text-xs text-muted-foreground";

function ApproveForm({ t, data, action }: { t: Tr; data: MarkQueueData; action: Action }) {
  const approve = useServerFn(approveMarkBatchFn);
  const [product, setProduct] = useState("");
  const [limit, setLimit] = useState(String(Math.min(data.limits.batchMax, 100)));
  const [concurrency, setConcurrency] = useState("1");
  const [cost, setCost] = useState("0");
  const [note, setNote] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const n = whole(limit, data.limits.batchMax);
  const c = whole(concurrency, data.limits.concurrency);
  const k = amount(cost, data.limits.costLimit);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (n === null || c === null || k === null || !confirmed) return;
    void action.run(() => approve({ data: { product: product || null, limit: n, concurrency: c, costLimit: k, note: note.trim() || null } }));
    setConfirmed(false);
  };
  return (
    <form onSubmit={submit} className={card}>
      <h2 className={heading}>{t("ba_title")}</h2>
      <p className={`${hint} mt-1 max-w-3xl`}>{t("ba_hint")}</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className={label}>
          {t("product")}
          <select className={field} value={product} onChange={(e) => setProduct(e.target.value)}>
            <option value="">{t("q_all_products")}</option>
            {MARKING_PRODUCTS.map((p) => <option key={p} value={p}>{coded(t, "product", p)}</option>)}
          </select>
        </label>
        <label className={label}>{t("ba_limit")} (1–{data.limits.batchMax})<input className={field} inputMode="numeric" value={limit} onChange={(e) => setLimit(e.target.value)} /></label>
        <label className={label}>{t("q_concurrency")} (1–{data.limits.concurrency})<input className={field} inputMode="numeric" value={concurrency} onChange={(e) => setConcurrency(e.target.value)} /></label>
        <label className={label}>{t("ba_cost")} (0–{data.limits.costLimit} {data.limits.costCurrency})<input className={field} inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} /></label>
        <label className={`${label} sm:col-span-2 lg:col-span-4`}>{t("q_note")}<input className={field} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      </div>
      <label className="mt-3 flex items-start gap-2 text-xs text-foreground">
        <input type="checkbox" className="mt-0.5" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
        {t("ba_confirm")}
      </label>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="submit" className={primaryButton} disabled={action.busy || n === null || c === null || k === null || !confirmed || data.backlogTotal === 0}>{t("ba_approve")}</button>
        <span className={hint}>{t("ba_locked")}</span>
      </div>
    </form>
  );
}

function LimitsForm({ t, data, action, lang }: { t: Tr; data: MarkQueueData; action: Action; lang: Lang }) {
  const save = useServerFn(saveMarkBacklogLimitsFn);
  const stored = data.limits;
  const [batchMax, setBatchMax] = useState(String(stored.batchMax));
  const [concurrency, setConcurrency] = useState(String(stored.concurrency));
  const [cost, setCost] = useState(String(stored.costLimit));
  // The fields follow what is stored whenever it changes.
  useEffect(() => { setBatchMax(String(stored.batchMax)); setConcurrency(String(stored.concurrency)); setCost(String(stored.costLimit)); }, [stored.batchMax, stored.concurrency, stored.costLimit]);
  const b = whole(batchMax, BACKLOG_BOUNDS.batchMax);
  const c = whole(concurrency, BACKLOG_BOUNDS.concurrency);
  const k = amount(cost, BACKLOG_BOUNDS.costLimit);
  const changed = b !== stored.batchMax || c !== stored.concurrency || k !== stored.costLimit;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (b === null || c === null || k === null || !changed) return;
    void action.run(() => save({ data: { batchMax: b, concurrency: c, costLimit: k } }));
  };
  return (
    <form onSubmit={submit} className={card}>
      <h2 className={heading}>{t("lim_title")}</h2>
      <p className={`${hint} mt-1 max-w-3xl`}>{t("lim_hint")}</p>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className={label}>{t("lim_batch")} (1–{BACKLOG_BOUNDS.batchMax})<input className={`${field} w-36`} inputMode="numeric" value={batchMax} onChange={(e) => setBatchMax(e.target.value)} /></label>
        <label className={label}>{t("lim_concurrency")} (1–{BACKLOG_BOUNDS.concurrency})<input className={`${field} w-36`} inputMode="numeric" value={concurrency} onChange={(e) => setConcurrency(e.target.value)} /></label>
        <label className={label}>{t("lim_cost")} ({stored.costCurrency})<input className={`${field} w-36`} inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} /></label>
        <button type="submit" className={primaryButton} disabled={action.busy || b === null || c === null || k === null || !changed}>{t("save")}</button>
      </div>
      <p className={`${hint} mt-2`}>{t("lim_now")}: {stored.batchMax} · {stored.concurrency} · {money(stored.costLimit, stored.costCurrency, lang)}</p>
    </form>
  );
}

// ---- Security and Activation ----
// Order 32: every part of the infrastructure with its state and the facts behind it, the
// worker check (one signed question, started by hand) and what each switch still needs.
export function MarkingSecurityPage() {
  const { t, lang } = useMark();
  const rights = useMarkRights();
  const client = useQueryClient();
  const load = useServerFn(loadMarkSecurityFn);
  const check = useServerFn(checkMarkWorkerFn);
  const q = useMarkQuery(["security"], () => load());
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const ask = async () => {
    if (busy) return;
    setBusy(true);
    setNote(null);
    try {
      const result = await check();
      setNote(result.ok ? "act_done" : `act_${result.code}`);
    } catch {
      setNote("act_failed");
    } finally {
      await client.invalidateQueries({ queryKey: ["content-marking-admin", "security"] });
      setBusy(false);
    }
  };
  return (
    <Shell t={t} title={t("nav_security")} intro={t("sec_intro")}>
      <Loaded q={q} t={t}>
        {(s) => {
          const off: MarkState = "disabled";
          const facts = (list: string[]) => list.map((f) => t(`fact_${f}`)).join("; ");
          const rows: Array<[string, MarkState, string]> = [
            ["sec_worker", s.infra.worker.state, facts(s.infra.worker.facts)],
            ["sec_auth", s.infra.auth.state, facts(s.infra.auth.facts)],
            ["sec_certificate", s.infra.certificate.state, `${facts(s.infra.certificate.facts)}. ${t("sec_certificate_note")}`],
            ["sec_trust", s.infra.trust.state, facts(s.infra.trust.facts)],
            ["sec_visible", s.visible, t("sec_visible_note")],
            ["sec_watermark", s.watermark, t("sec_engine_note")],
            ["sec_credentials", s.credentials, t("sec_engine_note")],
            ["sec_scheduler", s.infra.scheduler.state, facts(s.infra.scheduler.facts)],
            ["sec_processing", s.settings.processing_enabled ? "unverified" : off, t("sec_locked_note")],
            ["sec_enforcement", s.settings.enforced ? "unverified" : off, t("sec_locked_note")],
          ];
          const switches = [
            ["sec_processing", s.settings.processing_enabled, s.readiness.processing],
            ["sec_enforcement", s.settings.enforced, s.readiness.enforcement],
            ["sec_scheduler", s.settings.scheduling_enabled, s.readiness.scheduling],
          ] as const;
          return (
            <div className="space-y-5">
              <section className={card}>
                <h2 className={heading}>{t("sec_legend")}</h2>
                <ul className="mt-2 grid gap-2 text-xs text-muted-foreground sm:grid-cols-2">
                  {(["configured", "unverified", "unavailable", "disabled"] as const).map((state) => (
                    <li key={state} className="flex items-start gap-2"><StateBadge state={state} t={t} /> <span>{t(`state_${state}_text`)}</span></li>
                  ))}
                </ul>
              </section>
              <Table head={[t("sec_part"), t("sec_state"), t("sec_detail")]}>
                {rows.map(([name, state, detail]) => (
                  <tr key={name}>
                    <td className={td}>{t(name)}</td>
                    <td className={td}><StateBadge state={state} t={t} /></td>
                    <td className={`${td} text-xs text-muted-foreground`}>{detail}</td>
                  </tr>
                ))}
              </Table>
              <section className={card}>
                <h2 className={heading}>{t("sec_check_title")}</h2>
                <p className={`${hint} mt-1 max-w-3xl`}>{t("sec_check_hint")}</p>
                <p className={`${hint} mt-2`}>
                  {t("sec_check_last")}: {s.workerCheck.at ? `${fmt(s.workerCheck.at, lang)} · ${t(s.workerCheck.result === "ok" ? "sec_check_ok" : "sec_check_failed")}${s.workerCheck.error ? ` (${s.workerCheck.error})` : ""}` : t("sec_check_never")}
                </p>
                {rights?.manage && (
                  <button type="button" className={`${plainButton} mt-3`} disabled={busy || !s.workerConfigured} onClick={() => void ask()}>{t("sec_check_button")}</button>
                )}
                {note && <div className="mt-2"><ActionNote note={note} t={t} /></div>}
              </section>
              <section className="space-y-2">
                <h2 className={heading}>{t("eng_list")}</h2>
                <Table head={[t("eng_engine"), t("rec_channel"), t("sec_state"), t("eng_availability")]}>
                  {s.engines.map((e) => (
                    <tr key={e.id}>
                      <td className={`${td} break-all`}>{e.id}</td>
                      <td className={td}>{t(`ch_${e.channel}`)}</td>
                      <td className={td}><StateBadge state={engineState(e)} t={t} /></td>
                      <td className={td}>{e.available ? t("eng_ready") : coded(t, "reason", e.reason) ?? t("na")}</td>
                    </tr>
                  ))}
                </Table>
                <p className={hint}><Link to="/admin/content-marking/engines" className={link}>{t("nav_engines")}</Link></p>
              </section>
              <section className={card}>
                <h2 className={`flex items-center gap-1.5 ${heading}`}><Lock className="h-4 w-4" /> {t("act_title")}</h2>
                <p className={`${hint} mt-1 max-w-3xl`}>{t("act_hint")}</p>
                <h3 className="mt-3 text-xs font-semibold text-foreground">{t("ready_title")}</h3>
                <p className={`${hint} mt-1 max-w-3xl`}>{t("ready_hint")}</p>
                <ul className="mt-3 space-y-2">
                  {switches.map(([name, on, ready]) => (
                    <li key={name} className="rounded-lg border border-border/60 bg-background px-3 py-2">
                      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
                        <span className="min-w-0 text-sm text-foreground">{t(name)}</span>
                        <label className="flex items-center gap-2 text-xs text-muted-foreground">
                          <input type="checkbox" role="switch" checked={on} disabled readOnly aria-label={t(name)} />
                          {t("act_locked")}
                        </label>
                      </div>
                      {ready.missing.length > 0 && (
                        <p className="mt-1 text-xs text-muted-foreground">{t("ready_missing")}: {ready.missing.map((m) => t(`need_${m}`)).join("; ")}</p>
                      )}
                    </li>
                  ))}
                </ul>
                <p className={`${hint} mt-3`}>{t(rights?.superAdmin ? "act_super" : "act_other")}</p>
              </section>
            </div>
          );
        }}
      </Loaded>
    </Shell>
  );
}
