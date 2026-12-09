import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import { z } from "zod";

import type { CatalogModel, CatalogSyncState } from "./catalog";
import type { CustomGeneratorRecord } from "./custom";
import type { GeneratorControlSettings } from "./settings";
import {
  GENERATOR_PERMISSIONS,
  NO_GENERATOR_RIGHTS,
  holds,
  mayViewGenerators,
  type GeneratorGrantRow,
  type GeneratorPermission,
  type GeneratorRights,
} from "./permissions";
import { safeGeneratorDiagnostic } from "./diagnostics";
import { MAX_WAIT_SECONDS, MIN_WAIT_SECONDS, isWaitLimitFunction, type WaitLimitRow } from "@/lib/generation-queue/wait-limits";

type AdminContext = {
  supabase: {
    rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown }>;
  } & Record<string, unknown>;
  userId: string;
};

/**
 * Who may open the generator configuration: a Super Admin, an Admin, or
 * support-level staff holding at least one generator permission. Checked on
 * the server for every read, so a hidden page is never the only barrier.
 */
async function assertAdmin(context: AdminContext): Promise<void> {
  if (!mayViewGenerators(await rightsOf(context))) throw new Error("forbidden");
}

/** Current generator control settings. */
export const loadGeneratorSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<GeneratorControlSettings> => {
    await assertAdmin(context as never);
    const { readGeneratorSettings } = await import("./settings.server");
    return readGeneratorSettings();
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
    // Read and written with the server's own access: the browser session can
    // no longer write this record, so the checks below cannot be bypassed.
    const before = await readGeneratorSettings();
    const wanted = mergeGeneratorSettings(data.settings, await readCustomGenerators());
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
    const needed = [...new Set(generatorChanges(before, wanted).map((c) => c.permission))];
    if (needed.length) {
      const rights = await rightsOf(context as never);
      const missing = needed.filter((permission) => !holds(rights, permission));
      if (missing.length) {
        throw new Error(`Missing generator permission: ${missing.join(", ")}. A Super Admin can grant it.`);
      }
    }
    const saved = await writeGeneratorSettings(wanted, context.userId);
    invalidateGeneratorSettings();
    const changes = generatorChanges(before, saved);
    if (changes.length) {
      try {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { error } = await supabaseAdmin.from("admin_audit_log").insert(
          changes.map((c) => ({
            actor_user_id: context.userId,
            action: `generator.pool_${c.action}`,
            entity_type: c.action === "enable" || c.action === "disable" || c.action === "capacity" || c.action === "song_languages" ? "generator_model" : c.action === "provider_limit" ? "generator_provider" : "generator_function",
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
  permission: GeneratorPermission,
  run: (api: typeof import("./lifecycle.server")) => Promise<GeneratorControlSettings>,
): Promise<LifecycleResult> {
  if (!(await allowed(context, permission))) return { ok: false, code: "forbidden" };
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
    lifecycle(context as never, "generator_archive", (api) => api.setGeneratorArchived(data.key, data.archived, context.userId)));

/** Removes a model the provider discontinued for good. Orders and files stay. */
export const removeDiscontinuedGeneratorModel = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => lifecycleKey.extend({ statement: z.string().max(300) }).parse(input))
  .handler(async ({ data, context }): Promise<LifecycleResult> =>
    lifecycle(context as never, "generator_removal", (api) => api.removeDiscontinuedGenerator(data.key, data.statement, context.userId)));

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
      return await checkGeneratorConnection(data.key);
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

/** Rights of the caller, read on the server for every request. */
async function rightsOf(context: AdminContext): Promise<GeneratorRights> {
  try {
    const { generatorRights } = await import("./permissions.server");
    return await generatorRights(context.userId);
  } catch (err) {
    console.error("Generator rights could not be read; nothing is allowed.", err);
    return NO_GENERATOR_RIGHTS;
  }
}

async function allowed(context: AdminContext, permission: GeneratorPermission): Promise<boolean> {
  return holds(await rightsOf(context), permission);
}

/** Runs one model-management write; it needs the model-registration permission. */
async function manage(
  context: AdminContext,
  permission: GeneratorPermission,
  run: (api: typeof import("./custom.server")) => Promise<CustomGeneratorRecord>,
): Promise<CustomGeneratorResult> {
  if (!(await allowed(context, permission))) return { ok: false, code: "forbidden" };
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

/** Added models, readable by every administrator, with the caller's own rights. */
export const loadCustomGenerators = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ models: CustomGeneratorRecord[]; rights: GeneratorRights }> => {
    await assertAdmin(context as never);
    const { readCustomGenerators } = await import("./custom.server");
    const [models, rights] = await Promise.all([
      readCustomGenerators(),
      rightsOf(context as never),
    ]);
    return { models, rights };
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
    manage(context as never, "generator_models", (api) => api.saveCustomGenerator(data, context.userId)));

const keyInput = z.object({ key: z.string().regex(/^cx_[a-z0-9]{8,40}$/) });

/** Explicit activation or deactivation for NEW customer jobs. */
export const setCustomGeneratorModelActive = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => keyInput.extend({ active: z.boolean() }).parse(input))
  .handler(async ({ data, context }): Promise<CustomGeneratorResult> =>
    manage(context as never, "generator_enable", (api) => api.setCustomGeneratorActive(data.key, data.active, context.userId)));

/** Retires a model for new jobs; its key stays in the history of past orders. */
export const retireCustomGeneratorModel = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => keyInput.parse(input))
  .handler(async ({ data, context }): Promise<CustomGeneratorResult> =>
    manage(context as never, "generator_models", (api) => api.retireCustomGenerator(data.key, context.userId)));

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

// --- delegated generator permissions ----------------------------------------

/** Every Admin and Editor with the generator permissions they hold. Super Admin only. */
export const loadGeneratorGrants = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ ok: boolean; rows: GeneratorGrantRow[] }> => {
    if (!(await isSuperAdmin(context as never))) return { ok: false, rows: [] };
    try {
      const { listGeneratorGrants } = await import("./permissions.server");
      return { ok: true, rows: await listGeneratorGrants() };
    } catch (err) {
      console.error("Generator permissions could not be listed:", err);
      return { ok: false, rows: [] };
    }
  });

/**
 * Grants or revokes one permission for one Admin. Only a Super Admin may do
 * this; a delegated user can never pass a permission on.
 */
export const setGeneratorGrantState = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    userId: z.string().uuid(),
    permission: z.enum(GENERATOR_PERMISSIONS),
    grant: z.boolean(),
  }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: boolean; code?: string }> => {
    if (!(await isSuperAdmin(context as never))) return { ok: false, code: "forbidden" };
    // Nobody edits their own record; a Super Admin holds everything anyway.
    if (data.userId === context.userId) return { ok: false, code: "forbidden" };
    try {
      const { setGeneratorGrant } = await import("./permissions.server");
      await setGeneratorGrant(context.userId, data.userId, data.permission, data.grant);
      return { ok: true };
    } catch (err) {
      console.error("Generator permission change failed:", err);
      return { ok: false, code: err instanceof Error && err.message === "not_staff" ? "not_staff" : "storage_unavailable" };
    }
  });

/** The caller's own generator rights — for showing or hiding the staff menu entry. */
export const loadMyGeneratorRights = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<GeneratorRights> => rightsOf(context as never));

/** How long each generation function may wait for a free generator. Super Admin only. */
export const loadQueueWaitLimits = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ ok: boolean; rows: WaitLimitRow[] }> => {
    if (!(await isSuperAdmin(context as never))) return { ok: false, rows: [] };
    try {
      const { readWaitLimits } = await import("@/lib/generation-queue/wait-limits.server");
      return { ok: true, rows: await readWaitLimits() };
    } catch (err) {
      console.error("Queue waiting limits could not be read:", err);
      return { ok: false, rows: [] };
    }
  });

/**
 * Changes the waiting limit of one function for requests accepted from now
 * on; requests already waiting keep their deadline. Super Admin only, audited.
 */
export const saveQueueWaitLimit = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    functionId: z.string().refine(isWaitLimitFunction),
    seconds: z.number().int().min(MIN_WAIT_SECONDS).max(MAX_WAIT_SECONDS),
  }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: boolean; rows: WaitLimitRow[]; code?: string }> => {
    if (!(await isSuperAdmin(context as never))) return { ok: false, rows: [], code: "forbidden" };
    try {
      const { saveWaitLimit } = await import("@/lib/generation-queue/wait-limits.server");
      return { ok: true, rows: await saveWaitLimit(context.userId, data.functionId, data.seconds) };
    } catch (err) {
      console.error("Queue waiting limit change failed:", err);
      return { ok: false, rows: [], code: "storage_unavailable" };
    }
  });
