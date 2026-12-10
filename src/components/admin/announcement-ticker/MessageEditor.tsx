import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { LANGS, type Lang } from "@/lib/i18n/types";
import { TickerBar } from "@/components/site/AnnouncementTicker";
import { saveTickerMessageFn, setTickerPublicationFn, translateTickerMessageFn } from "@/lib/announcement-ticker/ticker.functions";
import {
  TICKER_CATEGORIES,
  TICKER_LANGS,
  TICKER_SOURCE_LANG,
  TICKER_TEXT_MAX,
  TICKER_TITLE_MAX,
  isoToZonedLocal,
  missingTickerLangs,
  nextTickerTranslation,
  tickerLangStateOf,
  tickerLinkProblem,
  tickerPendingChanges,
  tickerSourceMark,
  tickerStateOf,
  tickerTranslationStateOf,
  tickerTranslationTargets,
  type TickerCategory,
  type TickerMessage,
  type TickerSettings,
  type TickerTexts,
} from "@/lib/announcement-ticker/model";
import { EmojiButton } from "./EmojiButton";
import { StateBadge, TranslationBadge } from "./StateBadge";

type T = (key: string) => string;

const field = "w-full rounded-md border border-border/60 bg-background px-3 py-2 text-sm outline-hidden focus:border-primary/60";
const button = "rounded-md border border-border/60 bg-background px-3 py-2 text-xs font-medium text-foreground transition hover:bg-muted/50 disabled:opacity-50";
const primary = "rounded-md bg-primary px-3 py-2 text-xs font-medium text-primary-foreground transition hover:opacity-90 disabled:opacity-50";

const FALLBACK_ZONES = ["UTC", "Europe/London", "Europe/Berlin", "Europe/Paris", "Europe/Warsaw", "Europe/Kyiv", "Europe/Moscow", "America/New_York", "America/Chicago", "America/Los_Angeles"];

function timeZones(): { own: string; all: string[] } {
  let own = "UTC";
  try {
    own = new Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    own = "UTC";
  }
  const supported = (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf;
  let all = FALLBACK_ZONES;
  try {
    if (supported) all = supported("timeZone");
  } catch {
    all = FALLBACK_ZONES;
  }
  return { own, all: [...new Set(["UTC", own, ...all])] };
}

/** Failure reasons the page can name; anything else is reported as a service error. */
const REASONS = ["not_configured", "quota_exceeded", "unavailable", "network", "too_long"];

const langName = (code: Lang): string => LANGS.find((l) => l.code === code)?.label ?? code;
const isCategory = (value: string): value is TickerCategory => (TICKER_CATEGORIES as readonly string[]).includes(value);

/**
 * Create or edit one library message. The text is written once, in Russian;
 * saving stores it and then asks the server for the missing translations.
 * Publication and schedule are separate actions on the saved message, and a
 * message that is on air keeps its published version until the edit is
 * published explicitly. The preview only reads this dialog's fields: it
 * never saves or publishes anything.
 */
export function MessageEditor({ t, lang, message, settings, onClose, onChanged }: {
  t: T;
  lang: Lang;
  message: TickerMessage | null;
  settings: TickerSettings;
  onClose: () => void;
  onChanged: (message?: TickerMessage) => void;
}) {
  const save = useServerFn(saveTickerMessageFn);
  const publication = useServerFn(setTickerPublicationFn);
  const translate = useServerFn(translateTickerMessageFn);
  const zones = useMemo(timeZones, []);
  const [saved, setSaved] = useState<TickerMessage | null>(message);
  const [title, setTitle] = useState(message?.title ?? "");
  const [category, setCategory] = useState<TickerCategory>(message && isCategory(message.category) ? message.category : "general");
  const [texts, setTexts] = useState<TickerTexts>(message?.texts ?? {});
  const [link, setLink] = useState(message?.linkPath ?? "");
  const russianFirst = !message || (message.texts[TICKER_SOURCE_LANG] ?? "").trim().length > 0;
  const [tab, setTab] = useState<Lang>(russianFirst ? TICKER_SOURCE_LANG : settings.fallbackLanguage);
  const [previewLang, setPreviewLang] = useState<Lang>(russianFirst ? TICKER_SOURCE_LANG : settings.fallbackLanguage);
  // Translations of an earlier Russian text the administrator chose to keep as they are.
  const [kept, setKept] = useState<Lang[]>([]);
  const [translating, setTranslating] = useState(false);
  const [report, setReport] = useState<{ done: Lang[]; failed: { lang: Lang; code: string }[]; doubtful: Lang[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const zone0 = message?.timezone && zones.all.includes(message.timezone) ? message.timezone : zones.own;
  const [zone, setZone] = useState(zone0);
  const [start, setStart] = useState(message?.startsAt ? isoToZonedLocal(message.startsAt, zone0) : "");
  const [end, setEnd] = useState(message?.endsAt ? isoToZonedLocal(message.endsAt, zone0) : "");
  const area = useRef<HTMLTextAreaElement>(null);
  // Where the next emoji goes; null = the field was not touched, so it goes to the end.
  const caret = useRef<{ start: number; end: number } | null>(null);

  const text = texts[tab] ?? "";
  const missing = missingTickerLangs(texts);
  const linkBad = link.trim().length > 0 && tickerLinkProblem(link.trim());
  // The translation record this draft would have after saving: typing in a
  // language or keeping it ties it to the current Russian text; an untouched
  // translation of a changed Russian text is outdated and is not previewed.
  const record = useMemo(() => nextTickerTranslation(saved, texts, kept), [saved, texts, kept]);
  const langState = (code: Lang) => tickerLangStateOf(texts, record, code);
  const hasSource = tickerSourceMark(texts[TICKER_SOURCE_LANG] ?? "") !== "";
  const translation = translating ? "in_progress" as const : tickerTranslationStateOf({ texts, translation: record, translating: false });
  const outdated = TICKER_LANGS.filter((code) => langState(code) === "outdated");
  const dirty = !saved
    || kept.length > 0
    || saved.title !== title.trim()
    || saved.category !== category
    || (saved.linkPath ?? "") !== link.trim()
    || TICKER_LANGS.some((l) => (saved.texts[l] ?? "") !== (texts[l] ?? "").trim());
  const state = saved ? tickerStateOf(saved, Date.now()) : "draft";

  const remember = () => {
    const el = area.current;
    if (el) caret.current = { start: el.selectionStart, end: el.selectionEnd };
  };
  const setText = (value: string) => {
    setTexts((prev) => ({ ...prev, [tab]: value.slice(0, TICKER_TEXT_MAX) }));
    setReport(null);
  };
  // The caret to put back once React has written the new text into the field
  // (writing a value moves the browser's caret to the end).
  const pendingCaret = useRef<number | null>(null);
  useLayoutEffect(() => {
    const position = pendingCaret.current;
    if (position === null) return;
    pendingCaret.current = null;
    area.current?.setSelectionRange(position, position);
  }, [text]);
  // Emoji are ordinary characters of the message: each one goes where the
  // caret is (or replaces the selection, as typing would), any number of times.
  const insertEmoji = (emoji: string) => {
    const el = area.current;
    const live = el?.value ?? text;
    const focused = el && document.activeElement === el ? { start: el.selectionStart, end: el.selectionEnd } : null;
    const at = focused ?? caret.current ?? { start: live.length, end: live.length };
    const start = Math.min(at.start, live.length);
    const end = Math.min(Math.max(at.end, start), live.length);
    const next = live.slice(0, start) + emoji + live.slice(end);
    // Never cut: half an emoji is a broken character.
    if (next.length > TICKER_TEXT_MAX) {
      setError(t("emoji_no_room"));
      return;
    }
    setError(null);
    const position = start + emoji.length;
    caret.current = { start: position, end: position };
    pendingCaret.current = position;
    setText(next);
  };
  // Closing the picker returns to the text at the caret, ready for typing.
  const backToText = () => {
    const el = area.current;
    if (!el) return;
    el.focus();
    const at = caret.current;
    if (at) el.setSelectionRange(at.start, at.end);
  };

  const apply = (next: TickerMessage) => {
    setSaved(next);
    setTitle(next.title);
    setTexts(next.texts);
    setLink(next.linkPath ?? "");
    setKept([]);
  };

  /** Asks the server for translations of the saved Russian text. Returns nothing to the site: only the library entry changes. */
  async function prepare(id: string, langs: Lang[] | null, replace: boolean) {
    setTranslating(true);
    setError(null);
    setReport(null);
    try {
      const result = await translate({ data: { id, langs, replace } });
      if (result.ok) {
        apply(result.message);
        setReport({ done: result.done, failed: result.failed, doubtful: result.doubtful });
        onChanged(result.message);
      } else {
        setError(t(`err_${result.code}`));
      }
    } catch {
      setError(t("err_unavailable"));
    }
    setTranslating(false);
  }

  async function run(action: () => Promise<{ ok: true; message: TickerMessage } | { ok: false; code: string }>, thenTranslate = false) {
    setBusy(true);
    setError(null);
    setNotice(null);
    setReport(null);
    try {
      const result = await action();
      if (result.ok) {
        apply(result.message);
        setNotice(t("saved"));
        onChanged(result.message);
        // Saving a Russian text prepares what is missing; unchanged, already translated text is never sent again.
        if (thenTranslate && tickerTranslationTargets(result.message.texts, result.message.translation, null, false).length > 0) {
          await prepare(result.message.id, null, false);
        }
      } else {
        setError(t(`err_${result.code}`));
      }
    } catch {
      setError(t("err_unavailable"));
    }
    setBusy(false);
  }

  const saveContent = () => run(() => save({ data: { id: saved?.id ?? null, title: title.trim(), category, texts, linkPath: link.trim() || null, kept } }), true);
  const change = (mode: "publish" | "unpublish" | "apply_changes") => run(() => publication({ data: { id: saved!.id, mode } }));
  const schedule = () => run(() => publication({ data: { id: saved!.id, mode: "schedule", startLocal: start, endLocal: end || null, timezone: zone } }));

  const working = busy || translating;
  const tabState = langState(tab);
  const origin = record.langs[tab]?.origin;
  const pending = saved !== null && (state === "published" || state === "scheduled") && tickerPendingChanges(saved);
  const names = (codes: Lang[]) => codes.map(langName).join(", ");

  // The preview shows exactly what the fields hold now. A language whose
  // translation does not belong to the current Russian text is not shown as if it did.
  const previewState = langState(previewLang);
  const previewText = previewState === "source" || previewState === "ready" ? (texts[previewLang] ?? "").trim() : "";
  const nothingTyped = TICKER_LANGS.every((code) => !(texts[code] ?? "").trim());

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[92vh] w-[calc(100vw-1.5rem)] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t(message ? "editor_edit" : "editor_new")}</DialogTitle>
          <DialogDescription>{t("hint")}</DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_14rem]">
          <label className="min-w-0 text-xs font-medium text-foreground">
            {t("f_title")}
            <input className={`${field} mt-1`} value={title} maxLength={TICKER_TITLE_MAX} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className="min-w-0 text-xs font-medium text-foreground">
            {t("f_category")}
            <select className={`${field} mt-1`} value={category} onChange={(e) => { if (isCategory(e.target.value)) setCategory(e.target.value); }}>
              {TICKER_CATEGORIES.map((c) => <option key={c} value={c}>{t(`cat_${c}`)}</option>)}
            </select>
          </label>
        </div>

        <div>
          <div role="tablist" aria-label={t("f_text")} className="flex flex-wrap gap-1">
            {TICKER_LANGS.map((code) => {
              const empty = !(texts[code] ?? "").trim();
              const old = langState(code) === "outdated";
              return (
                <button
                  key={code}
                  type="button"
                  role="tab"
                  aria-selected={tab === code}
                  onClick={() => { caret.current = null; setTab(code); }}
                  className={`rounded-md border px-2.5 py-1.5 text-xs transition ${tab === code ? "border-primary bg-primary/10 text-primary" : "border-border/60 bg-background text-muted-foreground hover:text-foreground"}`}
                >
                  {langName(code)}
                  {empty && <span className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-destructive align-middle" aria-label={t("missing")} title={t("missing")} />}
                  {old && <span className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-amber-500 align-middle" aria-label={t("tr_state_outdated")} title={t("tr_state_outdated")} />}
                </button>
              );
            })}
          </div>
          <div className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
            <textarea
              ref={area}
              key={tab}
              lang={tab}
              aria-label={`${t("f_text")} — ${langName(tab)}`}
              className={`${field} min-h-24 resize-y`}
              value={text}
              maxLength={TICKER_TEXT_MAX}
              readOnly={working}
              onChange={(e) => { setText(e.target.value); remember(); }}
              onSelect={remember}
              onKeyUp={remember}
              onClick={remember}
              onBlur={remember}
            />
            <EmojiButton label={t("f_emoji")} searchLabel={t("emoji_search")} onPick={insertEmoji} onClosed={backToText} />
          </div>
          <p className="mt-1 flex justify-between gap-3 text-[11px] text-muted-foreground"><span>{t("f_emoji_hint")}</span><span className="shrink-0">{text.length} / {TICKER_TEXT_MAX}</span></p>
          {tabState === "source" && <p className="text-xs text-muted-foreground">{t("tr_lang_source")}</p>}
          {tabState === "ready" && hasSource && origin && <p className="text-xs text-muted-foreground">{t(origin === "auto" ? "tr_lang_auto" : "tr_lang_manual")}</p>}
          {tabState === "outdated" && (
            <p role="status" className="rounded-md border border-amber-300/60 bg-amber-50 px-3 py-2 text-xs text-amber-900">{t("tr_lang_outdated")}</p>
          )}
          {hasSource && tab !== TICKER_SOURCE_LANG && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {tabState === "outdated" && (
                <button type="button" className={button} disabled={working} onClick={() => setKept((prev) => [...prev.filter((c) => c !== tab), tab])}>{t("tr_keep")}</button>
              )}
              {tabState !== "none" && (
                <button type="button" className={button} disabled={working || !saved || dirty} title={t("tr_redo_note")} onClick={() => void prepare(saved!.id, [tab], true)}>{t("tr_redo")}</button>
              )}
            </div>
          )}
          {missing.length === 0 ? (
            <p className="mt-1 text-xs text-muted-foreground">{t("all_translated")}</p>
          ) : (
            <p className="mt-1 rounded-md border border-amber-300/60 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              <span className="font-medium">{t("missing_list")}</span> {missing.map(langName).join(", ")}. {t("missing_rule").replace("{lang}", langName(settings.fallbackLanguage))}
            </p>
          )}
        </div>

        <label className="text-xs font-medium text-foreground">
          {t("f_link")}
          <input className={`${field} mt-1`} value={link} maxLength={300} placeholder="/pricing" onChange={(e) => setLink(e.target.value)} aria-invalid={linkBad} />
          <span className={`mt-1 block font-normal ${linkBad ? "text-destructive" : "text-muted-foreground"}`}>{linkBad ? t("err_bad_link") : t("f_link_hint")}</span>
        </label>

        <section className="rounded-xl border border-border/60 bg-muted/30 p-4">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
            <h3 className="min-w-0 truncate text-sm font-semibold text-foreground">{t("tr_title")}</h3>
            <TranslationBadge t={t} state={translation} />
          </div>
          <p className="mt-1 text-xs text-muted-foreground">{t("tr_source_hint")}</p>
          {hasSource && (
            <button
              type="button"
              className={`${button} mt-3`}
              disabled={working || !saved || dirty || tickerTranslationTargets(saved.texts, saved.translation, null, false).length === 0}
              onClick={() => void prepare(saved!.id, null, false)}
            >
              {t("tr_run")}
            </button>
          )}
          {hasSource && (!saved || dirty) && <p className="mt-2 text-xs text-muted-foreground">{t("save_first")}</p>}
          {report && report.done.length > 0 && <p role="status" className="mt-2 text-xs text-emerald-700">{t("tr_done")} {names(report.done)}</p>}
          {report && report.failed.length > 0 && (
            <p role="alert" className="mt-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
              {t("tr_failed_list")} {report.failed.map((f) => `${langName(f.lang)} — ${t(`tr_reason_${REASONS.includes(f.code) ? f.code : "unknown"}`)}`).join("; ")}. {t("tr_failed_keep")}
            </p>
          )}
          {report && report.doubtful.length > 0 && (
            <p role="status" className="mt-2 rounded-md border border-amber-300/60 bg-amber-50 px-3 py-2 text-xs text-amber-900">{t("tr_review")} {names(report.doubtful)}</p>
          )}
        </section>

        <div>
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <p className="text-xs font-medium text-foreground">{t("preview")}</p>
            <div role="group" aria-label={t("preview_lang")} className="flex flex-wrap gap-1">
              {TICKER_LANGS.map((code) => (
                <button
                  key={code}
                  type="button"
                  aria-pressed={previewLang === code}
                  title={langName(code)}
                  onClick={() => setPreviewLang(code)}
                  className={`rounded-md border px-2 py-1 text-[11px] font-medium uppercase transition ${previewLang === code ? "border-primary bg-primary/10 text-primary" : "border-border/60 bg-background text-muted-foreground hover:text-foreground"}`}
                >
                  {code}
                </button>
              ))}
            </div>
          </div>
          {previewText ? (
            <div className="overflow-hidden rounded-md border border-border/60">
              <TickerBar settings={settings} lang={previewLang} lines={[{ id: "preview", text: previewText, link: null }]} />
            </div>
          ) : nothingTyped ? (
            <>
              <p className="mb-1 text-[11px] text-muted-foreground">{t("preview_design")}</p>
              <div className="overflow-hidden rounded-md border border-dashed border-border/60 opacity-80">
                <TickerBar settings={settings} lang={lang} lines={[{ id: "sample", text: t("preview_sample"), link: null }]} />
              </div>
            </>
          ) : (
            <p role="status" className="rounded-md border border-dashed border-border/60 px-3 py-2 text-xs text-muted-foreground">
              {t(hasSource ? "preview_not_ready" : "missing")} — {langName(previewLang)}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={primary} disabled={working || !dirty || !title.trim() || linkBad} onClick={() => void saveContent()}>{t("save_draft")}</button>
          {dirty && saved && <span className="text-xs text-muted-foreground">{t("unsaved")}</span>}
          {notice && !dirty && <span role="status" className="text-xs text-emerald-700">{notice}</span>}
        </div>
        {error && <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">{error}</p>}

        <section className="rounded-xl border border-border/60 bg-muted/30 p-4">
          <h3 className="text-sm font-semibold text-foreground">{t("publication")}</h3>
          {!saved || dirty ? (
            <p className="mt-1 text-xs text-muted-foreground">{t("save_first")}</p>
          ) : (
            <>
              <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">{t("status_now")}: <StateBadge t={t} state={state} /></p>
              {pending && <p role="status" className="mt-2 rounded-md border border-amber-300/60 bg-amber-50 px-3 py-2 text-xs text-amber-900">{t("pending_note")}</p>}
              {outdated.length > 0 && <p className="mt-2 text-xs text-amber-800">{t("outdated_publish_note")} {names(outdated)}</p>}
              <div className="mt-3 flex flex-wrap gap-2">
                {pending && <button type="button" className={primary} disabled={working} onClick={() => void change("apply_changes")}>{t("publish_changes")}</button>}
                <button type="button" className={pending ? button : primary} disabled={working || (state === "published" && saved.publication === "manual")} onClick={() => void change("publish")}>{t("publish")}</button>
                <button type="button" className={button} disabled={working || saved.publication === "none"} onClick={() => void change("unpublish")}>{t(state === "scheduled" ? "cancel_schedule" : "unpublish")}</button>
              </div>
              <h4 className="mt-4 text-xs font-semibold text-foreground">{t("schedule")}</h4>
              <div className="mt-2 grid gap-3 sm:grid-cols-2">
                <label className="min-w-0 text-xs text-foreground">
                  {t("start")}
                  <input type="datetime-local" className={`${field} mt-1`} value={start} onChange={(e) => setStart(e.target.value)} />
                </label>
                <label className="min-w-0 text-xs text-foreground">
                  {t("end")}
                  <input type="datetime-local" className={`${field} mt-1`} value={end} min={start || undefined} onChange={(e) => setEnd(e.target.value)} />
                </label>
                <label className="min-w-0 text-xs text-foreground sm:col-span-2">
                  {t("timezone")}
                  <select className={`${field} mt-1`} value={zone} onChange={(e) => setZone(e.target.value)}>
                    {zones.all.map((z) => <option key={z} value={z}>{z}</option>)}
                  </select>
                </label>
              </div>
              <p className="mt-2 text-xs text-muted-foreground">{t("schedule_note")}</p>
              <button type="button" className={`${button} mt-3`} disabled={working || !start} onClick={() => void schedule()}>{t("schedule_save")}</button>
            </>
          )}
        </section>

        <div className="flex justify-end">
          <button type="button" className={button} onClick={onClose}>{t("close")}</button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
