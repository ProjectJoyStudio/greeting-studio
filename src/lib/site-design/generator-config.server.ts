// The studio's view of the CENTRAL generator configuration for the function
// "site_design.image": what is assigned, which registered image models could
// be, what each is known to accept, and the one authorized way to change the
// assignment from the studio. No second configuration exists here, and no
// provider key is read or returned.
import { audit, service } from "./access.server";
import { replicateCapabilities, runwareCapabilities, unknownCapabilities, type ModelCapabilities } from "./capabilities";
import {
  GENERATION_ASPECTS, SITE_DESIGN_FUNCTION, type GenerationAspect, type GeneratorCandidate, type GeneratorChoice, type GeneratorInfo,
} from "./model";

type Size = { width: number; height: number };
export interface Engine { key: string; provider: string; model: string }

/**
 * Sizes a Project Joy adapter already sends to one exact Runware model (the
 * Memory Book design adapter). `ownOnly` = the model accepts only its own
 * sizes, so no other shape can be requested from it.
 */
const RUNWARE_OWN: Record<string, { sizes: Partial<Record<GenerationAspect, Size>>; ownOnly: boolean }> = {
  rw_nano_banana_pro: { sizes: { "3:4": { width: 928, height: 1152 } }, ownOnly: true },
  rw_recraft_v4_pro: { sizes: { "3:4": { width: 1792, height: 2432 } }, ownOnly: true },
  rw_seedream5_pro: { sizes: { "3:4": { width: 1024, height: 1360 } }, ownOnly: false },
};
/** Runware models the shared card-picture adapter already serves with the general size table. */
const RUNWARE_GENERAL_CONFIRMED = new Set(["rw_flux2_pro"]);

/** What each engine is known to accept. Reads stored metadata only; no provider is contacted. */
export async function capabilitiesFor(engines: Engine[]): Promise<Record<string, ModelCapabilities>> {
  const published = new Map<string, Record<string, { enum?: Array<string | number> }> | null>();
  const replicate = [...new Set(engines.filter((e) => e.provider === "Replicate").map((e) => e.model))];
  if (replicate.length) {
    try {
      const db = await service();
      const { data, error } = await db.from("generator_catalog_models").select("model_id, input_fields").eq("provider", "Replicate").in("model_id", replicate);
      if (error) throw error;
      for (const row of (data ?? []) as Array<{ model_id: string; input_fields: unknown }>) {
        published.set(row.model_id, row.input_fields && typeof row.input_fields === "object" ? (row.input_fields as Record<string, { enum?: Array<string | number> }>) : null);
      }
    } catch (err) {
      // An unreadable snapshot proves nothing: those models are shown as unconfirmed.
      console.error("Stored model descriptions could not be read:", err);
    }
  }
  const { runwareImageSize } = await import("@/lib/runware/runware.server");
  const general = Object.fromEntries(GENERATION_ASPECTS.map((a) => [a, runwareImageSize(a)])) as Record<GenerationAspect, Size>;
  const out: Record<string, ModelCapabilities> = {};
  for (const engine of engines) {
    if (engine.provider === "Replicate") out[engine.key] = replicateCapabilities(engine.key, published.get(engine.model) ?? null);
    else if (engine.provider === "Runware") {
      const own = RUNWARE_OWN[engine.key];
      out[engine.key] = runwareCapabilities(engine.key, { own: own?.sizes ?? {}, ownOnly: own?.ownOnly ?? false, general, generalConfirmed: RUNWARE_GENERAL_CONFIRMED.has(engine.key) });
    } else out[engine.key] = unknownCapabilities(engine.key);
  }
  return out;
}

async function central() {
  const [{ readGeneratorSettings }, { readCustomGenerators }, { functionsWith }] = await Promise.all([
    import("@/lib/admin/generators/settings.server"), import("@/lib/admin/generators/custom.server"), import("@/lib/admin/generators/custom"),
  ]);
  const custom = await readCustomGenerators();
  const settings = await readGeneratorSettings();
  const fn = functionsWith(custom).find((f) => f.id === SITE_DESIGN_FUNCTION);
  const current = settings.functions[SITE_DESIGN_FUNCTION];
  if (!fn || !current) throw new Error("unavailable");
  return { custom, settings, fn, current };
}

async function mayAssign(userId: string) {
  const [{ generatorRights }, { holds }] = await Promise.all([import("@/lib/admin/generators/permissions.server"), import("@/lib/admin/generators/permissions")]);
  const rights = await generatorRights(userId);
  return { rights, allowed: holds(rights, "generator_primary") };
}

/**
 * Active health restrictions of the incident monitoring. An unreadable list
 * restricts nothing here: the shared capacity records refuse a place on a
 * restricted model by themselves.
 */
async function restrictions(): Promise<{ models: Set<string>; providers: Set<string> }> {
  const out = { models: new Set<string>(), providers: new Set<string>() };
  try {
    const db = await service();
    const { data, error } = await db.from("generator_restrictions").select("scope, target").is("lifted_at", null);
    if (error) return out;
    for (const row of (data ?? []) as Array<{ scope: string; target: string }>) (row.scope === "provider" ? out.providers : out.models).add(row.target);
  } catch { /* see above */ }
  return out;
}

/** The provider and model identifier of every registered candidate, for the one place that sends a request. */
export async function siteDesignEngines(): Promise<Record<string, Engine>> {
  const { fn } = await central();
  return Object.fromEntries(fn.candidates.map((c) => [c.key, { key: c.key, provider: c.provider, model: c.model }]));
}

/** What the central configuration has for website design, and what could be chosen. Changes nothing. */
export async function generatorInfo(userId: string): Promise<GeneratorInfo> {
  const { custom, settings, fn, current } = await central();
  const { dispatchPool, generatorInService } = await import("@/lib/admin/generators/settings");
  const capabilities = await capabilitiesFor(fn.candidates);
  const health = await restrictions();
  const reserves = current.additional.filter((k) => current.participating.includes(k));
  const candidates: GeneratorCandidate[] = fn.candidates.map((c) => {
    const added = custom.find((r) => r.key === c.key);
    return {
      key: c.key, label: added?.displayName || `${c.provider} · ${c.model}`, costUsd: added?.costUsd ?? null, provider: c.provider,
      assigned: current.primary === c.key ? "primary" : reserves.includes(c.key) ? "reserve" : current.backup === c.key ? "backup" : null,
      restricted: health.models.has(c.key) || health.providers.has(c.provider),
      inService: generatorInService(settings.generators[c.key]), capabilities: capabilities[c.key] ?? unknownCapabilities(c.key),
    };
  });
  const choice = (key: string | null): GeneratorChoice | null => {
    const found = key ? candidates.find((c) => c.key === key) : undefined;
    return found ? { key: found.key, label: found.label, costUsd: found.costUsd } : null;
  };
  let canAssign = false;
  try { canAssign = (await mayAssign(userId)).allowed; } catch { canAssign = false; }
  return {
    primary: choice(current.primary),
    reserves: reserves.map(choice).filter((c): c is GeneratorChoice => c !== null),
    backup: choice(current.backup),
    candidates,
    unavailable: dispatchPool(current, settings.generators).length ? null : current.primary ? "model_off" : "not_selected",
    canAssign,
  };
}

/**
 * Changes the main and the failure-reserve model of website design ONLY, in
 * the central configuration and through its own checked save. Needs the
 * central permission for replacing a function's main generator; the studio
 * permission alone does not allow it.
 */
export async function assignSiteDesignGenerator(actor: string, next: { primary: string | null; backup: string | null }): Promise<void> {
  let permission: Awaited<ReturnType<typeof mayAssign>>;
  try { permission = await mayAssign(actor); } catch { throw new Error("unavailable"); }
  if (!permission.allowed) {
    await audit(actor, "access_denied", "site_design_settings", null, null, { attempted: "generator_assign", result: "refused" });
    throw new Error("generator_forbidden");
  }
  const { custom, settings, fn, current } = await central();
  const { generatorChanges, generatorInService, mergeGeneratorSettings } = await import("@/lib/admin/generators/settings");
  if (next.primary !== null && next.primary === next.backup) throw new Error("bad_request");
  for (const key of [next.primary, next.backup]) {
    if (key === null) continue;
    if (!fn.candidates.some((c) => c.key === key)) throw new Error("bad_request");
    if (!generatorInService(settings.generators[key])) throw new Error("generator_not_in_service");
  }
  const wanted = { ...settings, functions: { ...settings.functions, [SITE_DESIGN_FUNCTION]: { ...current, primary: next.primary, backup: next.backup } } };
  // Whatever happens, no other product's routing may differ after this save.
  if (generatorChanges(settings, mergeGeneratorSettings(wanted, custom)).some((c) => c.target !== SITE_DESIGN_FUNCTION)) throw new Error("conflict");
  try {
    const { saveGeneratorSettingsAs } = await import("@/lib/admin/generators/settings.server");
    await saveGeneratorSettingsAs(wanted, actor, permission.rights);
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("Missing generator permission")) throw new Error("generator_forbidden");
    console.error("Website design generator assignment was not saved:", err);
    throw new Error("unavailable");
  }
  await audit(actor, "generator.assigned", "site_design_settings", null, { primary: current.primary, backup: current.backup }, next);
}
