import { createServerFn } from "@tanstack/react-start";
import { isSiteMediaR2 } from "./site-media";

/**
 * Public, read-only: signs website media stored in the working area. Only
 * system/ website addresses are accepted, never customer files.
 */
export const resolveSiteMediaUrls = createServerFn({ method: "POST" })
  .inputValidator((input: { items?: { bucket: string | null; path: string | null }[] }) => ({
    items: (input?.items ?? []).slice(0, 50).map((item) => ({
      bucket: typeof item?.bucket === "string" ? item.bucket.slice(0, 40) : null,
      path: typeof item?.path === "string" ? item.path.slice(0, 300) : null,
    })),
  }))
  .handler(async ({ data }): Promise<{ urls: (string | null)[] }> => {
    const { signSiteMedia } = await import("./site-media.server");
    const urls: (string | null)[] = [];
    for (const item of data.items) {
      urls.push(isSiteMediaR2(item.bucket, item.path) ? await signSiteMedia(item.path!) : null);
    }
    return { urls };
  });
