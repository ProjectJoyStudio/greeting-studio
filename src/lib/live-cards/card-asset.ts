// The stored fields of a Live Card picture and how they become the card the
// screens show. Shared by the customer's server functions and by the queued
// picture job, so both describe a card in exactly the same way.
import type { LiveCardAsset } from "./types";

export const COLUMNS =
  "id, status, prompt, prompt_en, source, session_id, aspect_ratio, generator_key, generator_model, storage_bucket, storage_path, duration_seconds, price_credits, video_storage_bucket, video_storage_path, video_status, created_at";

export type Row = {
  id: string;
  status: string;
  prompt: string | null;
  prompt_en: string | null;
  session_id: string | null;
  aspect_ratio: string | null;
  generator_key: string | null;
  generator_model: string | null;
  source: string | null;
  storage_bucket: string;
  storage_path: string;
  duration_seconds: number | null;
  price_credits: number | null;
  video_storage_bucket: string | null;
  video_storage_path: string | null;
  video_status: string | null;
  created_at: string;
};

export async function toAsset(row: Row): Promise<LiveCardAsset> {
  const { signLiveFile } = await import("./storage.server");
  const signed = { data: { signedUrl: await signLiveFile(row.storage_bucket, row.storage_path, 60 * 60 * 12) } };
  const videoUrl = await signLiveFile(row.video_storage_bucket, row.video_storage_path, 60 * 60 * 12);
  const video = videoUrl ? { data: { signedUrl: videoUrl } } : null;
  return {
    id: row.id,
    status: row.status,
    prompt: row.prompt ?? "",
    promptEnglish: row.prompt_en ?? null,
    sessionId: row.session_id ?? null,
    aspectRatio: row.aspect_ratio ?? null,
    generatorKey: row.generator_key ?? null,
    selected: row.status === "selected" || row.status === "image_selected",
    source: row.source === "upload" ? "upload" : "generated",
    createdAt: row.created_at,
    imageUrl: signed.data?.signedUrl ?? null,
    durationSeconds: row.duration_seconds,
    priceCredits: row.price_credits,
    videoUrl: video?.data?.signedUrl ?? null,
    videoStatus: row.video_status,
  };
}
