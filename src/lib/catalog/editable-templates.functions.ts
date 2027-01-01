// Editable templates of the free "Create Your Own Card" editor. Public reads return
// published templates only; no customer photo, text or finished picture ever reaches the server.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { PUBLIC_TEMPLATE_PAGE_SIZE, type AdminTemplatePage, type EditorTemplate, type PublicTemplate, type PublicTemplatePage, type TemplateDelivery } from "./editable-templates";

const language = z.enum(["en", "ru", "uk", "pl", "de", "fr"]);
const title = z.string().max(200);

export const listAdminTemplates = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ page: z.number().int().min(1).max(100000), search: z.string().max(200), status: z.enum(["", "draft", "published", "hidden"]) }).parse(input))
  .handler(async ({ data, context }): Promise<AdminTemplatePage> => {
    const server = await import("./editable-templates.server");
    await server.requireTemplateStaff(context);
    const db = await server.templateDb();
    const { data: result, error } = await db.rpc("catalog_template_page", { _page: data.page, _search: data.search, _status: data.status });
    if (error) throw error;
    const page = result as { total: number; page: number; rows: Parameters<typeof server.adminTemplateDto>[0][] };
    return { total: page.total, page: page.page, rows: await Promise.all(page.rows.map(server.adminTemplateDto)) };
  });

export const saveAdminTemplate = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    id: z.string().uuid().optional(),
    names: z.object({ en: title, ru: title, uk: title, pl: title, de: title, fr: title }),
    sourceLanguage: language, categoryId: z.string().uuid().nullable(),
    displayOrder: z.number().int().min(-1000000).max(1000000),
    status: z.enum(["draft", "published", "hidden"]), allowDownloading: z.boolean(), allowSharing: z.boolean(),
  }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true; id: string } | { ok: false; error: string }> => {
    const server = await import("./editable-templates.server");
    await server.requireTemplateStaff(context);
    const db = await server.templateDb();
    const { data: id, error } = await db.rpc("catalog_template_save", {
      _actor: context.userId, _id: data.id ?? null,
      _payload: { names: data.names, source_language: data.sourceLanguage, category_id: data.categoryId ?? "", display_order: data.displayOrder, status: data.status, allow_downloading: data.allowDownloading, allow_sharing: data.allowSharing },
    } as never);
    if (error || typeof id !== "string") {
      const known = ["template_image_required", "template_name_required", "template_not_found", "invalid_category"].find((code) => error?.message.includes(code));
      return { ok: false, error: known ?? "save_failed" };
    }
    return { ok: true, id };
  });

export const deleteAdminTemplate = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const server = await import("./editable-templates.server");
    await server.requireTemplateStaff(context);
    const db = await server.templateDb();
    // The record is hidden and its files are recorded as unused; no file is deleted here.
    const { error } = await db.rpc("catalog_template_delete", { _actor: context.userId, _id: data.id });
    if (error) throw new Error("delete_failed");
    return { ok: true };
  });

/** Full picture of one template, only when staff open its preview. */
export const getAdminTemplateImage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<{ url: string | null }> => {
    const server = await import("./editable-templates.server");
    await server.requireTemplateStaff(context);
    const db = await server.templateDb();
    const { data: row, error } = await db.from("catalog_editable_templates").select("*").eq("id", data.id).is("deleted_at", null).maybeSingle();
    if (error) throw error;
    if (!row?.image_path || !row.image_path.startsWith(`system/other/site/templates/${row.id}/`)) return { url: null };
    const { signSiteMedia } = await import("@/lib/site-media/site-media.server");
    return { url: await signSiteMedia(row.image_path, 600) };
  });

/** The existing catalog translation engine; it prepares a draft only, saving stays a separate action. */
export const translateTemplateTitle = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ source: language, text: z.string().trim().min(1).max(200), targets: z.array(language).min(1).max(5) }).parse(input))
  .handler(async ({ data, context }) => {
    const server = await import("./editable-templates.server");
    await server.requireTemplateStaff(context);
    const { translateCatalogTexts } = await import("@/lib/translation/catalog-engine.server");
    const results: { language: z.infer<typeof language>; text: string; ok: boolean }[] = [];
    for (const target of new Set(data.targets.filter((item) => item !== data.source))) {
      try {
        const [answer] = await translateCatalogTexts([data.text], data.source, target);
        const text = (answer ?? "").trim();
        if (!text || text.length > 200) throw new Error("invalid_translation");
        results.push({ language: target, text, ok: true });
      } catch {
        results.push({ language: target, text: "", ok: false });
      }
    }
    return { results };
  });

export const getEditableTemplatesPage = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({ offset: z.number().int().min(0).max(1000000), category: z.string().max(40) }).parse(input))
  .handler(async ({ data }): Promise<PublicTemplatePage> => {
    const server = await import("./editable-templates.server");
    const db = await server.templateDb();
    const category = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data.category) ? data.category : null;
    let query = db.from("catalog_editable_templates").select("*").eq("status", "published").is("deleted_at", null).not("image_path", "is", null);
    if (category) query = query.eq("category_id", category);
    const [rows, categories] = await Promise.all([
      query.order("display_order").order("created_at", { ascending: false }).order("id").range(data.offset, data.offset + PUBLIC_TEMPLATE_PAGE_SIZE),
      data.offset === 0 ? db.rpc("catalog_template_public_categories") : Promise.resolve({ data: [] as string[], error: null }),
    ]);
    if (rows.error) throw rows.error;
    if (categories.error) throw categories.error;
    const page = rows.data.slice(0, PUBLIC_TEMPLATE_PAGE_SIZE);
    const templates = (await Promise.all(page.map((row) => server.publicTemplateDto(row, false)))).filter((item): item is PublicTemplate => Boolean(item));
    return { templates, next: rows.data.length > PUBLIC_TEMPLATE_PAGE_SIZE ? data.offset + PUBLIC_TEMPLATE_PAGE_SIZE : null, categories: categories.data ?? [] };
  });

/** One published template for the editor; null when the address names none. */
export const getEditableTemplate = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({ id: z.string().max(80) }).parse(input))
  .handler(async ({ data }): Promise<EditorTemplate | null> => {
    const server = await import("./editable-templates.server");
    const row = await server.readPublishedTemplate(data.id);
    if (!row) return null;
    const [dto, download, share] = await Promise.all([server.publicTemplateDto(row, true), server.templatePermission(row.id, "download"), server.templatePermission(row.id, "share")]);
    if (!dto?.imageUrl) return null;
    return { id: dto.id, names: dto.names, width: dto.width, height: dto.height, imageUrl: dto.imageUrl, sourceKey: server.templateSourceKey(row), download, share };
  });

/**
 * Asked at the moment of every download or share: current delivery mode, the template's own
 * permission and the marking rule of the template picture. Receives no customer content.
 */
export const authorizeTemplateDelivery = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({ id: z.string().uuid(), action: z.enum(["download", "share"]) }).parse(input))
  .handler(async ({ data }): Promise<TemplateDelivery> => {
    const server = await import("./editable-templates.server");
    const permission = await server.templatePermission(data.id, data.action);
    if (!permission.allowed) return { mode: "held", hold: null, reason: permission.reason ?? "unavailable" };
    const row = await server.readPublishedTemplate(data.id);
    if (!row) return { mode: "held", hold: null, reason: "unavailable" };
    const hold = await server.templateHold(row);
    if (hold) return { mode: "held", hold };
    return { mode: "browser", sourceKey: server.templateSourceKey(row) };
  });
