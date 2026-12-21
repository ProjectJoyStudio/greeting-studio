// Settings of an added Runware music model, entered by a Super Admin from the
// provider's documentation page. Only fixed choices: no parameter names and no
// addresses can be typed in.
import type { Lang } from "@/lib/i18n/types";
import { SONG_LANGUAGES } from "@/lib/music/generators";
import type { RunwareMusicConfig, RunwareMusicProblem } from "@/lib/admin/generators/runware-music";
import { gx } from "./generators-custom-i18n";

const inputCls =
  "w-full rounded-md border border-border/60 bg-background px-2 py-1.5 text-xs outline-none focus:border-primary/60";
const labelCls = "text-[11px] font-medium uppercase tracking-wide text-muted-foreground";

/** Form values: numbers stay text until saved, so an empty box means "not stated". */
export interface RunwareMusicDraft extends Omit<RunwareMusicConfig, "promptMax" | "lyricsMax" | "durationMin" | "durationMax"> {
  promptMax: string;
  lyricsMax: string;
  durationMin: string;
  durationMax: string;
}

export function runwareDraftOf(config: RunwareMusicConfig): RunwareMusicDraft {
  const text = (value: number | null) => (value === null ? "" : String(value));
  return { ...config, promptMax: text(config.promptMax), lyricsMax: text(config.lyricsMax), durationMin: text(config.durationMin), durationMax: text(config.durationMax) };
}

/** An empty box is "not stated"; anything that is not a whole number stays invalid. */
export function runwareConfigOf(draft: RunwareMusicDraft): RunwareMusicConfig {
  const number = (value: string) => (value.trim() === "" ? null : /^\d{1,6}$/.test(value.trim()) ? Number(value.trim()) : Number.NaN);
  return { ...draft, promptMax: number(draft.promptMax), lyricsMax: number(draft.lyricsMax), durationMin: number(draft.durationMin), durationMax: number(draft.durationMax) };
}

export function RunwareMusicSetup(props: {
  lang: Lang;
  value: RunwareMusicDraft;
  problem: RunwareMusicProblem | null;
  onChange: (next: RunwareMusicDraft) => void;
}) {
  const { lang, value, problem } = props;
  const set = (patch: Partial<RunwareMusicDraft>) => props.onChange({ ...value, ...patch });
  const songs = value.lyrics !== "none";
  const stated = value.languages !== null;
  const tick = (key: "mp3" | "textOnly" | "autoLyrics", label: string, disabled = false) => (
    <label className="flex min-w-0 items-start gap-2 text-xs">
      <input type="checkbox" className="mt-0.5 h-3.5 w-3.5 shrink-0" checked={value[key]} disabled={disabled}
        onChange={(e) => set({ [key]: e.target.checked })} />
      <span className="min-w-0 break-words">{gx(lang, label)}</span>
    </label>
  );
  const box = (key: "promptMax" | "lyricsMax" | "durationMin" | "durationMax", label: string, disabled = false) => (
    <label className="block min-w-0 space-y-1">
      <span className={labelCls}>{gx(lang, label)}</span>
      <input className={inputCls} inputMode="numeric" maxLength={6} value={value[key]} disabled={disabled}
        onChange={(e) => set({ [key]: e.target.value })} />
    </label>
  );
  return (
    <fieldset className="mt-3 space-y-3 rounded-md border border-border/60 p-3">
      <legend className={`${labelCls} px-1`}>{gx(lang, "rw_title")}</legend>
      <p className="text-[11px] text-muted-foreground">{gx(lang, "rw_intro")}</p>
      <div className="space-y-1.5">
        {tick("mp3", "rw_mp3")}
        {tick("textOnly", "rw_text_only")}
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <label className="block min-w-0 space-y-1">
          <span className={labelCls}>{gx(lang, "rw_instrumental")}</span>
          <select className={inputCls} value={value.instrumental}
            onChange={(e) => set({ instrumental: e.target.value as RunwareMusicDraft["instrumental"] })}>
            <option value="none">{gx(lang, "rw_none")}</option>
            <option value="switch">{gx(lang, "rw_instr_switch")}</option>
            <option value="prompt">{gx(lang, "rw_instr_prompt")}</option>
          </select>
        </label>
        <label className="block min-w-0 space-y-1">
          <span className={labelCls}>{gx(lang, "rw_lyrics")}</span>
          <select className={inputCls} value={value.lyrics}
            onChange={(e) => {
              const lyrics = e.target.value as RunwareMusicDraft["lyrics"];
              set({ lyrics, ...(lyrics === "settings" ? {} : { autoLyrics: false }) });
            }}>
            <option value="none">{gx(lang, "rw_none")}</option>
            <option value="settings">{gx(lang, "rw_lyrics_settings")}</option>
            <option value="prompt">{gx(lang, "rw_lyrics_prompt")}</option>
          </select>
        </label>
      </div>
      {tick("autoLyrics", "rw_auto", value.lyrics !== "settings")}
      <div className="grid gap-3 md:grid-cols-2">
        {box("promptMax", "rw_prompt_max")}
        {box("lyricsMax", "rw_lyrics_max", !songs)}
        {box("durationMin", "rw_duration_min")}
        {box("durationMax", "rw_duration_max")}
      </div>
      <p className="text-[11px] text-muted-foreground">{gx(lang, "rw_empty_hint")}</p>
      {songs && (
        <div className="space-y-1.5">
          <span className={labelCls}>{gx(lang, "rw_languages")}</span>
          <label className="flex min-w-0 items-start gap-2 text-xs">
            <input type="checkbox" className="mt-0.5 h-3.5 w-3.5 shrink-0" checked={!stated}
              onChange={(e) => set({ languages: e.target.checked ? null : [] })} />
            <span className="min-w-0 break-words">{gx(lang, "rw_lang_unstated")}</span>
          </label>
          {stated && (
            <div className="flex flex-wrap gap-3">
              {SONG_LANGUAGES.map((language) => (
                <label key={language} className="inline-flex items-center gap-1.5 text-xs">
                  <input type="checkbox" checked={value.languages?.includes(language) === true}
                    onChange={(e) => set({ languages: e.target.checked
                      ? [...(value.languages ?? []), language]
                      : (value.languages ?? []).filter((item) => item !== language) })} />
                  {new Intl.DisplayNames([lang], { type: "language" }).of(language) ?? language}
                </label>
              ))}
            </div>
          )}
        </div>
      )}
      {problem && (
        <p role="status" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          {gx(lang, "rw_draft_reason")} {gx(lang, `rw_problem_${problem}`)}
        </p>
      )}
    </fieldset>
  );
}
