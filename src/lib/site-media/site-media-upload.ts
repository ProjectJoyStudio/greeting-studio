import { createSiteMediaUpload, finalizeSiteMediaUpload, uploadSmallSiteMedia } from "./site-media.functions";
import type { SiteMediaCategory, SiteMediaUploadResult } from "./site-media";

/** Existing Admin upload UI calls this one R2-only path; there is no legacy fallback. */
export async function uploadSiteMediaFile(input: {
  category: SiteMediaCategory;
  targetId?: string;
  file: File;
  width?: number;
  height?: number;
}): Promise<SiteMediaUploadResult> {
  const contentType = input.file.type || (input.category === "promo" ? "video/mp4" : "image/jpeg");
  const targetId = input.targetId ?? "";
  const ticket = await createSiteMediaUpload({ data: {
    category: input.category,
    targetId,
    fileName: input.file.name,
    contentType,
    fileSize: input.file.size,
  } });
  if (!ticket.ok || !ticket.key || !ticket.uploadUrl) throw new Error(ticket.error ?? "site_media_upload_rejected");
  try {
    const response = await fetch(ticket.uploadUrl, {
      method: "PUT",
      headers: { "content-type": ticket.contentType ?? contentType },
      body: input.file,
    });
    if (!response.ok) throw new Error(`site_media_r2_http_${response.status}`);
  } catch (error) {
    // A blocked browser Origin must never send the file to legacy storage.
    // Small files can use the same exact R2 key through the app server instead.
    if (input.file.size > 25 * 1024 * 1024 || !(error instanceof TypeError)) throw error;
    const bytes = new Uint8Array(await input.file.arrayBuffer());
    let binary = "";
    for (let offset = 0; offset < bytes.length; offset += 32768) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + 32768));
    }
    const uploaded = await uploadSmallSiteMedia({ data: {
      category: input.category,
      targetId,
      key: ticket.key,
      contentType,
      fileSize: input.file.size,
      dataBase64: btoa(binary),
    } });
    if (!uploaded.ok) throw new Error(uploaded.error ?? "site_media_r2_write_failed");
  }
  const result = await finalizeSiteMediaUpload({ data: {
    category: input.category,
    targetId,
    key: ticket.key,
    fileName: input.file.name,
    contentType,
    fileSize: input.file.size,
    width: input.width ?? 0,
    height: input.height ?? 0,
  } });
  if (!result.ok) throw new Error(result.error ?? "site_media_finalize_failed");
  return result;
}
