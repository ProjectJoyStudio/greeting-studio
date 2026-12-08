// Shape of the generator control settings. Client-safe: types, defaults and
// merging only — no keys, no network calls.

import { functionsWith, generatorsWith, type CustomGeneratorRecord } from "./custom";
import { allowedMusicLanguages, musicGenerator, type SongLanguage } from "@/lib/music/generators";

export type ParallelJobs = "auto" | number;

export interface GeneratorEntrySettings {
  /** Disabled engines keep every setting; they are only skipped for NEW jobs. */
  enabled: boolean;
  parallel: ParallelJobs;
  /** Explicit Admin eligibility; never a pronunciation-quality guarantee. */
  songLanguages?: SongLanguage[];
}

export interface FunctionSettings {
  primary: string | null;
  /** null means "Backup Generator: Not selected". */
  backup: string | null;
  /** Only a genuine technical failure may hand a NEW request to the backup. */
  autoFailover: boolean;
  /**
   * Kept for stored settings written before additional generators existed;
   * it now simply mirrors "the function has additional generators".
   */
  loadDistribution: boolean;
  /**
   * Additional generators in priority order (the primary is priority 1).
   * Enabled ones share NEW jobs with the primary according to free capacity.
   */
  additional: string[];
}

export interface ProviderSettings {
  /** Parallel jobs shared by every model of one provider account. */
  parallel: ParallelJobs;
}

export interface GeneratorControlSettings {
  version: 1;
  generators: Record<string, GeneratorEntrySettings>;
  functions: Record<string, FunctionSettings>;
  providers: Record<string, ProviderSettings>;
}

/** Two entries with the same identity are one model and one provider capacity. */
export function generatorIdentity(gen: { provider: string; model: string; quality?: string }): string {
  return `${gen.provider}|${gen.model}|${gen.quality ?? ""}`;
}

/** Functions whose jobs follow their own order rules and take no additional generators. */
export const SINGLE_ROUTE_FUNCTIONS = ["shared_music.composition"];

/** The primary followed by the additional generators — the function's pool in priority order. */
export function poolOf(config: Pick<FunctionSettings, "primary" | "additional">): string[] {
  return [...new Set([...(config.primary ? [config.primary] : []), ...config.additional])];
}

export const GENERATOR_SETTINGS_KEY = "generator_control";

export function defaultGeneratorSettings(
  custom: CustomGeneratorRecord[] = [],
): GeneratorControlSettings {
  const generators: Record<string, GeneratorEntrySettings> = {};
  for (const gen of generatorsWith(custom)) {
    generators[gen.key] = {
      // An added model is on only by its own explicit Super Admin activation.
      enabled: gen.custom ? gen.custom.active && !gen.custom.retired : gen.defaultEnabled !== false,
      parallel: "auto",
      ...(musicGenerator(gen.key) ? { songLanguages: [] } : {}),
    };
  }
  const functions: Record<string, FunctionSettings> = {};
  for (const fn of functionsWith(custom)) {
    functions[fn.id] = {
      primary: fn.defaultPrimary,
      backup: fn.defaultBackup,
      autoFailover: fn.defaultAutoFailover,
      loadDistribution: false,
      additional: [],
    };
  }
  const providers: Record<string, ProviderSettings> = {};
  for (const gen of generatorsWith(custom)) providers[gen.provider] = { parallel: "auto" };
  return { version: 1, generators, functions, providers };
}

function parallelOf(value: unknown): ParallelJobs {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(500, Math.round(parsed)) : "auto";
}

/** Merges stored settings over the defaults, dropping anything unknown. */
export function mergeGeneratorSettings(
  stored: unknown,
  custom: CustomGeneratorRecord[] = [],
): GeneratorControlSettings {
  const base = defaultGeneratorSettings(custom);
  const functionDefs = functionsWith(custom);
  const customKeys = new Set(custom.map((r) => r.key));
  const raw = (stored ?? {}) as Partial<GeneratorControlSettings>;

  for (const [key, entry] of Object.entries(raw.generators ?? {})) {
    if (!base.generators[key]) continue;
    base.generators[key] = {
      // Stored JSON can never activate an added model; only its own record can.
      enabled: customKeys.has(key) ? base.generators[key]!.enabled : entry?.enabled !== false,
      parallel: parallelOf((entry as GeneratorEntrySettings)?.parallel),
      ...(musicGenerator(key) ? { songLanguages: allowedMusicLanguages(key, entry?.songLanguages) } : {}),
    };
  }

  for (const [id, entry] of Object.entries(raw.functions ?? {})) {
    const fn = functionDefs.find((f) => f.id === id);
    const current = base.functions[id];
    if (!fn || !current) continue;
    const valid = (key: unknown): string | null =>
      typeof key === "string" && fn.candidates.some((c) => c.key === key) ? key : null;
    // The stored configuration is the source of truth: when the entry exists,
    // an explicit "Not selected" stays "Not selected" and is never replaced by
    // the registry default.
    const storedPrimary = (entry as FunctionSettings)?.primary;
    const primary =
      storedPrimary === null || storedPrimary === undefined || typeof storedPrimary === "string"
        ? valid(storedPrimary)
        : current.primary;
    let backup = valid((entry as FunctionSettings)?.backup);
    if (backup === primary) backup = null;
    // Settings saved before additional generators existed: "share the load"
    // meant every candidate of the function, so that pool is kept as it was.
    const storedAdditional = (entry as FunctionSettings)?.additional;
    const legacyPool = (entry as FunctionSettings)?.loadDistribution === true && !Array.isArray(storedAdditional);
    const wanted: unknown[] = SINGLE_ROUTE_FUNCTIONS.includes(id)
      ? []
      : Array.isArray(storedAdditional)
        ? storedAdditional
        : legacyPool
          ? fn.candidates.map((c) => c.key)
          : [];
    const identityOf = (key: string) => {
      const gen = fn.candidates.find((c) => c.key === key);
      return gen ? generatorIdentity(gen) : key;
    };
    const taken = new Set<string>(primary ? [identityOf(primary)] : []);
    const additional: string[] = [];
    for (const item of wanted) {
      const key = valid(item);
      if (!key || key === primary) continue;
      // The same provider model twice adds no capacity, so it is listed once.
      const identity = identityOf(key);
      if (taken.has(identity)) continue;
      taken.add(identity);
      additional.push(key);
    }
    base.functions[id] = {
      primary,
      backup,
      autoFailover: (entry as FunctionSettings)?.autoFailover === true,
      loadDistribution: additional.length > 0,
      additional,
    };
  }

  for (const [provider, entry] of Object.entries(raw.providers ?? {})) {
    if (!base.providers[provider]) continue;
    base.providers[provider] = { parallel: parallelOf((entry as ProviderSettings)?.parallel) };
  }

  return base;
}

// --- what changed between two saved configurations -------------------------

export interface GeneratorChange {
  action: "add" | "remove" | "replace" | "priority" | "enable" | "disable" | "provider_limit";
  /** Function or generator the change belongs to. */
  target: string;
  previous: unknown;
  next: unknown;
  /** Changes to the additional-generator pool are a Super Admin matter. */
  superAdminOnly: boolean;
}

/** Every routing change of one save, in the words the audit log keeps. */
export function generatorChanges(
  before: GeneratorControlSettings,
  after: GeneratorControlSettings,
): GeneratorChange[] {
  const changes: GeneratorChange[] = [];
  for (const [id, next] of Object.entries(after.functions)) {
    const prev = before.functions[id];
    if (!prev) continue;
    for (const slot of ["primary", "backup"] as const) {
      if (prev[slot] !== next[slot]) {
        changes.push({
          action: "replace", target: id, superAdminOnly: false,
          previous: { slot, generator: prev[slot] }, next: { slot, generator: next[slot] },
        });
      }
    }
    const added = next.additional.filter((k) => !prev.additional.includes(k));
    const removed = prev.additional.filter((k) => !next.additional.includes(k));
    const sameCard =
      added.length === 1 && removed.length === 1 &&
      next.additional.indexOf(added[0]!) === prev.additional.indexOf(removed[0]!);
    if (sameCard) {
      changes.push({
        action: "replace", target: id, superAdminOnly: true,
        previous: { slot: "additional", generator: removed[0] }, next: { slot: "additional", generator: added[0] },
      });
    } else {
      for (const key of added) changes.push({ action: "add", target: id, superAdminOnly: true, previous: null, next: { generator: key } });
      for (const key of removed) changes.push({ action: "remove", target: id, superAdminOnly: true, previous: { generator: key }, next: null });
    }
    const keptBefore = prev.additional.filter((k) => next.additional.includes(k));
    const keptAfter = next.additional.filter((k) => prev.additional.includes(k));
    if (keptBefore.join("|") !== keptAfter.join("|")) {
      changes.push({ action: "priority", target: id, superAdminOnly: true, previous: prev.additional, next: next.additional });
    }
  }
  for (const [key, next] of Object.entries(after.generators)) {
    const prev = before.generators[key];
    if (prev && prev.enabled !== next.enabled) {
      changes.push({ action: next.enabled ? "enable" : "disable", target: key, superAdminOnly: false, previous: { enabled: prev.enabled }, next: { enabled: next.enabled } });
    }
  }
  for (const [provider, next] of Object.entries(after.providers)) {
    const prev = before.providers[provider];
    if (prev && prev.parallel !== next.parallel) {
      changes.push({ action: "provider_limit", target: provider, superAdminOnly: true, previous: prev, next });
    }
  }
  return changes;
}
