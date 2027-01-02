import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  isSiteMediaR2,
  isSiteMediaUploadKey,
  siteMediaCategory,
  siteMediaExtension,
  siteMediaFolder,
  validSiteMediaContentType,
  type SiteMediaCategory,
  type SiteMediaUploadResult,
  type SiteMediaUploadTicket,
} from "./site-media";

/**
 * Read-only: signs exact published references, or files allowed by the caller
 * ownership/section rules. A system/ prefix alone never grants access.
 */
export const resolveSiteMediaUrls = createServerFn({ method: "POST" })
  .inputValidator((input: { items?: { bucket: string | null; path: string | null }[] }) => ({
    items: (input?.items ?? []).slice(0, 50).map((item) => ({
      bucket: typeof item?.bucket === "string" ? item.bucket.slice(0, 40) : null,
      path: typeof item?.path === "string" ? item.path.slice(0, 300) : null,
    })),
  }))
  .handler(async ({ data }): Promise<{ urls: (string | null)[] }> => {
    const { signSiteMedia, siteMediaReader } = await import("./site-media.server");
    const db = siteMediaReader();
    const urls: (string | null)[] = [];
    for (const item of data.items) {
      if (!isSiteMediaR2(item.bucket, item.path)) { urls.push(null); continue; }
      const { data: allowed, error } = await db.rpc("site_media_readable", { _bucket: item.bucket!, _path: item.path! });
      urls.push(!error && allowed === true ? await signSiteMedia(item.path!) : null);
    }
    return { urls };
  });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function canManageSiteMedia(
  context: { supabase: unknown; userId: string },
  category: SiteMediaCategory,
): Promise<boolean> {
  if (category === "showcase" || category === "showcase_cover") {
    const { authorizeShowcase } = await import("@/lib/showcase/showcase.server");
    return authorizeShowcase(context);
  }
  const db = context.supabase as any;
  // Admins always; an Editor only with the grant of the section the file belongs to.
  const section = category === "catalog" || category === "template" || category === "template_thumb" ? "catalog" : category === "hero" ? "homepage_hero" : "studio_promos";
  const { data: allowed } = await db.rpc("staff_section", { _user_id: context.userId, _section: section });
  return allowed === true;
}

function validUpload(category: SiteMediaCategory, targetId: string, contentType: string, fileSize: number): boolean {
  if (!validSiteMediaContentType(category, contentType) || !Number.isSafeInteger(fileSize) || fileSize <= 0) return false;
  const max = (category === "promo" || (category === "showcase" && contentType.startsWith("video/"))) ? 2 * 1024 * 1024 * 1024 : (category === "hero" || category === "showcase" || category === "showcase_cover") ? 25 * 1024 * 1024 : 10 * 1024 * 1024;
  if (fileSize > max) return false;
  return category === "catalog" ? targetId === "" || UUID.test(targetId) : UUID.test(targetId);
}

/** Short-lived signed PUT to one new system/ object; never a legacy fallback. */
export const createSiteMediaUpload = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { category?: string; targetId?: string; fileName?: string; contentType?: string; fileSize?: number }) => ({
    category: String(input?.category ?? "").slice(0, 20),
    targetId: String(input?.targetId ?? "").slice(0, 40),
    fileName: String(input?.fileName ?? "media").slice(0, 200),
    contentType: String(input?.contentType ?? "").toLowerCase().slice(0, 80),
    fileSize: Number(input?.fileSize ?? 0),
  }))
  .handler(async ({ data, context }): Promise<SiteMediaUploadTicket> => {
    const category = siteMediaCategory(data.category);
    if (!category || !validUpload(category, data.targetId, data.contentType, data.fileSize)) return { ok: false, error: "bad_request" };
    if (!(await canManageSiteMedia(context, category))) return { ok: false, error: "forbidden" };
    const extension = siteMediaExtension(data.contentType);
    if (!extension) return { ok: false, error: "bad_request" };
    const objectId = crypto.randomUUID();
    const key = category === "catalog"
      ? `system/catalog/backgrounds/${objectId}.${extension}`
      : `system/other/site/${siteMediaFolder(category)}/${data.targetId}/${objectId}.${extension}`;
    try {
      const { storageFor } = await import("@/lib/storage/registry.server");
      const primary = storageFor("primary");
      if (!primary) return { ok: false, error: "r2_not_configured" };
      const uploadUrl = await primary.signedWriteUrl(key, 60 * 60 * 2, data.contentType);
      if (!uploadUrl) return { ok: false, error: "r2_unavailable" };
      return { ok: true, key, uploadUrl, contentType: data.contentType };
    } catch {
      return { ok: false, error: "r2_upload_unavailable" };
    }
  });

/** Small-file alternative when the browser origin cannot use a signed PUT. Still R2-only. */
export const uploadSmallSiteMedia = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: {
    category?: string; targetId?: string; key?: string; contentType?: string; fileSize?: number; dataBase64?: string;
  }) => ({
    category: String(input?.category ?? "").slice(0, 20),
    targetId: String(input?.targetId ?? "").slice(0, 40),
    key: String(input?.key ?? "").slice(0, 500),
    contentType: String(input?.contentType ?? "").toLowerCase().slice(0, 80),
    fileSize: Number(input?.fileSize ?? 0),
    dataBase64: String(input?.dataBase64 ?? ""),
  }))
  .handler(async ({ data, context }): Promise<{ ok: boolean; error?: string }> => {
    const category = siteMediaCategory(data.category);
    if (!category || !validUpload(category, data.targetId, data.contentType, data.fileSize)
      || data.fileSize > 25 * 1024 * 1024 || !isSiteMediaUploadKey(category, data.key, data.targetId)
      || !data.dataBase64 || data.dataBase64.length > 36 * 1024 * 1024) return { ok: false, error: "bad_request" };
    if (!(await canManageSiteMedia(context, category))) return { ok: false, error: "forbidden" };
    try {
      const binary = atob(data.dataBase64);
      if (binary.length !== data.fileSize) return { ok: false, error: "bad_size" };
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      const { storageFor } = await import("@/lib/storage/registry.server");
      const primary = storageFor("primary");
      if (!primary) return { ok: false, error: "r2_not_configured" };
      if (await primary.head(data.key)) return { ok: false, error: "site_media_already_exists" };
      return (await primary.put(data.key, bytes as unknown as BodyInit, data.contentType))
        ? { ok: true }
        : { ok: false, error: "r2_write_failed" };
    } catch {
      return { ok: false, error: "r2_write_failed" };
    }
  });

/** Verifies R2, registers automatic B2 backup, then updates only the selected reference. */
export const finalizeSiteMediaUpload = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: {
    category?: string; targetId?: string; key?: string; fileName?: string; contentType?: string; fileSize?: number; width?: number; height?: number;
  }) => ({
    category: String(input?.category ?? "").slice(0, 20),
    targetId: String(input?.targetId ?? "").slice(0, 40),
    key: String(input?.key ?? "").slice(0, 500),
    fileName: String(input?.fileName ?? "media").slice(0, 200),
    contentType: String(input?.contentType ?? "").toLowerCase().slice(0, 80),
    fileSize: Number(input?.fileSize ?? 0),
    width: Math.max(0, Math.min(100000, Math.floor(Number(input?.width ?? 0) || 0))),
    height: Math.max(0, Math.min(100000, Math.floor(Number(input?.height ?? 0) || 0))),
  }))
  .handler(async ({ data, context }): Promise<SiteMediaUploadResult> => {
    const category = siteMediaCategory(data.category);
    if (!category || !validUpload(category, data.targetId, data.contentType, data.fileSize)
      || !isSiteMediaUploadKey(category, data.key, data.targetId)) return { ok: false, error: "bad_request" };
    if (!(await canManageSiteMedia(context, category))) return { ok: false, error: "forbidden" };

    try {
      const { storageFor } = await import("@/lib/storage/registry.server");
      const primary = storageFor("primary");
      if (!primary) return { ok: false, error: "r2_not_configured" };
      const info = await primary.head(data.key);
      if (!info || info.sizeBytes !== data.fileSize) return { ok: false, error: "r2_write_unverified" };
      const { recordPrimary } = await import("@/lib/storage/backup.server");
      if (!(await recordPrimary(data.key))) return { ok: false, error: "r2_write_unverified" };

      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const db = supabaseAdmin as any;
      let mediaAssetId: string | undefined;
      if (category === "showcase") {
        const { attachShowcaseMedia } = await import("@/lib/showcase/showcase.server");
        await attachShowcaseMedia(data);
      } else if (category === "showcase_cover") {
        const { attachShowcaseCover } = await import("@/lib/showcase/showcase.server");
        await attachShowcaseCover(data);
      } else if (category === "template" || category === "template_thumb") {
        const { attachTemplateFile } = await import("@/lib/catalog/editable-templates.server");
        await attachTemplateFile(category === "template" ? "image" : "thumbnail", { ...data, fileSize: info.sizeBytes }, context.userId);
      } else if (category === "catalog") {
        const catalogAssetId = data.key.split("/").pop()!.split(".")[0];
        const { data: inserted, error } = await db.from("media_assets").insert({
          id: catalogAssetId,
          owner_user_id: context.userId,
          asset_type: "image",
          purpose: "catalog_background",
          storage_bucket: "r2",
          storage_path: data.key,
          original_filename: data.fileName,
          mime_type: data.contentType,
          file_size: info.sizeBytes,
          width: data.width || null,
          height: data.height || null,
          visibility: "public",
          processing_status: "ready",
          moderation_status: "approved",
        }).select("id").single();
        let asset = inserted;
        if (error) {
          const existing = await db.from("media_assets").select("id").eq("id", catalogAssetId).eq("storage_bucket", "r2").eq("storage_path", data.key).is("deleted_at", null).maybeSingle();
          if (existing.error || !existing.data) return { ok: false, error: "catalog_asset_insert_failed" };
          asset = existing.data;
        }
        if (!asset) return { ok: false, error: "catalog_asset_insert_failed" };
        mediaAssetId = asset.id;
        // Origin record for AI content marking: an uploaded catalog picture, origin unknown.
        {
          const marking = await import("@/lib/content-marking/library.server");
          const { contentKeys } = await import("@/lib/content-marking/products.server");
          await marking.noteLibraryItem(contentKeys.catalogAsset(String(asset.id)), { how: "upload", operationKey: `catalog:asset:${asset.id}`, media: "image", actor: context.userId });
        }
        if (data.targetId) {
          const { data: changed, error: updateError } = await db.from("catalog_backgrounds").update({
            primary_media_asset_id: mediaAssetId,
            thumbnail_media_asset_id: null,
          }).eq("id", data.targetId).select("id");
          if (updateError || !changed?.length) return { ok: false, error: "catalog_reference_update_failed" };
        }
      } else {
        const table = category === "hero" ? "hero_showcase_cards" : "studio_promo_windows";
        const patch = category === "hero"
          ? { storage_bucket: "r2", storage_path: data.key, image_url: null }
          : { storage_bucket: "r2", storage_path: data.key, video_url: null };
        const { data: changed, error } = await db.from(table).update(patch).eq("id", data.targetId).select("id");
        if (error || !changed?.length) return { ok: false, error: "site_media_reference_update_failed" };
      }

      // Wake the existing durable queue; the scheduler owns the actual B2 copy and retries.
      try { await db.rpc("dispatch_memory_book_backups"); } catch { /* the scheduler still drains the queue */ }
      return { ok: true, bucket: "r2", path: data.key, backupQueued: true, ...(mediaAssetId ? { mediaAssetId } : {}) };
    } catch {
      return { ok: false, error: "site_media_finalize_failed" };
    }
  });
