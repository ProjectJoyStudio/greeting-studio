import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import { z } from "zod";

import type { CatalogModel, CatalogSyncState } from "./catalog";
import type { CustomGeneratorRecord } from "./custom";
import type { GeneratorControlSettings } from "./settings";
import { safeGeneratorDiagnostic } from "./diagnostics";

type AdminContext = {
  supabase: {
    rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown }>;
  } & Record<string, unknown>;
  userId: string;
};

async function assertAdmin(context: AdminContext): Promise<void> {
  const { data } = await context.supabase.rpc("is_admin", { _user_id: context.userId });
  if (data !== true) throw new Error("forbidden");
}

/** Current generator control settings. */
export const loadGeneratorSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<GeneratorControlSettings> => {
    await assertAdmin(context as never);
    const { readGeneratorSettings } = await import("./settings.server");
    return readGeneratorSettings(context.supabase as never);
  });

/**
 * Stores the settings. They apply to NEW jobs only; running jobs continue.
 * Assignments, load participation and capacity limits need a Super Admin;
 * every routing change is written to the audit log.
 */
export const saveGeneratorSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { settings: unknown }) => input)
  .handler(async ({ data, context }): Promise<GeneratorControlSettings> => {
    await assertAdmin(context as never);
    const { readGeneratorSettings, writeGeneratorSettings } = await import("./settings.server");
    const { readCustomGenerators } = await import("./custom.server");
    const { generatorChanges, mergeGeneratorSettings } = await import("./settings");
    const { invalidateGeneratorSettings } = await import("./runtime.server");
    const before = await readGeneratorSettings(context.supabase as never);
    const wanted = mergeGeneratorSettings(data.settings, await readCustomGenerators(context.supabase as never));
    // Archive and removal have their own confirmed actions; an ordinary save
    // can neither set nor clear them.
    for (const [key, entry] of Object.entries(wanted.generators)) {
      const kept = before.generators[key];
      entry.archived = kept?.archived === true;
      entry.removed = kept?.removed === true;
      if (kept?.removedNote) entry.removedNote = kept.removedNote; else delete entry.removedNote;
    }
    for (const fn of Object.values(wanted.functions)) {
      for (const key of [fn.primary, fn.backup, ...fn.additional]) {
        if (key && (wanted.generators[key]?.archived || wanted.generators[key]?.removed)) {
          throw new Error("An archived or removed model cannot be assigned. Restore it from the archive first.");
        }
      }
    }
    if (
      generatorChanges(before, wanted).some((c) => c.superAdminOnly) &&
      !(await isSuperAdmin(context as never))
    ) {
      throw new Error("Only a Super Admin can change generator assignments, load participation or capacity limits.");
    }
    const saved = await writeGeneratorSettings(
      wanted,
      context.userId,
      context.supabase as never,
    );
    invalidateGeneratorSettings();
    const changes = generatorChanges(before, saved);
    if (changes.length) {
      try {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { error } = await supabaseAdmin.from("admin_audit_log").insert(
          changes.map((c) => ({
            actor_user_id: context.userId,
            action: `generator.pool_${c.action}`,
            entity_type: c.action === "enable" || c.action === "disable" || c.action === "capacity" ? "generator_model" : c.action === "provider_limit" ? "generator_provider" : "generator_function",
            entity_id: c.target,
            previous_data: (c.previous ?? null) as never,
            new_data: (c.next ?? null) as never,
          })),
        );
        if (error) console.error("Generator audit entries were not written:", error);
      } catch (err) {
        console.error("Generator audit entries were not written:", err);
      }
    }
    return saved;
  });

/** Occupancy status of the generators, from the shared capacity records only. */
export const loadGeneratorStatuses = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{
    ok: boolean;
    busy: Record<string, "paused" | "full" | "provider_full">;
    active: Record<string, number>;
    waiting: Record<string, number>;
  }> => {
    await assertAdmin(context as never);
    try {
      const { generatorStatuses } = await import("./runtime.server");
      return { ok: true, ...(await generatorStatuses()) };
    } catch (err) {
      console.error("Generator occupancy could not be read:", err);
      return { ok: false, busy: {}, active: {}, waiting: {} };
    }
  });

// --- archive and removal of discontinued models -----------------------------

export type LifecycleResult =
  | { ok: true; settings: GeneratorControlSettings }
  | { ok: false; code: string };

async function lifecycle(
  context: AdminContext,
  run: (api: typeof import("./lifecycle.server")) => Promise<GeneratorControlSettings>,
): Promise<LifecycleResult> {
  if (!(await isSuperAdmin(context))) return { ok: false, code: "forbidden" };
  const api = await import("./lifecycle.server");
  try {
    const settings = await run(api);
    const { invalidateGeneratorSettings } = await import("./runtime.server");
    invalidateGeneratorSettings();
    return { ok: true, settings };
  } catch (err) {
    if (err instanceof api.LifecycleError) return { ok: false, code: err.code };
    console.error("Generator lifecycle change failed:", err);
    return { ok: false, code: "storage_unavailable" };
  }
}

const lifecycleKey = z.object({ key: z.string().min(1).max(80) });

/** Puts a still-usable model into the archive, or takes it back out. */
export const setGeneratorArchivedState = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => lifecycleKey.extend({ archived: z.boolean() }).parse(input))
  .handler(async ({ data, context }): Promise<LifecycleResult> =>
    lifecycle(context as never, (api) => api.setGeneratorArchived(data.key, data.archived, context.userId)));

/** Removes a model the provider discontinued for good. Orders and files stay. */
export const removeDiscontinuedGeneratorModel = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => lifecycleKey.extend({ statement: z.string().max(300) }).parse(input))
  .handler(async ({ data, context }): Promise<LifecycleResult> =>
    lifecycle(context as never, (api) => api.removeDiscontinuedGenerator(data.key, data.statement, context.userId)));

/** What the stored provider listings say about discontinued models. */
export const loadGeneratorDiscontinuations = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<Record<string, { status: "deprecated" | "retired"; note: string | null }>> => {
    await assertAdmin(context as never);
    try {
      const { readDiscontinuations } = await import("./lifecycle.server");
      return await readDiscontinuations();
    } catch (err) {
      console.error("Discontinuation notes could not be read:", err);
      return {};
    }
  });

/** Lightweight availability check of one engine. Never exposes credentials. */
export const checkGenerator = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { key: string }) => input)
  .handler(async ({ data, context }) => {
    await assertAdmin(context as never);
    const { checkGeneratorConnection } = await import("./settings.server");
    try {
      return await checkGeneratorConnection(data.key, context.supabase as never);
    } catch (err) {
      return {
        state: "error" as const,
        code: "backend_check_failed",
        detail: safeGeneratorDiagnostic(err),
      };
    }
  });


// --- administrator-added models -------------------------------------------

async function isSuperAdmin(context: AdminContext): Promise<boolean> {
  const { data } = await context.supabase.rpc("is_super_admin", { _user_id: context.userId });
  return data === true;
}

export type CustomGeneratorResult =
  | { ok: true; model: CustomGeneratorRecord }
  | { ok: false; code: string };

/** Runs one model-management write; only a Super Admin gets past the first line. */
async function manage(
  context: AdminContext,
  run: (api: typeof import("./custom.server")) => Promise<CustomGeneratorRecord>,
): Promise<CustomGeneratorResult> {
  if (!(await isSuperAdmin(context))) return { ok: false, code: "forbidden" };
  const api = await import("./custom.server");
  try {
    const model = await run(api);
    const { invalidateGeneratorSettings } = await import("./runtime.server");
    invalidateGeneratorSettings();
    return { ok: true, model };
  } catch (err) {
    if (err instanceof api.CustomGeneratorError) return { ok: false, code: err.code };
    console.error("Generator model change failed:", err);
    return { ok: false, code: "storage_unavailable" };
  }
}

/** Added models, readable by every administrator; `canManage` is Super Admin only. */
export const loadCustomGenerators = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ models: CustomGeneratorRecord[]; canManage: boolean }> => {
    await assertAdmin(context as never);
    const { readCustomGenerators } = await import("./custom.server");
    const [models, canManage] = await Promise.all([
      readCustomGenerators(context.supabase),
      isSuperAdmin(context as never),
    ]);
    return { models, canManage };
  });

const modelInput = z.object({
  key: z.string().regex(/^cx_[a-z0-9]{8,40}$/).optional(),
  provider: z.string().min(1).max(40),
  model: z.string().min(3).max(200),
  displayName: z.string().min(1).max(120),
  capability: z.string().min(1).max(60),
  functions: z.array(z.string().min(1).max(80)).max(40),
  costUsd: z.number().nonnegative().max(100000).nullable(),
  fromCatalog: z.boolean().optional(),
});

/** Adds or edits a model. It is always stored switched off for customer jobs. */
export const saveCustomGeneratorModel = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => modelInput.parse(input))
  .handler(async ({ data, context }): Promise<CustomGeneratorResult> =>
    manage(context as never, (api) => api.saveCustomGenerator(data, context.userId)));

const keyInput = z.object({ key: z.string().regex(/^cx_[a-z0-9]{8,40}$/) });

/** Explicit activation or deactivation for NEW customer jobs. */
export const setCustomGeneratorModelActive = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => keyInput.extend({ active: z.boolean() }).parse(input))
  .handler(async ({ data, context }): Promise<CustomGeneratorResult> =>
    manage(context as never, (api) => api.setCustomGeneratorActive(data.key, data.active, context.userId)));

/** Retires a model for new jobs; its key stays in the history of past orders. */
export const retireCustomGeneratorModel = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => keyInput.parse(input))
  .handler(async ({ data, context }): Promise<CustomGeneratorResult> =>
    manage(context as never, (api) => api.retireCustomGenerator(data.key, context.userId)));

// --- provider catalog ------------------------------------------------------


export type CatalogView = {
  models: CatalogModel[];
  sync: CatalogSyncState[];
  /** Automatic refresh settings; null for administrators who cannot manage. */
  schedule: { enabled: boolean; intervalHours: number; secretSet: boolean } | null;
};

/** The stored catalog snapshot. Reading it never contacts a provider. */
export const loadGeneratorCatalog = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<CatalogView> => {
    await assertAdmin(context as never);
    const api = await import("./catalog.server");
    const [view, canManage] = await Promise.all([api.readCatalog(context.supabase), isSuperAdmin(context as never)]);
    return { ...view, schedule: canManage ? await api.readCatalogSchedule() : null };
  });

export type CatalogActionResult = { ok: true; found?: number } | { ok: false; code: string };

async function catalogAction(
  context: AdminContext,
  run: (api: typeof import("./catalog.server")) => Promise<number | void>,
): Promise<CatalogActionResult> {
  if (!(await isSuperAdmin(context))) return { ok: false, code: "forbidden" };
  const api = await import("./catalog.server");
  try {
    const found = await run(api);
    return typeof found === "number" ? { ok: true, found } : { ok: true };
  } catch (err) {
    if (err instanceof api.CatalogError) return { ok: false, code: err.code };
    console.error("Generator catalog action failed:", safeGeneratorDiagnostic(err));
    return { ok: false, code: "provider_unavailable" };
  }
}

const providerInput = z.object({ provider: z.enum(["Replicate", "Runware", "Lovable AI", "ElevenLabs"]) });

/** Manual refresh of one provider's listing (metadata requests only). */
export const refreshGeneratorCatalog = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => providerInput.parse(input))
  .handler(async ({ data, context }): Promise<CatalogActionResult> =>
    catalogAction(context as never, async (api) => {
      const state = await api.syncProvider(data.provider, context.userId);
      if (state.lastError && state.lastAttemptAt !== state.lastSuccessAt) throw new api.CatalogError(state.lastError.split(":")[0] ?? "provider_unavailable");
      return state.modelCount;
    }));

/** Name search at a provider that offers one; finds are added to the snapshot. */
export const searchGeneratorCatalog = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => providerInput.extend({ query: z.string().min(2).max(80) }).parse(input))
  .handler(async ({ data, context }): Promise<CatalogActionResult> =>
    catalogAction(context as never, (api) => api.searchProvider(data.provider, data.query)));

/** Loads the published input schema of one Replicate model. */
export const loadGeneratorModelDetails = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ model: z.string().min(3).max(200) }).parse(input))
  .handler(async ({ data, context }): Promise<CatalogActionResult> =>
    catalogAction(context as never, async (api) => {
      if (!(await api.loadReplicateDetails(data.model))) throw new api.CatalogError("model_not_found");
    }));

/** Automatic refresh switch and interval. Creating the schedule itself is a separate owner step. */
export const saveGeneratorCatalogSchedule = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ enabled: z.boolean(), intervalHours: z.number().int().min(6).max(720) }).parse(input))
  .handler(async ({ data, context }): Promise<CatalogActionResult> =>
    catalogAction(context as never, async (api) => {
      await api.saveCatalogSchedule(data.enabled, data.intervalHours, context.userId);
    }));
