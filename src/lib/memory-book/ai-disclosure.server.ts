// The visible AI disclosure of a Memory Book, per composed page (order 30.2).
// A page is one composition: its background, design and decorations are parts of it. The parts
// keep their machine-readable markings and their origin records, but carry no icon of their own
// inside the book; instead the page shows ONE icon when any part of it needs the disclosure.
// Which parts need it is decided by the central marking rules from recorded origin only, so a
// page of family photos on a plain leaf never gets an icon. Nothing here changes the book.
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

  const paths = new Set<string>([...designs.values(), ...decorations.values(), ...materials.values()]);
  for (const page of pages) {
    const background = text(page["background_path"]);
    if (background) paths.add(background);
  }
  const keys = [...paths].map((p) => marking.contentKeys.bookFile(p));
  // A design, page background or decoration a generator made whose origin record was lost is
  // recorded again from the product's own generation records before the pages are decided, so
  // the page editor shows the same as the finished book. Family photos are never looked up.
  await marking.confirmGeneratedOrigins(keys.filter((k) => !/\/(photos|videos|materials)\//.test(k.contentRef)));
  const { refs } = await marking.disclosingContent(keys);
  const discloses = (path: string | null | undefined): boolean => {
    if (!path) return false;
    const key = marking.contentKeys.bookFile(path);
    return refs.has(`${key.product}:${key.contentRef}`);
  };

  const cover = discloses(designs.get(text(book["selected_cover_id"]) ?? ""));
  const leaf = discloses(designs.get(text(book["selected_leaf_id"]) ?? ""));
  // The back cover shows its own design only when one was chosen for it; otherwise the front one.
  const backDesign = book["back_cover_overridden"] === true ? designs.get(text(book["back_cover_design_id"]) ?? "") : undefined;
  const back = backDesign ? discloses(backDesign) : cover;

  const byIndex = new Map<number, Row>();
  for (const page of pages) byIndex.set(Number(page["page_index"]), page);
  const parts = (page: Row | undefined): boolean => {
    if (!page) return false;
    if (readPlacedDecorations(page["decorations"]).some((d) => discloses(decorations.get(d.decorationId)))) return true;
    if (discloses(materials.get(text(page["video_material_id"]) ?? ""))) return true;
    return (Array.isArray(page["slots"]) ? (page["slots"] as Row[]) : []).some((slot) => discloses(materials.get(text(slot?.["materialId"]) ?? "")));
  };

  const shown: number[] = [];
  if (cover || parts(byIndex.get(0))) shown.push(0);
  if (back || parts(byIndex.get(-1))) shown.push(-1);
  const inner = Math.max(0, Number(book["internal_pages"] ?? 0));
  for (let index = 1; index <= inner; index++) {
    const page = byIndex.get(index);
    const own = page ? text(page["background_path"]) : null;
    // A page with its own background does not show the leaf design.
    if ((own ? discloses(own) : leaf) || parts(page)) shown.push(index);
  }
  return { pages: shown, look };
}
