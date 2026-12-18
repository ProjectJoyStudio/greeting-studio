// The finished picture of a saved card for a download or a share from the personal account.
// While AI content marking is switched off the browser draws it, exactly as before. When marking
// is on, the browser's drawing is first saved on the server (as every finished card is), and the
// file that leaves is the one the server releases: the marked copy when a marking is required,
// nothing while a required marking is missing under enforcement. The decision is the server's.
import { holdCode } from "@/lib/content-marking/hold";
import type { CardExport } from "@/lib/content-marking/release.functions";
import { composeFinalCard } from "./compose";
import { uploadFinalCardImage } from "./save-final";
import type { CardTextDesign } from "./types";

type Rule = (args: { data: { cardId: string; stored: boolean } }) => Promise<CardExport>;
type StoreFinal = Parameters<typeof uploadFinalCardImage>[0];

export async function finalCardBlob(
  deps: { rule: Rule; store: StoreFinal },
  card: { id: string; imageUrl: string; text: string; design: CardTextDesign },
): Promise<Blob> {
  const first = await deps.rule({ data: { cardId: card.id, stored: false } });
  if (first.mode === "browser") return composeFinalCard(card.imageUrl, card.text, card.design);
  await uploadFinalCardImage(deps.store, card.id, card.imageUrl, card.text, card.design);
  const second = await deps.rule({ data: { cardId: card.id, stored: true } });
  // A marking hold travels as its own code, so the page can say which of the three situations it is.
  if (second.mode !== "server") throw new Error(second.mode === "held" && second.hold ? holdCode(second.hold) : "card_release_held");
  const response = await fetch(second.url);
  if (!response.ok) throw new Error("card_release_unavailable");
  return response.blob();
}

export function saveBlobAs(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
