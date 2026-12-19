// The ONE shared decoration library (memory_book_decorations), managed from
// the Website Design Studio. Every row is an immutable file version: nothing
// here overwrites or deletes a stored file, and a row's file address never
// changes, so decorations already placed in books and themes keep their look.
import { MEMORY_BOOK_DECORATION_CATEGORIES } from "@/lib/memory-book/decorations";
import { audit, service } from "./access.server";
import { inspectImage, inspectSvg, readStoredFile, signFiles, storageStates, storeSystemFile } from "./files.server";
import { DECORATION_MAX_BYTES, cleanTags, type DecorationOrigin, type LibraryDecoration } from "./model";

const COLUMNS = "id, name, category, bucket, path, file_type, recolorable, enabled, sort_order, created_at, lineage_id, version, tags, origin, width, height, byte_size, has_alpha";

type Row = {
  id: string; name: string; category: string; bucket: string; path: string; file_type: string; recolorable: boolean | null; enabled: boolean;
  sort_order: number; created_at: string; lineage_id: string | null; version: number; tags: string[] | null; origin: string;
  width: number | null; height: number | null; byte_size: number | null; has_alpha: boolean | null;
};

const categoryOf = (value: unknown): string =>
  (MEMORY_BOOK_DECORATION_CATEGORIES as readonly string[]).includes(String(value)) ? String(value) : "other";
const nameOf = (value: unknown): string => String(value ?? "").trim().slice(0, 120);

/** Every decoration customers and themes can choose now: not deleted, not replaced by a newer version. */
export async function listLibrary(): Promise<LibraryDecoration[]> {
  const db = await service();
  const { data, error } = await db.from("memory_book_decorations").select(COLUMNS)
    .is("deleted_at", null).is("superseded_at", null)
    .order("sort_order", { ascending: true }).order("created_at", { ascending: true });
  if (error) throw new Error("unavailable");
  const rows = (data ?? []) as Row[];
  const files = rows.map((r) => ({ bucket: r.bucket, path: r.path }));
  const [urls, states] = await Promise.all([signFiles(files, 60 * 60 * 12), storageStates(files)]);
  return rows.map((r, i) => ({
    id: r.id,
    lineageId: r.lineage_id ?? r.id,
    version: r.version,
    name: r.name,
    category: r.category,
    tags: r.tags ?? [],
    fileType: r.file_type === "svg" ? "svg" : r.file_type === "webp" ? "webp" : "png",
    recolorable: r.recolorable === true,
    enabled: r.enabled,
    origin: (r.origin === "ai" || r.origin === "edit" ? r.origin : "upload") as DecorationOrigin,
    width: r.width, height: r.height, bytes: r.byte_size, hasAlpha: r.has_alpha,
    url: urls[i] ?? null,
    storage: states[i] ?? { primary: "unknown", backup: "none" },
    createdAt: r.created_at,
  }));
}

async function activeRow(id: string): Promise<Row> {
  const db = await service();
  const { data, error } = await db.from("memory_book_decorations").select(COLUMNS).eq("id", id)
    .is("deleted_at", null).is("superseded_at", null).maybeSingle();
  if (error) throw new Error("unavailable");
  if (!data) throw new Error("not_found");
  return data as Row;
}

interface NewDecoration {
  actor: string; name: string; category: string; tags: string[]; bytes: Uint8Array; origin: DecorationOrigin;
  lineageId?: string; version?: number; sortOrder?: number; enabled?: boolean;
  /** An edit only: the decoration it was made from, so its recorded origin is kept. */
  source?: { id: string; path: string };
}

/** What kind of decoration file these bytes really are. A vector file stays a vector file. */
function describeFile(bytes: Uint8Array): { type: "svg" | "png" | "webp"; mime: string; width: number | null; height: number | null; hasAlpha: boolean } {
  const picture = inspectImage(bytes);
  if (picture) {
    if (picture.type === "jpeg") throw new Error("bad_image");
    return { type: picture.type, mime: picture.mime, width: picture.width, height: picture.height, hasAlpha: picture.hasAlpha };
  }
  const vector = inspectSvg(bytes);
  if (vector) return { type: "svg", mime: "image/svg+xml", width: vector.width, height: vector.height, hasAlpha: true };
  // "<" first = it was meant to be a vector file but is not an acceptable one.
  throw new Error(bytes[0] === 0x3c || bytes[0] === 0xef ? "bad_svg" : "bad_image");
}

/** Stores one new SVG/PNG/WebP file and registers it as a library row. Returns the new row id. */
async function insertDecoration(input: NewDecoration): Promise<string> {
  if (input.bytes.byteLength > DECORATION_MAX_BYTES) throw new Error("too_large");
  const info = describeFile(input.bytes);
  const id = crypto.randomUUID();
  const version = input.version ?? 1;
  const lineage = input.lineageId ?? id;
  // Originals and later versions are kept in separate folders of the same library.
  const key = version > 1 ? `system/decorations/versions/${lineage}/${id}.${info.type}` : `system/decorations/${id}.${info.type}`;
  await storeSystemFile(key, input.bytes, info.mime);
  const db = await service();
  const { error } = await db.from("memory_book_decorations").insert({
    id, name: nameOf(input.name) || "Decoration", category: categoryOf(input.category), bucket: "r2", path: key,
    // Customers can recolour vector decorations in the book; a flat picture cannot be recoloured.
    file_type: info.type, recolorable: info.type === "svg", enabled: input.enabled ?? true, sort_order: input.sortOrder ?? 0,
    lineage_id: lineage, version, tags: cleanTags(input.tags), origin: input.origin,
    width: info.width, height: info.height, byte_size: input.bytes.byteLength, has_alpha: info.hasAlpha,
    created_by: input.actor, updated_by: input.actor,
  });
  // The stored file stays where it is (nothing is deleted here); it is simply not listed.
  if (error) throw new Error("unavailable");
  // Origin record for AI content marking, under the library's own name and under the file
  // reference a Memory Book stores for it.
  {
    const marking = await import("@/lib/content-marking/library.server");
    const { contentKeys } = await import("@/lib/content-marking/products.server");
    const how = input.origin === "ai" ? "ai" as const : input.origin === "edit" ? "edit" as const : "upload" as const;
    await marking.noteLibraryItem(contentKeys.decoration(id), { how, operationKey: `site_design:decoration:${id}`, media: "image", actor: input.actor, purpose: "decoration", source: input.source ? contentKeys.decoration(input.source.id) : null });
    await marking.noteLibraryItem(contentKeys.bookFile(key), { how, operationKey: `memory_book:decoration:${id}`, media: "image", actor: input.actor, purpose: "decoration", source: input.source ? contentKeys.bookFile(input.source.path) : null });
  }
  return id;
}

export async function addDecoration(input: Omit<NewDecoration, "lineageId" | "version" | "sortOrder" | "enabled">): Promise<string> {
  const id = await insertDecoration(input);
  await audit(input.actor, input.origin === "ai" ? "decoration.added_from_generator" : "decoration.uploaded", "site_design_decoration", id, null,
    { name: nameOf(input.name), category: categoryOf(input.category), tags: cleanTags(input.tags), bytes: input.bytes.byteLength });
  return id;
}

export async function updateDecorationInfo(actor: string, id: string, patch: { name?: string; category?: string; tags?: string[]; enabled?: boolean }): Promise<void> {
  const row = await activeRow(id);
  const next: Record<string, unknown> = { updated_by: actor };
  if (patch.name !== undefined) {
    if (!nameOf(patch.name)) throw new Error("name_required");
    next["name"] = nameOf(patch.name);
  }
  if (patch.category !== undefined) next["category"] = categoryOf(patch.category);
  if (patch.tags !== undefined) next["tags"] = cleanTags(patch.tags);
  if (patch.enabled !== undefined) next["enabled"] = patch.enabled;
  const db = await service();
  const { error } = await db.from("memory_book_decorations").update(next).eq("id", id).is("deleted_at", null).is("superseded_at", null);
  if (error) throw new Error("unavailable");
  await audit(actor, "decoration.info_changed", "site_design_decoration", id,
    { name: row.name, category: row.category, tags: row.tags ?? [], enabled: row.enabled }, next);
}

/**
 * Saves an edited original. "replace" registers the edited picture as the next
 * version of the same decoration and retires the previous version from future
 * choices; "new" adds a separate decoration. The previous file and row stay,
 * so pages and themes that already use them are not changed.
 */
export async function saveEditedDecoration(actor: string, id: string, bytes: Uint8Array, mode: "replace" | "new", name: string): Promise<string> {
  const row = await activeRow(id);
  // A decoration customers can recolour is never replaced by a flat picture:
  // that would silently take recolouring away from its next version.
  if (mode === "replace" && (row.recolorable === true || row.file_type === "svg") && inspectSvg(bytes) === null) throw new Error("recolor_protected");
  if (mode === "new") {
    const created = await insertDecoration({ actor, name: nameOf(name) || row.name, category: row.category, tags: row.tags ?? [], bytes, origin: "edit", source: { id: row.id, path: row.path } });
    await audit(actor, "decoration.saved_as_new", "site_design_decoration", created, { from: row.id }, { name: nameOf(name) || row.name });
    return created;
  }
  const created = await insertDecoration({
    actor, name: row.name, category: row.category, tags: row.tags ?? [], bytes, origin: "edit", source: { id: row.id, path: row.path },
    lineageId: row.lineage_id ?? row.id, version: row.version + 1, sortOrder: row.sort_order, enabled: row.enabled,
  });
  const db = await service();
  const now = new Date().toISOString();
  const retired = await db.from("memory_book_decorations").update({ superseded_at: now, updated_by: actor })
    .eq("id", row.id).is("deleted_at", null).is("superseded_at", null).select("id");
  if (retired.error || !retired.data?.length) {
    // Someone else changed this decoration meanwhile: the new version is withdrawn, never two active versions.
    await db.from("memory_book_decorations").update({ deleted_at: now, deleted_by: actor }).eq("id", created);
    throw new Error("conflict");
  }
  await audit(actor, "decoration.version_saved", "site_design_decoration", created,
    { id: row.id, version: row.version, path: row.path }, { id: created, version: row.version + 1 });
  return created;
}

/** Removes a decoration from future choices only. Its row and file stay for books and themes that use it. */
export async function deleteDecoration(actor: string, id: string): Promise<void> {
  const row = await activeRow(id);
  const db = await service();
  const { data, error } = await db.from("memory_book_decorations")
    .update({ deleted_at: new Date().toISOString(), deleted_by: actor, updated_by: actor })
    .eq("id", id).is("deleted_at", null).select("id");
  if (error) throw new Error("unavailable");
  if (!data?.length) throw new Error("not_found");
  await audit(actor, "decoration.deleted", "site_design_decoration", id,
    { name: row.name, category: row.category, version: row.version, path: row.path }, { removed_from_library: true, file_kept: true });
}

/** The stored picture of one active decoration, for the original-image editor. */
export async function decorationBytes(id: string): Promise<{ bytes: Uint8Array; mime: string; name: string }> {
  const row = await activeRow(id);
  const bytes = await readStoredFile(row.bucket, row.path).catch(() => null);
  if (!bytes) throw new Error("assets_missing");
  return { bytes, mime: row.file_type === "svg" ? "image/svg+xml" : row.file_type === "webp" ? "image/webp" : "image/png", name: row.name };
}
