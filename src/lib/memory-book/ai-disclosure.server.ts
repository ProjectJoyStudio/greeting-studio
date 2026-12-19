// The visible AI disclosure of a Memory Book, per composed page (orders 30.2 and 32.1).
// A page is one composition. What it is dressed with (the cover or leaf design, the page
// background, frames, ornaments and other decorations) never puts an icon on the page by itself,
// also when a generator made it. The page shows ONE icon when something it shows as content (a
// photo or a film placed in it) needs the visible disclosure by the central marking rules, from
// recorded origin only: never from how a picture looks and never from whether people are in it.
// Every part keeps its machine-readable markings and its origin record, and a file handed out by
// itself is decided by itself. The same answer is used by the page editor, the online book and
// the offline package. Nothing here changes the book.
import { pageNeedsDisclosure, type PagePart } from "@/lib/content-marking/model";
import { readPlacedDecorations, type MemoryBookAiDisclosure } from "./pages";

type Row = Record<string, unknown>;
const text = (value: unknown): string | null => (typeof value === "string" && value ? value : null);

/**
 * The pages of this book that show the disclosure: 0 = front cover, -1 = back cover, 1…n = the
 * inner pages. null while AI content marking is switched off (one settings read, nothing else).
 * Throws when the records cannot be read while marking is on.
 */
export async function bookAiDisclosure(bookId: string, userId: string): Promise<MemoryBookAiDisclosure | null> {
  const marking = await import("@/lib/content-marking/products.server");
  const state = await marking.disclosingContent([]);
  if (!state.active) return null;
  // The icon appearance saved in the administration, read with this very answer.
  const look = state.look;
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");

  const { data: bookRow, error: bookError } = await db.from("memory_book_projects")
    .select("internal_pages, selected_cover_id, selected_leaf_id, back_cover_design_id, back_cover_overridden")
    .eq("id", bookId).eq("user_id", userId).maybeSingle();
  if (bookError) throw new Error("book_disclosure_unavailable");
  if (!bookRow) return { pages: [], look };
  const book = bookRow as unknown as Row;

  const { data: pageRows, error: pageError } = await db.from("memory_book_pages")
    .select("page_index, background_path, slots, video_material_id, decorations").eq("book_id", bookId).eq("user_id", userId);
  if (pageError) throw new Error("book_disclosure_unavailable");
  const pages = (pageRows ?? []) as unknown as Row[];

  // The files each page is made of, by the reference the book stores for them.
  const designIds = [book["selected_cover_id"], book["selected_leaf_id"], book["back_cover_design_id"]].map(text).filter((v): v is string => v !== null);
  const decorationIds = new Set<string>();
  const materialIds = new Set<string>();
  for (const page of pages) {
    for (const d of readPlacedDecorations(page["decorations"])) decorationIds.add(d.decorationId);
    for (const slot of Array.isArray(page["slots"]) ? (page["slots"] as Row[]) : []) {
      const id = text(slot?.["materialId"]);
      if (id) materialIds.add(id);
    }
    const video = text(page["video_material_id"]);
    if (video) materialIds.add(video);
  }
  const pathsOf = async (table: "memory_book_designs" | "memory_book_decorations" | "memory_book_materials", ids: string[]): Promise<Map<string, string>> => {
    const out = new Map<string, string>();
    for (let i = 0; i < ids.length; i += 100) {
      const { data, error } = await db.from(table).select("id, path").in("id", ids.slice(i, i + 100));
      if (error) throw new Error("book_disclosure_unavailable");
      for (const row of (data ?? []) as unknown as Row[]) {
        const path = text(row["path"]);
        if (path) out.set(String(row["id"]), path);
      }
    }
    return out;
  };
  const [designs, decorations, materials] = await Promise.all([
    pathsOf("memory_book_designs", designIds), pathsOf("memory_book_decorations", [...decorationIds]), pathsOf("memory_book_materials", [...materialIds]),
  ]);

  // What the pages are dressed with: designs, page backgrounds and decorations.
  const decorative = new Set<string>([...designs.values(), ...decorations.values()]);
  for (const page of pages) {
    const background = text(page["background_path"]);
    if (background) decorative.add(background);
  }
  // A design, page background or decoration a generator made whose origin record was lost is
  // recorded again from the product's own generation records, so its machine-readable markings
  // and origin stay established. It does not decide the page's icon. Family photos are never
  // looked up.
  await marking.confirmGeneratedOrigins(
    [...decorative].map((p) => marking.contentKeys.bookFile(p)).filter((k) => !/\/(photos|videos|materials)\//.test(k.contentRef)),
  );
  // What the pages show: the photos and films placed in them. Only these are asked whether they
  // carry the visible disclosure.
  const { refs } = await marking.disclosingContent([...materials.values()].map((p) => marking.contentKeys.bookFile(p)));
  const discloses = (path: string | null | undefined): boolean => {
    if (!path) return false;
    const key = marking.contentKeys.bookFile(path);
    return refs.has(`${key.product}:${key.contentRef}`);
  };

  const byIndex = new Map<number, Row>();
  for (const page of pages) byIndex.set(Number(page["page_index"]), page);
  const partsOf = (page: Row | undefined, design: string | null | undefined): PagePart[] => {
    const parts: PagePart[] = [];
    // Decoration never discloses for the page: it is listed so the rule sees the whole page.
    if (design) parts.push({ role: "decoration", discloses: false });
    if (!page) return parts;
    for (const d of readPlacedDecorations(page["decorations"])) {
      if (decorations.has(d.decorationId)) parts.push({ role: "decoration", discloses: false });
    }
    const film = materials.get(text(page["video_material_id"]) ?? "");
    if (film) parts.push({ role: "content", discloses: discloses(film) });
    for (const slot of Array.isArray(page["slots"]) ? (page["slots"] as Row[]) : []) {
      const photo = materials.get(text(slot?.["materialId"]) ?? "");
      if (photo) parts.push({ role: "content", discloses: discloses(photo) });
    }
    return parts;
  };

  const cover = designs.get(text(book["selected_cover_id"]) ?? "");
  const leaf = designs.get(text(book["selected_leaf_id"]) ?? "");
  // The back cover shows its own design only when one was chosen for it; otherwise the front one.
  const back = book["back_cover_overridden"] === true ? designs.get(text(book["back_cover_design_id"]) ?? "") : cover;

  const shown: number[] = [];
  if (pageNeedsDisclosure(partsOf(byIndex.get(0), cover))) shown.push(0);
  if (pageNeedsDisclosure(partsOf(byIndex.get(-1), back))) shown.push(-1);
  const inner = Math.max(0, Number(book["internal_pages"] ?? 0));
  for (let index = 1; index <= inner; index++) {
    const page = byIndex.get(index);
    // A page with its own background does not show the leaf design.
    const own = page ? text(page["background_path"]) : null;
    if (pageNeedsDisclosure(partsOf(page, own ?? leaf))) shown.push(index);
  }
  return { pages: shown, look };
}
