// Origin records for shared and system content (order 30.1): ready-made designs, decorations,
// library music, voice samples, gift card artwork, website design files and catalog pictures.
// Recorded only when a NEW item is created, from what the creating code really knows:
//   "ai"     — a generator made it in this very call
//   "upload" — someone uploaded a file; where it comes from is not known (recorded as unknown,
//              which is still different from earlier content that has no record at all)
//   "edit"   — an ordinary edit of an existing item, whose origin is kept
//   "copy"   — an unchanged copy of an existing item, whose origin is kept (unknown without one)
// Order 32: an edit or a copy whose source is not known is recorded with that fact
// (`source_unestablished`) and stays of unknown origin: it is neither called an ordinary edit of
// human material nor AI content, and it can be told apart from a plain upload in the history.
// Existing library content gets no record and is never labelled or reprocessed. Never throws.
import { noteContentOperation, type ContentKey } from "./products.server";
import type { Media, Purpose } from "./model";

export interface LibraryOrigin {
  how: "ai" | "upload" | "edit" | "copy";
  // Unique per real creation (the new row's ID).
  operationKey: string;
  media: Media;
  actor?: string | null;
  provider?: string | null;
  generator?: string | null;
  // edit and copy: the item it was made from.
  source?: ContentKey | null;
  // What the library registers the item as, when the library itself says so (order 32.2).
  purpose?: Purpose;
}

export async function noteLibraryItem(key: ContentKey, origin: LibraryOrigin): Promise<void> {
  await noteContentOperation({
    ...key, media: origin.media, operationKey: origin.operationKey.slice(0, 300),
    kind: origin.how === "ai" ? "ai_generate" : origin.how === "edit" ? "standard_edit" : origin.how === "copy" ? "export" : "user_content",
    userId: origin.actor ?? null,
    ...(origin.provider ? { provider: origin.provider } : {}),
    ...(origin.generator ? { generator: origin.generator } : {}),
    ...(origin.source && (origin.how === "edit" || origin.how === "copy") ? { sources: [origin.source] } : {}),
    ...((!origin.source && (origin.how === "edit" || origin.how === "copy")) || origin.purpose
      ? { detail: { ...(!origin.source && (origin.how === "edit" || origin.how === "copy") ? { source_unestablished: true } : {}), ...(origin.purpose ? { purpose: origin.purpose } : {}) } }
      : {}),
  });
}
