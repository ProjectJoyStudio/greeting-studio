import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { SHOWCASE_CATEGORIES } from "./model";

const pageInput = z.object({ category: z.enum(SHOWCASE_CATEGORIES), page: z.number().int().min(1).max(100000).default(1) });
const idInput = z.object({ id: z.string().uuid() });
export const listPublicShowcase = createServerFn({ method: "GET" })
  .inputValidator((input) => pageInput.parse(input))
  .handler(async ({ data }) => {
    const { showcaseDb, workDto } = await import("./showcase.server");
    const db = await showcaseDb();
    const { data: rows, count, error } = await db.from("showcase_works")
      .select("id,category,title_translations,content_type,published,sort_order,storage_path,cover_storage_path,cover_content_type", { count: "exact" })
      .eq("category", data.category).eq("published", true).is("deleted_at", null)
      .order("sort_order").order("id").range((data.page - 1) * 12, data.page * 12 - 1);
    if (error && error.code !== "PGRST103") throw new Error("load_failed");
    const works = [];
    for (const row of rows ?? []) works.push(await workDto(row));
    return { works, count: count ?? 0 };
  });
export const listAdminShowcase = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => pageInput.parse(input))
  .handler(async ({ data, context }) => {
    const { requireShowcase, showcaseDb, workDto } = await import("./showcase.server");
    await requireShowcase(context);
    const db = await showcaseDb();
    const { data: rows, count, error } = await db.from("showcase_works").select("*", { count: "exact" })
      .eq("category", data.category).is("deleted_at", null).order("sort_order").order("id")
      .range((data.page - 1) * 20, data.page * 20 - 1);
    if (error && error.code !== "PGRST103") throw new Error("load_failed");
    const works = [];
    for (const row of rows ?? []) works.push(await workDto(row, true));
    return { works, count: count ?? 0 };
  });
export const getPublicShowcasePreview = createServerFn({ method: "GET" })
  .inputValidator((input) => idInput.parse(input))
  .handler(async ({ data }) => {
    const { previewShowcase } = await import("./showcase.server");
    return previewShowcase(data.id, false);
  });
export const getAdminShowcasePreview = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => idInput.parse(input))
  .handler(async ({ data, context }) => {
    const { requireShowcase, previewShowcase } = await import("./showcase.server");
    await requireShowcase(context);
    return previewShowcase(data.id, true);
  });
const saveInput = z.object({
  id: z.string().uuid().optional(), category: z.enum(SHOWCASE_CATEGORIES),
  titles: z.object({ en: z.string().max(200), ru: z.string().max(200), uk: z.string().max(200), pl: z.string().max(200), de: z.string().max(200), fr: z.string().max(200) }),
  sortOrder: z.number().int().min(-1000000).max(1000000), sourceKind: z.enum(["official", "customer"]), permissionNote: z.string().max(4000),
});
const titleLanguage = z.enum(["en", "ru", "uk", "pl", "de", "fr"]);
export const translateShowcaseTitle = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    source: titleLanguage, text: z.string().trim().min(1).max(200),
    targets: z.array(titleLanguage).min(1).max(5),
  }).parse(input))
  .handler(async ({ data, context }) => {
    const { requireShowcase } = await import("./showcase.server");
    await requireShowcase(context);
    const { translateCatalogTexts } = await import("@/lib/translation/catalog-engine.server");
    const results = [];
    for (const language of new Set(data.targets.filter((target) => target !== data.source))) {
      try {
        const [answer] = await translateCatalogTexts([data.text], data.source, language);
        const text = (answer ?? "").trim();
        if (!text || text.length > 200) throw new Error("invalid_translation");
        results.push({ language, text, ok: true });
      } catch {
        results.push({ language, text: "", ok: false });
      }
    }
    // Translation prepares a draft only; the existing save action owns persistence.
    return { results };
  });
export const saveShowcaseWork = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => saveInput.parse(input))
  .handler(async ({ data, context }) => {
    const { requireShowcase, showcaseDb } = await import("./showcase.server");
    await requireShowcase(context);
    const db = await showcaseDb();
    const permission = data.sourceKind === "customer" && data.permissionNote.trim();
    const patch = {
      title_translations: data.titles, sort_order: data.sortOrder, source_kind: data.sourceKind,
      permission_note: permission || null, permission_recorded_at: permission ? new Date().toISOString() : null,
      permission_recorded_by: permission ? context.userId : null, published: false,
    };
    // Existing category cannot change: its accepted media type must stay meaningful.
    const result = data.id
      ? await db.from("showcase_works").update(patch).eq("id", data.id).eq("category", data.category).is("deleted_at", null).select("id").single()
      : await db.from("showcase_works").insert({ ...patch, category: data.category }).select("id").single();
    if (result.error || !result.data) throw new Error("save_failed");
    return { id: result.data.id };
  });
export const setShowcasePublication = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => idInput.extend({ published: z.boolean() }).parse(input))
  .handler(async ({ data, context }) => {
    const { requireShowcase, showcaseDb } = await import("./showcase.server");
    await requireShowcase(context);
    const db = await showcaseDb();
    const { data: changed, error } = await db.from("showcase_works").update({ published: data.published }).eq("id", data.id).is("deleted_at", null).select("id");
    if (error || !changed?.length) throw new Error("not_publishable");
    return { ok: true };
  });
export const removeShowcaseWorkCover = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => idInput.parse(input))
  .handler(async ({ data, context }) => {
    const { requireShowcase, removeShowcaseCover } = await import("./showcase.server");
    await requireShowcase(context);
    // Only the reference is cleared; the file itself is recorded for verified cleanup.
    await removeShowcaseCover(data.id);
    return { ok: true };
  });
export const deleteShowcaseWork = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => idInput.extend({ confirmation: z.literal("DELETE") }).parse(input))
  .handler(async ({ data, context }) => {
    const { requireShowcase, showcaseDb } = await import("./showcase.server");
    await requireShowcase(context);
    const db = await showcaseDb();
    const { data: changed, error } = await db.from("showcase_works").update({ published: false, deleted_at: new Date().toISOString() }).eq("id", data.id).is("deleted_at", null).select("id");
    if (error || !changed?.length) throw new Error("save_failed");
    return { ok: true };
  });