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
});
export type MusicBrief = z.infer<typeof musicBriefSchema>;
export type MusicTariff = { price: number | null; attempts: number | null; seconds: number | null; enabled: boolean };
export type MusicTariffs = Record<"instrumental" | "vocal", MusicTariff>;
export type MusicHistoryItem = {
  product: string; refundState: string; retryAt: string; refundError: string | null;
  id: string; ownerId: string; orderId: string | null; origin: string;
  createdAt: string; completedAt: string | null; kind: string; language: string;
  title: string; status: string; error: string | null; duration: number | null;
  selected: boolean; includedInMp4: boolean; deadline: string | null;
  url: string | null; bucket: string | null; path: string | null;
  primary: string; backup: string; checksumVerified: boolean;
  charged: number; refunded: number; costUsd: number | null;
  attempts: { number: number; provider: string; model: string; status: string; taskId: string | null; createdAt: string; costUsd: number | null; error: string | null }[];
};
export type CardMusicState = {
  orderId: string; closed: boolean; selection: { mode: "none" | "library" | "generated"; trackId: string | null; generationId: string | null };
  briefs: Partial<Record<"vocal" | "instrumental", MusicBrief>>;
  history: MusicHistoryItem[]; tariffs: MusicTariffs;
  generationReady: boolean; deliveryReady: boolean;
};
