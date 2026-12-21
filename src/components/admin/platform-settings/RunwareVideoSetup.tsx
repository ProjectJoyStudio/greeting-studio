// Settings of an added Runware animation model, entered by a Super Admin from
// the provider's documentation page. Only fixed choices and numbers; the one
// name that can be typed is the provider's own section, a plain identifier.
import type { Lang } from "@/lib/i18n/types";
import { LIVE_CARD_RATIOS, type LiveCardRatio } from "@/lib/live-cards/types";
import {
  RUNWARE_VIDEO_RESOLUTIONS,
  type Dimensions,
  type RunwareVideoConfig,
  type RunwareVideoProblem,
  type RunwareVideoResolution,
  type RunwareVideoSize,
  type RunwareVideoSound,
} from "@/lib/admin/generators/runware-video";
import { gx } from "./generators-custom-i18n";

const inputCls =
  "w-full rounded-md border border-border/60 bg-background px-2 py-1.5 text-xs outline-none focus:border-primary/60";
const labelCls = "text-[11px] font-medium uppercase tracking-wide text-muted-foreground";

/** Form values: numbers stay text until saved, so an empty box means "not stated". */
export interface RunwareVideoDraft {
  firstFrame: boolean;
  mp4: boolean;
  durationMode: "values" | "range";
  durationList: string;
  durationMin: string;
  durationMax: string;
  size: RunwareVideoSize;
  resolution: RunwareVideoResolution | "";
  dimensions: Record<LiveCardRatio, { width: string; height: string }>;
  sound: RunwareVideoSound;
  section: string;
}

const text = (value: number | null | undefined) => (value === null || value === undefined ? "" : String(value));

export function runwareVideoDraftOf(config: RunwareVideoConfig): RunwareVideoDraft {
  const dimensions = {} as RunwareVideoDraft["dimensions"];
  for (const ratio of LIVE_CARD_RATIOS) {
    dimensions[ratio] = { width: text(config.dimensions[ratio]?.width), height: text(config.dimensions[ratio]?.height) };
  }
  return {
    firstFrame: config.firstFrame, mp4: config.mp4,
    durationMode: config.durations ? "values" : "range",
    durationList: config.durations ? config.durations.join(", ") : "",
    durationMin: text(config.durationMin), durationMax: text(config.durationMax),
    size: config.size, resolution: config.resolution ?? "", dimensions,
    sound: config.sound, section: config.section,
  };
}

/** An empty box is "not stated"; anything that is not a whole number stays invalid. */
export function runwareVideoConfigFrom(draft: RunwareVideoDraft): RunwareVideoConfig {
  const number = (value: string) => (value.trim() === "" ? null : /^\d{1,4}$/.test(value.trim()) ? Number(value.trim()) : Number.NaN);
  const dimensions: Partial<Record<LiveCardRatio, Dimensions>> = {};
  for (const ratio of LIVE_CARD_RATIOS) {
    const width = number(draft.dimensions[ratio].width);
    const height = number(draft.dimensions[ratio].height);
    if (width !== null && height !== null) dimensions[ratio] = { width, height };
  }
  const list = draft.durationList.split(/[\s,;]+/).filter(Boolean).map((item) => (/^\d{1,3}$/.test(item) ? Number(item) : Number.NaN));
  const listed = draft.durationMode === "values";
  return {
    firstFrame: draft.firstFrame, mp4: draft.mp4,
    durations: listed ? list : null,
    durationMin: listed ? null : number(draft.durationMin),
    durationMax: listed ? null : number(draft.durationMax),
    size: draft.size, resolution: draft.resolution === "" ? null : draft.resolution,
    dimensions: draft.size === "dimensions" ? dimensions : {},
    sound: draft.sound,
    section: draft.sound === "provider_audio" || draft.sound === "provider_sound" ? draft.section.trim() : "",
  };
}

export function RunwareVideoSetup(props: {
  lang: Lang;
  value: RunwareVideoDraft;
  problem: RunwareVideoProblem | null;
  onChange: (next: RunwareVideoDraft) => void;
}) {
  const { lang, value, problem } = props;
  const set = (patch: Partial<RunwareVideoDraft>) => props.onChange({ ...value, ...patch });
  const tick = (key: "firstFrame" | "mp4", label: string) => (
    <label className="flex min-w-0 items-start gap-2 text-xs">
      <input type="checkbox" className="mt-0.5 h-3.5 w-3.5 shrink-0" checked={value[key]}
        onChange={(e) => set({ [key]: e.target.checked })} />
      <span className="min-w-0 break-words">{gx(lang, label)}</span>
    </label>
  );
  const box = (key: "durationMin" | "durationMax", label: string) => (
    <label className="block min-w-0 space-y-1">
      <span className={labelCls}>{gx(lang, label)}</span>
      <input className={inputCls} inputMode="numeric" maxLength={3} value={value[key]}
        onChange={(e) => set({ [key]: e.target.value })} />
    </label>
  );
  const side = (ratio: LiveCardRatio, key: "width" | "height") => (
    <input className={inputCls} inputMode="numeric" maxLength={4} value={value.dimensions[ratio][key]}
      aria-label={`${ratio} · ${gx(lang, key === "width" ? "rv_width" : "rv_height")}`}
      placeholder={gx(lang, key === "width" ? "rv_width" : "rv_height")}
      onChange={(e) => set({ dimensions: { ...value.dimensions, [ratio]: { ...value.dimensions[ratio], [key]: e.target.value } } })} />
  );
  const sectioned = value.sound === "provider_audio" || value.sound === "provider_sound";
  return (
    <fieldset className="mt-3 space-y-3 rounded-md border border-border/60 p-3">
      <legend className={`${labelCls} px-1`}>{gx(lang, "rv_title")}</legend>
      <p className="text-[11px] text-muted-foreground">{gx(lang, "rv_intro")}</p>
      <div className="space-y-1.5">
        {tick("firstFrame", "rv_first_frame")}
        {tick("mp4", "rv_mp4")}
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <label className="block min-w-0 space-y-1">
          <span className={labelCls}>{gx(lang, "rv_durations")}</span>
          <select className={inputCls} value={value.durationMode}
            onChange={(e) => set({ durationMode: e.target.value as RunwareVideoDraft["durationMode"] })}>
            <option value="range">{gx(lang, "rv_dur_range")}</option>
            <option value="values">{gx(lang, "rv_dur_values")}</option>
          </select>
        </label>
        {value.durationMode === "values" ? (
          <label className="block min-w-0 space-y-1">
            <span className={labelCls}>{gx(lang, "rv_dur_list")}</span>
            <input className={inputCls} inputMode="numeric" maxLength={200} value={value.durationList}
              onChange={(e) => set({ durationList: e.target.value })} />
          </label>
        ) : (
          <div className="grid min-w-0 grid-cols-2 gap-3">
            {box("durationMin", "rw_duration_min")}
            {box("durationMax", "rw_duration_max")}
          </div>
        )}
      </div>
      <p className="text-[11px] text-muted-foreground">{gx(lang, "rv_dur_hint")}</p>

      <div className="grid gap-3 md:grid-cols-2">
        <label className="block min-w-0 space-y-1">
          <span className={labelCls}>{gx(lang, "rv_size")}</span>
          <select className={inputCls} value={value.size} onChange={(e) => set({ size: e.target.value as RunwareVideoSize })}>
            <option value="unset">{gx(lang, "rv_unset")}</option>
            <option value="picture">{gx(lang, "rv_size_picture")}</option>
            <option value="resolution">{gx(lang, "rv_size_resolution")}</option>
            <option value="dimensions">{gx(lang, "rv_size_dimensions")}</option>
          </select>
        </label>
        {value.size === "resolution" && (
          <label className="block min-w-0 space-y-1">
            <span className={labelCls}>{gx(lang, "rv_resolution")}</span>
            <select className={inputCls} value={value.resolution}
              onChange={(e) => set({ resolution: e.target.value as RunwareVideoDraft["resolution"] })}>
              <option value="">{gx(lang, "rv_unset")}</option>
              {RUNWARE_VIDEO_RESOLUTIONS.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
        )}
      </div>
      {value.size === "dimensions" && (
        <div className="space-y-1.5">
          <p className="text-[11px] text-muted-foreground">{gx(lang, "rv_dimensions_hint")}</p>
          {LIVE_CARD_RATIOS.map((ratio) => (
            <div key={ratio} className="grid grid-cols-[3rem_minmax(0,1fr)_minmax(0,1fr)] items-center gap-2 text-xs">
              <span className="font-mono">{ratio}</span>
              {side(ratio, "width")}
              {side(ratio, "height")}
            </div>
          ))}
        </div>
      )}

      <div className="grid gap-3 md:grid-cols-2">
        <label className="block min-w-0 space-y-1">
          <span className={labelCls}>{gx(lang, "rv_sound")}</span>
          <select className={inputCls} value={value.sound} onChange={(e) => set({ sound: e.target.value as RunwareVideoSound })}>
            <option value="unset">{gx(lang, "rv_unset")}</option>
            <option value="silent">{gx(lang, "rv_sound_silent")}</option>
            <option value="settings">{gx(lang, "rv_sound_settings")}</option>
            <option value="provider_audio">{gx(lang, "rv_sound_provider_audio")}</option>
            <option value="provider_sound">{gx(lang, "rv_sound_provider_sound")}</option>
          </select>
        </label>
        {sectioned && (
          <label className="block min-w-0 space-y-1">
            <span className={labelCls}>{gx(lang, "rv_section")}</span>
            <input className={`${inputCls} font-mono`} maxLength={30} spellCheck={false} autoComplete="off" value={value.section}
              onChange={(e) => set({ section: e.target.value })} />
            <span className="block text-[11px] text-muted-foreground">{gx(lang, "rv_section_hint")}</span>
          </label>
        )}
      </div>

      {problem && (
        <p role="status" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          {gx(lang, "rw_draft_reason")} {gx(lang, `rw_problem_${problem}`)}
        </p>
      )}
    </fieldset>
  );
}
