import { useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { LANGS, type Lang } from "@/lib/i18n/types";
import { TickerBar } from "@/components/site/AnnouncementTicker";
import { saveTickerMessageFn, setTickerPublicationFn } from "@/lib/announcement-ticker/ticker.functions";
import {
  TICKER_CATEGORIES,
  TICKER_LANGS,
  TICKER_TEXT_MAX,
  TICKER_TITLE_MAX,
  isoToZonedLocal,
  missingTickerLangs,
  tickerLinkProblem,
  tickerStateOf,
  type TickerCategory,
  type TickerMessage,
  type TickerSettings,
  type TickerTexts,
} from "@/lib/announcement-ticker/model";
import { EmojiButton } from "./EmojiButton";
import { StateBadge } from "./StateBadge";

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

const langName = (code: Lang): string => LANGS.find((l) => l.code === code)?.label ?? code;
const isCategory = (value: string): value is TickerCategory => (TICKER_CATEGORIES as readonly string[]).includes(value);

/**
 * Create or edit one library message. Saving stores content only;
 * publication and schedule are separate actions on the saved message, so an
 * unfinished translation can stay a draft for as long as needed.
 */
export function MessageEditor({ t, lang, message, settings, onClose, onChanged }: {
  t: T;
  lang: Lang;
  message: TickerMessage | null;
  settings: TickerSettings;
  onClose: () => void;
  onChanged: () => void;
}) {
  const save = useServerFn(saveTickerMessageFn);
  const publication = useServerFn(setTickerPublicationFn);
  const zones = useMemo(timeZones, []);
  const [saved, setSaved] = useState<TickerMessage | null>(message);
  const [title, setTitle] = useState(message?.title ?? "");
  const [category, setCategory] = useState<TickerCategory>(message && isCategory(message.category) ? message.category : "general");
  const [texts, setTexts] = useState<TickerTexts>(message?.texts ?? {});
  const [link, setLink] = useState(message?.linkPath ?? "");
  const [tab, setTab] = useState<Lang>(settings.fallbackLanguage);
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
  const dirty = !saved
    || saved.title !== title.trim()
    || saved.category !== category
    || (saved.linkPath ?? "") !== link.trim()
    || TICKER_LANGS.some((l) => (saved.texts[l] ?? "") !== (texts[l] ?? "").trim());
  const state = saved ? tickerStateOf(saved, Date.now()) : "draft";

  const remember = () => {
    const el = area.current;
    if (el) caret.current = { start: el.selectionStart, end: el.selectionEnd };
  };
  const setText = (value: string) => setTexts((prev) => ({ ...prev, [tab]: value.slice(0, TICKER_TEXT_MAX) }));
  const insertEmoji = (emoji: string) => {
    const at = caret.current ?? { start: text.length, end: text.length };
    const next = (text.slice(0, at.start) + emoji + text.slice(at.end)).slice(0, TICKER_TEXT_MAX);
    setText(next);
    const position = Math.min(at.start + emoji.length, next.length);
    caret.current = { start: position, end: position };
    requestAnimationFrame(() => area.current?.setSelectionRange(position, position));
  };

  async function run(action: () => Promise<{ ok: true; message: TickerMessage } | { ok: false; code: string }>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await action();
      if (result.ok) {
        setSaved(result.message);
        setTitle(result.message.title);
        setTexts(result.message.texts);
        setLink(result.message.linkPath ?? "");
        setNotice(t("saved"));
        onChanged();
      } else {
        setError(t(`err_${result.code}`));
      }
    } catch {
      setError(t("err_unavailable"));
    }
    setBusy(false);
  }

  const saveContent = () => run(() => save({ data: { id: saved?.id ?? null, title: title.trim(), category, texts, linkPath: link.trim() || null } }));
  const change = (mode: "publish" | "unpublish") => run(() => publication({ data: { id: saved!.id, mode } }));
  const schedule = () => run(() => publication({ data: { id: saved!.id, mode: "schedule", startLocal: start, endLocal: end || null, timezone: zone } }));

  const previewText = text.trim() || (texts[settings.fallbackLanguage] ?? "").trim() || t("preview_sample");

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
              onChange={(e) => { setText(e.target.value); remember(); }}
              onSelect={remember}
              onKeyUp={remember}
              onClick={remember}
              onBlur={remember}
            />
            <EmojiButton label={t("f_emoji")} searchLabel={t("emoji_search")} onPick={insertEmoji} />
          </div>
          <p className="mt-1 text-right text-[11px] text-muted-foreground">{text.length} / {TICKER_TEXT_MAX}</p>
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

        <div>
          <p className="mb-1 text-xs font-medium text-foreground">{t("preview")}</p>
          <div className="overflow-hidden rounded-md border border-border/60">
            <TickerBar settings={settings} lang={lang} lines={[{ id: "preview", text: previewText, link: null }]} />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={primary} disabled={busy || !dirty || !title.trim() || linkBad} onClick={() => void saveContent()}>{t("save_draft")}</button>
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
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" className={primary} disabled={busy || (state === "published" && saved.publication === "manual")} onClick={() => void change("publish")}>{t("publish")}</button>
                <button type="button" className={button} disabled={busy || saved.publication === "none"} onClick={() => void change("unpublish")}>{t(state === "scheduled" ? "cancel_schedule" : "unpublish")}</button>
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
              <button type="button" className={`${button} mt-3`} disabled={busy || !start} onClick={() => void schedule()}>{t("schedule_save")}</button>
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
