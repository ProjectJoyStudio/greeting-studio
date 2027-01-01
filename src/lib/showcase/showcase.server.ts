import { acceptsCoverMedia, acceptsWorkMedia, type ShowcaseWork } from "./model";

export async function authorizeShowcase(context: { supabase: unknown; userId: string }) {
  const db = context.supabase as any;
  const { data, error } = await db.rpc("is_super_admin", { _user_id: context.userId });
  return !error && data === true;
}
export async function requireShowcase(context: { supabase: unknown; userId: string }) {
  if (!(await authorizeShowcase(context))) throw new Error("forbidden");
}
export async function showcaseDb() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}
export async function attachShowcaseMedia(input: { targetId: string; key: string; contentType: string; fileName: string; fileSize: number }) {
  const db = await showcaseDb();
  const { data: work, error } = await db.from("showcase_works").select("category,updated_at").eq("id", input.targetId).is("deleted_at", null).single();
  if (error || !work || !acceptsWorkMedia(work.category as ShowcaseWork["category"], input.contentType)) throw new Error("bad_media");
  // Every upload uses a new immutable object. No failed replacement touches the previous file.
  const { data: changed, error: saveError } = await db.from("showcase_works").update({
    storage_path: input.key, content_type: input.contentType, file_name: input.fileName,
    file_size: input.fileSize, published: false,
    // A cover belongs to a video; the database records the unused cover for verified cleanup.
    ...(input.contentType.startsWith("video/") ? {} : NO_COVER),
  }).eq("id", input.targetId).eq("updated_at", work.updated_at).is("deleted_at", null).select("id");
  if (saveError || !changed?.length) throw new Error("save_failed");
}
const NO_COVER = { cover_storage_path: null, cover_content_type: null, cover_file_name: null, cover_file_size: null };
export async function attachShowcaseCover(input: { targetId: string; key: string; contentType: string; fileName: string; fileSize: number }) {
  const db = await showcaseDb();
  const { data: work, error } = await db.from("showcase_works").select("content_type,updated_at").eq("id", input.targetId).is("deleted_at", null).single();
  if (error || !work || !acceptsCoverMedia(work.content_type, input.contentType)) throw new Error("bad_media");
  // A new immutable object; the previous cover stays in use unless this save succeeds.
  const { data: changed, error: saveError } = await db.from("showcase_works").update({
    cover_storage_path: input.key, cover_content_type: input.contentType, cover_file_name: input.fileName,
    cover_file_size: input.fileSize, published: false,
  }).eq("id", input.targetId).eq("updated_at", work.updated_at).is("deleted_at", null).select("id");
  if (saveError || !changed?.length) throw new Error("save_failed");
}
export async function removeShowcaseCover(id: string) {
  const db = await showcaseDb();
  const { data: changed, error } = await db.from("showcase_works").update({ ...NO_COVER, published: false })
    .eq("id", id).is("deleted_at", null).not("cover_storage_path", "is", null).select("id");
  if (error || !changed?.length) throw new Error("save_failed");
}
export async function workDto(row: any, admin = false): Promise<ShowcaseWork> {
  const { signSiteMedia } = await import("@/lib/site-media/site-media.server");
  const folder = `system/other/site/showcase/${row.id}/`;
  const safe = typeof row.storage_path === "string" && row.storage_path.startsWith(folder);
  const cover = safe && row.content_type?.startsWith("video/") && typeof row.cover_storage_path === "string"
    && row.cover_storage_path.startsWith(folder) && row.cover_content_type?.startsWith("image/");
  return {
    id: row.id, category: row.category, title_translations: row.title_translations,
    content_type: row.content_type, published: row.published, sort_order: row.sort_order,
    imageUrl: safe && row.content_type?.startsWith("image/") ? await signSiteMedia(row.storage_path) : null,
    coverUrl: cover ? await signSiteMedia(row.cover_storage_path) : null,
    ...(admin ? { cover_file_name: row.cover_file_name ?? null, file_name: row.file_name, source_kind: row.source_kind, permission_note: row.permission_note, permission_recorded_at: row.permission_recorded_at } : {}),
  };
}
export async function previewShowcase(id: string, admin: boolean) {
  const db = await showcaseDb();
  let query = db.from("showcase_works").select("id,storage_path,content_type,published,source_kind,permission_recorded_at,permission_note").eq("id", id).is("deleted_at", null);
  if (!admin) query = query.eq("published", true);
  const { data, error } = await query.maybeSingle();
  if (error || !data || !data.storage_path?.startsWith(`system/other/site/showcase/${id}/`)) throw new Error("unavailable");
  if (!admin && data.source_kind === "customer" && (!data.permission_note || !data.permission_recorded_at)) throw new Error("unavailable");
  const { signSiteMedia } = await import("@/lib/site-media/site-media.server");
  const url = await signSiteMedia(data.storage_path);
  if (!url) throw new Error("unavailable");
  return { url, contentType: data.content_type ?? "" };
}