// Joint Customer Assistance, staff side: the operator's panel on a request page and the
// administration pages (list with the switch and session length, one session with its
// history). The operator works under their own account and never writes to the customer's
// project: the panel shows the live preview and the fields the customer's open editor
// reports and sends proposed changes, which that editor applies. Every action is checked
// in the database.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Badge, F, Fields, Id, Pager, Tile, card, chip, field, fmt, hint, link, tiles } from "@/components/admin/greeting-calendar/shared";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { SUP_UUID, type SupCode, type SupResult } from "@/lib/support/admin-model";
import {
  endAssistFn, loadAssistAdminFn, loadAssistProjectFn, loadAssistSessionFn, loadRequestAssistFn, requestAssistFn, saveAssistSettingsFn, sendAssistActionFn, terminateAssistFn,
} from "@/lib/support/assist.functions";
import {
  ASSIST_MINUTES_MAX, ASSIST_MINUTES_MIN, ASSIST_PURPOSE_MAX, ASSIST_VOLUMES, NO_ASSIST_PROJECT, assistFieldKind, assistFieldPage, assistValueOk, sameAssistValue,
  type AssistAction, type AssistProduct, type AssistProjectInfo, type AssistSession, type AssistValue, type AssistWork,
} from "@/lib/support/assist-model";
import { CARD_FONTS } from "@/lib/greeting-card/types";
import { MEMORY_BOOK_LAYOUTS } from "@/lib/memory-book/pages";
import { AssistPreview, DecorationsEditor, FrameEditor, SlotsEditor, dropAssistMedia } from "./assist-preview";
import { useSupportLive } from "@/lib/support/live";
import { sectionName } from "./i18n";
import { Back, Frame, Loaded, SUP_QUERY, UserLink, supErrorText, useSup, useSupQuery, type SupPageProps, type Tr } from "./pages";

/** Refusals that mean something else here than on the assignment pages. */
const errorText = (t: Tr, code: SupCode): string =>
  (code === "target" ? t("as_err_project") : code === "taken" ? t("as_err_taken") : code === "limit" ? t("as_err_limit") : supErrorText(t, code));

function fieldLabel(t: Tr, product: AssistProduct, name: string): string {
  const kind = assistFieldKind(product, name) ?? name;
  const page = product === "memory_book" ? assistFieldPage(name) : null;
  const where = page === null ? "" : `${page === 0 ? t("as_cover_front") : page === -1 ? t("as_cover_back") : `${t("as_page")} ${page}`} · `;
  return `${where}${t(`as_f_${kind}`)}`;
}
const shown = (value: AssistValue | null): string => (value === null ? "" : typeof value !== "string" ? String(value) : value.length > 200 ? `${value.slice(0, 200)}…` : value);

/** The order the permitted fields are offered in. */
const ORDER = [
  "recipient", "occasion", "scene", "greeting", "action", "text", "fontFamily", "fontSize", "color", "align", "x", "y", "width",
  "shadow", "outline", "outlineColor", "background", "backgroundColor", "backgroundOpacity", "layout", "slots", "frame", "decorations",
  "music", "musicVolume", "voiceLevel", "musicLevel",
];
const LONG = ["text", "scene", "greeting", "action"];
const COLORS = ["color", "outlineColor", "backgroundColor"];
const LEVELS = ["backgroundOpacity", "voiceLevel", "musicLevel"];
const statusTone = (status: string): "good" | "warn" | "muted" => (status === "active" ? "good" : status === "pending" ? "warn" : "muted");

function SessionState({ s, t }: { s: AssistSession; t: Tr }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Badge tone={statusTone(s.status)}>{t(`as_s_${s.status}`)}</Badge>
      <span className={s.reason ? hint : "hidden"}>{s.reason ? t(`as_r_${s.reason}`) : ""}</span>
    </span>
  );
}

/** One permitted field: the value in the customer's editor and a proposed new value. */
function FieldEditor({ session, info, name, value, busy, onSend }: {
  session: AssistWork; info: AssistProjectInfo; name: string; value: AssistValue; busy: boolean; onSend: (field: string, next: AssistValue, base: AssistValue) => void;
}) {
  const { t } = useSup();
  const kind = assistFieldKind(session.product, name) ?? "";
  const [draft, setDraft] = useState(String(value));
  // The customer's own change replaces an untouched proposal, so the operator always starts from what the customer sees.
  useEffect(() => { setDraft(String(value)); }, [value]);
  const next: AssistValue = typeof value === "number" ? Number(draft.replace(",", ".")) : typeof value === "boolean" ? draft === "true" : draft;
  const usable = assistValueOk(session.product, name, next) && !sameAssistValue(next, value);
  const id = `assist-${name}`;
  const title = fieldLabel(t, session.product, name);
  const pick = (options: Array<{ value: string; label: string; off?: boolean }>, locked = false) => (
    <select id={id} className={`${field} min-w-0 flex-1 basis-48`} value={draft} disabled={busy || locked} onChange={(event) => setDraft(event.target.value)}>
      {options.map((o) => <option key={o.value} value={o.value} disabled={o.off === true}>{o.label}</option>)}
    </select>
  );
  if (kind === "variant") return null; // chosen in the preview
  if (kind === "slots") {
    const layoutId = session.state[name.replace(/slots$/, "layout")];
    return <SlotsEditor title={title} name={name} value={String(value)} layoutId={typeof layoutId === "string" ? layoutId : ""} info={info} busy={busy} propose={onSend} t={t} />;
  }
  if (kind === "frame") return <FrameEditor title={title} name={name} value={String(value)} busy={busy} propose={onSend} t={t} />;
  if (kind === "decorations") return <DecorationsEditor title={title} name={name} value={String(value)} info={info} busy={busy} propose={onSend} t={t} />;
  let control;
  if (LONG.includes(kind)) control = <Textarea id={id} rows={3} value={draft} disabled={busy} onChange={(event) => setDraft(event.target.value)} className="min-w-0 flex-1 basis-64" />;
  else if (typeof value === "boolean") control = <input id={id} type="checkbox" className="h-4 w-4" checked={draft === "true"} disabled={busy} onChange={(event) => setDraft(String(event.target.checked))} />;
  else if (kind === "align") control = pick(["left", "center", "right"].map((a) => ({ value: a, label: t(`as_al_${a}`) })));
  else if (kind === "musicVolume") control = pick(ASSIST_VOLUMES.map((v) => ({ value: v, label: t(`as_vol_${v}`) })));
  else if (kind === "fontFamily") {
    control = pick([
      ...(CARD_FONTS.some((f) => f.value === value) ? [] : [{ value: String(value), label: String(value), off: true }]),
      ...CARD_FONTS.map((f) => ({ value: f.value, label: f.label })),
    ]);
  } else if (kind === "layout") {
    control = pick([
      ...(value === "" ? [{ value: "", label: t("as_none"), off: true }] : []),
      ...MEMORY_BOOK_LAYOUTS.map((l) => ({
        value: l.id, label: `${t("as_photos")}: ${l.count} (${MEMORY_BOOK_LAYOUTS.filter((o) => o.count === l.count).indexOf(l) + 1})`,
      })),
    ]);
  } else if (kind === "music") {
    // The customer's own uploaded music is never replaced from here; a generated song may be swapped for library music or none.
    const own = value === "upload" || value === "generated";
    control = pick([
      ...(own ? [{ value: String(value), label: t(value === "upload" ? "as_music_upload" : "as_music_generated"), off: true }] : []),
      { value: "", label: t("as_none") },
      ...info.tracks.map((track) => ({ value: track.id, label: track.title })),
      ...(typeof value === "string" && value && !own && !info.tracks.some((track) => track.id === value) ? [{ value, label: t("as_f_music"), off: true }] : []),
    ], value === "upload");
  } else if (COLORS.includes(kind)) control = <input id={id} type="color" className="h-9 w-14 rounded-md border border-border/60 bg-background" value={draft} disabled={busy} onChange={(event) => setDraft(event.target.value)} />;
  else if (typeof value === "number") {
    const level = LEVELS.includes(kind);
    control = <input id={id} type="number" min={0} max={level ? 1 : 100} step={level ? 0.05 : 0.25} className={`${field} w-28`} value={draft} disabled={busy} onChange={(event) => setDraft(event.target.value)} />;
  } else control = <input id={id} className={`${field} min-w-0 flex-1 basis-64`} value={draft} maxLength={120} disabled={busy} onChange={(event) => setDraft(event.target.value)} />;
  return (
    <li className="rounded-lg border border-border/60 bg-background/60 p-3">
      <label htmlFor={id} className="text-xs font-medium text-foreground">{title}</label>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        {control}
        <Button type="button" size="sm" variant="outline" disabled={busy || !usable} onClick={() => onSend(name, next, value)}><span>{t("as_apply")}</span></Button>
      </div>
    </li>
  );
}

/** The joint assistance block of a request page. Hidden for staff who neither hold the permission nor see a session here. */
export function RequestAssist({ requestId, isAdmin }: { requestId: string; isAdmin: boolean }) {
  const { t, lang } = useSup();
  const client = useQueryClient();
  const load = useServerFn(loadRequestAssistFn);
  const loadProject = useServerFn(loadAssistProjectFn);
  const ask = useServerFn(requestAssistFn);
  const sendAction = useServerFn(sendAssistActionFn);
  const end = useServerFn(endAssistFn);
  const q = useSupQuery(["assist", "request", requestId], () => load({ data: { requestId } }));
  const data = q.data?.ok ? q.data.data : null;
  const open = data?.open ?? null;
  const [project, setProject] = useState("");
  const [purpose, setPurpose] = useState("");
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const key = useRef<string | null>(null);
  const suggested = data?.suggestedProject ?? "";
  useEffect(() => { if (suggested) setProject((current) => current || suggested); }, [suggested]);
  const refresh = () => { void client.invalidateQueries({ queryKey: [SUP_QUERY, "assist"] }); };
  // The operator of the session hears the customer's answer, the reported fields and applied changes.
  useSupportLive(open ? `session_id=eq.${open.id}` : null, Boolean(open?.mine), () => void q.refetch(), "support_assist_signals");
  // Names of what the project already has, for the preview and the choices; read only while the operator's own session runs.
  const working = open?.mine === true && open.status === "active" ? open.id : null;
  const projectInfo = useSupQuery(["assist-project", working ?? "none"], () => loadProject({ data: { id: working ?? "" } }), working !== null);
  const info = working !== null && projectInfo.data?.ok ? projectInfo.data.data : NO_ASSIST_PROJECT;
  // Pictures of the project are held only while the session runs.
  useEffect(() => {
    if (!working) return;
    return () => dropAssistMedia(working);
  }, [working]);
  // Presence and the time limit end a session without a signal, so an open one is re-read while the tab is visible.
  const watching = Boolean(open?.mine);
  useEffect(() => {
    if (!watching) return;
    const timer = setInterval(() => { setNow(Date.now()); if (!document.hidden) void q.refetch(); }, 15_000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watching]);

  const run = async <T,>(call: () => Promise<SupResult<T>>, done?: (data: T) => void) => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await call();
      if (!result.ok) toast.error(errorText(t, result.code)); else done?.(result.data);
    } catch { toast.error(t("action_failed")); } finally { setBusy(false); refresh(); }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!SUP_UUID.test(project.trim()) || purpose.trim().length < 3) { toast.error(t("err_invalid")); return; }
    key.current ??= crypto.randomUUID();
    const sent = key.current;
    void run(() => ask({ data: { requestId, projectId: project.trim().toLowerCase(), purpose, key: sent } }), () => { key.current = null; setPurpose(""); });
  };
  const propose = (name: string, value: AssistValue, base: AssistValue) => {
    if (!open) return;
    void run(() => sendAction({ data: { id: open.id, key: crypto.randomUUID(), field: name, value, base } }), (result) => { if (!result.active) toast.error(t("as_over")); });
  };
  const stop = async () => {
    if (!open || busy) return;
    setBusy(true);
    try {
      const result = await end({ data: { id: open.id } });
      if (!result.ok) toast.error(t("action_failed"));
    } catch { toast.error(t("action_failed")); } finally { setBusy(false); refresh(); }
  };

  if (!data || (!data.canRequest && !open && data.earlier.length === 0)) return null;
  const minutesLeft = open?.expiresAt ? Math.max(0, Math.ceil((new Date(open.expiresAt).getTime() - now) / 60_000)) : null;
  // Only what may be changed is offered; the rest of the report is drawn in the preview.
  const product = open?.product ?? null;
  const rank = (name: string) => (product ? ORDER.indexOf(assistFieldKind(product, name) ?? "") : -1);
  const fields = open && product ? Object.entries(open.state).filter(([name]) => assistFieldKind(product, name) !== null).sort(([a], [b]) => rank(a) - rank(b)) : [];
  return (
    <section className={card}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold text-foreground">{t("nav_assist")}</h2>
        {open && <SessionState s={open} t={t} />}
      </div>

      {!open && data.canRequest && (
        !data.enabled ? <p className={`${hint} mt-2`}>{t("as_off")}</p> : (
          <form onSubmit={submit} className="mt-3 space-y-2">
            <p className={hint}>{t("as_hint")}</p>
            <div className="flex flex-wrap items-center gap-2">
              <input value={project} onChange={(event) => setProject(event.target.value)} maxLength={36} placeholder={t("as_project")} aria-label={t("as_project")}
                disabled={busy} className={`${field} min-w-0 flex-1 basis-64 font-mono text-xs`} />
              <input value={purpose} onChange={(event) => setPurpose(event.target.value)} maxLength={ASSIST_PURPOSE_MAX} placeholder={t("as_purpose")} aria-label={t("as_purpose")}
                disabled={busy} className={`${field} min-w-0 flex-1 basis-64`} />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" size="sm" disabled={busy}><span>{t("as_request")}</span></Button>
              <span className={hint}>{t("as_minutes")}: {data.minutes}</span>
            </div>
          </form>
        )
      )}
      {!open && !data.canRequest && data.product === null && <p className={`${hint} mt-2`}>{t("as_no_product")}</p>}

      {open && (
        <div className="mt-3 space-y-3">
          <Fields>
            <F label={t("as_operator")}>{open.operatorName}</F>
            <F label={t("as_project")}><Id value={open.projectId} /></F>
            <F label={t("as_purpose_label")}>{open.purpose}</F>
            <F label={t("as_minutes")}>{open.minutes}</F>
          </Fields>
          {!open.mine && <p className={hint}>{t("as_other")}</p>}
          {open.mine && open.status === "pending" && (
            <div className="flex flex-wrap items-center gap-3">
              <p className={hint}>{t("as_waiting")}</p>
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void stop()}><span>{t("as_cancel")}</span></Button>
            </div>
          )}
          {open.mine && open.status === "active" && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={open.customerPresent ? "good" : "warn"}>{t(open.customerPresent ? "as_present" : "as_absent")}</Badge>
                {open.editorOpen && <Badge tone="good">{t("as_editor_open")}</Badge>}
                {minutesLeft !== null && <span className={hint}>{minutesLeft} {t("as_left")}</span>}
                <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={() => void stop()}><span>{t("as_stop")}</span></Button>
              </div>
              {!open.editorOpen && <p className={hint}>{t("as_editor_closed")}</p>}
              {open.editorOpen && <AssistPreview session={open} info={info} busy={busy} propose={propose} t={t} />}
              <ul className="space-y-2">
                {fields.map(([name, value]) => <FieldEditor key={name} session={open} info={info} name={name} value={value} busy={busy} onSend={propose} />)}
              </ul>
            </>
          )}
          {open.mine && open.actions.length > 0 && <ActionList title={t("as_changes")} product={open.product} actions={open.actions} t={t} lang={lang} />}
        </div>
      )}

      {data.earlier.length > 0 && (
        <div className="mt-4">
          <h3 className="text-xs font-semibold text-foreground">{t("as_earlier")}</h3>
          <ul className="mt-2 space-y-1">
            {data.earlier.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                <span>{fmt(s.requestedAt, lang)}</span>
                <span>{s.operatorName}</span>
                <SessionState s={s} t={t} />
                {isAdmin && <Link to="/admin/customer-support/assistance/$sessionId" params={{ sessionId: s.id }} className={link}>{t("as_open_session")}</Link>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function ActionList({ title, product, actions, t, lang }: { title: string; product: AssistProduct; actions: AssistAction[]; t: Tr; lang: Parameters<typeof fmt>[1] }) {
  return (
    <div>
      <h3 className="text-xs font-semibold text-foreground">{title}</h3>
      <ul className="mt-2 space-y-1">
        {actions.map((a) => (
          <li key={a.id} className="rounded-lg border border-border/60 bg-background/60 px-3 py-2 text-xs">
            <p className="text-foreground">{fieldLabel(t, product, a.field)}: <span className="break-words">{shown(a.base)} → {shown(a.value)}</span></p>
            <p className={hint}>{fmt(a.at, lang)} · {t(`as_st_${a.status}`)}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

const FILTERS = [["all", "f_all"], ["new", "as_fl_pending"], ["active", "f_active"], ["done", "as_fl_done"]] as const;
const filterOf = (value: string | undefined) => (value === "new" ? "pending" as const : value === "active" ? "active" as const : value === "done" ? "done" as const : "all" as const);

/** Administration: the switch, the session length and every question and session. Admin and Super Admin only. */
export function AssistAdminPage({ search, setSearch }: SupPageProps) {
  const { t, lang } = useSup();
  const client = useQueryClient();
  const load = useServerFn(loadAssistAdminFn);
  const save = useServerFn(saveAssistSettingsFn);
  const page = search.page ?? 1;
  const filter = filterOf(search.filter);
  const q = useSupQuery(["assist", "admin", filter, page], () => load({ data: { filter, page } }));
  const stored = q.data?.ok ? q.data.data.settings : null;
  const [enabled, setEnabled] = useState(false);
  const [minutes, setMinutes] = useState("15");
  const [busy, setBusy] = useState(false);
  const storedEnabled = stored?.enabled ?? false;
  const storedMinutes = stored?.minutes ?? 15;
  useEffect(() => { setEnabled(storedEnabled); setMinutes(String(storedMinutes)); }, [storedEnabled, storedMinutes]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const value = Number(minutes);
    if (busy) return;
    if (!Number.isInteger(value) || value < ASSIST_MINUTES_MIN || value > ASSIST_MINUTES_MAX) { toast.error(t("err_invalid")); return; }
    setBusy(true);
    try {
      const result = await save({ data: { enabled, minutes: value } });
      if (result.ok) toast.success(t("saved")); else toast.error(supErrorText(t, result.code));
    } catch { toast.error(t("action_failed")); } finally { setBusy(false); void client.invalidateQueries({ queryKey: [SUP_QUERY, "assist"] }); }
  };

  return (
    <Frame title={t("nav_assist")} intro={t("as_intro")} back={<Back to="home" t={t} />}>
      <Loaded q={q} t={t}>
        {(data) => (
          <>
            <div className={tiles}>
              <Tile label={t("as_fl_pending")} value={data.counts.pending} {...(data.counts.pending > 0 ? { tone: "warn" as const } : {})} />
              <Tile label={t("as_s_active")} value={data.counts.active} />
            </div>
            <form onSubmit={(event) => void submit(event)} className={`${card} space-y-3`}>
              <h2 className="text-sm font-semibold text-foreground">{t("as_settings")}</h2>
              <label htmlFor="assist-enabled" className="flex items-start gap-2 text-sm text-foreground">
                <input id="assist-enabled" type="checkbox" className="mt-0.5 h-4 w-4" checked={enabled} disabled={busy} onChange={(event) => setEnabled(event.target.checked)} />
                <span>{t("as_enabled")}</span>
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor="assist-minutes" className={hint}>{t("as_minutes")} ({ASSIST_MINUTES_MIN}–{ASSIST_MINUTES_MAX})</label>
                <input id="assist-minutes" type="number" min={ASSIST_MINUTES_MIN} max={ASSIST_MINUTES_MAX} className={`${field} w-24`} value={minutes} disabled={busy}
                  onChange={(event) => setMinutes(event.target.value)} />
              </div>
              <p className={hint}>{t("as_settings_hint")}</p>
              <Button type="submit" size="sm" disabled={busy}><span>{t("save")}</span></Button>
            </form>
            <div className="flex flex-wrap gap-2">
              {FILTERS.map(([value, label]) => (
                <button key={value} type="button" className={chip((search.filter ?? "all") === value)}
                  onClick={() => setSearch({ filter: value === "all" ? undefined : value, page: undefined })}>{t(label)}</button>
              ))}
            </div>
            {data.rows.length === 0 ? <p className={`${card} ${hint}`}>{t("empty")}</p> : (
              <ul className="space-y-2">
                {data.rows.map((s) => (
                  <li key={s.id} className={card}>
                    <div className="flex flex-wrap items-center gap-2">
                      <Link to="/admin/customer-support/assistance/$sessionId" params={{ sessionId: s.id }} className={`${link} text-sm font-medium`}>
                        {s.reference ?? t("as_open_session")} · {sectionName(lang, s.product)}
                      </Link>
                      <SessionState s={s} t={t} />
                    </div>
                    <Fields>
                      <F label={t("user_id")}><Id value={s.customerId} /></F>
                      <F label={t("as_operator")}>{s.operatorName}</F>
                      <F label={t("as_project")}><Id value={s.projectId} /></F>
                      <F label={t("as_requested")}>{fmt(s.requestedAt, lang)}</F>
                    </Fields>
                  </li>
                ))}
              </ul>
            )}
            <Pager t={t} page={data.page} pageSize={data.pageSize} total={data.total} onPage={(next) => setSearch({ page: next > 1 ? next : undefined })} />
          </>
        )}
      </Loaded>
    </Frame>
  );
}

/** One session: who, what, when, why it ended, and every recorded step in order. */
export function AssistSessionPage({ sessionId }: { sessionId: string }) {
  const { t, lang } = useSup();
  const client = useQueryClient();
  const load = useServerFn(loadAssistSessionFn);
  const terminate = useServerFn(terminateAssistFn);
  const q = useSupQuery(["assist", "session", sessionId], () => load({ data: { id: sessionId } }));
  const [busy, setBusy] = useState(false);
  const none = t("none");
  const stop = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await terminate({ data: { id: sessionId } });
      if (!result.ok) toast.error(supErrorText(t, result.code));
    } catch { toast.error(t("action_failed")); } finally { setBusy(false); void client.invalidateQueries({ queryKey: [SUP_QUERY, "assist"] }); }
  };
  return (
    <Frame
      title={t("nav_assist")}
      back={<Link to="/admin/customer-support/assistance" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"><span>← {t("nav_assist")}</span></Link>}
    >
      <Loaded q={q} t={t}>
        {(s) => (
          <>
            <section className={card}>
              <div className="flex flex-wrap items-center gap-2">
                <SessionState s={s} t={t} />
                {(s.status === "pending" || s.status === "active") && (
                  <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={() => void stop()}><span>{t("as_terminate")}</span></Button>
                )}
              </div>
              <Fields>
                <F label={t("user_id")}><UserLink userId={s.customerId} /></F>
                <F label={t("as_operator")}>{s.operatorName} <Id value={s.operatorId} /></F>
                <F label={t("section")}>{sectionName(lang, s.product)}</F>
                <F label={t("as_project")}><Id value={s.projectId} /></F>
                <F label={t("as_request_ref")}>
                  <Link to="/admin/customer-support/requests/$requestId" params={{ requestId: s.requestId }} className={link}>{s.reference ?? s.requestId}</Link>
                </F>
                <F label={t("as_purpose_label")}>{s.purpose}</F>
                <F label={t("as_minutes")}>{s.minutes}</F>
                <F label={t("as_requested")}>{fmt(s.requestedAt, lang) ?? none}</F>
                <F label={t("as_consent")}>{fmt(s.consentAt, lang) ?? none}</F>
                <F label={t("as_started")}>{fmt(s.startedAt, lang) ?? none}</F>
                <F label={t(s.endedAt ? "as_ended" : "as_expires")}>{fmt(s.endedAt ?? s.expiresAt, lang) ?? none}</F>
                <F label={t("as_reason")}>{s.reason ? t(`as_r_${s.reason}`) : none}</F>
              </Fields>
            </section>
            {s.actions.length > 0 && <section className={card}><ActionList title={t("as_changes")} product={s.product} actions={s.actions} t={t} lang={lang} /></section>}
            <section className={card}>
              <h2 className="text-sm font-semibold text-foreground">{t("as_history")}</h2>
              <ol className="mt-2 space-y-1">
                {s.events.map((e) => {
                  const fieldName = e.field;
                  const reason = e.reason;
                  return (
                    <li key={e.id} className="rounded-lg border border-border/60 bg-background/60 px-3 py-2 text-xs">
                      <p className="text-foreground">
                        {t(`as_ev_${e.kind}`)}
                        {fieldName ? ` · ${fieldLabel(t, s.product, fieldName)}` : ""}
                        {reason ? ` · ${t(`as_r_${reason}`)}` : ""}
                      </p>
                      <p className={hint}>
                        {fmt(e.at, lang)} · {t(`as_actor_${e.actorType}`)}{e.actorName ? ` · ${e.actorName}` : ""} {e.actorId ? <Id value={e.actorId} /> : null}
                      </p>
                    </li>
                  );
                })}
              </ol>
            </section>
          </>
        )}
      </Loaded>
    </Frame>
  );
}
