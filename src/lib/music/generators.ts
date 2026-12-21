// Shared, client-safe capability catalogue. No prices or credentials here.
// Source schemas: Replicate minimax/music-2.{5,6}/llms.txt and
// runware.ai/docs/models/{minimax-music-2-6,google-lyria-3-pro}.md.
import type { CustomGeneratorRecord } from "@/lib/admin/generators/custom";
import type { ReplicateMusicProfile } from "@/lib/admin/generators/catalog";
import type { RunwareMusicProfile } from "@/lib/admin/generators/runware-music";

export const SONG_LANGUAGES = ["ru", "uk", "de", "en", "pl", "fr"] as const;
export type SongLanguage = (typeof SONG_LANGUAGES)[number];
export type MusicGenerationKind = "instrumental" | "vocal";

export const MUSIC_GENERATORS = [
  { key: "music_rp_minimax26", provider: "Replicate", model: "minimax/music-2.6", instrumental: true, lyrics: true, automaticLyrics: true, officialLanguages: null },
  { key: "music_rp_minimax25", provider: "Replicate", model: "minimax/music-2.5", instrumental: false, lyrics: true, automaticLyrics: false, officialLanguages: null },
  { key: "music_rw_minimax26", provider: "Runware", model: "minimax:music@2.6", instrumental: true, lyrics: true, automaticLyrics: true, officialLanguages: null },
  { key: "music_rw_lyria3pro", provider: "Runware", model: "google:lyria@3-pro", instrumental: true, lyrics: true, automaticLyrics: true, officialLanguages: ["de", "en", "fr"] },
] as const;

export type MusicGeneratorKey = (typeof MUSIC_GENERATORS)[number]["key"];

export function musicGenerator(key: string) {
  return MUSIC_GENERATORS.find((generator) => generator.key === key);
}

/** One shared music request, as every adapter receives it. */
export interface MusicRequest {
  kind: MusicGenerationKind;
  language: SongLanguage;
  prompt: string;
  lyrics: string;
  /** Longest length the order allows, in seconds; used only where a model states its own length input. */
  seconds?: number;
}

/** A model the shared music mechanism can run: built-in, or added by an administrator. */
export interface MusicModel {
  key: string;
  provider: "Replicate" | "Runware";
  model: string;
  instrumental: boolean;
  lyrics: boolean;
  automaticLyrics: boolean;
  officialLanguages: readonly string[] | null;
  /** Present for an added model: the validated mapping its requests are built from. */
  profile?: ReplicateMusicProfile | RunwareMusicProfile;
  displayName?: string;
}

/**
 * The music model behind an added record, or null when it is not runnable
 * (draft, retired, or no stored profile). Capabilities come from the profile
 * only; a model without a lyrics input is never offered for songs.
 */
export function customMusicModel(record: CustomGeneratorRecord | undefined | null): MusicModel | null {
  const profile = record?.profile;
  if (!record || record.retired || record.removed || record.capability !== "music") return null;
  if (record.provider === "Runware") {
    if (record.contract !== "runware_music" || profile?.kind !== "runware_music" || profile.v !== 1) return null;
    return {
      key: record.key, provider: "Runware", model: record.model, displayName: record.displayName,
      instrumental: profile.instrumental !== "none",
      lyrics: profile.lyrics !== "none",
      automaticLyrics: profile.autoLyrics && profile.lyrics === "settings",
      // Only the languages the provider's documentation states; none stated = unverified.
      officialLanguages: profile.languages ?? null,
      profile,
    };
  }
  if (record.provider !== "Replicate" || record.contract !== "replicate_music" || profile?.kind !== "replicate_music" || profile.v !== 1) return null;
  return {
    key: record.key, provider: "Replicate", model: record.model, displayName: record.displayName,
    instrumental: Boolean(profile.instrumental) || !profile.lyrics,
    lyrics: Boolean(profile.lyrics),
    automaticLyrics: Boolean(profile.autoLyrics && profile.lyrics),
    // Replicate publishes no language list in a model's input description.
    officialLanguages: null,
    profile,
  };
}

export function musicModels(custom: readonly CustomGeneratorRecord[] = []): MusicModel[] {
  return [
    ...MUSIC_GENERATORS,
    ...custom.map(customMusicModel).filter((model): model is MusicModel => model !== null),
  ];
}

export function findMusicModel(key: string | null | undefined, custom: readonly CustomGeneratorRecord[] = []): MusicModel | undefined {
  if (!key) return undefined;
  return musicGenerator(key) ?? customMusicModel(custom.find((record) => record.key === key)) ?? undefined;
}

/** Song languages an administrator may tick for one model: never wider than what the model supports. */
export function allowedSongLanguages(model: MusicModel | undefined, configured: unknown): SongLanguage[] {
  if (!model || !model.lyrics || !Array.isArray(configured)) return [];
  return SONG_LANGUAGES.filter((language) =>
    configured.includes(language) && (model.officialLanguages === null || model.officialLanguages.includes(language)));
}

/** Whether one model may take one request at all (capabilities only; settings are checked by the caller). */
export function musicModelAccepts(model: MusicModel, request: MusicRequest): boolean {
  if (request.kind === "instrumental") return model.instrumental;
  if (!model.lyrics) return false;
  if (model.officialLanguages && !model.officialLanguages.includes(request.language)) return false;
  return model.automaticLyrics || Boolean(request.lyrics.trim());
}
