// Shared, client-safe capability catalogue. No prices or credentials here.
// Source schemas: Replicate minimax/music-2.{5,6}/llms.txt and
// runware.ai/docs/models/{minimax-music-2-6,google-lyria-3-pro}.md.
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

/** An Admin opt-in cannot widen an officially restricted language list. */
export function allowedMusicLanguages(key: string, configured: unknown): SongLanguage[] {
  const generator = musicGenerator(key);
  if (!generator || !Array.isArray(configured)) return [];
  return SONG_LANGUAGES.filter((language) =>
    configured.includes(language) &&
    (generator.officialLanguages === null ||
      (generator.officialLanguages as readonly string[]).includes(language)),
  );
}