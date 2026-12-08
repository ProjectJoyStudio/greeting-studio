import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import { z } from "zod";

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

/** Stores the settings. They apply to NEW jobs only; running jobs continue. */
export const saveGeneratorSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { settings: unknown }) => input)
  .handler(async ({ data, context }): Promise<GeneratorControlSettings> => {
    await assertAdmin(context as never);
    const { writeGeneratorSettings } = await import("./settings.server");
    const { invalidateGeneratorSettings } = await import("./runtime.server");
    const saved = await writeGeneratorSettings(
      data.settings,
      context.userId,
      context.supabase as never,
    );
    invalidateGeneratorSettings();
    return saved;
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
