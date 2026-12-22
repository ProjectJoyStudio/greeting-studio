// Settings of an added Runware speech model, entered by a Super Admin from the
// provider's documentation page. Only fixed choices, numbers and two-letter
// language codes: no parameter names and no addresses can be typed in.
import type { Lang } from "@/lib/i18n/types";
import type { CustomGeneratorRecord } from "@/lib/admin/generators/custom";
import type { RunwareSpeechConfig, RunwareSpeechProblem } from "@/lib/admin/generators/runware-speech";
import { gx } from "./generators-custom-i18n";

const inputCls =
  "w-full rounded-md border border-border/60 bg-background px-2 py-1.5 text-xs outline-none focus:border-primary/60";
const labelCls = "text-[11px] font-medium uppercase tracking-wide text-muted-foreground";

/** Form values: numbers and the language list stay text until saved. */
export interface RunwareSpeechDraft extends Omit<RunwareSpeechConfig, "languages" | "speedMin" | "speedMax" | "textMax"> {
  /** True = the documentation states a list of languages. */
  languagesStated: boolean;
  languagesText: string;
  speedMin: string;
  speedMax: string;
  textMax: string;
}

export function runwareSpeechDraftOf(config: RunwareSpeechConfig): RunwareSpeechDraft {
  const text = (value: number | null) => (value === null ? "" : String(value));
  const { languages, ...rest } = config;
  return {
    ...rest, languagesStated: languages !== null, languagesText: (languages ?? []).join(", "),
    speedMin: text(config.speedMin), speedMax: text(config.speedMax), textMax: text(config.textMax),
  };
}

/** An empty box is "not stated"; anything that is not a number stays invalid. */
export function runwareSpeechConfigFrom(draft: RunwareSpeechDraft): RunwareSpeechConfig {
  const whole = (value: string) => (value.trim() === "" ? null : /^\d{1,6}$/.test(value.trim()) ? Number(value.trim()) : Number.NaN);
  const pace = (value: string) => {
    const clean = value.trim().replace(",", ".");
    return clean === "" ? null : /^\d(\.\d{1,2})?$/.test(clean) ? Number(clean) : Number.NaN;
  };
  const { languagesStated, languagesText, ...rest } = draft;
  return {
    ...rest,
    // Written as typed (lower-cased); a code that is not two letters keeps the model a draft.
    languages: languagesStated ? languagesText.split(/[\s,;]+/).map((code) => code.trim().toLowerCase()).filter(Boolean) : null,
    speedMin: pace(draft.speedMin), speedMax: pace(draft.speedMax), textMax: whole(draft.textMax),
  };
}

export function RunwareSpeechSetup(props: {
  lang: Lang;
  value: RunwareSpeechDraft;
  problem: RunwareSpeechProblem | null;
  onChange: (next: RunwareSpeechDraft) => void;
}) {
  const { lang, value, problem } = props;
  const set = (patch: Partial<RunwareSpeechDraft>) => props.onChange({ ...value, ...patch });
  const reference = value.voice === "reference";
  const box = (key: "speedMin" | "speedMax" | "textMax", label: string, mode: "numeric" | "decimal") => (
    <label className="block min-w-0 space-y-1">
      <span className={labelCls}>{gx(lang, label)}</span>
      <input className={inputCls} inputMode={mode} maxLength={6} value={value[key]} onChange={(e) => set({ [key]: e.target.value })} />
    </label>
  );
  return (
    <fieldset className="mt-3 space-y-3 rounded-md border border-border/60 p-3">
      <legend className={`${labelCls} px-1`}>{gx(lang, "sp_title")}</legend>
      <p className="text-[11px] text-muted-foreground">{gx(lang, "sp_intro")}</p>
      <label className="flex min-w-0 items-start gap-2 text-xs">
        <input type="checkbox" className="mt-0.5 h-3.5 w-3.5 shrink-0" checked={value.mp3} onChange={(e) => set({ mp3: e.target.checked })} />
        <span className="min-w-0 break-words">{gx(lang, "sp_mp3")}</span>
      </label>
      <label className="block min-w-0 space-y-1">
        <span className={labelCls}>{gx(lang, "sp_voice")}</span>
        <select className={inputCls} value={value.voice}
          onChange={(e) => {
            const voice = e.target.value as RunwareSpeechDraft["voice"];
            set({ voice, ...(voice === "reference" ? {} : { transcript: "unset" as const, personal: false }) });
          }}>
          <option value="unset">{gx(lang, "sp_choose")}</option>
          <option value="reference">{gx(lang, "sp_voice_reference")}</option>
          <option value="library">{gx(lang, "sp_voice_library")}</option>
          <option value="own">{gx(lang, "sp_voice_own")}</option>
        </select>
      </label>
      {reference && (
        <>
          <label className="block min-w-0 space-y-1">
            <span className={labelCls}>{gx(lang, "sp_transcript")}</span>
            <select className={inputCls} value={value.transcript}
              onChange={(e) => set({ transcript: e.target.value as RunwareSpeechDraft["transcript"] })}>
              <option value="unset">{gx(lang, "sp_choose")}</option>
              <option value="with_text">{gx(lang, "sp_transcript_with_text")}</option>
              <option value="audio_only">{gx(lang, "sp_transcript_audio_only")}</option>
            </select>
          </label>
          <label className="flex min-w-0 items-start gap-2 text-xs">
            <input type="checkbox" className="mt-0.5 h-3.5 w-3.5 shrink-0" checked={value.personal} onChange={(e) => set({ personal: e.target.checked })} />
            <span className="min-w-0 break-words">{gx(lang, "sp_personal")}</span>
          </label>
        </>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        <label className="block min-w-0 space-y-1">
          <span className={labelCls}>{gx(lang, "sp_language")}</span>
          <select className={inputCls} value={value.language}
            onChange={(e) => {
              const language = e.target.value as RunwareSpeechDraft["language"];
              set({ language, ...(language === "code" ? { languagesStated: true } : {}) });
            }}>
            <option value="unset">{gx(lang, "sp_choose")}</option>
            <option value="none">{gx(lang, "sp_language_none")}</option>
            <option value="code">{gx(lang, "sp_language_code")}</option>
          </select>
        </label>
        <label className="block min-w-0 space-y-1">
          <span className={labelCls}>{gx(lang, "sp_speed")}</span>
          <select className={inputCls} value={value.speed}
            onChange={(e) => {
              const speed = e.target.value as RunwareSpeechDraft["speed"];
              set({ speed, ...(speed === "speech" ? {} : { speedMin: "", speedMax: "" }) });
            }}>
            <option value="unset">{gx(lang, "sp_choose")}</option>
            <option value="none">{gx(lang, "sp_speed_none")}</option>
            <option value="speech">{gx(lang, "sp_speed_speech")}</option>
          </select>
        </label>
      </div>
      {value.speed === "speech" && (
        <div className="grid gap-3 md:grid-cols-2">
          {box("speedMin", "sp_speed_min", "decimal")}
          {box("speedMax", "sp_speed_max", "decimal")}
        </div>
      )}
      <div className="space-y-1.5">
        <label className="flex min-w-0 items-start gap-2 text-xs">
          <input type="checkbox" className="mt-0.5 h-3.5 w-3.5 shrink-0" checked={!value.languagesStated} disabled={value.language === "code"}
            onChange={(e) => set({ languagesStated: !e.target.checked })} />
          <span className="min-w-0 break-words">{gx(lang, "sp_lang_unstated")}</span>
        </label>
        {value.languagesStated && (
          <label className="block min-w-0 space-y-1">
            <span className={labelCls}>{gx(lang, "sp_languages")}</span>
            <input className={`${inputCls} font-mono`} value={value.languagesText} maxLength={800} spellCheck={false} autoComplete="off"
              onChange={(e) => set({ languagesText: e.target.value })} />
            <span className="block text-[11px] text-muted-foreground">{gx(lang, "sp_languages_hint")}</span>
          </label>
        )}
      </div>
      <div className="max-w-xs">{box("textMax", "sp_text_max", "numeric")}</div>
      {problem && (
        <p role="status" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          {gx(lang, "rw_draft_reason")} {gx(lang, `rw_problem_${problem}`)}
        </p>
      )}
    </fieldset>
  );
}

/** The stored settings of an added speech model, for review in the list. */
export function SpeechModelFacts({ lang, record }: { lang: Lang; record: CustomGeneratorRecord }) {
  const profile = record.profile;
  if (profile?.kind !== "runware_speech") return null;
  const fill = (key: string, vars: Record<string, string | number>) =>
    Object.entries(vars).reduce((line, [name, value]) => line.replace(`{${name}}`, String(value)), gx(lang, key));
  const lines = [
    gx(lang, profile.voice === "reference" ? "sf_reference" : "sf_library"),
    ...(profile.voice === "reference" ? [gx(lang, profile.personal ? "sf_personal_yes" : "sf_personal_no")] : []),
    profile.languages ? fill("sf_languages", { v: profile.languages.join(", ") }) : gx(lang, "sf_languages_any"),
    profile.speed ? fill("sf_speed", { a: profile.speed.min, b: profile.speed.max }) : gx(lang, "sf_speed_none"),
    fill("sf_text", { n: profile.textMax }),
  ];
  return <span className="mt-1 block break-words text-[10px]">{lines.join(" ")}</span>;
}
