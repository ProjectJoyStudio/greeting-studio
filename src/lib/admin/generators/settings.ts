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
  /** Different customer jobs may be spread over several enabled engines. */
  loadDistribution: boolean;
}

export interface GeneratorControlSettings {
  version: 1;
  generators: Record<string, GeneratorEntrySettings>;
  functions: Record<string, FunctionSettings>;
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
    };
  }
  return { version: 1, generators, functions };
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
    base.functions[id] = {
      primary,
      backup,
      autoFailover: (entry as FunctionSettings)?.autoFailover === true,
      loadDistribution: (entry as FunctionSettings)?.loadDistribution === true,
    };
  }

  return base;
}
