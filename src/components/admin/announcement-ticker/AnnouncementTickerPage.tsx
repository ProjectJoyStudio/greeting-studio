// Admin → Announcement ticker. Every button calls a server function that
// authorizes the caller again; this page only reflects stored values.
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Copy, Eye, Pencil, Plus, Search, ShieldCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useI18n } from "@/lib/i18n";
import { LANGS, type Lang } from "@/lib/i18n/types";
import { TickerBar } from "@/components/site/AnnouncementTicker";
import {
  deleteTickerMessageFn, duplicateTickerMessageFn, listTickerMessagesFn, loadTickerGrants, loadTickerSettings,
  saveTickerSettingsFn, setTickerGrantState, setTickerPublicationFn, type TickerGrantRow,
} from "@/lib/announcement-ticker/ticker.functions";
import {
  TICKER_CATEGORIES, TICKER_HEIGHTS, TICKER_LANGS, TICKER_MIN_CONTRAST, TICKER_PAGE_SIZE, TICKER_SPACINGS,
  TICKER_SOURCE_LANG, TICKER_SPEEDS, TICKER_STATES, missingTickerLangs, tickerContrast, tickerCurrentTexts,
  tickerPendingChanges, tickerSourceMark, tickerStateOf, tickerTranslationStateOf,
  type TickerCategory, type TickerMessage, type TickerRights, type TickerSettings, type TickerState,
} from "@/lib/announcement-ticker/model";
import { at } from "./i18n";
import { EmojiButton } from "./EmojiButton";
import { MessageEditor } from "./MessageEditor";
import { StateBadge, TranslationBadge } from "./StateBadge";

type T = (key: string) => string;

const card = "rounded-2xl border border-border/60 bg-card p-5";
const field = "w-full rounded-md border border-border/60 bg-background px-3 py-2 text-sm outline-hidden focus:border-primary/60";
const button = "inline-flex items-center gap-1.5 rounded-md border border-border/60 bg-background px-2.5 py-1.5 text-xs font-medium text-foreground transition hover:bg-muted/50 disabled:opacity-50";
const primary = "inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-2 text-xs font-medium text-primary-foreground transition hover:opacity-90 disabled:opacity-50";

const langName = (code: Lang): string => LANGS.find((l) => l.code === code)?.label ?? code;

export function AnnouncementTickerPage() {
  const { lang } = useI18n();
  const t: T = (key) => at(lang, key);
  const load = useServerFn(loadTickerSettings);
  const [view, setView] = useState<
    | { kind: "loading" } | { kind: "forbidden" } | { kind: "failed" }
    | { kind: "ready"; settings: TickerSettings; rights: TickerRights }
  >({ kind: "loading" });
  // The settings preview shows a real library message: the one chosen here, else a published one.
  const [messages, setMessages] = useState<TickerMessage[]>([]);
  const [picked, setPicked] = useState<string | null>(null);
  const showInPreview = useCallback((id: string, scroll: boolean) => {
    setPicked(id);
    if (scroll) document.getElementById("ticker-settings-preview")?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, []);

  const reload = useCallback(async () => {
    try {
      const result = await load();
      if (result.ok) setView({ kind: "ready", settings: result.settings, rights: result.rights });
      else setView({ kind: result.code === "forbidden" ? "forbidden" : "failed" });
    } catch {
      setView({ kind: "failed" });
    }
  }, [load]);
  useEffect(() => {
    void reload();
  }, [reload]);

  return (
    <div className="mx-auto w-full max-w-5xl">
      <h1 className="font-[Fraunces] text-2xl font-semibold text-foreground">{t("title")}</h1>
      <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{t("hint")}</p>
      {view.kind === "loading" && <p className="mt-6 text-sm text-muted-foreground">{t("loading")}</p>}
      {view.kind === "forbidden" && <p role="alert" className={`${card} mt-6 text-sm text-foreground`}>{t("forbidden")}</p>}
      {view.kind === "failed" && (
        <div role="alert" className={`${card} mt-6 text-sm text-destructive`}>
          {t("unavailable")}
          <button type="button" className={`${button} ml-3`} onClick={() => void reload()}>↻</button>
        </div>
      )}
      {view.kind === "ready" && (
        <>
          <SettingsCard t={t} lang={lang} stored={view.settings} messages={messages} picked={picked} onPick={setPicked} onSaved={(settings) => setView({ kind: "ready", settings, rights: view.rights })} />
          <Library t={t} lang={lang} settings={view.settings} onRows={setMessages} onPreview={showInPreview} />
          {view.rights.superAdmin && <Permissions t={t} />}
        </>
      )}
    </div>
  );
}

/** Global switch, appearance and locations. Nothing applies until "Save settings" succeeds on the server. */
function SettingsCard({ t, lang, stored, messages, picked, onPick, onSaved }: {
  t: T; lang: Lang; stored: TickerSettings; messages: TickerMessage[]; picked: string | null;
  onPick: (id: string) => void; onSaved: (s: TickerSettings) => void;
}) {
  const save = useServerFn(saveTickerSettingsFn);
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState(stored);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof TickerSettings>(key: K, value: TickerSettings[K]) => setDraft((prev) => ({ ...prev, [key]: value }));
  const dirty = JSON.stringify(draft) !== JSON.stringify(stored);
  const readable = tickerContrast(draft.backgroundColor, draft.textColor) >= TICKER_MIN_CONTRAST;
  const [previewLang, setPreviewLang] = useState<Lang>(TICKER_SOURCE_LANG);
  const now = Date.now();
  const chosen = messages.find((m) => m.id === picked) ?? messages.find((m) => tickerStateOf(m, now) === "published") ?? messages[0] ?? null;
  // Only a text that belongs to the message's current Russian text is shown; nothing is borrowed from another language.
  const chosenText = chosen ? (tickerCurrentTexts(chosen.texts, chosen.translation)[previewLang] ?? "") : "";
  const chosenHasSource = chosen ? tickerSourceMark(chosen.texts[TICKER_SOURCE_LANG] ?? "") !== "" : false;

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const result = await save({ data: draft });
      if (result.ok) {
        setDraft(result.settings);
        onSaved(result.settings);
        await queryClient.invalidateQueries({ queryKey: ["announcement-ticker"] });
        toast.success(t("saved"));
      } else {
        setError(t(`err_${result.code}`));
      }
    } catch {
      setError(t("err_unavailable"));
    }
    setBusy(false);
  }

  const choice = <K extends "speed" | "height" | "spacing">(key: K, values: readonly TickerSettings[K][]) => (
    <label className="min-w-0 text-xs font-medium text-foreground">
      {t(key)}
      <select className={`${field} mt-1`} value={draft[key]} onChange={(e) => { const v = values.find((x) => x === e.target.value); if (v) set(key, v); }}>
        {values.map((v) => <option key={v} value={v}>{t(`${key}_${v}`)}</option>)}
      </select>
    </label>
  );
  const tick = (key: "allowDismiss" | "showPublic" | "showCabinet" | "showResults", label: string) => (
    <label className="flex items-start gap-2 text-sm text-foreground">
      <input type="checkbox" className="mt-0.5" checked={draft[key]} onChange={(e) => set(key, e.target.checked)} />
      <span>{label}</span>
    </label>
  );

  return (
    <section className={`${card} mt-6`}>
      <h2 className="text-sm font-semibold text-foreground">{t("settings")}</h2>
      <label className="mt-3 flex items-start gap-2 text-sm font-medium text-foreground">
        <input type="checkbox" className="mt-0.5" checked={draft.enabled} onChange={(e) => set("enabled", e.target.checked)} />
        <span>{t("enabled")}<span className="block text-xs font-normal text-muted-foreground">{t("enabled_hint")}</span></span>
      </label>

      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <label className="min-w-0 text-xs font-medium text-foreground">
          {t("bg")}
          <input type="color" className="mt-1 block h-9 w-full cursor-pointer rounded-md border border-border/60 bg-background" value={draft.backgroundColor} onChange={(e) => set("backgroundColor", e.target.value.toLowerCase())} />
        </label>
        <label className="min-w-0 text-xs font-medium text-foreground">
          {t("fg")}
          <input type="color" className="mt-1 block h-9 w-full cursor-pointer rounded-md border border-border/60 bg-background" value={draft.textColor} onChange={(e) => set("textColor", e.target.value.toLowerCase())} />
        </label>
        <p role={readable ? undefined : "alert"} className={`self-end text-xs ${readable ? "text-emerald-700" : "text-destructive"}`}>{t(readable ? "contrast_ok" : "contrast_low")}</p>
        {choice("speed", TICKER_SPEEDS)}
        {choice("height", TICKER_HEIGHTS)}
        {choice("spacing", TICKER_SPACINGS)}
        <div className="min-w-0 text-xs font-medium text-foreground sm:col-span-2 lg:col-span-1">
          {t("icon")}
          <div className="mt-1 flex items-center gap-2">
            <span className="grid h-9 min-w-9 place-items-center rounded-md border border-border/60 bg-background px-2 text-base" aria-live="polite">{draft.icon || "—"}</span>
            <EmojiButton label={t("f_emoji")} searchLabel={t("emoji_search")} onPick={(emoji) => set("icon", emoji)} />
            {draft.icon && <button type="button" className={button} onClick={() => set("icon", "")}>{t("icon_clear")}</button>}
          </div>
          <p className="mt-1 font-normal text-muted-foreground">{t("icon_hint")}</p>
        </div>
        <label className="min-w-0 text-xs font-medium text-foreground sm:col-span-2">
          {t("fallback")}
          <select className={`${field} mt-1`} value={draft.fallbackLanguage} onChange={(e) => { const v = TICKER_LANGS.find((l) => l === e.target.value); if (v) set("fallbackLanguage", v); }}>
            {TICKER_LANGS.map((code) => <option key={code} value={code}>{langName(code)}</option>)}
          </select>
        </label>
      </div>

      <fieldset className="mt-4">
        <legend className="text-xs font-medium text-foreground">{t("where")}</legend>
        <div className="mt-2 grid gap-2">
          {tick("showPublic", t("where_public"))}
          {tick("showCabinet", t("where_cabinet"))}
          {tick("showResults", t("where_results"))}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">{t("where_note")}</p>
      </fieldset>
      <div className="mt-3">{tick("allowDismiss", t("dismiss"))}</div>

      <div id="ticker-settings-preview" className="mt-4">
        <p className="text-xs font-medium text-foreground">{t("preview")}</p>
        {chosen ? (
          <>
            <div className="mt-2 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
              <label className="min-w-0 text-xs text-foreground">
                {t("preview_pick")}
                <select className={`${field} mt-1`} value={chosen.id} onChange={(e) => onPick(e.target.value)}>
                  {messages.map((m) => <option key={m.id} value={m.id}>{m.title} — {t(`state_${tickerStateOf(m, now)}`)}</option>)}
                </select>
              </label>
              <div role="group" aria-label={t("preview_lang")} className="flex flex-wrap gap-1">
                {TICKER_LANGS.map((code) => (
                  <button
                    key={code}
                    type="button"
                    aria-pressed={previewLang === code}
                    title={langName(code)}
                    onClick={() => setPreviewLang(code)}
                    className={`rounded-md border px-2 py-1.5 text-[11px] font-medium uppercase transition ${previewLang === code ? "border-primary bg-primary/10 text-primary" : "border-border/60 bg-background text-muted-foreground hover:text-foreground"}`}
                  >
                    {code}
                  </button>
                ))}
              </div>
            </div>
            {chosenText ? (
              <div className="mt-2 overflow-hidden rounded-md border border-border/60">
                <TickerBar
                  settings={draft}
                  lang={previewLang}
                  lines={[{ id: chosen.id, text: chosenText, link: null }]}
                  {...(draft.allowDismiss ? { onDismiss: () => undefined } : {})}
                />
              </div>
            ) : (
              <p role="status" className="mt-2 rounded-md border border-dashed border-border/60 px-3 py-2 text-xs text-muted-foreground">
                {t(chosenHasSource ? "preview_not_ready" : "missing")} — {langName(previewLang)}
              </p>
            )}
            <p className="mt-1 text-[11px] text-muted-foreground">{t("preview_saved")}</p>
          </>
        ) : (
          <>
            <p className="mb-1 mt-2 text-[11px] text-muted-foreground">{t("preview_design")}</p>
            <div className="overflow-hidden rounded-md border border-dashed border-border/60 opacity-80">
              <TickerBar
                settings={draft}
                lang={lang}
                lines={[{ id: "sample", text: t("preview_sample"), link: null }]}
                {...(draft.allowDismiss ? { onDismiss: () => undefined } : {})}
              />
            </div>
          </>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button type="button" className={primary} disabled={busy || !dirty || !readable} onClick={() => void submit()}>{t("save_settings")}</button>
        {dirty && <span className="text-xs text-muted-foreground">{t("unsaved")}</span>}
      </div>
      {error && <p role="alert" className="mt-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">{error}</p>}
    </section>
  );
}

/** The reusable library: search, filters, pages and the actions on each message. */
function Library({ t, lang, settings, onRows, onPreview }: {
  t: T; lang: Lang; settings: TickerSettings;
  onRows: (rows: TickerMessage[]) => void; onPreview: (id: string, scroll: boolean) => void;
}) {
  const list = useServerFn(listTickerMessagesFn);
  const publication = useServerFn(setTickerPublicationFn);
  const duplicate = useServerFn(duplicateTickerMessageFn);
  const remove = useServerFn(deleteTickerMessageFn);
  const queryClient = useQueryClient();
  const [typed, setTyped] = useState("");
  const [query, setQuery] = useState<{ search: string; category: TickerCategory | null; state: TickerState | null; page: number }>({ search: "", category: null, state: null, page: 0 });
  const [data, setData] = useState<{ rows: TickerMessage[]; total: number; at: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<{ message: TickerMessage | null } | null>(null);
  const [deleting, setDeleting] = useState<TickerMessage | null>(null);

  const reload = useCallback(async () => {
    try {
      const result = await list({ data: query });
      if (result.ok) {
        setData({ rows: result.rows, total: result.total, at: Date.now() });
        onRows(result.rows);
        setFailed(false);
      } else {
        setFailed(true);
      }
    } catch {
      setFailed(true);
    }
  }, [list, query, onRows]);
  useEffect(() => {
    void reload();
  }, [reload]);

  // After any change the library is re-read and the site's ticker is refreshed for this browser.
  const changed = useCallback(async () => {
    await reload();
    await queryClient.invalidateQueries({ queryKey: ["announcement-ticker"] });
  }, [reload, queryClient]);

  async function act(action: () => Promise<{ ok: true } | { ok: false; code: string }>) {
    setBusy(true);
    try {
      const result = await action();
      if (!result.ok) toast.error(t(`err_${result.code}`));
    } catch {
      toast.error(t("err_unavailable"));
    }
    await changed();
    setBusy(false);
  }

  const search = (event: FormEvent) => {
    event.preventDefault();
    setQuery((prev) => ({ ...prev, search: typed.trim(), page: 0 }));
  };
  const date = (iso: string, zone?: string | null) => {
    try {
      return new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short", ...(zone ? { timeZone: zone } : {}) }).format(new Date(iso));
    } catch {
      return iso;
    }
  };
  const pages = data ? Math.max(1, Math.ceil(data.total / TICKER_PAGE_SIZE)) : 1;
  const filtered = query.search !== "" || query.category !== null || query.state !== null;

  return (
    <section className={`${card} mt-6`}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
        <h2 className="min-w-0 truncate text-sm font-semibold text-foreground">{t("library")}</h2>
        <button type="button" className={primary} onClick={() => setEditing({ message: null })}><Plus className="h-3.5 w-3.5" /> {t("new_message")}</button>
      </div>

      <form onSubmit={search} className="mt-4 grid gap-2 sm:grid-cols-[minmax(0,1fr)_12rem_11rem]">
        <div className="relative min-w-0">
          <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input type="search" className={`${field} pl-8`} placeholder={t("search")} aria-label={t("search")} value={typed} maxLength={200} onChange={(e) => setTyped(e.target.value)} />
        </div>
        <select className={field} aria-label={t("f_category")} value={query.category ?? ""} onChange={(e) => setQuery((prev) => ({ ...prev, category: TICKER_CATEGORIES.find((c) => c === e.target.value) ?? null, page: 0 }))}>
          <option value="">{t("all_categories")}</option>
          {TICKER_CATEGORIES.map((c) => <option key={c} value={c}>{t(`cat_${c}`)}</option>)}
        </select>
        <select className={field} aria-label={t("all_states")} value={query.state ?? ""} onChange={(e) => setQuery((prev) => ({ ...prev, state: TICKER_STATES.find((s) => s === e.target.value) ?? null, page: 0 }))}>
          <option value="">{t("all_states")}</option>
          {TICKER_STATES.map((s) => <option key={s} value={s}>{t(`state_${s}`)}</option>)}
        </select>
      </form>

      {failed && <p role="alert" className="mt-4 text-xs text-destructive">{t("unavailable")}</p>}
      {!data && !failed && <p className="mt-4 text-sm text-muted-foreground">{t("loading")}</p>}
      {data && data.rows.length === 0 && <p className="mt-4 text-sm text-muted-foreground">{t(filtered ? "empty_filter" : "empty")}</p>}

      {data && data.rows.length > 0 && (
        <ul className="mt-4 space-y-3">
          {data.rows.map((m) => {
            const state = tickerStateOf(m, data.at);
            const missing = missingTickerLangs(m.texts);
            const shown = (m.texts[settings.fallbackLanguage] ?? "").trim() || Object.values(m.texts).find((v) => v?.trim()) || "";
            return (
              <li key={m.id} className="rounded-xl border border-border/50 bg-background p-3">
                <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
                  <p className="min-w-0 truncate text-sm font-medium text-foreground">{m.title}</p>
                  <span className="flex flex-wrap justify-end gap-1">
                    <TranslationBadge t={t} state={tickerTranslationStateOf(m)} />
                    <StateBadge t={t} state={state} />
                  </span>
                </div>
                <p className="mt-1 line-clamp-2 break-words text-sm text-muted-foreground">{shown || "—"}</p>
                <p className="mt-2 text-xs text-muted-foreground">
                  {t(`cat_${m.category}`)} · {t("created")}: {date(m.createdAt)} · {t("updated")}: {date(m.updatedAt)}
                </p>
                {m.publication === "scheduled" && m.startsAt && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t("period")}: {date(m.startsAt, m.timezone)} — {m.endsAt ? date(m.endsAt, m.timezone) : t("no_end")}{m.timezone ? ` (${m.timezone})` : ""}
                  </p>
                )}
                {(state === "published" || state === "scheduled") && tickerPendingChanges(m) && <p className="mt-1 text-xs text-amber-800">{t("pending_badge")}</p>}
                {missing.length > 0 && <p className="mt-1 text-xs text-amber-800">{t("missing")}: {missing.map(langName).join(", ")}</p>}
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" className={button} disabled={busy} onClick={() => setEditing({ message: m })}><Pencil className="h-3.5 w-3.5" /> {t("edit")}</button>
                  <button type="button" className={button} onClick={() => onPreview(m.id, true)}><Eye className="h-3.5 w-3.5" /> {t("preview_show")}</button>
                  {m.publication === "none" || state === "finished" ? (
                    <button type="button" className={button} disabled={busy} onClick={() => void act(() => publication({ data: { id: m.id, mode: "publish" } }))}>{t("publish")}</button>
                  ) : (
                    <button type="button" className={button} disabled={busy} onClick={() => void act(() => publication({ data: { id: m.id, mode: "unpublish" } }))}>{t(state === "scheduled" ? "cancel_schedule" : "unpublish")}</button>
                  )}
                  <button type="button" className={button} disabled={busy} onClick={() => void act(() => duplicate({ data: { id: m.id } }))}><Copy className="h-3.5 w-3.5" /> {t("duplicate")}</button>
                  <button type="button" className={`${button} text-destructive`} disabled={busy} onClick={() => setDeleting(m)}><Trash2 className="h-3.5 w-3.5" /> {t("delete")}</button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {data && pages > 1 && (
        <div className="mt-4 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <button type="button" className={button} disabled={query.page === 0} onClick={() => setQuery((prev) => ({ ...prev, page: prev.page - 1 }))}>{t("prev")}</button>
          <span>{t("page")} {query.page + 1} / {pages}</span>
          <button type="button" className={button} disabled={query.page + 1 >= pages} onClick={() => setQuery((prev) => ({ ...prev, page: prev.page + 1 }))}>{t("next")}</button>
        </div>
      )}

      {editing && (
        <MessageEditor
          key={editing.message?.id ?? "new"}
          t={t}
          lang={lang}
          message={editing.message}
          settings={settings}
          onClose={() => setEditing(null)}
          onChanged={(message) => {
            // The settings preview follows the message that was just saved or translated.
            if (message) onPreview(message.id, false);
            void changed();
          }}
        />
      )}

      <AlertDialog open={deleting !== null} onOpenChange={(open) => { if (!open) setDeleting(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("delete_title")}</AlertDialogTitle>
            <AlertDialogDescription>
              <span className="block font-medium text-foreground">{deleting?.title}</span>
              {t("delete_body")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const target = deleting;
                setDeleting(null);
                if (target) void act(() => remove({ data: { id: target.id } }));
              }}
            >
              {t("delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

/** Super Admin only: the one ticker permission, per Admin or Editor. Each tick is one audited grant or revoke. */
function Permissions({ t }: { t: T }) {
  const load = useServerFn(loadTickerGrants);
  const change = useServerFn(setTickerGrantState);
  const [rows, setRows] = useState<TickerGrantRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);

  const reload = useCallback(async () => {
    try {
      const result = await load();
      setRows(result.ok ? result.rows : null);
      setFailed(!result.ok);
    } catch {
      setRows(null);
      setFailed(true);
    }
  }, [load]);
  useEffect(() => {
    void reload();
  }, [reload]);

  async function toggle(userId: string, grant: boolean) {
    setPending(true);
    let ok = false;
    try {
      ok = (await change({ data: { userId, grant } })).ok;
    } catch {
      ok = false;
    }
    // The ticks always show what is stored, never what was clicked.
    await reload();
    if (!ok) setFailed(true);
    setPending(false);
  }

  return (
    <section className={`${card} mt-6`}>
      <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground"><ShieldCheck className="h-4 w-4" /> {t("perm_title")}</h2>
      <p className="mt-1 text-xs text-muted-foreground">{t("perm_hint")}</p>
      {failed && <p role="alert" className="mt-2 text-xs text-destructive">{t("perm_unavailable")}</p>}
      {rows && rows.length === 0 && <p className="mt-2 text-xs text-muted-foreground">{t("perm_none")}</p>}
      {rows && rows.length > 0 && (
        <ul className="mt-3 space-y-2">
          {rows.map((r) => (
            <li key={r.userId} className="rounded-lg border border-border/50 bg-background px-3 py-2">
              <p className="truncate text-xs font-medium text-foreground">{r.email ?? r.userId} · {t(`role_${r.role}`)}</p>
              <label className="mt-2 flex items-center gap-1.5 text-xs text-foreground">
                <input type="checkbox" checked={r.granted} disabled={pending} onChange={(e) => void toggle(r.userId, e.target.checked)} />
                {t("perm_name")}
              </label>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
