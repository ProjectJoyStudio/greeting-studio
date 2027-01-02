// Server-only: website media in the working area (R2 primary, B2 reserve via
// the automatic system/ backup queue).
import { SITE_MEDIA_R2_BUCKET } from "./site-media";
import { createClient } from "@supabase/supabase-js";
import { getRequest, setResponseHeader } from "@tanstack/react-start/server";
import type { Database } from "@/integrations/supabase/types";

/** Caller-scoped, including anonymous visitors. The Data API verifies the
 * bearer token and the database derives auth.uid(); never pass a caller ID. */
export function siteMediaReader() {
  setResponseHeader("Cache-Control", "private, no-store");
  const url = process.env["SUPABASE_URL"];
  const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
  if (!url || !key) throw new Error("site_media_unavailable");
  const authorization = getRequest().headers.get("authorization");
  return createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      ...(authorization ? { headers: { Authorization: authorization } } : {}),
      fetch: (input, init) => {
        const headers = new Headers(typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined);
        new Headers(init?.headers).forEach((value, name) => headers.set(name, value));
        if ((key.startsWith("sb_publishable_") || key.startsWith("sb_secret_")) && headers.get("Authorization") === `Bearer ${key}`) headers.delete("Authorization");
        headers.set("apikey", key);
        return fetch(input, { ...init, headers });
      },
    },
  });
}


export const SITE_MEDIA_SIGN_SECONDS = 60 * 60 * 24;

export async function signSiteMedia(path: string, seconds = SITE_MEDIA_SIGN_SECONDS): Promise<string | null> {
  const { memoryBookFileUrl } = await import("@/lib/memory-book/storage.server");
  return memoryBookFileUrl(SITE_MEDIA_R2_BUCKET, path, seconds);
}

type Target = { table: "media_assets" | "hero_showcase_cards" | "studio_promo_windows"; id: string; key: (ext: string) => string };

export interface SiteMediaMigrationItem { table: string; id: string; from: string; key: string | null; bytes: number | null; result: "migrated" | "already" | "missing" | "failed"; error?: string }

/**
 * Copies the active website media into system/, registers each copy (which
 * persists the automatic B2 backup job) and only then switches the reference.
 * Originals are never deleted; missing originals keep their reference.
 */
export async function migrateSiteMedia(): Promise<SiteMediaMigrationItem[]> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { storageFor } = await import("@/lib/storage/registry.server");
  const { recordPrimary } = await import("@/lib/storage/backup.server");
  const primary = storageFor("primary");
  if (!primary) throw new Error("primary_not_configured");
  const db = supabaseAdmin as any;

  const targets: (Target & { bucket: string; path: string })[] = [];
  const { data: assets } = await db.from("media_assets").select("id, storage_bucket, storage_path").eq("storage_bucket", "catalog-images");
  for (const a of assets ?? []) targets.push({ table: "media_assets", id: a.id, bucket: a.storage_bucket, path: a.storage_path, key: (e) => `system/catalog/backgrounds/${a.id}.${e}` });
  const { data: heroes } = await db.from("hero_showcase_cards").select("id, storage_bucket, storage_path").eq("is_enabled", true).eq("storage_bucket", "hero-showcase").not("storage_path", "is", null);
  for (const h of heroes ?? []) targets.push({ table: "hero_showcase_cards", id: h.id, bucket: h.storage_bucket, path: h.storage_path, key: (e) => `system/other/site/hero/${h.id}.${e}` });
  const { data: promos } = await db.from("studio_promo_windows").select("id, storage_bucket, storage_path").eq("is_enabled", true).eq("storage_bucket", "studio-promos").not("storage_path", "is", null);
  for (const p of promos ?? []) targets.push({ table: "studio_promo_windows", id: p.id, bucket: p.storage_bucket, path: p.storage_path, key: (e) => `system/other/site/promos/${p.id}.${e}` });

  const out: SiteMediaMigrationItem[] = [];
  for (const t of targets) {
    const ext = (t.path.split(".").pop() ?? "bin").toLowerCase().replace(/[^a-z0-9]/g, "") || "bin";
    const key = t.key(ext);
    const item: SiteMediaMigrationItem = { table: t.table, id: t.id, from: `${t.bucket}/${t.path}`, key, bytes: null, result: "failed" };
    try {
      const { data: file, error } = await supabaseAdmin.storage.from(t.bucket).download(t.path);
      if (error || !file) { item.result = "missing"; item.error = "legacy_read_failed"; out.push(item); continue; }
      const bytes = new Uint8Array(await file.arrayBuffer());
      item.bytes = bytes.byteLength;
      const existing = await primary.head(key);
      if (!existing || existing.sizeBytes !== bytes.byteLength) {
        const ok = await primary.put(key, bytes as unknown as BodyInit, file.type || "application/octet-stream");
        if (!ok) { item.error = "primary_write_failed"; out.push(item); continue; }
        item.result = "migrated";
      } else item.result = "already";
      if (!(await recordPrimary(key))) { item.result = "failed"; item.error = "primary_verify_failed"; out.push(item); continue; }
      const patch = t.table === "media_assets"
        ? { storage_bucket: SITE_MEDIA_R2_BUCKET, storage_path: key }
        : t.table === "hero_showcase_cards"
          ? { storage_bucket: SITE_MEDIA_R2_BUCKET, storage_path: key, image_url: null }
          : { storage_bucket: SITE_MEDIA_R2_BUCKET, storage_path: key, video_url: null };
      const { error: upErr } = await db.from(t.table).update(patch).eq("id", t.id);
      if (upErr) { item.result = "failed"; item.error = "reference_update_failed"; }
    } catch (err) {
      item.result = "failed"; item.error = err instanceof Error ? err.message.slice(0, 200) : "unexpected_error";
    }
    out.push(item);
  }
  return out;
}
