// Settings of an added final-film model, entered by a Super Admin from the
// provider's documentation. Only fixed choices and numbers: no parameter name
// and no address can be typed. Replicate needs the three statements only (its
// request parts come from the provider's published description); Runware also
// needs the request parts.
import type { Lang } from "@/lib/i18n/types";
import type { CustomGeneratorRecord } from "@/lib/admin/generators/custom";
import type { FinalVideoConfig } from "@/lib/admin/generators/final-video";
import { RUNWARE_VIDEO_RESOLUTIONS, type RunwareVideoResolution } from "@/lib/admin/generators/runware-video";
import { gx } from "./generators-custom-i18n";

const inputCls =
  "w-full rounded-md border border-border/60 bg-background px-2 py-1.5 text-xs outline-none focus:border-primary/60";
const labelCls = "text-[11px] font-medium uppercase tracking-wide text-muted-foreground";

/** Form values: numbers stay text until saved, so an empty box means "not stated". */
export interface FinalVideoDraft {
  keepsAudio: boolean;
  speaker: FinalVideoConfig["speaker"];
  maxAudioSeconds: string;
  firstFrame: boolean;
  mp4: boolean;
  duration: FinalVideoConfig["duration"];
  durationMin: string;
  durationMax: string;
  size: FinalVideoConfig["size"];
  resolution: RunwareVideoResolution | "";
  width: string;
  height: string;
}

const text = (value: number | null) => (value === null ? "" : String(value));

export function finalVideoDraftOf(config: FinalVideoConfig): FinalVideoDraft {
  return {
    keepsAudio: config.keepsAudio, speaker: config.speaker, maxAudioSeconds: text(config.maxAudioSeconds),
    firstFrame: config.firstFrame, mp4: config.mp4, duration: config.duration,
    durationMin: text(config.durationMin), durationMax: text(config.durationMax),
    size: config.size, resolution: config.resolution ?? "", width: text(config.width), height: text(config.height),
  };
}

/** An empty box is "not stated"; anything that is not a whole number stays invalid. */
export function finalVideoConfigFrom(draft: FinalVideoDraft): FinalVideoConfig {
  const number = (value: string) => (value.trim() === "" ? null : /^\d{1,4}$/.test(value.trim()) ? Number(value.trim()) : Number.NaN);
  const timed = draft.duration === "seconds";
  const sized = draft.size === "dimensions";
  return {
    keepsAudio: draft.keepsAudio, speaker: draft.speaker, maxAudioSeconds: number(draft.maxAudioSeconds),
    firstFrame: draft.firstFrame, mp4: draft.mp4, duration: draft.duration,
    durationMin: timed ? number(draft.durationMin) : null, durationMax: timed ? number(draft.durationMax) : null,
    size: draft.size, resolution: draft.size === "resolution" && draft.resolution !== "" ? draft.resolution : null,
    width: sized ? number(draft.width) : null, height: sized ? number(draft.height) : null,
  };
}

export function FinalVideoSetup(props: {
  lang: Lang;
  /** Runware also states the request parts; Replicate's come from its published description. */
  runware: boolean;
  value: FinalVideoDraft;
  problem: string | null;
  onChange: (next: FinalVideoDraft) => void;
}) {
  const { lang, value, problem, runware } = props;
  const set = (patch: Partial<FinalVideoDraft>) => props.onChange({ ...value, ...patch });
  const tick = (key: "keepsAudio" | "firstFrame" | "mp4", label: string) => (
    <label className="flex min-w-0 items-start gap-2 text-xs">
      <input type="checkbox" className="mt-0.5 h-3.5 w-3.5 shrink-0" checked={value[key]}
        onChange={(e) => set({ [key]: e.target.checked })} />
      <span className="min-w-0 break-words">{gx(lang, label)}</span>
    </label>
  );
  const box = (key: "maxAudioSeconds" | "durationMin" | "durationMax" | "width" | "height", label: string, length: number) => (
    <label className="block min-w-0 space-y-1">
      <span className={labelCls}>{gx(lang, label)}</span>
      <input className={inputCls} inputMode="numeric" maxLength={length} value={value[key]}
        onChange={(e) => set({ [key]: e.target.value })} />
    </label>
  );
  return (
    <fieldset className="mt-3 space-y-3 rounded-md border border-border/60 p-3">
      <legend className={`${labelCls} px-1`}>{gx(lang, "fs_title")}</legend>
      <p className="text-[11px] text-muted-foreground">{gx(lang, "fs_intro")}</p>
      <div className="space-y-1.5">
        {runware && tick("firstFrame", "fs_first_frame")}
        {tick("keepsAudio", "fs_keeps_audio")}
        {runware && tick("mp4", "rv_mp4")}
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <label className="block min-w-0 space-y-1">
          <span className={labelCls}>{gx(lang, "fs_speaker")}</span>
          <select className={inputCls} value={value.speaker} onChange={(e) => set({ speaker: e.target.value as FinalVideoDraft["speaker"] })}>
            <option value="unset">{gx(lang, "rv_unset")}</option>
            <option value="avatar">{gx(lang, "fs_speaker_avatar")}</option>
            <option value="scene">{gx(lang, "fs_speaker_scene")}</option>
          </select>
        </label>
        {box("maxAudioSeconds", "fs_max_audio", 3)}
      </div>

      {runware && (
        <>
          <div className="grid gap-3 md:grid-cols-2">
            <label className="block min-w-0 space-y-1">
              <span className={labelCls}>{gx(lang, "fs_duration")}</span>
              <select className={inputCls} value={value.duration} onChange={(e) => set({ duration: e.target.value as FinalVideoDraft["duration"] })}>
                <option value="unset">{gx(lang, "rv_unset")}</option>
                <option value="audio">{gx(lang, "fs_duration_audio")}</option>
                <option value="seconds">{gx(lang, "fs_duration_seconds")}</option>
              </select>
            </label>
            {value.duration === "seconds" && (
              <div className="grid min-w-0 grid-cols-2 gap-3">
                {box("durationMin", "rw_duration_min", 3)}
                {box("durationMax", "rw_duration_max", 3)}
              </div>
            )}
          </div>
          <p className="text-[11px] text-muted-foreground">{gx(lang, "fs_duration_hint")}</p>

          <div className="grid gap-3 md:grid-cols-2">
            <label className="block min-w-0 space-y-1">
              <span className={labelCls}>{gx(lang, "fs_size")}</span>
              <select className={inputCls} value={value.size} onChange={(e) => set({ size: e.target.value as FinalVideoDraft["size"] })}>
                <option value="unset">{gx(lang, "rv_unset")}</option>
                <option value="picture">{gx(lang, "rv_size_picture")}</option>
                <option value="resolution">{gx(lang, "rv_size_resolution")}</option>
                <option value="dimensions">{gx(lang, "fs_size_dimensions")}</option>
              </select>
            </label>
            {value.size === "resolution" && (
              <label className="block min-w-0 space-y-1">
                <span className={labelCls}>{gx(lang, "rv_resolution")}</span>
                <select className={inputCls} value={value.resolution}
                  onChange={(e) => set({ resolution: e.target.value as FinalVideoDraft["resolution"] })}>
                  <option value="">{gx(lang, "rv_unset")}</option>
                  {RUNWARE_VIDEO_RESOLUTIONS.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
              </label>
            )}
            {value.size === "dimensions" && (
              <div className="grid min-w-0 grid-cols-2 gap-3">
                {box("width", "rv_width", 4)}
                {box("height", "rv_height", 4)}
              </div>
            )}
          </div>
        </>
      )}

      {problem && (
        <p role="status" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          {gx(lang, "rw_draft_reason")} {gx(lang, `rw_problem_${problem}`)}
        </p>
      )}
    </fieldset>
  );
}

/** The stored settings of an added final-film model, for review in the list. */
export function FinalModelFacts({ lang, record }: { lang: Lang; record: CustomGeneratorRecord }) {
  const profile = record.profile;
  const fill = (key: string, vars: Record<string, string | number>) =>
    Object.entries(vars).reduce((line, [name, value]) => line.replace(`{${name}}`, String(value)), gx(lang, key));
  const route = (speaker: "avatar" | "scene") => gx(lang, speaker === "avatar" ? "fs_speaker_avatar" : "fs_speaker_scene");
  if (profile?.kind === "replicate_final") {
    return (
      <span className="mt-1 block break-all text-[10px]">
        {fill("ff_replicate", { v: profile.version, i: profile.image, a: profile.audio, n: profile.maxAudioSeconds })} {route(profile.speaker)}.
      </span>
    );
  }
  if (profile?.kind === "runware_final") {
    return <span className="mt-1 block break-words text-[10px]">{fill("ff_runware", { n: profile.maxAudioSeconds })} {route(profile.speaker)}.</span>;
  }
  return null;
}
