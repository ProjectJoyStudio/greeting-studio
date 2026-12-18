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

export type CatalogPictureExport = { mode: "browser" } | { mode: "server"; url: string } | { mode: "held"; hold: HoldKind | null };

/**
 * A ready-made catalog picture, for download or share from the enlarged catalog view. Public,
 * like the catalog itself: it answers only for a picture the catalog shows, and only with the
 * marked copy of that same picture. `browser` = the shown picture may be used as it is.
 */
export const getCatalogPictureExport = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({ backgroundId: z.string().uuid() }).parse(d))
  .handler(async ({ data }): Promise<CatalogPictureExport> => {
    const marking = await import("./products.server");
    const gate = await marking.openReleaseGate();
    if (!gate.active) return { mode: "browser" };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: background } = await supabaseAdmin
      .from("catalog_backgrounds")
      .select("id, primary_media_asset_id")
      .eq("id", data.backgroundId)
      .maybeSingle();
    if (!background?.primary_media_asset_id) return { mode: "held", hold: null };
    // Only a picture that a card of the public catalog shows (the catalog's own conditions).
    const { data: shown } = await supabaseAdmin
      .from("catalog_card_variants").select("id").eq("background_id", background.id).eq("status", "published")
      .or("is_hidden.eq.false,is_hidden.is.null").or("is_archived.eq.false,is_archived.is.null").is("deleted_at", null).limit(1);
    if (!shown?.length) return { mode: "held", hold: null };
    const { data: asset } = await supabaseAdmin
      .from("media_assets").select("id, storage_bucket, storage_path, created_at").eq("id", background.primary_media_asset_id).maybeSingle();
    if (!asset?.storage_bucket || !asset.storage_path) return { mode: "held", hold: null };
    // Looking at the catalog never starts marking: the release only finds what is recorded.
    const release = await gate.release(
      { key: marking.contentKeys.catalogAsset(asset.id), file: { bucket: asset.storage_bucket, path: asset.storage_path }, createdAt: asset.created_at },
      { process: false },
    );
    if (!release.allowed) return { mode: "held", hold: release.hold ?? "delayed" };
    if (!release.marked) return { mode: "browser" };
    const url = await marking.signMarkedCopy(release.file, 600);
    return url ? { mode: "server", url } : { mode: "held", hold: null };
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
