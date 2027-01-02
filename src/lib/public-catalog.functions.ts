import { isSiteMediaR2 } from "@/lib/site-media/site-media";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { genuineThumbnail } from "@/lib/admin/catalog-mgmt/thumbnail-rules";
import { normalizeCategorySlug } from "@/lib/catalog/categories";

import type { Database } from "@/integrations/supabase/types";

type VariantRow = Pick<
  Database["public"]["Tables"]["catalog_card_variants"]["Row"],
  | "id"
  | "internal_name"
  | "background_id"
  | "primary_occasion_id"
  | "status"
  | "is_hidden"
  | "is_archived"
  | "deleted_at"
  | "display_order"
  | "created_at"
>;

type AdditionalOccasionRow = Database["public"]["Tables"]["card_variant_additional_occasions"]["Row"];

type TranslationRow = Pick<
  Database["public"]["Tables"]["catalog_card_translations"]["Row"],
  "card_variant_id" | "language_code" | "title" | "greeting_text"
>;

type OccasionRow = Pick<
  Database["public"]["Tables"]["catalog_occasions"]["Row"],
  "id" | "slug" | "is_active" | "public_visible"
>;

/** Text-design rows drive the shared renderer so public cards match the admin preview. */
export type PublicTextDesignRow = Pick<
  Database["public"]["Tables"]["catalog_text_designs"]["Row"],
  | "card_variant_id"
  | "language_code"
  | "text_x"
  | "text_y"
  | "text_width"
  | "alignment"
  | "font_family"
  | "font_size"
  | "font_weight"
  | "line_height"
  | "text_color"
  | "text_shadow"
  | "background_opacity"
  | "rotation"
  | "max_lines"
>;

const TEXT_DESIGN_COLUMNS =
  "card_variant_id, language_code, text_x, text_y, text_width, alignment, font_family, font_size, font_weight, line_height, text_color, text_shadow, background_opacity, rotation, max_lines";

export type PublicCatalogBackground = Pick<
  Database["public"]["Tables"]["catalog_backgrounds"]["Row"],
  "id" | "status" | "is_hidden" | "is_archived" | "deleted_at"
> & {
  primary_media_asset_id?: string | null;
  thumbnail_media_asset_id?: string | null;
  /** Small, lazily-loaded asset used by the catalog grid. */
  thumb_url?: string | null;
  /** Full-resolution asset, loaded only by the enlarged preview. */
  image_url?: string | null;
  width?: number | null;
  height?: number | null;
  orientation?: string | null;
};

export type PublicCatalogCard = {
  id: string;
  internal_name: string;
  status: string;
  is_hidden: boolean | null;
  is_archived: boolean | null;
  deleted_at: string | null;
  background: PublicCatalogBackground | null;
  primary_occasion: { slug: string; is_active: boolean | null } | null;
  additional: { occasion: { slug: string; is_active: boolean | null } | null }[];
  translations: { language_code: string; title: string | null; greeting_text: string | null }[];
  text_designs: PublicTextDesignRow[];
};

/** Position after the last card of a page, in the catalog's display order. */
export type PublicCatalogCursor = { o: number; c: string; id: string };
export type PublicCatalogPage = { cards: PublicCatalogCard[]; next: PublicCatalogCursor | null };

/** Cards per request; the database caps it too. */
export const PUBLIC_CATALOG_PAGE_SIZE = 48;

const cursorSchema = z.object({
  o: z.number().int(),
  c: z.string().max(40).refine((v) => !Number.isNaN(Date.parse(v))),
  id: z.string().uuid(),
});
const pageInput = z.object({
  category: z.string().max(80).optional(),
  query: z.string().max(80).optional(),
  lang: z.string().max(5).optional(),
  after: cursorSchema.nullable().optional(),
});

/**
 * One page of published catalog cards. Category and search are applied in the
 * database to the whole published catalog before the page is cut, and only
 * the page's own cards, texts and images are read.
 */
export const getPublicCatalogPage = createServerFn({ method: "GET" })
  .inputValidator((d) => pageInput.parse(d))
  .handler(async ({ data }): Promise<PublicCatalogPage> => {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

  const { data: pageData, error: pageError } = await supabaseAdmin.rpc("public_catalog_page", {
    _category: data.category ? normalizeCategorySlug(data.category) : "",
    _query: data.query ?? "",
    _lang: data.lang ?? "en",
    _after: data.after ?? null,
    _limit: PUBLIC_CATALOG_PAGE_SIZE,
  });
  if (pageError) throw pageError;
  const page = pageData as unknown as { ids: string[]; next: PublicCatalogCursor | null } | null;
  const variantIds = page?.ids ?? [];
  if (variantIds.length === 0) return { cards: [], next: null };

  const { data: variantData, error: variantError } = await supabaseAdmin
    .from("catalog_card_variants")
    .select("id, internal_name, background_id, primary_occasion_id, status, is_hidden, is_archived, deleted_at, display_order, created_at")
    .in("id", variantIds);
  if (variantError) throw variantError;

  // Keep the database's page order.
  const position = new Map(variantIds.map((id, i) => [id, i]));
  const variants = ((variantData ?? []) as VariantRow[])
    .sort((x, y) => (position.get(x.id) ?? 0) - (position.get(y.id) ?? 0));

  const primaryOccasionIds = variants
    .map((variant) => variant.primary_occasion_id)
    .filter((id): id is string => Boolean(id));
  const backgroundIds = variants
    .map((variant) => variant.background_id)
    .filter((id): id is string => Boolean(id));

  const [
    additionalResult,
    translationsResult,
    backgroundsResult,
    textDesignsResult,
  ] = await Promise.all([
    supabaseAdmin
      .from("card_variant_additional_occasions")
      .select("card_variant_id, occasion_id")
      .in("card_variant_id", variantIds),
    supabaseAdmin
      .from("catalog_card_translations")
      .select("card_variant_id, language_code, title, greeting_text")
      .in("card_variant_id", variantIds),
    backgroundIds.length > 0
      ? supabaseAdmin
          .from("catalog_backgrounds")
          .select("id, status, is_hidden, is_archived, deleted_at, primary_media_asset_id, thumbnail_media_asset_id, width, height, orientation")
          .in("id", backgroundIds)
      : Promise.resolve({ data: [] as PublicCatalogBackground[], error: null }),
    supabaseAdmin
      .from("catalog_text_designs")
      .select(TEXT_DESIGN_COLUMNS)
      .in("card_variant_id", variantIds),
  ]);

  if (additionalResult.error) throw additionalResult.error;
  if (translationsResult.error) throw translationsResult.error;
  if (backgroundsResult.error) throw backgroundsResult.error;
  if (textDesignsResult.error) throw textDesignsResult.error;

  const additionalRows = (additionalResult.data ?? []) as AdditionalOccasionRow[];
  const translationRows = (translationsResult.data ?? []) as TranslationRow[];
  const backgroundRows = (backgroundsResult.data ?? []) as PublicCatalogBackground[];

  // Background images are private: sign short-lived addresses for this page only.
  // The grid gets the recorded lightweight thumbnail when a genuine one exists;
  // nothing is resized or created while visitors browse.
  const assetIds = Array.from(new Set(backgroundRows
    .flatMap((row) => [row.primary_media_asset_id, row.thumbnail_media_asset_id])
    .filter((id): id is string => Boolean(id))));

  if (assetIds.length > 0) {
    const { data: assets, error: assetError } = await supabaseAdmin
      .from("media_assets")
      .select("id, storage_bucket, storage_path, width, height, file_size")
      .in("id", assetIds);
    if (assetError) throw assetError;
    const assetById = new Map((assets ?? []).map((a) => [a.id, a]));
    const sign = async (asset: { storage_bucket: string; storage_path: string }) => {
      // Apply the same public publication check before privileged legacy/R2 signing.
      const { data: allowed, error } = await supabaseAdmin.rpc("site_media_readable", {
        _bucket: asset.storage_bucket, _path: asset.storage_path,
      });
      if (error || allowed !== true) return null;
      if (isSiteMediaR2(asset.storage_bucket, asset.storage_path)) {
        const { signSiteMedia } = await import("@/lib/site-media/site-media.server");
        return signSiteMedia(asset.storage_path, 60 * 60);
      }
      const { data: signedUrl } = await supabaseAdmin.storage
        .from(asset.storage_bucket)
        .createSignedUrl(asset.storage_path, 60 * 60);
      return signedUrl?.signedUrl ?? null;
    };
    await Promise.all(backgroundRows.map(async (row) => {
      const original = row.primary_media_asset_id ? assetById.get(row.primary_media_asset_id) ?? null : null;
      const thumbnail = row.thumbnail_media_asset_id ? assetById.get(row.thumbnail_media_asset_id) : undefined;
      row.image_url = original ? await sign(original) : null;
      // Without a prepared thumbnail the tile keeps showing the original, as before.
      row.thumb_url = (genuineThumbnail(original, thumbnail) && thumbnail ? await sign(thumbnail) : null) ?? row.image_url;
      // Prefer the true asset dimensions so tiles keep the original aspect ratio.
      if (original?.width && original.height) {
        row.width = original.width;
        row.height = original.height;
      }
      delete row.thumbnail_media_asset_id;
    }));
  }

  const textDesignRows = (textDesignsResult.data ?? []) as PublicTextDesignRow[];
  const occasionIds = Array.from(
    new Set([
      ...primaryOccasionIds,
      ...additionalRows.map((row) => row.occasion_id),
    ]),
  );

  const occasionsResult = occasionIds.length > 0
    ? await supabaseAdmin
        .from("catalog_occasions")
        .select("id, slug, is_active, public_visible")
        .in("id", occasionIds)
    : { data: [] as OccasionRow[], error: null };

  if (occasionsResult.error) throw occasionsResult.error;

  const occasionsById = new Map(((occasionsResult.data ?? []) as OccasionRow[]).filter((o) => o.is_active && o.public_visible).map((row) => [row.id, row]));
  const backgroundsById = new Map(backgroundRows.map((row) => [row.id, row]));

  const cards = variants.filter((variant) => {
    const linkedIds = [variant.primary_occasion_id, ...additionalRows.filter((r) => r.card_variant_id === variant.id).map((r) => r.occasion_id)].filter(Boolean);
    return linkedIds.length === 0 || linkedIds.some((id) => occasionsById.has(id!));
  }).map((variant) => {
    const primaryOccasion = variant.primary_occasion_id
      ? occasionsById.get(variant.primary_occasion_id)
      : undefined;

    return {
      id: variant.id,
      internal_name: variant.internal_name,
      status: variant.status,
      is_hidden: variant.is_hidden,
      is_archived: variant.is_archived,
      deleted_at: variant.deleted_at,
      background: variant.background_id ? backgroundsById.get(variant.background_id) ?? null : null,
      primary_occasion: primaryOccasion
        ? { slug: primaryOccasion.slug, is_active: primaryOccasion.is_active }
        : null,
      additional: additionalRows
        .filter((row) => row.card_variant_id === variant.id)
        .map((row) => {
          const occasion = occasionsById.get(row.occasion_id);
          return {
            occasion: occasion ? { slug: occasion.slug, is_active: occasion.is_active } : null,
          };
        }),
      translations: translationRows
        .filter((row) => row.card_variant_id === variant.id)
        .map((row) => ({
          language_code: row.language_code,
          title: row.title,
          greeting_text: row.greeting_text,
        })),
      text_designs: textDesignRows.filter((row) => row.card_variant_id === variant.id),
    } satisfies PublicCatalogCard;
  });
  return { cards, next: page?.next ?? null };
});