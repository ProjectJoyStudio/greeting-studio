// Client-safe rules for Project Joy website media (catalog backgrounds,
// homepage hero images, studio promo videos) stored in the working area.
export const SITE_MEDIA_R2_BUCKET = "r2";
const SITE_MEDIA_PREFIXES = ["system/catalog/", "system/other/site/"];

/** True only for website media addresses in the working area. */
export function isSiteMediaR2(bucket: string | null | undefined, path: string | null | undefined): boolean {
  return bucket === SITE_MEDIA_R2_BUCKET && typeof path === "string" && !path.includes("..")
    && SITE_MEDIA_PREFIXES.some((p) => path.startsWith(p));
}

export type SiteMediaCategory = "catalog" | "hero" | "promo" | "showcase" | "showcase_cover" | "template" | "template_thumb";
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"]);
const VIDEO_TYPES = new Set(["video/mp4", "video/webm"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function siteMediaCategory(value: unknown): SiteMediaCategory | null {
  return value === "catalog" || value === "hero" || value === "promo" || value === "showcase" || value === "showcase_cover" || value === "template" || value === "template_thumb" ? value : null;
}

export function validSiteMediaContentType(category: SiteMediaCategory, contentType: string): boolean {
  return category === "showcase" ? IMAGE_TYPES.has(contentType) || VIDEO_TYPES.has(contentType) : category === "promo" ? VIDEO_TYPES.has(contentType) : IMAGE_TYPES.has(contentType);
}

export function siteMediaExtension(contentType: string): string | null {
  const extensions: Record<string, string> = {
    "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif",
    "video/mp4": "mp4", "video/webm": "webm",
  };
  return extensions[contentType] ?? null;
}

/** Folder of one target's files under system/other/site/. */
export function siteMediaFolder(category: Exclude<SiteMediaCategory, "catalog">): string {
  return category === "hero" ? "hero" : category === "showcase" || category === "showcase_cover" ? "showcase"
    : category === "template" || category === "template_thumb" ? "templates" : "promos";
}

/** Only the exact server-issued one-object address may be finalized. */
export function isSiteMediaUploadKey(category: SiteMediaCategory, key: string, targetId: string): boolean {
  const object = "([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\\.(jpg|png|webp|gif|avif|mp4|webm)";
  if (category === "catalog") return (targetId === "" || UUID.test(targetId)) && new RegExp(`^system/catalog/backgrounds/${object}$`, "i").test(key);
  if (!UUID.test(targetId)) return false;
  const folder = siteMediaFolder(category);
  return new RegExp(`^system/other/site/${folder}/${targetId}/${object}$`, "i").test(key);
}

export interface SiteMediaUploadTicket {
  ok: boolean;
  key?: string;
  uploadUrl?: string;
  contentType?: string;
  error?: string;
}

export interface SiteMediaUploadResult {
  ok: boolean;
  bucket?: string;
  path?: string;
  mediaAssetId?: string;
  backupQueued?: boolean;
  error?: string;
}
