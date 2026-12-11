// Website Design Studio server functions. The public read needs no account and
// returns only the theme on air; every management function authorizes the
// caller on the server (Super Admin, or the one manage_site_design permission).
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  BACKGROUND_MAX_BYTES, DECORATION_MAX_BYTES, GENERATION_ASPECTS, GENERATION_PROMPT_MAX, NO_SITE_DESIGN_RIGHTS,
  THEME_CATEGORIES, THEME_NAME_MAX, readThemeDesign, siteDesignErrorCode,
  type AssetLifecycleReport, type BackgroundRemovalOutcome, type BackgroundStatus, type DesignAsset, type GeneratorInfo, type LibraryDecoration, type SiteDesignErrorCode, type SiteDesignPublic, type SiteDesignRights,
  type SiteDesignSettings, type SiteTheme,
} from "./model";
import { FORMAT_CHOICES, GENERATION_TASKS, QUALITY_PREFERENCES, SIZE_PREFERENCES, TRANSPARENCY_CHOICES } from "./routing";

type Failure = { ok: false; code: SiteDesignErrorCode };
const failure = (err: unknown): Failure => ({ ok: false, code: siteDesignErrorCode(err instanceof Error ? err.message : "") });
const access = () => import("./access.server");
const id = z.string().uuid();
const base64 = (maxBytes: number) => z.string().min(8).max(Math.ceil(maxBytes / 3) * 4 + 8);
const tags = z.array(z.string().max(40)).max(12);

/** The theme visitors see now. Null = the standard Project Joy appearance. */
export const loadSiteDesign = createServerFn({ method: "GET" }).handler(async (): Promise<SiteDesignPublic | null> => {
  try {
    return await (await import("./themes.server")).activeSiteDesign();
  } catch (err) {
    console.error("Website design could not be read:", err);
    return null;
  }
});

/** The caller's own rights, for showing or hiding the admin entry. */
export const loadMySiteDesignRights = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<SiteDesignRights> => {
    try {
      return await (await access()).siteDesignRights(context.userId);
    } catch {
      return NO_SITE_DESIGN_RIGHTS;
    }
  });

export interface StudioState {
  rights: SiteDesignRights;
  settings: SiteDesignSettings;
  themes: SiteTheme[];
  live: { id: string; via: "schedule" | "manual" } | null;
  library: LibraryDecoration[];
  backgrounds: DesignAsset[];
}

/** Everything the studio shows on opening. Nothing is generated, checked at a provider or changed. */
export const loadStudio = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<({ ok: true } & StudioState) | Failure> => {
    try {
      const rights = await (await access()).requireSiteDesign(context.userId, "view");
      const [themes, library, backgrounds] = await Promise.all([
        (await import("./themes.server")).listThemes(),
        (await import("./library.server")).listLibrary(),
        (await import("./assets.server")).listAssets("background"),
      ]);
      return { ok: true, rights, settings: themes.settings, themes: themes.themes, live: themes.live, library, backgrounds };
    } catch (err) {
      return failure(err);
    }
  });

// ---- Settings and the permission ---------------------------------------------

export const saveSiteDesignSettingsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    enabled: z.boolean(), showHome: z.boolean(), showInfo: z.boolean(), showCabinet: z.boolean(), animations: z.boolean(),
  }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true; settings: SiteDesignSettings } | Failure> => {
    try {
      await (await access()).requireSiteDesign(context.userId, "settings");
      return { ok: true, settings: await (await import("./themes.server")).saveSiteDesignSettings(context.userId, data) };
    } catch (err) {
      return failure(err);
    }
  });

export type SiteDesignGrantRow = { userId: string; email: string | null; role: string; granted: boolean };

/** Super Admin only: who holds the one studio permission. */
export const loadSiteDesignGrants = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ ok: boolean; rows: SiteDesignGrantRow[] }> => {
    try {
      const api = await access();
      if (!(await api.siteDesignRights(context.userId)).superAdmin) return { ok: false, rows: [] };
      const rows = await api.listSiteDesignGrants();
      return { ok: true, rows: rows.map((r) => ({ userId: r.userId, email: r.email, role: r.role, granted: r.permissions.length > 0 })) };
    } catch {
      return { ok: false, rows: [] };
    }
  });

/** Grants or revokes the studio permission. Only a Super Admin, never for their own account. */
export const setSiteDesignGrantFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ userId: id, grant: z.boolean() }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true } | Failure> => {
    try {
      const api = await access();
      if (!(await api.siteDesignRights(context.userId)).superAdmin) {
        await api.audit(context.userId, "access_denied", "site_design_settings", null, null, { attempted: "grant", result: "refused" });
        throw new Error("forbidden");
      }
      if (data.userId === context.userId) throw new Error("self_grant");
      await api.setSiteDesignGrant(context.userId, data.userId, data.grant);
      return { ok: true };
    } catch (err) {
      return failure(err);
    }
  });

// ---- Shared decoration library -------------------------------------------------

type LibraryResult = { ok: true; library: LibraryDecoration[]; id?: string } | Failure;

async function library(userId: string, attempted: string, run: (api: typeof import("./library.server")) => Promise<string | void>): Promise<LibraryResult> {
  try {
    await (await access()).requireSiteDesign(userId, attempted);
    const api = await import("./library.server");
    const created = await run(api);
    return { ok: true, library: await api.listLibrary(), ...(created ? { id: created } : {}) };
  } catch (err) {
    return failure(err);
  }
}

export const uploadDecorationFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ name: z.string().max(120), category: z.string().max(40), tags, dataBase64: base64(DECORATION_MAX_BYTES) }).parse(input))
  .handler(async ({ data, context }): Promise<LibraryResult> => library(context.userId, "decoration_upload", async (api) => {
    const { bytesOfBase64 } = await import("./files.server");
    return api.addDecoration({ actor: context.userId, name: data.name, category: data.category, tags: data.tags, bytes: bytesOfBase64(data.dataBase64, DECORATION_MAX_BYTES), origin: "upload" });
  }));

export const updateDecorationFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id, name: z.string().max(120).optional(), category: z.string().max(40).optional(), tags: tags.optional(), enabled: z.boolean().optional() }).parse(input))
  .handler(async ({ data, context }): Promise<LibraryResult> => library(context.userId, "decoration_edit", (api) => api.updateDecorationInfo(context.userId, data.id, {
    ...(data.name !== undefined ? { name: data.name } : {}), ...(data.category !== undefined ? { category: data.category } : {}),
    ...(data.tags !== undefined ? { tags: data.tags } : {}), ...(data.enabled !== undefined ? { enabled: data.enabled } : {}),
  })));

/** "Сохранить изменения" (replace) or "Сохранить как новое украшение" (new) from the original-image editor. */
export const saveEditedDecorationFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id, mode: z.enum(["replace", "new"]), name: z.string().max(120), dataBase64: base64(DECORATION_MAX_BYTES) }).parse(input))
  .handler(async ({ data, context }): Promise<LibraryResult> => library(context.userId, "decoration_original_edit", async (api) => {
    const { bytesOfBase64 } = await import("./files.server");
    return api.saveEditedDecoration(context.userId, data.id, bytesOfBase64(data.dataBase64, DECORATION_MAX_BYTES), data.mode, data.name);
  }));

export const deleteDecorationFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id }).parse(input))
  .handler(async ({ data, context }): Promise<LibraryResult> => library(context.userId, "decoration_delete", (api) => api.deleteDecoration(context.userId, data.id)));

/** The stored picture itself, for the editor (a signed address cannot be drawn on and saved). */
export const loadEditorImageFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ source: z.enum(["decoration", "generated"]), id }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true; dataBase64: string; mime: string; name: string } | Failure> => {
    try {
      await (await access()).requireSiteDesign(context.userId, "editor_open");
      const file = data.source === "decoration"
        ? await (await import("./library.server")).decorationBytes(data.id)
        : await (await import("./assets.server")).generatedBytes(data.id);
      const { base64OfBytes } = await import("./files.server");
      return { ok: true, dataBase64: base64OfBytes(file.bytes), mime: file.mime, name: file.name };
    } catch (err) {
      return failure(err);
    }
  });

// ---- Themes ---------------------------------------------------------------------

type ThemesResult = { ok: true; themes: SiteTheme[]; settings: SiteDesignSettings; live: StudioState["live"]; id?: string } | Failure;

async function themes(userId: string, attempted: string, run: (api: typeof import("./themes.server")) => Promise<string | void>): Promise<ThemesResult> {
  try {
    await (await access()).requireSiteDesign(userId, attempted);
    const api = await import("./themes.server");
    const created = await run(api);
    return { ok: true, ...(await api.listThemes()), ...(created ? { id: created } : {}) };
  } catch (err) {
    return failure(err);
  }
}

/** "Сохранить черновик". */
export const saveThemeDraftFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => {
    const v = z.object({ id: id.nullable(), name: z.string().max(THEME_NAME_MAX), category: z.enum(THEME_CATEGORIES), design: z.unknown() }).parse(input);
    return { ...v, design: readThemeDesign(v.design) };
  })
  .handler(async ({ data, context }): Promise<ThemesResult> => themes(context.userId, "theme_save", async (api) => (await api.saveThemeDraft(context.userId, data)).id));

export const themeActionFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id, action: z.enum(["duplicate", "delete", "publish", "apply_changes"]) }).parse(input))
  .handler(async ({ data, context }): Promise<ThemesResult> => themes(context.userId, `theme_${data.action}`, async (api) => {
    if (data.action === "duplicate") return (await api.duplicateTheme(context.userId, data.id)).id;
    if (data.action === "delete") return api.deleteTheme(context.userId, data.id);
    if (data.action === "publish") return api.publishTheme(context.userId, data.id);
    return api.applyThemeChanges(context.userId, data.id);
  }));

/** "Вернуть стандартное оформление". */
export const restoreStandardFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ThemesResult> => themes(context.userId, "restore_standard", (api) => api.restoreStandard(context.userId)));

export const saveThemeScheduleFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    id, enabled: z.boolean(), startsAt: z.string().datetime().nullable(), endsAt: z.string().datetime().nullable(),
    timezone: z.string().max(64).nullable(), recurrence: z.enum(["none", "yearly"]), priority: z.number().int().min(0).max(100),
  }).parse(input))
  .handler(async ({ data, context }): Promise<ThemesResult> => themes(context.userId, "schedule", (api) => api.saveThemeSchedule(context.userId, data.id, {
    enabled: data.enabled, startsAt: data.startsAt, endsAt: data.endsAt, timezone: data.timezone, recurrence: data.recurrence, priority: data.priority,
  })));

/** Addresses of the files a draft uses, for the editor and the preview. Changes nothing. */
export const resolveDesignFilesFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => readThemeDesign(z.object({ design: z.unknown() }).parse(input).design))
  .handler(async ({ data, context }): Promise<{ ok: true; urls: Record<string, string>; backgroundUrl: string | null; missing: string[] } | Failure> => {
    try {
      await (await access()).requireSiteDesign(context.userId, "preview");
      return { ok: true, ...(await (await import("./themes.server")).resolveDesignFiles(data)) };
    } catch (err) {
      return failure(err);
    }
  });

// ---- Backgrounds and the generator -------------------------------------------------

type AssetsResult = { ok: true; backgrounds: DesignAsset[]; generated: DesignAsset[]; library?: LibraryDecoration[]; id?: string } | Failure;

async function assets(userId: string, attempted: string, run: (api: typeof import("./assets.server")) => Promise<string | void>, withLibrary = false): Promise<AssetsResult> {
  try {
    await (await access()).requireSiteDesign(userId, attempted);
    const api = await import("./assets.server");
    const created = await run(api);
    const [backgrounds, generated] = await Promise.all([api.listAssets("background"), api.listAssets("generated")]);
    return {
      ok: true, backgrounds, generated,
      ...(withLibrary ? { library: await (await import("./library.server")).listLibrary() } : {}),
      ...(created ? { id: created } : {}),
    };
  } catch (err) {
    return failure(err);
  }
}

export const loadGeneratorFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ ok: true; info: GeneratorInfo; generated: DesignAsset[] } | Failure> => {
    try {
      await (await access()).requireSiteDesign(context.userId, "generator_view");
      const api = await import("./assets.server");
      const info = await (await import("./generator-config.server")).generatorInfo(context.userId);
      return { ok: true, info, generated: await api.listAssets("generated") };
    } catch (err) {
      return failure(err);
    }
  });

export const uploadBackgroundFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ name: z.string().max(120), dataBase64: base64(BACKGROUND_MAX_BYTES) }).parse(input))
  .handler(async ({ data, context }): Promise<AssetsResult> => assets(context.userId, "background_upload", async (api) => {
    const { bytesOfBase64 } = await import("./files.server");
    return api.uploadBackground(context.userId, data.name, bytesOfBase64(data.dataBase64, BACKGROUND_MAX_BYTES));
  }));

export const removeBackgroundFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id }).parse(input))
  .handler(async ({ data, context }): Promise<AssetsResult> => assets(context.userId, "background_remove", (api) => api.removeBackground(context.userId, data.id)));

/**
 * One approved generation request = one picture. The server recomputes the
 * proposal and sends nothing when it differs from the approved one. Never
 * publishes anything.
 */
export const generateDesignImageFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    prompt: z.string().trim().min(3).max(GENERATION_PROMPT_MAX),
    task: z.object({
      task: z.enum(GENERATION_TASKS), aspect: z.enum([...GENERATION_ASPECTS, "auto"]), format: z.enum(FORMAT_CHOICES),
      transparency: z.enum(TRANSPARENCY_CHOICES).nullable(), size: z.enum(SIZE_PREFERENCES), quality: z.enum(QUALITY_PREFERENCES),
      count: z.number().int().min(1).max(4),
    }),
    mode: z.enum(["auto", "manual"]), manualKey: z.string().min(1).max(80).nullable(),
    approvedPrimary: z.string().min(1).max(80), approvedFallbacks: z.array(z.string().min(1).max(80)).max(4),
    acceptAlternative: z.boolean(), confirmUnverified: z.boolean(),
    setId: id.nullable(), setIndex: z.number().int().min(1).max(4), setTotal: z.number().int().min(1).max(4), attemptId: id,
  }).parse(input))
  .handler(async ({ data, context }): Promise<AssetsResult> => assets(context.userId, "generate", (api) => api.generateDesignImage(context.userId, data)));

type BackgroundManagerResult = { ok: true; backgrounds: DesignAsset[]; statuses: Record<string, BackgroundStatus>; outcome?: BackgroundRemovalOutcome } | Failure;

/** Where each background is used and whether it may be removed for good. Reads records only. */
export const loadBackgroundManagerFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<BackgroundManagerResult> => {
    try {
      await (await access()).requireSiteDesign(context.userId, "background_manage_view");
      const [backgrounds, statuses] = await Promise.all([
        (await import("./assets.server")).listAssets("background"),
        (await import("./background-removal.server")).backgroundStatuses(),
      ]);
      return { ok: true, backgrounds, statuses };
    } catch (err) {
      return failure(err);
    }
  });

/**
 * "Удалить из библиотеки и хранилищ": permanent removal of ONE unused studio
 * background from R2 and B2. The typed word DELETE is checked here too. The
 * answer says exactly what happened; nothing is reported as deleted unless
 * both storage areas were proven empty.
 */
export const deleteBackgroundFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id, confirmation: z.string().max(20) }).parse(input))
  .handler(async ({ data, context }): Promise<BackgroundManagerResult> => {
    try {
      await (await access()).requireSiteDesign(context.userId, "background_delete");
      const api = await import("./background-removal.server");
      const outcome = await api.deleteBackground(context.userId, data.id, data.confirmation);
      const [backgrounds, statuses] = await Promise.all([(await import("./assets.server")).listAssets("background"), api.backgroundStatuses()]);
      return { ok: true, backgrounds, statuses, outcome };
    } catch (err) {
      return failure(err);
    }
  });

export const settleGeneratedFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    id, action: z.enum(["library", "background", "discard"]), name: z.string().max(120), category: z.string().max(40), tags,
    editedBase64: base64(DECORATION_MAX_BYTES).nullable(),
  }).parse(input))
  .handler(async ({ data, context }): Promise<AssetsResult> => assets(context.userId, `generated_${data.action}`, async (api) => {
    if (data.action === "discard") return api.discardGenerated(context.userId, data.id);
    if (data.action === "background") return api.saveGeneratedAsBackground(context.userId, data.id, data.name);
    const { bytesOfBase64 } = await import("./files.server");
    return api.saveGeneratedToLibrary(context.userId, data.id, {
      name: data.name, category: data.category, tags: data.tags,
      edited: data.editedBase64 ? bytesOfBase64(data.editedBase64, DECORATION_MAX_BYTES) : null,
    });
  }, true));

/**
 * Changes which registered model serves website design, in the central
 * generator configuration. Needs studio access AND the central permission for
 * replacing a function's main generator; other products' routing is untouched.
 */
export const assignSiteDesignGeneratorFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ primary: z.string().min(1).max(80).nullable(), backup: z.string().min(1).max(80).nullable() }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true; info: GeneratorInfo } | Failure> => {
    try {
      await (await access()).requireSiteDesign(context.userId, "generator_assign");
      const api = await import("./generator-config.server");
      await api.assignSiteDesignGenerator(context.userId, data);
      return { ok: true, info: await api.generatorInfo(context.userId) };
    } catch (err) {
      return failure(err);
    }
  });

/** Which stored studio files are temporary and unused, and which are protected. Read-only; nothing is deleted. */
export const loadAssetLifecycleFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ ok: true; report: AssetLifecycleReport } | Failure> => {
    try {
      await (await access()).requireSiteDesign(context.userId, "lifecycle_view");
      return { ok: true, report: await (await import("./lifecycle.server")).assetLifecycleReport() };
    } catch (err) {
      return failure(err);
    }
  });
