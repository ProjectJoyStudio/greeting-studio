import { catalogOperationText } from './operation-i18n';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import { useAdminRole } from "@/lib/admin/role";
import { variantShallowPatch } from "./variant-patch";
import { catalogSearch, type CatalogStatistics } from "./paging";
import { fetchCatalogPage, fetchCatalogStatistics, hydrateBackgrounds, hydrateVariants } from "./page-repo";
import { supabase } from "@/integrations/supabase/client";
import { groupText } from "@/lib/catalog/group-i18n";

import { useI18n, type Lang } from "@/lib/i18n";
import type {
  Background,
  CardVariant,
  Taxonomy,
  TaxonomyItem,
  TaxonomyKind,
  Translation,
  TextDesign,
  VariantStatus,
  BackgroundStatus,
} from "./types";
import { defaultTextDesign, emptyTranslation, translationCompleteness } from "./types";
import { DEFAULT_TAXONOMY } from "./taxonomy";
import { cmT } from "./i18n";
import {
  ensureTaxonomyForLocal,
  fetchAllTaxonomyIds,
  fetchAllTaxonomyItems,
  insertBackground,
  patchBackgroundShallow,
  softDeleteBackground,
  hardDeleteBackground,
  upsertVariant,
  patchVariantShallow,
  softDeleteVariant,
  uploadBackgroundImage,
  dataUrlToFile,
  insertTaxonomyItemDb,
  updateTaxonomyItemDb,
  deleteTaxonomyItemDb,
  reorderTaxonomyItemsDb,
  LOCAL_TAX_KIND,
  type SlugIdMap,
  type VariantWritePayload,
} from "./repo";

interface Ctx {
  backgrounds: Background[];
  total: number;
  page: number;
  statistics: CatalogStatistics | undefined;
  backgroundUsage: (id: string) => number;
  loadVariant: (id: string) => Promise<CardVariant | undefined>;
  loadBackground: (id: string) => Promise<Background | undefined>;
  error: boolean;
  variants: CardVariant[];
  taxonomy: Taxonomy;
  loading: boolean;
  refresh: () => Promise<void>;
  // background ops
  addBackground: (b: Omit<Background, "id" | "createdAt" | "updatedAt">, retryId?: string) => Promise<Background>;
  updateBackground: (id: string, patch: Partial<Background>) => Promise<void>;
  deleteBackground: (id: string) => Promise<boolean>;
  duplicateBackground: (id: string) => Promise<Background | null>;
  // variant ops
  addVariant: (v: Omit<CardVariant, "id" | "createdAt" | "updatedAt">, retryId?: string) => Promise<CardVariant>;
  updateVariant: (id: string, patch: Partial<CardVariant>) => Promise<void>;
  deleteVariant: (id: string) => Promise<void>;
  duplicateVariant: (id: string) => Promise<CardVariant | null>;
  bulkUpdateVariants: (ids: string[], patch: Partial<CardVariant>) => Promise<void>;
  getBackground: (id: string) => Background | undefined;
  getVariant: (id: string) => CardVariant | undefined;
  // taxonomy ops
  addTaxonomy: (kind: TaxonomyKind, item: TaxonomyItem) => Promise<void>;
  updateTaxonomy: (kind: TaxonomyKind, key: string, patch: Partial<TaxonomyItem>) => Promise<void>;
  deleteTaxonomy: (kind: TaxonomyKind, key: string) => Promise<{ ok: boolean; usage: number }>;
  reorderTaxonomy: (kind: TaxonomyKind, keys: string[]) => Promise<void>;
  taxonomyUsage: (kind: TaxonomyKind, key: string) => number | undefined;
  t: (k: string) => string;
}

const CatalogMgmtCtx = createContext<Ctx | null>(null);

export function CatalogMgmtProvider({ children }: { children: ReactNode }) {
  const { lang } = useI18n();
  const t = useCallback((k: string) => cmT(lang, k), [lang]);

  const { role, email } = useAdminRole();
  const location = useRouterState({ select: (state) => state.location });
  const search = catalogSearch(location.search as Record<string, unknown>);
  const path = location.pathname.replace(/\/$/, "");
  const client = useQueryClient();
  const allowed = role === "super_admin" || role === "admin" || role === "editor";
  const metadata = useQuery({ queryKey: ["catalog-admin-taxonomy", email], enabled: allowed, queryFn: async () => {
    const [maps, items] = await Promise.all([fetchAllTaxonomyIds(), fetchAllTaxonomyItems()]);
    return { maps, items };
  }});
  const slugIdsRef = useRef<SlugIdMap | null>(null);
  if (metadata.data) slugIdsRef.current = metadata.data.maps;
  const taxonomy = useMemo<Taxonomy>(() => ({ ...DEFAULT_TAXONOMY, ...metadata.data?.items }), [metadata.data]);
  const statisticsQuery = useQuery({ queryKey: ["catalog-admin-statistics", email], enabled: allowed, queryFn: fetchCatalogStatistics });
  const statistics = statisticsQuery.data;
  const isOverview = path === "/admin/catalog";
  const detailMatch = path.match(/^\/admin\/catalog\/(variants|backgrounds)\/([^/]+)$/);
  const detailId = detailMatch?.[2] !== "new" ? detailMatch?.[2] : undefined;
  const detail = Boolean(detailId);
  const [requestedBackground, setRequestedBackground] = useState<Background | undefined>();
  const backgroundRequest = useRef(0);
  useEffect(() => { backgroundRequest.current += 1; setRequestedBackground(undefined); }, [path, email]);
  const query = useQuery({
    queryKey: ["catalog-admin-page", email, path, search, isOverview ? statistics : null],
    enabled: allowed && !!metadata.data && (!isOverview || !!statistics),
    gcTime: 0,
    queryFn: async () => {
      const maps = metadata.data!.maps;
      let ids: string[] = [];
      let bgIds: string[] = [];
      let total = 0;
      let page = 1;
      let full = false;
      if (detailId) {
        if (/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(detailId)) {
          if (detailMatch?.[1] === "variants") ids = [detailId]; else bgIds = [detailId];
        }
        full = true;
      } else if (isOverview) {
        ids = statistics!.recentIds;
        bgIds = statistics!.reused.map((b) => b.id);
      } else if (["/admin/catalog/variants", "/admin/catalog/published", "/admin/catalog/drafts", "/admin/catalog/hidden", "/admin/catalog/translations"].includes(path)) {
        const filters = { ...search };
        if (path.endsWith("/published")) { filters.status = ""; filters.statuses = ["published"]; }
        if (path.endsWith("/drafts")) { filters.status = ""; filters.statuses = ["draft", "review"]; }
        if (path.endsWith("/hidden")) { filters.status = ""; filters.statuses = ["hidden", "archived"]; }
        if (path.endsWith("/translations")) filters.missing = true;
        const result = await fetchCatalogPage("variant", search.page ?? 1, filters);
        ids = result.ids; total = result.total; page = result.page;
      } else if (path === "/admin/catalog/backgrounds") {
        const result = await fetchCatalogPage("background", search.page ?? 1, search);
        bgIds = result.ids; total = result.total; page = result.page;
      }
      const variants = await hydrateVariants(ids, maps, full);
      bgIds = [...new Set([...bgIds, ...variants.map((v) => v.backgroundId), ...(search.backgroundId ? [search.backgroundId] : [])])];
      const backgrounds = await hydrateBackgrounds(bgIds, full || Boolean(search.backgroundId));
      const refs = bgIds.length ? await supabase.rpc("admin_catalog_background_usage", { _ids: bgIds }) : { data: {}, error: null };
      if (refs.error) throw refs.error;
      return { variants, backgrounds, total, page, usage: refs.data as Record<string, number> };
    },
  });
  const variants = query.data?.variants ?? [];
  const backgrounds = useMemo(() => {
    const rows = query.data?.backgrounds ?? [];
    return requestedBackground ? [...rows.filter((b) => b.id !== requestedBackground.id), requestedBackground] : rows;
  }, [query.data, requestedBackground]);
  const total = query.data?.total ?? 0;
  const page = query.data?.page ?? search.page ?? 1;
  const loading = metadata.isLoading || query.isLoading || (isOverview && statisticsQuery.isLoading);
  const error = metadata.isError || query.isError || statisticsQuery.isError;
  const refresh = useCallback(async () => {
    try { await Promise.all(["catalog-admin-page", "catalog-admin-statistics", "catalog-admin-picker", "public-catalog-cards"].map((key) => client.invalidateQueries({ queryKey: [key] }))); } catch { toast.warning(catalogOperationText("refresh", lang)); }
  }, [client, lang]);
  const refreshTaxonomyOnly = useCallback(async () => {
    try { await Promise.all(["catalog-admin-taxonomy", "catalog-admin-statistics", "public-catalog-taxonomy"].map((key) => client.invalidateQueries({ queryKey: [key] }))); } catch { toast.warning(catalogOperationText("refresh", lang)); }
  }, [client, lang]);
  const getBackground = useCallback((id: string) => backgrounds.find((b) => b.id === id), [backgrounds]);
  const getVariant = useCallback((id: string) => variants.find((v) => v.id === id), [variants]);
  const backgroundUsage = (id: string) => query.data?.usage[id] ?? 0;
  const loadBackground = async (id: string) => {
    const token = ++backgroundRequest.current;
    const [background] = await hydrateBackgrounds([id], true);
    if (token === backgroundRequest.current) setRequestedBackground(background);
    return background;
  };
  const loadVariant = async (id: string) => {
    const maps = slugIdsRef.current ?? await fetchAllTaxonomyIds();
    const [variant] = await hydrateVariants([id], maps, true);
    return variant;
  };

  // --- Backgrounds ---------------------------------------------------------

  const lastUpload = useRef<{ source: string; result: Awaited<ReturnType<typeof uploadBackgroundImage>> } | null>(null);
  const cachedUpload = async (source: string, name: string) => {
    if (lastUpload.current?.source === source) return lastUpload.current.result;
    const file = await dataUrlToFile(source, name);
    const result = await uploadBackgroundImage(file);
    lastUpload.current = { source, result };
    return result;
  };
  const addBackground: Ctx["addBackground"] = async (b, retryId) => {
    let thumbnailAssetId: string | null = null;
    let mediaAssetId: string | null = null;
    if (b.sourceImageUrl?.startsWith("data:")) {
      try {
        const up = await cachedUpload(b.sourceImageUrl, b.internalName || "background");
        mediaAssetId = up.mediaAssetId;
        thumbnailAssetId = up.thumbnailAssetId;
      } catch (e) {
        console.error("Background upload failedddd", e);
        throw e;
      }
    }
    const row = await insertBackground({
      internalName: b.internalName,
      orientation: b.orientation,
      status: b.status,
      mediaAssetId,
      thumbnailAssetId,
      ...(retryId ? { id: retryId } : {}),
      internalNotes: b.internalNotes,
    });
    await refresh();
    const created = { ...b, id: row.id, createdAt: row.created_at, updatedAt: row.updated_at, mediaAssetId, thumbnailAssetId };
    return created;
  };

  const updateBackground: Ctx["updateBackground"] = async (id, patch) => {
    try {
      const dbPatch: Parameters<typeof patchBackgroundShallow>[1] = {};
      if (patch.sourceImageUrl?.startsWith("data:")) {
        const up = await cachedUpload(patch.sourceImageUrl, patch.internalName || "background");
        dbPatch.primary_media_asset_id = up.mediaAssetId;
        dbPatch.thumbnail_media_asset_id = up.thumbnailAssetId;
      }
      if (patch.internalName !== undefined) dbPatch.internal_name = patch.internalName;
      if (patch.orientation !== undefined) dbPatch.orientation = patch.orientation;
      if (patch.status !== undefined) dbPatch.status = patch.status;
      if (patch.internalNotes !== undefined) dbPatch.internal_notes = patch.internalNotes ?? null;
      if (Object.keys(dbPatch).length > 0) await patchBackgroundShallow(id, dbPatch);
      await refresh();
    } catch (e) {
      console.error(e);
      throw e;
    }
  };

  const deleteBackground: Ctx["deleteBackground"] = async (id) => {
    const { data: usage, error: usageError } = await supabase.rpc("admin_catalog_background_usage", { _ids: [id] });
    if (usageError) throw usageError;
    if ((usage as Record<string, number>)[id]) return false;
    try {
      await hardDeleteBackground(id);
      await refresh();
      return true;
    } catch (e) {
      console.error(e);
      throw e;
    }
  };

  const duplicateBackground: Ctx["duplicateBackground"] = async (id) => {
    const [src] = await hydrateBackgrounds([id], true);
    if (!src) return null;
    // Re-insert a row that reuses the same media asset (no re-upload).
    const row = await insertBackground({
      internalName: `${src.internalName}-copy`,
      orientation: src.orientation,
      status: "draft",
      mediaAssetId: src.mediaAssetId ?? null,
      thumbnailAssetId: src.thumbnailAssetId ?? null,
      internalNotes: src.internalNotes,
    });
    await refresh();
    return { ...src, id: row.id, internalName: `${src.internalName}-copy`, status: "draft", createdAt: row.created_at, updatedAt: row.updated_at };
  };

  // --- Card variants -------------------------------------------------------

  function localToPayload(v: Omit<CardVariant, "id" | "createdAt" | "updatedAt">): VariantWritePayload {
    // Collect search keywords across languages (unique)
    const kw = new Set<string>();
    for (const tr of Object.values(v.translations)) {
      for (const k of tr?.searchKeywords ?? []) kw.add(k);
    }
    return {
      backgroundId: v.backgroundId,
      internalName: v.internalName,
      orientation: v.orientation,
      status: v.status,
      primaryOccasionSlug: v.primaryOccasion || undefined,
      styleSlug: v.styles[0],
      moodSlug: v.mood[0],
      ageGroupSlug: v.ageGroup || undefined,
      additionalOccasionSlugs: v.additionalOccasions,
      recipientSlugs: v.recipients,
      categorySlugs: v.categories ?? [],
      tagSlugs: v.tags ?? [],
      visualObjectSlugs: v.visualObjects,
      themeSlugs: v.themes ?? [],
      seasonSlugs: v.seasons ?? [],
      isNew: v.isNew,
      isPopular: v.isPopular,
      isRecommended: v.isRecommended,
      isHidden: v.status === "hidden",
      isArchived: v.status === "archived",
      allowSharing: v.allowSharing,
      allowDownloading: v.allowDownloading,
      displayOrder: v.displayOrder,
      publicationDate: v.publishAt ?? null,
      internalNotes: v.internalNotes,
      searchKeywords: [...kw],
      translations: v.translations as Partial<Record<Lang, Translation>>,
      textDesign: v.textDesign,
    };
  }

  const addVariant: Ctx["addVariant"] = async (v, retryId) => {
    if (!slugIdsRef.current) slugIdsRef.current = await ensureTaxonomyForLocal(DEFAULT_TAXONOMY);
    const id = await upsertVariant(retryId ?? crypto.randomUUID(), localToPayload(v), slugIdsRef.current);
    await refresh();
    const created = await loadVariant(id);
    if (!created) throw new Error("catalog_record_unavailable");
    return created;
  };

  // Only these keys are "shallow" — anything else requires a full upsert.
  const SHALLOW_KEYS = new Set<keyof CardVariant>([
    "status",
    "isNew",
    "isPopular",
    "isRecommended",
    "allowSharing",
    "allowDownloading",
    "displayOrder",
    "internalName",
    "internalNotes",
    "publishAt",
    "primaryOccasion",
    "backgroundId",
  ]);

  const updateVariant: Ctx["updateVariant"] = async (id, patch) => {
    const isShallow = Object.keys(patch).every((k) => SHALLOW_KEYS.has(k as keyof CardVariant));
    try {
      if (isShallow) {
        const dbPatch = variantShallowPatch(patch, slugIdsRef.current);
        if (Object.keys(dbPatch).length > 0) await patchVariantShallow(id, dbPatch);
        await refresh();
      } else {
        // Merge patch with current state and full upsert
        const cur = await loadVariant(id);
        if (!cur) throw new Error("variant not found");
        const merged = { ...cur, ...patch } as CardVariant;
        if (!slugIdsRef.current) slugIdsRef.current = await ensureTaxonomyForLocal(DEFAULT_TAXONOMY);
        await upsertVariant(id, localToPayload(merged), slugIdsRef.current);
        await refresh();
      }
    } catch (e) {
      console.error(e);
      throw e;
    }
  };

  const deleteVariant: Ctx["deleteVariant"] = async (id) => {
    try {
      await softDeleteVariant(id);
      await refresh();
    } catch (e) {
      console.error(e);
      throw e;
    }
  };

  const duplicateVariant: Ctx["duplicateVariant"] = async (id) => {
    const src = await loadVariant(id);
    if (!src) return null;
    const translations: Partial<Record<Lang, Translation>> = {};
    for (const [k, tv] of Object.entries(src.translations)) {
      if (tv) translations[k as Lang] = { ...tv, searchKeywords: [...tv.searchKeywords] };
    }
    const copy: Omit<CardVariant, "id" | "createdAt" | "updatedAt"> = {
      ...src,
      internalName: `${src.internalName}-copy`,
      translations,
      textDesign: { ...src.textDesign },
      status: "draft",
      isNew: true,
      isPopular: false,
      isRecommended: false,
    };
    return addVariant(copy);
  };

  const bulkUpdateVariants: Ctx["bulkUpdateVariants"] = async (ids, patch) => {
    const isShallow = Object.keys(patch).every((k) => SHALLOW_KEYS.has(k as keyof CardVariant));
    try {
      if (isShallow) {
        const dbPatch = variantShallowPatch(patch, slugIdsRef.current);
        const { error } = await supabase.rpc("admin_catalog_bulk_patch", { _ids: [...new Set(ids)], _patch: dbPatch });
        if (error) throw error;
        await refresh();
      } else {
        // Fall back to sequential full upserts
        for (const id of ids) {
          const cur = await loadVariant(id);
          if (!cur) throw new Error("catalog_variant_missing");
          const merged = { ...cur, ...patch } as CardVariant;
          if (!slugIdsRef.current) slugIdsRef.current = await ensureTaxonomyForLocal(DEFAULT_TAXONOMY);
          await upsertVariant(id, localToPayload(merged), slugIdsRef.current);
        }
        await refresh();
      }
    } catch (e) {
      console.error(e);
      throw e;
    }
  };

  // Taxonomy ops
  const taxonomyRetryIds = useRef(new Map<string, string>());
  const addTaxonomy: Ctx["addTaxonomy"] = async (kind, item) => {
    const dbKind = LOCAL_TAX_KIND[kind];
    if (!dbKind) throw new Error("catalog_taxonomy_missing");
    try {
      const key = `${kind}:${item.key}`;
      const retryId = taxonomyRetryIds.current.get(key) ?? crypto.randomUUID();
      taxonomyRetryIds.current.set(key, retryId);
      const id = await insertTaxonomyItemDb(dbKind, item, retryId);
      if (id && slugIdsRef.current) slugIdsRef.current[dbKind].set(item.key, id);
      await refreshTaxonomyOnly();
    } catch (e) {
      console.error(e);
      throw e;
    }
  };
  const updateTaxonomy: Ctx["updateTaxonomy"] = async (kind, key, patch) => {
    const dbKind = LOCAL_TAX_KIND[kind];
    const id = dbKind ? slugIdsRef.current?.[dbKind].get(key) : undefined;
    if (!dbKind || !id) throw new Error("catalog_taxonomy_missing");
    try {
      await updateTaxonomyItemDb(dbKind, id, patch);
      await refreshTaxonomyOnly();
    } catch (e) {
      console.error(e);
      throw e;
    }
  };
  const taxonomyUsage: Ctx["taxonomyUsage"] = (kind, key) => statistics ? statistics.usage[`${kind}:${key}`] ?? 0 : undefined;
  const deleteTaxonomy: Ctx["deleteTaxonomy"] = async (kind, key) => {
    const currentStats = await fetchCatalogStatistics();
    const usage = currentStats.usage[`${kind}:${key}`] ?? 0;
    if (usage > 0) return { ok: false, usage };
    const dbKind = LOCAL_TAX_KIND[kind];
    const id = dbKind ? slugIdsRef.current?.[dbKind].get(key) : undefined;
    if (dbKind && id) {
      try {
        await deleteTaxonomyItemDb(dbKind, id);
        slugIdsRef.current?.[dbKind].delete(key);
        await refreshTaxonomyOnly();
      } catch (e) {
        console.error(e);
        throw e;
      }
    }
    return { ok: true, usage: 0 };
  };
  const reorderTaxonomy: Ctx["reorderTaxonomy"] = async (kind, keys) => {
    const dbKind = LOCAL_TAX_KIND[kind];
    if (!dbKind || !slugIdsRef.current) throw new Error("catalog_taxonomy_missing");
    const ids = keys
      .map((k) => slugIdsRef.current![dbKind].get(k))
      .filter((v): v is string => Boolean(v));
    try {
      await reorderTaxonomyItemsDb(dbKind, ids);
      await refreshTaxonomyOnly();
    } catch (e) {
      console.error(e);
      throw e;
    }
  };

  const writing = useRef(false);
  const guarded = <A extends unknown[], R,>(operation: (...args: A) => Promise<R>) => async (...args: A): Promise<R> => {
    if (writing.current) throw new Error("catalog_busy");
    writing.current = true;
    try { return await operation(...args); } finally { writing.current = false; }
  };
  const value = useMemo<Ctx>(
    () => ({
      backgrounds,
      variants,
      taxonomy,
      loading,
      refresh,
      addBackground: guarded(addBackground),
      updateBackground: guarded(updateBackground),
      deleteBackground: guarded(deleteBackground),
      duplicateBackground: guarded(duplicateBackground),
      addVariant: guarded(addVariant),
      updateVariant: guarded(updateVariant),
      deleteVariant: guarded(deleteVariant),
      duplicateVariant: guarded(duplicateVariant),
      bulkUpdateVariants: guarded(bulkUpdateVariants),
      total,
      page,
      statistics,
      backgroundUsage,
      loadBackground,
      loadVariant,
      error,
      getBackground,
      getVariant,
      addTaxonomy: guarded(addTaxonomy),
      updateTaxonomy: guarded(updateTaxonomy),
      deleteTaxonomy: guarded(deleteTaxonomy),
      reorderTaxonomy: guarded(reorderTaxonomy),
      taxonomyUsage,
      t,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [backgrounds, variants, taxonomy, loading, t, total, page, statistics, error, query.data, refresh],
  );

  return <CatalogMgmtCtx.Provider value={value}>
    {error ? <p role="alert">{groupText("loadError", lang)}</p> : null}
    {detail && loading ? <p>{groupText("loading", lang)}</p> : detail && (error || (detailMatch?.[1] === "variants" ? variants.length === 0 : query.data?.backgrounds.length === 0)) ? <p>{t("cm_no_results")}</p> : children}
  </CatalogMgmtCtx.Provider>;
}

export function useCatalogMgmt() {
  const ctx = useContext(CatalogMgmtCtx);
  if (!ctx) throw new Error("useCatalogMgmt must be used inside CatalogMgmtProvider");
  return ctx;
}

// Helpers exposed for reuse in components
export { defaultTextDesign, emptyTranslation, translationCompleteness };
export type { TextDesign };