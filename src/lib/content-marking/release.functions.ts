// Browser-facing questions to the central release check (order 30.1). The browser never decides
// whether a file may leave or which file it is: it asks here. While marking is switched off each
// answer costs one settings read and tells the browser to go on exactly as before.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { HoldKind } from "./hold";
import { MARKING_PRODUCTS } from "./model";

//  browser     — marking is off: the browser makes the file itself, as before
//  store_first — marking is on: save the finished picture on the server, then ask again
//  server      — this is the file to hand out (the marked copy when a marking is required)
//  held        — a required marking is missing: nothing leaves yet
//                `hold` says which of the three customer messages applies; null = the file
//                itself is not available (not a marking hold)
export type CardExport = { mode: "browser" } | { mode: "store_first" } | { mode: "server"; url: string } | { mode: "held"; hold: HoldKind | null };

/** A saved Create Card of the signed-in owner, for download or share from the personal account. */
export const getCardExport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ cardId: z.string().uuid(), stored: z.boolean() }).parse(d))
  .handler(async ({ data, context }): Promise<CardExport> => {
    const marking = await import("./products.server");
    const gate = await marking.openReleaseGate();
    if (!gate.active) return { mode: "browser" };
    if (!data.stored) return { mode: "store_first" };
    const { data: row, error } = await context.supabase
      .from("user_greeting_cards")
      .select("id, created_at, final_storage_bucket, final_storage_path")
      .eq("id", data.cardId).eq("user_id", context.userId).is("deleted_at", null).is("permanently_deleted_at", null)
      .maybeSingle();
    if (error || !row?.final_storage_path) return { mode: "held", hold: null };
    const file = { bucket: row.final_storage_bucket ?? "user-greeting-cards", path: row.final_storage_path };
    const release = await gate.release({ key: marking.contentKeys.card(row.id), file, createdAt: row.created_at });
    if (!release.allowed) return { mode: "held", hold: release.hold ?? "delayed" };
    const url = release.marked
      ? await marking.signMarkedCopy(release.file, 600)
      : await (await import("@/lib/greeting-card/storage-routing.server")).signCardFile(file.bucket, file.path, context.userId, 600);
    return url ? { mode: "server", url } : { mode: "held", hold: null };
  });

export type CatalogPictureExport =
  | { mode: "browser"; url: string; sourceKey: string; text: string; designs: import("@/lib/public-catalog.functions").PublicTextDesignRow[] }
  | { mode: "held"; hold: HoldKind | null; reason?: string };

/** Free catalog only: current mode, selected card permission and marking are checked on every call. */
export const getCatalogPictureExport = createServerFn({ method: "POST" })
  .inputValidator(z.object({ cardId: z.string().uuid(), action: z.enum(["download", "share"]), lang: z.enum(["en", "ru", "uk", "pl", "de", "fr"]) }))
  .handler(async ({ data }): Promise<CatalogPictureExport> => {
    const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
    const { data: permission, error } = await db.rpc("catalog_delivery_permission", { _card: data.cardId, _action: data.action });
    if (error) throw error;
    const rule = permission as { allowed: boolean; reason?: string; backgroundId?: string } | null;
    if (!rule?.allowed || !rule.backgroundId) return { mode: "held", hold: null, reason: rule?.reason ?? "unavailable" };
    const { data: bg, error: bgError } = await db.from("catalog_backgrounds").select("primary_media_asset_id,status,is_hidden,is_archived,deleted_at").eq("id",rule.backgroundId).maybeSingle();
    if (bgError) throw bgError;
    if (!bg?.primary_media_asset_id || bg.deleted_at || bg.is_hidden || bg.is_archived || bg.status !== "active") return { mode: "held", hold: null, reason: "unavailable" };
    const { data: asset, error: assetError } = await db.from("media_assets").select("id,storage_bucket,storage_path,checksum,updated_at,created_at,deleted_at").eq("id",bg.primary_media_asset_id).maybeSingle();
    if (assetError) throw assetError;
    if (!asset || asset.deleted_at) return { mode: "held", hold: null, reason: "unavailable" };
    const marking = await import("./products.server");
    const gate = await marking.openReleaseGate();
    const release = await gate.release({ key: marking.contentKeys.catalogAsset(asset.id), file: { bucket: asset.storage_bucket, path: asset.storage_path }, createdAt: asset.created_at }, { process: false });
    if (!release.allowed) return { mode: "held", hold: release.hold ?? "delayed" };
    // Re-composition cannot claim that a source watermark or credential survived.
    // Hold marked sources until a verified final-composition mechanism is available.
    if (release.marked || (gate.active && !["none","legacy","unknown"].includes(release.provenance) && release.reason !== "not_required")) return { mode: "held", hold: "delayed" };
    const [translations, designs] = await Promise.all([
      db.from("catalog_card_translations").select("language_code,greeting_text").eq("card_variant_id", data.cardId).order("language_code"),
      db.from("catalog_text_designs").select("card_variant_id,language_code,text_x,text_y,text_width,alignment,font_family,font_size,font_weight,line_height,text_color,text_shadow,background_opacity,rotation,max_lines").eq("card_variant_id",data.cardId),
    ]);
    if (translations.error) throw translations.error;
    if (designs.error) throw designs.error;
    const tr = translations.data.find((r) => r.language_code === data.lang) ?? translations.data[0];
    let url: string | null;
    const { isSiteMediaR2 } = await import("@/lib/site-media/site-media");
    if (isSiteMediaR2(asset.storage_bucket,asset.storage_path)) url = await (await import("@/lib/site-media/site-media.server")).signSiteMedia(asset.storage_path,600);
    else {
      const signed = await db.storage.from(asset.storage_bucket).createSignedUrl(asset.storage_path,600);
      if (signed.error) throw signed.error;
      url = signed.data.signedUrl;
    }
    if (!url) return { mode: "held", hold: null, reason: "unavailable" };
    return { mode: "browser", url, sourceKey: JSON.stringify([asset.id,asset.storage_bucket,asset.storage_path,asset.checksum,asset.updated_at]), text: tr?.greeting_text ?? "", designs: designs.data };
  });

export const getCatalogDeliveryAvailability = createServerFn({ method: "GET" })
 .inputValidator(z.object({ cardId: z.string().uuid() }))
 .handler(async ({ data }) => {
   const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
   const read = async (action: "download" | "share") => {
     const { data: result, error } = await db.rpc("catalog_delivery_permission", { _card: data.cardId, _action: action });
     if (error) throw error;
     return result as { allowed: boolean; reason: string | null };
   };
   const [download, share] = await Promise.all([read("download"),read("share")]);
   return { download, share };
 });

const disclosureInput = z.object({
  items: z.array(z.object({ product: z.enum(MARKING_PRODUCTS), ref: z.string().min(1).max(500) })).max(60),
});

/**
 * Editor previews show the original working file, which is never marked (a marked file is never
 * editing material). This answers which of the caller's items will carry the visible AI icon
 * when they are released, so the preview can show the same icon over the picture, in the
 * appearance saved in the administration (read with every answer, never kept on the server).
 */
export const getPreviewDisclosure = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => disclosureInput.parse(d))
  .handler(async ({ data, context }): Promise<import("./products.server").PreviewDisclosure> => {
    const marking = await import("./products.server");
    return marking.previewDisclosure(context.userId, data.items.map((i) => ({ product: i.product, contentRef: i.ref })));
  });
