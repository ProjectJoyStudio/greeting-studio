// What an added music model can do, read only from its stored, validated
// profile. A model without a profile is shown as a draft.
import type { Lang } from "@/lib/i18n/types";
import type { CustomGeneratorRecord } from "@/lib/admin/generators/custom";
import { musicProfileCapabilities } from "@/lib/admin/generators/catalog";
import { gx } from "./generators-custom-i18n";

export function MusicModelFacts({ lang, record }: { lang: Lang; record: CustomGeneratorRecord }) {
  if (record.provider === "Runware") return <RunwareFacts lang={lang} record={record} />;
  const profile = record.profile?.kind === "replicate_music" ? record.profile : null;
  if (!profile || record.contract !== "replicate_music") {
    return <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">{gx(lang, "mf_draft")}</p>;
  }
  const can = musicProfileCapabilities(profile);
  const fill = (key: string, vars: Record<string, string | number>) =>
    Object.entries(vars).reduce((text, [name, value]) => text.replace(`{${name}}`, String(value)), gx(lang, key));
  const scale = profile.duration?.unit === "ms" ? 1000 : 1;
  const seconds = (value: number) => Math.round((value / scale) * 10) / 10;
  const rule = profile.duration?.rule;
  const lines = [
    gx(lang, can.instrumental === "switch" ? "mf_instr_switch" : can.instrumental === "prompt" ? "mf_instr_prompt" : "mf_instr_no"),
    gx(lang, !can.vocal ? "mf_vocal_no" : can.lyricsRequired ? "mf_vocal_required" : "mf_vocal_yes"),
    ...(can.automaticLyrics ? [gx(lang, "mf_auto_lyrics")] : []),
    !rule ? gx(lang, "mf_length_none")
      : "values" in rule ? fill("mf_length_values", { v: rule.values.map(seconds).join(", ") })
      : fill("mf_length_range", { a: seconds(rule.min), b: seconds(rule.max) }),
    gx(lang, "mf_format"),
  ];
  return (
    <div className="space-y-1 text-xs text-muted-foreground">
      <ul className="list-disc space-y-0.5 pl-4">
        {lines.map((line) => <li key={line} className="break-words">{line}</li>)}
      </ul>
      <p className="break-all font-mono text-[10px]">{fill("mf_version", { v: profile.version })}</p>
    </div>
  );
}

/** Runware: the settings a Super Admin entered from the provider's documentation. */
function RunwareFacts({ lang, record }: { lang: Lang; record: CustomGeneratorRecord }) {
  const profile = record.profile?.kind === "runware_music" ? record.profile : null;
  if (!profile || record.contract !== "runware_music") {
    return <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">{gx(lang, "mf_draft_runware")}</p>;
  }
  const fill = (key: string, vars: Record<string, string | number>) =>
    Object.entries(vars).reduce((text, [name, value]) => text.replace(`{${name}}`, String(value)), gx(lang, key));
  const names = new Intl.DisplayNames([lang], { type: "language" });
  const lines = [
    gx(lang, profile.instrumental === "switch" ? "mf_instr_switch" : profile.instrumental === "prompt" ? "mf_instr_prompt" : "mf_instr_no"),
    gx(lang, profile.lyrics === "none" ? "mf_vocal_no" : profile.lyrics === "prompt" ? "mf_vocal_in_prompt" : "mf_vocal_yes"),
    ...(profile.lyrics !== "none" ? [gx(lang, profile.autoLyrics ? "mf_auto_lyrics" : "mf_lyrics_needed")] : []),
    profile.duration ? fill("mf_length_range", { a: profile.duration.min, b: profile.duration.max }) : gx(lang, "mf_length_none"),
    ...(profile.languages ? [fill("mf_langs_stated", { v: profile.languages.map((code) => names.of(code) ?? code).join(", ") })] : []),
    gx(lang, "mf_format"),
  ];
  return (
    <div className="space-y-1 text-xs text-muted-foreground">
      <ul className="list-disc space-y-0.5 pl-4">
        {lines.map((line) => <li key={line} className="break-words">{line}</li>)}
      </ul>
      <p className="text-[10px]">{gx(lang, "mf_entered")}</p>
    </div>
  );
}
