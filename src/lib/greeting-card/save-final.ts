import { composeFinalCard } from "./compose";
import type { CardTextDesign } from "./types";

export const USER_CARD_BUCKET = "user-greeting-cards";

type StoreFinal = (args: { data: { cardId: string; pngBase64: string } }) => Promise<
  { ok: true; bucket: string; path: string } | { ok: false; errorCode: string }
>;

async function blobToBase64(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < buf.length; i += 0x8000) binary += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(binary);
}

/**
 * Renders the final postcard (artwork + greeting) in the browser and hands it
 * to the server, which stores it at the provider the card is pinned to and
 * records that provider with the path. Storage keys never reach the browser.
 */
export async function uploadFinalCardImage(
  store: StoreFinal,
  cardId: string,
  imageUrl: string,
  text: string,
  design: CardTextDesign,
): Promise<string> {
  const blob = await composeFinalCard(imageUrl, text, design);
  const res = await store({ data: { cardId, pngBase64: await blobToBase64(blob) } });
  if (!res.ok) throw new Error(res.errorCode);
  return res.path;
}

/**
 * Keeps the downloaded card (artwork + greeting) in storage for the 7-day
 * keep period. Best effort: a storage problem never blocks the download.
 */
export async function keepFinalOnDownload(
  store: StoreFinal,
  cardId: string,
  imageUrl: string | null | undefined,
  text: string,
  design: CardTextDesign,
): Promise<void> {
  if (!imageUrl) return;
  try {
    await uploadFinalCardImage(store, cardId, imageUrl, text, design);
  } catch {
    /* the download already happened; the artwork stays stored */
  }
}
