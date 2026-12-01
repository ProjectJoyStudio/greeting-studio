// Client-safe rules for Project Joy website media (catalog backgrounds,
// homepage hero images, studio promo videos) stored in the working area.
export const SITE_MEDIA_R2_BUCKET = "r2";
const SITE_MEDIA_PREFIXES = ["system/catalog/", "system/other/site/"];

/** True only for website media addresses in the working area. */
export function isSiteMediaR2(bucket: string | null | undefined, path: string | null | undefined): boolean {
  return bucket === SITE_MEDIA_R2_BUCKET && typeof path === "string" && !path.includes("..")
    && SITE_MEDIA_PREFIXES.some((p) => path.startsWith(p));
}
