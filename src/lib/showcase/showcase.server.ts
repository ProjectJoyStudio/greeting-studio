import { acceptsWorkMedia, type ShowcaseWork } from "./model";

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
  }).eq("id", input.targetId).eq("updated_at", work.updated_at).is("deleted_at", null).select("id");
  if (saveError || !changed?.length) throw new Error("save_failed");
}
export async function workDto(row: any, admin = false): Promise<ShowcaseWork> {
  const { signSiteMedia } = await import("@/lib/site-media/site-media.server");
  const safe = typeof row.storage_path === "string" && row.storage_path.startsWith(`system/other/site/showcase/${row.id}/`);
  return {
    id: row.id, category: row.category, title_translations: row.title_translations,
    content_type: row.content_type, published: row.published, sort_order: row.sort_order,
    imageUrl: safe && row.content_type?.startsWith("image/") ? await signSiteMedia(row.storage_path) : null,
    ...(admin ? { file_name: row.file_name, source_kind: row.source_kind, permission_note: row.permission_note, permission_recorded_at: row.permission_recorded_at } : {}),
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