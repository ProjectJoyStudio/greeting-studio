import { useEffect, useRef, useState } from "react";
import { musicReasonCopy } from "@/lib/music/blocker-copy";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { prepareMusicLyrics } from "@/lib/music/operations.functions";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { musicCopy } from "@/lib/music/ui-copy";
import type { MusicBrief } from "@/lib/music/operations";
import { VoiceInputButton } from "@/components/greeting-card/VoiceInputButton";
import { SONG_LANGUAGES, type MusicGenerationKind, type SongLanguage } from "@/lib/music/generators";

const EXTRA: Record<string, { ai: string; again: string; versions: string; version: string; use: string; approve: string; approveHint: string; keep: string; separate: string }> = {
  ru: { ai: "Создать текст песни с помощью ИИ", again: "Другой вариант текста", versions: "Варианты текста", version: "Вариант", use: "Использовать", approve: "Я проверил(а) и подтверждаю этот текст песни", approveHint: "Создание текста бесплатно и не запускает платную генерацию песни. Подтвердите текст перед созданием песни.", keep: "Ваш текст сохранён — новый вариант добавлен в список, текущий не заменён.", separate: "Можно написать свой текст полностью вручную." },
  uk: { ai: "Створити текст пісні за допомогою ШІ", again: "Інший варіант тексту", versions: "Варіанти тексту", version: "Варіант", use: "Використати", approve: "Я перевірив(ла) і підтверджую цей текст пісні", approveHint: "Створення тексту не запускає платну генерацію пісні. Підтвердьте текст перед створенням пісні.", keep: "Ваш текст збережено — новий варіант додано до списку, поточний не замінено.", separate: "Можна написати власний текст повністю вручну." },
  en: { ai: "Create song lyrics with AI", again: "Another lyrics version", versions: "Lyrics versions", version: "Version", use: "Use", approve: "I have reviewed and approve these lyrics", approveHint: "Writing lyrics does not start a paid song generation. Approve the lyrics before creating the song.", keep: "Your text is kept — the new version was added to the list, not swapped in.", separate: "You can also write your own lyrics entirely by hand." },
  de: { ai: "Liedtext mit KI erstellen", again: "Andere Textversion", versions: "Textversionen", version: "Version", use: "Verwenden", approve: "Ich habe den Liedtext geprüft und bestätige ihn", approveHint: "Das Schreiben des Textes startet keine kostenpflichtige Liederstellung. Bestätigen Sie den Text vor der Erstellung.", keep: "Ihr Text bleibt erhalten – die neue Version wurde zur Liste hinzugefügt.", separate: "Sie können den Text auch komplett selbst schreiben." },
  pl: { ai: "Utwórz tekst piosenki z pomocą AI", again: "Inna wersja tekstu", versions: "Wersje tekstu", version: "Wersja", use: "Użyj", approve: "Sprawdziłem(-am) i zatwierdzam ten tekst piosenki", approveHint: "Tworzenie tekstu nie uruchamia płatnego generowania piosenki. Zatwierdź tekst przed utworzeniem piosenki.", keep: "Twój tekst został zachowany — nowa wersja trafiła na listę.", separate: "Możesz też napisać własny tekst całkowicie ręcznie." },
  fr: { ai: "Créer les paroles avec l'IA", again: "Autre version des paroles", versions: "Versions des paroles", version: "Version", use: "Utiliser", approve: "J'ai relu et j'approuve ces paroles", approveHint: "La rédaction des paroles ne lance pas de génération payante. Approuvez les paroles avant de créer la chanson.", keep: "Votre texte est conservé — la nouvelle version a été ajoutée à la liste.", separate: "Vous pouvez aussi écrire vos propres paroles entièrement." },
};

export function MusicBriefForm({ kind, ready, maximumSeconds, price, repeat = false, busy, onGenerate, initialBrief, sessionKey, onSave, onPrepareLyrics, enhanced = false, dictation = false, blockers = [], balance = null }: { kind: MusicGenerationKind; ready: boolean; maximumSeconds: number | null; price: number | null; repeat?: boolean; busy: boolean; onGenerate: (brief: MusicBrief) => Promise<void>; initialBrief?: MusicBrief; sessionKey?: string; onSave?: (brief: MusicBrief) => Promise<void>; onPrepareLyrics?: (brief: MusicBrief) => Promise<{ lyrics: string }>; /** Create Card only: dictation, lyric versions and explicit approval. */ enhanced?: boolean; /** Microphone dictation only, without the Create Card extras. */ dictation?: boolean; /** Server reasons why generation is unavailable. */ blockers?: string[]; balance?: number | null }) {
  const { lang } = useI18n();
  const c = musicCopy(lang);
  const [values, setValues] = useState({ prompt: initialBrief?.prompt ?? "", title: initialBrief?.title ?? "", recipient: initialBrief?.recipient ?? "", occasion: initialBrief?.occasion ?? "", style: initialBrief?.style ?? "", mood: initialBrief?.mood ?? "", wishes: initialBrief?.wishes ?? "", lyrics: initialBrief?.lyrics ?? "" });
  const [language, setLanguage] = useState<SongLanguage>(initialBrief?.language ?? (SONG_LANGUAGES.includes(lang as SongLanguage) ? lang as SongLanguage : "en"));
  const [seconds, setSeconds] = useState(initialBrief?.seconds ? String(initialBrief.seconds) : "");
  const [preparing, setPreparing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const x = EXTRA[lang] ?? EXTRA.en!;
  const [versions, setVersions] = useState<string[]>(initialBrief?.lyricVersions ?? []);
  const [approved, setApproved] = useState(Boolean(initialBrief?.lyricsApproved && initialBrief.lyrics?.trim()));
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const r = musicReasonCopy(lang);
  const LIMITS: Record<keyof typeof values, number> = { title: 120, recipient: 120, occasion: 120, style: 120, mood: 120, prompt: 1200, wishes: 400, lyrics: 3500 };
  const mic = (key: keyof typeof values) => enhanced || dictation ? <VoiceInputButton maxLength={LIMITS[key]} disabled={key === "lyrics" && preparing} value={values[key]} onChange={next => { setValues(v => ({ ...v, [key]: next })); if (key === "lyrics") setApproved(false); }} /> : null;
  const needsApproval = enhanced && kind === "vocal";
  const prepare = useServerFn(prepareMusicLyrics);
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const brief = (): MusicBrief => ({ ...values, kind, language, seconds: Number(seconds) || 0, category: "background", ...(enhanced ? { lyricVersions: versions, lyricsApproved: approved } : {}) });
  const lastSaved = useRef(JSON.stringify(initialBrief ?? null));
  const saveSeq = useRef(0);
  // Saves run one after another, so an older response can never overwrite newer edits.
  function save(value = brief()) {
    if (!onSave) return;
    const sig = JSON.stringify(value);
    if (sig === lastSaved.current) return;
    const seq = ++saveSeq.current;
    setSaveState("saving");
    saveQueue.current = saveQueue.current.catch(() => undefined).then(() => onSave(value)).then(() => { lastSaved.current = sig; if (seq === saveSeq.current) setSaveState("saved"); }).catch(() => { if (seq === saveSeq.current) setSaveState("error"); toast.error(c.error); });
  }
  const latest = useRef(brief);
  latest.current = brief;
  // Debounced automatic draft saving: typed and dictated text alike.
  useEffect(() => {
    if (!onSave || !enhanced) return;
    const timer = window.setTimeout(() => save(latest.current()), 1200);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values, language, seconds, versions, approved]);
  // Leaving the editor: one final attempt for pending edits.
  useEffect(() => () => { if (enhanced) save(latest.current()); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!onSave || !enhanced) return;
    const warn = (e: BeforeUnloadEvent) => { if (JSON.stringify(latest.current()) !== lastSaved.current) { save(latest.current()); e.preventDefault(); } };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const names: Record<keyof typeof values, string> = { prompt: c.description, title: c.title, recipient: c.recipient, occasion: c.occasion, style: c.style, mood: c.mood, wishes: c.wishes, lyrics: c.lyrics };
  const requestedSeconds = Number(seconds);
  const reasons: string[] = blockers.map(code => r(code));
  if (!blockers.length && !ready) reasons.push(r("kind_unavailable"));
  if (ready && price === null) reasons.push(r("missing_price"));
  if (!values.prompt.trim()) reasons.push(r("description"));
  if (!seconds) reasons.push(r("duration_missing"));
  else if (!maximumSeconds && !ready) { /* no duration is offered while music is unavailable; the reason above explains it */ }
  else if (!maximumSeconds || !Number.isInteger(requestedSeconds) || requestedSeconds <= 0 || requestedSeconds > maximumSeconds) reasons.push(r("duration_unsupported", { max: maximumSeconds ?? 0 }));
  if (kind === "vocal" && !values.lyrics.trim()) reasons.push(r("lyrics_missing"));
  else if (needsApproval && !approved) reasons.push(r("lyrics_unapproved"));
  const lowCredits = price !== null && balance !== null && balance < price;
  if (lowCredits) reasons.push(r("credits", { price }));
  return <form className="space-y-3" onBlurCapture={() => save()} onSubmit={async e => {
    e.preventDefault();
    if (!ready || busy || reasons.length) return;
    if (!confirming) { setConfirming(true); return; }
    setConfirming(false);
    await onGenerate({ ...values, kind, language, seconds: requestedSeconds, category: "background" });
  }}>
    <div className="grid gap-3 sm:grid-cols-2">
      {(["title", "recipient", "occasion", "style", "mood"] as const).map(key => <label key={key} className="grid min-w-0 gap-1 text-sm">{names[key]}<Input maxLength={120} value={values[key]} onChange={e => setValues(v => ({ ...v, [key]: e.target.value }))} />{mic(key)}</label>)}
      <label className="grid gap-1 text-sm">{c.language}<select value={language} onChange={e => setLanguage(e.target.value as SongLanguage)} className="rounded-md border border-border bg-background px-3 py-2">{SONG_LANGUAGES.map(l => <option key={l} value={l}>{new Intl.DisplayNames([lang], { type: "language" }).of(l)}</option>)}</select></label>
    </div>
    {(["prompt", "wishes"] as const).map(key => <label key={key} className="grid gap-1 text-sm">{names[key]}<textarea rows={3} value={values[key]} maxLength={key === "prompt" ? 1200 : 400} onChange={e => setValues(v => ({ ...v, [key]: e.target.value }))} className="w-full rounded-md border border-border bg-background px-3 py-2" />{mic(key)}</label>)}
    {kind === "vocal" && <>
      <Button type="button" variant="outline" disabled={busy || preparing || values.prompt.trim().length < 3} onClick={async () => {
        setPreparing(true);
        try {
          const input = brief();
          const result = onPrepareLyrics ? await onPrepareLyrics(input) : await prepare({ data: { brief: input, ...(sessionKey ? { sessionKey } : {}) } });
          if (enhanced && values.lyrics.trim()) {
            // An existing (possibly approved) text is never replaced without the customer's action.
            setVersions(list => [...list, result.lyrics]);
            toast.info(x.keep);
          } else {
            if (enhanced) setVersions(list => [...list, result.lyrics]);
            setValues(v => ({ ...v, lyrics: result.lyrics }));
            setApproved(false);
            save({ ...input, lyrics: result.lyrics });
          }
        } catch { toast.error(c.error); }
        finally { setPreparing(false); }
      }}>{preparing ? "…" : enhanced ? (versions.length ? x.again : x.ai) : c.lyricsPrepare}</Button>
      {enhanced && <p className="text-xs text-muted-foreground">{x.approveHint} {x.separate}</p>}
      {enhanced && versions.length > 0 && <div className="space-y-2 rounded-md border border-border/60 p-2 text-sm"><p className="font-medium">{x.versions}</p>{versions.map((text, i) => <div key={i} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2"><p className="min-w-0 line-clamp-3 whitespace-pre-wrap text-xs text-muted-foreground">{x.version} {i + 1}: {text}</p><Button type="button" size="sm" variant={values.lyrics === text ? "default" : "outline"} onClick={() => { setValues(v => ({ ...v, lyrics: text })); setApproved(false); save({ ...brief(), lyrics: text }); }}>{x.use}</Button></div>)}</div>}
      <label className="grid gap-1 text-sm">{c.lyrics}<textarea rows={6} maxLength={3500} disabled={preparing} value={values.lyrics} onChange={e => { setValues(v => ({ ...v, lyrics: e.target.value })); setApproved(false); }} className="w-full rounded-md border border-border bg-background px-3 py-2" />{mic("lyrics")}<span className="text-xs text-muted-foreground">{c.review}</span></label>
      {needsApproval && <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 h-4 w-4 shrink-0" checked={approved} disabled={!values.lyrics.trim()} onChange={e => setApproved(e.target.checked)} /><span className="min-w-0">{x.approve}</span></label>}
    </>}
    <label className="grid gap-1 text-sm">{c.seconds}<Input type="number" min={1} max={maximumSeconds ?? undefined} step={1} value={seconds} onChange={e => setSeconds(e.target.value)} /></label>
    {price !== null && <p className="text-sm">{c.price}: {price}</p>}
    {!enhanced && !ready && <p role="status" className="text-sm text-muted-foreground">{c.pending}</p>}
    {enhanced && reasons.length > 0 && <ul role="status" className="list-disc space-y-0.5 pl-5 text-sm text-muted-foreground">{[...new Set(reasons)].map(text => <li key={text}>{text}</li>)}</ul>}
    {enhanced && onSave && saveState !== "idle" && <p role="status" className={`text-xs ${saveState === "error" ? "text-destructive" : "text-muted-foreground"}`}>{r(`status_${saveState}`)}</p>}
    <div className="flex flex-wrap gap-2">{onSave && <Button type="button" variant="outline" disabled={busy || preparing} onClick={() => save()}>{c.save}</Button>}<Button type="submit" disabled={!ready || busy || preparing || reasons.length > 0}>{busy ? "…" : repeat ? c.again : c.generate}</Button></div>
    {confirming && price !== null && <div role="alertdialog" className="space-y-2 rounded-md border border-border p-3 text-sm"><p>{c.confirmCharge.replace("{price}", String(price))}</p><div className="flex flex-wrap gap-2"><Button type="submit" disabled={busy}>{c.confirm}</Button><Button type="button" variant="outline" onClick={() => setConfirming(false)}>{c.cancel}</Button></div></div>}
  </form>;
}
