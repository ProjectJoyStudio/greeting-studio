// Server-only: the editable template library. Records are service-only; every
// staff action is authorized again inside its database function.
import type { AdminTemplate, DeliveryAnswer, PublicTemplate, TemplateNames, TemplateStatus } from "./editable-templates";
import { emptyNames } from "./editable-templates";
import type { Lang } from "@/lib/i18n/types";

type Context = { supabase: unknown; userId: string };
type Row = import("@/integrations/supabase/types").Database["public"]["Tables"]["catalog_editable_templates"]["Row"];

export async function templateDb() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}
export async function requireTemplateStaff(context: Context) {
  const db = context.supabase as any;
  const { data, error } = await db.rpc("staff_section", { _user_id: context.userId, _section: "catalog" });
  if (error || data !== true) throw new Error("forbidden");
}
const folderOf = (id: string) => `system/other/site/templates/${id}/`;
function names(value: unknown): TemplateNames {
  const out = emptyNames();
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const lang of Object.keys(out) as Lang[]) {
      const text = (value as Record<string, unknown>)[lang];
      if (typeof text === "string") out[lang] = text;
    }
  }
  return out;
}
async function sign(path: string | null, id: string, seconds?: number): Promise<string | null> {
  if (!path || !path.startsWith(folderOf(id))) return null;
  const { signSiteMedia } = await import("@/lib/site-media/site-media.server");
  return seconds ? signSiteMedia(path, seconds) : signSiteMedia(path);
}
/** The upload is already verified in R2 and registered for backup by the shared site-media path. */
export async function attachTemplateFile(role: "image" | "thumbnail", input: { targetId: string; key: string; contentType: string; fileName: string; fileSize: number; width: number; height: number }, actor: string) {
  const db = await templateDb();
  const { error } = await db.rpc("catalog_template_attach", {
    _actor: actor, _id: input.targetId, _role: role, _path: input.key, _type: input.contentType,
    _name: input.fileName, _size: input.fileSize, _w: input.width, _h: input.height,
  });
  if (error) throw new Error("template_attach_failed");
  if (role === "image") {
    // Origin record for AI content marking: an uploaded picture, origin unknown (never labelled as AI).
    const marking = await import("@/lib/content-marking/library.server");
    const { contentKeys } = await import("@/lib/content-marking/products.server");
    await marking.noteLibraryItem(contentKeys.catalogTemplate(input.key), { how: "upload", operationKey: `catalog:template:${input.key}`.slice(0, 300), media: "image", actor });
  }
}
export async function adminTemplateDto(row: Row): Promise<AdminTemplate> {
  return {
    id: row.id, names: names(row.names), sourceLanguage: row.source_language as Lang, categoryId: row.category_id,
    displayOrder: row.display_order, status: row.status as TemplateStatus, allowDownloading: row.allow_downloading,
    allowSharing: row.allow_sharing, hasImage: Boolean(row.image_path), width: row.image_width, height: row.image_height,
    thumbUrl: await sign(row.thumb_path, row.id), updatedAt: row.updated_at,
  };
}
export async function publicTemplateDto(row: Row, full: boolean): Promise<PublicTemplate | null> {
  if (!row.image_path || !row.image_width || !row.image_height) return null;
  const thumbUrl = await sign(row.thumb_path, row.id);
  // The grid uses a prepared thumbnail when one exists and never prepares one while browsing.
  const imageUrl = full || !thumbUrl ? await sign(row.image_path, row.id) : null;
  if (!thumbUrl && !imageUrl) return null;
  return { id: row.id, names: names(row.names), width: row.image_width, height: row.image_height, thumbUrl, imageUrl };
}
export async function readPublishedTemplate(id: string): Promise<Row | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  const db = await templateDb();
  const { data, error } = await db.from("catalog_editable_templates").select("*").eq("id", id).eq("status", "published").is("deleted_at", null).not("image_path", "is", null).maybeSingle();
  if (error) throw error;
  return data;
}
export async function templatePermission(id: string, action: "download" | "share"): Promise<DeliveryAnswer> {
  const db = await templateDb();
  const { data, error } = await db.rpc("catalog_template_delivery_permission", { _template: id, _action: action });
  if (error) throw error;
  const rule = data as { allowed?: boolean; reason?: string | null } | null;
  return { allowed: rule?.allowed === true, reason: rule?.reason ?? (rule?.allowed === true ? null : "unavailable") };
}
export const templateSourceKey = (row: Row) => JSON.stringify([row.id, row.image_path, row.image_file_size, row.image_width, row.image_height]);
/** Marking check of the template picture itself; customer photos and text are never recorded or classified. */
export async function templateHold(row: Row) {
  const { contentKeys } = await import("@/lib/content-marking/products.server");
  const { catalogSourceHold } = await import("@/lib/content-marking/catalog-release.server");
  return catalogSourceHold(contentKeys.catalogTemplate(row.image_path!), { bucket: "r2", path: row.image_path! }, row.created_at);
}
