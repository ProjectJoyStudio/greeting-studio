import { useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { prepareMusicLyrics } from "@/lib/music/operations.functions";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { musicCopy } from "@/lib/music/ui-copy";
import type { MusicBrief } from "@/lib/music/operations";
import { SONG_LANGUAGES, type MusicGenerationKind, type SongLanguage } from "@/lib/music/generators";

export function MusicBriefForm({ kind, ready, maximumSeconds, price, repeat = false, busy, onGenerate, initialBrief, sessionKey, onSave, onPrepareLyrics }: { kind: MusicGenerationKind; ready: boolean; maximumSeconds: number | null; price: number | null; repeat?: boolean; busy: boolean; onGenerate: (brief: MusicBrief) => Promise<void>; initialBrief?: MusicBrief; sessionKey?: string; onSave?: (brief: MusicBrief) => Promise<void>; onPrepareLyrics?: (brief: MusicBrief) => Promise<{ lyrics: string }> }) {
  const { lang } = useI18n();
  const c = musicCopy(lang);
  const [values, setValues] = useState({ prompt: initialBrief?.prompt ?? "", title: initialBrief?.title ?? "", recipient: initialBrief?.recipient ?? "", occasion: initialBrief?.occasion ?? "", style: initialBrief?.style ?? "", mood: initialBrief?.mood ?? "", wishes: initialBrief?.wishes ?? "", lyrics: initialBrief?.lyrics ?? "" });
  const [language, setLanguage] = useState<SongLanguage>(initialBrief?.language ?? (SONG_LANGUAGES.includes(lang as SongLanguage) ? lang as SongLanguage : "en"));
  const [seconds, setSeconds] = useState(initialBrief?.seconds ? String(initialBrief.seconds) : "");
  const [preparing, setPreparing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const prepare = useServerFn(prepareMusicLyrics);
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const brief = (): MusicBrief => ({ ...values, kind, language, seconds: Number(seconds) || 0, category: "background" });
  function save(value = brief()) {
    if (!onSave) return;
    saveQueue.current = saveQueue.current.catch(() => undefined).then(() => onSave(value)).catch(() => { toast.error(c.error); });
  }
  const names: Record<keyof typeof values, string> = { prompt: c.description, title: c.title, recipient: c.recipient, occasion: c.occasion, style: c.style, mood: c.mood, wishes: c.wishes, lyrics: c.lyrics };
  const requestedSeconds = Number(seconds);
  return <form className="space-y-3" onBlurCapture={() => save()} onSubmit={async e => {
    e.preventDefault();
    if (!ready || busy || !values.prompt.trim() || requestedSeconds <= 0 || !maximumSeconds || requestedSeconds > maximumSeconds) return;
    if (!confirming) { setConfirming(true); return; }
    setConfirming(false);
    await onGenerate({ ...values, kind, language, seconds: requestedSeconds, category: "background" });
  }}>
    <div className="grid gap-3 sm:grid-cols-2">
      {(["title", "recipient", "occasion", "style", "mood"] as const).map(key => <label key={key} className="grid min-w-0 gap-1 text-sm">{names[key]}<Input maxLength={120} value={values[key]} onChange={e => setValues(v => ({ ...v, [key]: e.target.value }))} /></label>)}
      <label className="grid gap-1 text-sm">{c.language}<select value={language} onChange={e => setLanguage(e.target.value as SongLanguage)} className="rounded-md border border-border bg-background px-3 py-2">{SONG_LANGUAGES.map(l => <option key={l} value={l}>{new Intl.DisplayNames([lang], { type: "language" }).of(l)}</option>)}</select></label>
    </div>
    {(["prompt", "wishes"] as const).map(key => <label key={key} className="grid gap-1 text-sm">{names[key]}<textarea rows={3} value={values[key]} maxLength={key === "prompt" ? 1200 : 400} onChange={e => setValues(v => ({ ...v, [key]: e.target.value }))} className="w-full rounded-md border border-border bg-background px-3 py-2" /></label>)}
    {kind === "vocal" && <>
      <Button type="button" variant="outline" disabled={busy || preparing || values.prompt.trim().length < 3} onClick={async () => {
        setPreparing(true);
        try {
          const input = brief();
          const result = onPrepareLyrics ? await onPrepareLyrics(input) : await prepare({ data: { brief: input, ...(sessionKey ? { sessionKey } : {}) } });
          setValues(v => ({ ...v, lyrics: result.lyrics }));
          save({ ...input, lyrics: result.lyrics });
        } catch { toast.error(c.error); }
        finally { setPreparing(false); }
      }}>{preparing ? "…" : c.lyricsPrepare}</Button>
      <label className="grid gap-1 text-sm">{c.lyrics}<textarea rows={6} maxLength={3500} disabled={preparing} value={values.lyrics} onChange={e => setValues(v => ({ ...v, lyrics: e.target.value }))} className="w-full rounded-md border border-border bg-background px-3 py-2" /><span className="text-xs text-muted-foreground">{c.review}</span></label>
    </>}
    <label className="grid gap-1 text-sm">{c.seconds}<Input type="number" min={1} max={maximumSeconds ?? undefined} step={1} value={seconds} onChange={e => setSeconds(e.target.value)} /></label>
    {price !== null && <p className="text-sm">{c.price}: {price}</p>}
    {!ready && <p role="status" className="text-sm text-muted-foreground">{c.pending}</p>}
    <div className="flex flex-wrap gap-2">{onSave && <Button type="button" variant="outline" disabled={busy || preparing} onClick={() => save()}>{c.save}</Button>}<Button type="submit" disabled={!ready || busy || preparing || !values.prompt.trim() || !maximumSeconds || requestedSeconds <= 0 || requestedSeconds > maximumSeconds || !Number.isInteger(requestedSeconds) || (kind === "vocal" && !values.lyrics.trim())}>{busy ? "…" : repeat ? c.again : c.generate}</Button></div>
    {confirming && price !== null && <div role="alertdialog" className="space-y-2 rounded-md border border-border p-3 text-sm"><p>{c.confirmCharge.replace("{price}", String(price))}</p><div className="flex flex-wrap gap-2"><Button type="submit" disabled={busy}>{c.confirm}</Button><Button type="button" variant="outline" onClick={() => setConfirming(false)}>{c.cancel}</Button></div></div>}
  </form>;
}
