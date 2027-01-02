import { z } from "zod";
import { SONG_LANGUAGES } from "./generators";

export const musicBriefSchema = z.object({
  kind: z.enum(["instrumental", "vocal"]),
  language: z.enum(SONG_LANGUAGES),
  prompt: z.string().trim().min(3).max(1200),
  recipient: z.string().max(100).default(""),
  occasion: z.string().max(120).default(""),
  style: z.string().max(120).default(""),
  mood: z.string().max(120).default(""),
  wishes: z.string().max(400).default(""),
  lyrics: z.string().max(3500).default(""),
  seconds: z.number().int().positive().max(3600),
  title: z.string().max(120).default(""),
  category: z.string().max(40).default("background"),
  /** Create Card: every AI lyric version and the explicit approval, kept with the open order. */
  lyricVersions: z.array(z.string().max(3500)).max(30).optional(),
  lyricsApproved: z.boolean().optional(),
});
export type MusicBrief = z.infer<typeof musicBriefSchema>;
export type MusicTariff = { price: number | null; repeatPrice: number | null; seconds: number | null; enabled: boolean };
/** Price of the next customer generation of this kind in the order: repeat price once an earlier non-failed one exists. */
export function nextMusicPrice(tariff: MusicTariff, history: { kind: string; status: string; origin: string }[], kind: "instrumental" | "vocal") {
  const repeat = history.some(h => h.origin === "customer" && h.kind === kind && h.status !== "failed");
  return { repeat, price: repeat ? tariff.repeatPrice : tariff.price, available: tariff.enabled && tariff.price !== null && tariff.repeatPrice !== null };
}
export type MusicTariffs = Record<"instrumental" | "vocal", MusicTariff>;
export type MusicHistoryItem = {
  product: string; refundState: string; retryAt: string; refundError: string | null;
  id: string; ownerId: string; orderId: string | null; origin: string;
  createdAt: string; completedAt: string | null; kind: string; language: string;
  title: string; status: string; error: string | null; duration: number | null;
  selected: boolean; includedInMp4: boolean; deadline: string | null;
  url: string | null; bucket: string | null; path: string | null;
  primary: string; backup: string; checksumVerified: boolean;
  charged: number; refunded: number; costUsd: number | null; sequence: number | null; repeat: boolean | null; priceSnapshot: number | null;
  attempts: { number: number; provider: string; model: string; status: string; taskId: string | null; createdAt: string; costUsd: number | null; error: string | null }[];
};
export type CardMusicState = {
  orderId: string; freeGrant?: boolean; closed: boolean; selection: { mode: "none" | "library" | "generated"; trackId: string | null; generationId: string | null };
  briefs: Partial<Record<"vocal" | "instrumental", MusicBrief>>;
  history: MusicHistoryItem[]; tariffs: MusicTariffs;
  generationReady: boolean; deliveryReady: boolean;
  /** Free library music may be attached now: its own switch plus processing, storage and the MP4 step. */
  libraryReady?: boolean; generationBlockers?: string[]; deliveryBlockers?: string[];
};
