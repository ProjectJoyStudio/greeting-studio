import { cardPromptSettings, type CardPromptSettings } from "@/lib/greeting-card/prompt";
import { cardPhotoSettings, type CardPhotoSettings } from "@/lib/greeting-card/photo-settings";
// Shape of the generator control settings. Client-safe: types, defaults and
// merging only — no keys, no network calls.

import { functionsWith, generatorsWith, type CustomGeneratorRecord } from "./custom";
import type { GeneratorPermission } from "./permissions";
import { allowedSongLanguages, findMusicModel, type SongLanguage } from "@/lib/music/generators";

export type ParallelJobs = "auto" | number;

export interface GeneratorEntrySettings {
  /** Disabled engines keep every setting; they are only skipped for NEW jobs. */
  enabled: boolean;
  parallel: ParallelJobs;
  /**
   * Spare places kept free out of `parallel`: usable capacity is
   * `parallel - reserve`. A safety margin chosen by the owner, not a provider rule.
   */
  reserve: number;
  /** Still usable, but put away: hidden from the lists and given no new jobs. */
  archived: boolean;
  /** The provider discontinued it for good; kept only as a name for past orders. */
  removed: boolean;
  removedNote?: string;
  /** Explicit Admin eligibility; never a pronunciation-quality guarantee. */
  songLanguages?: SongLanguage[];
  cardPhotos?: CardPhotoSettings;
  /** The same photo limits, kept separately for the Live Cards starting picture. */
  livePhotos?: CardPhotoSettings;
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
   * Reserve generators in priority order (the primary is priority 1).
   */
  additional: string[];
  /**
   * Reserves allowed to receive NEW jobs of THIS function. A reserve that is
   * not listed here gets nothing — neither shared load nor failover.
   */
  participating: string[];
}

export interface ProviderSettings {
  /** Parallel jobs shared by every model of one provider account. */
  parallel: ParallelJobs;
}

export interface GeneratorControlSettings {
  createCardPrompt?: CardPromptSettings;
  version: 1;
  generators: Record<string, GeneratorEntrySettings>;
  functions: Record<string, FunctionSettings>;
  providers: Record<string, ProviderSettings>;
}

/** Two entries with the same identity are one model and one provider capacity. */
export function generatorIdentity(gen: { provider: string; model: string; quality?: string }): string {
  return `${gen.provider}|${gen.model}|${gen.quality ?? ""}`;
}

/** Places a generator may really use at once; null = no limit is set here. */
export function usableCapacity(entry: Pick<GeneratorEntrySettings, "parallel" | "reserve"> | undefined): number | null {
  if (!entry || entry.parallel === "auto") return null;
  return Math.max(1, entry.parallel - Math.max(0, entry.reserve));
}

/** Largest spare-slot number that still leaves one usable place. */
export function maxReserve(parallel: ParallelJobs): number {
  return parallel === "auto" ? 0 : Math.max(0, parallel - 1);
}

/** True when the model may be given NEW jobs at all (global state). */
export function generatorInService(entry: GeneratorEntrySettings | undefined): boolean {
  return Boolean(entry) && entry!.enabled && !entry!.archived && !entry!.removed;
}

/**
 * The generators that may receive NEW jobs of one function, in priority
 * order: the primary and the reserves ticked for load distribution, each only
 * while its model is in service.
 */
export function dispatchPool(
  config: Pick<FunctionSettings, "primary" | "additional" | "participating">,
  generators: Record<string, GeneratorEntrySettings>,
): string[] {
  const keys = [
    ...(config.primary ? [config.primary] : []),
    ...config.additional.filter((key) => config.participating.includes(key)),
  ];
  return [...new Set(keys)].filter((key) => generatorInService(generators[key]));
}

/** Every function a generator is assigned to (primary, reserve or failover reserve). */
export function assignmentsOf(settings: GeneratorControlSettings, key: string): string[] {
  return Object.entries(settings.functions)
    .filter(([, fn]) => fn.primary === key || fn.backup === key || fn.additional.includes(key))
    .map(([id]) => id);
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
      reserve: 0,
      cardPhotos: cardPhotoSettings(gen.key),
      livePhotos: cardPhotoSettings(gen.key),
      archived: false,
      removed: gen.custom?.removed === true,
      ...(findMusicModel(gen.key, custom) ? { songLanguages: [] } : {}),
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
      participating: [],
    };
  }
  const providers: Record<string, ProviderSettings> = {};
  for (const gen of generatorsWith(custom)) providers[gen.provider] = { parallel: "auto" };
  return { version: 1, generators, functions, providers, createCardPrompt: cardPromptSettings() };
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
  base.createCardPrompt = cardPromptSettings(raw.createCardPrompt);

  for (const [key, entry] of Object.entries(raw.generators ?? {})) {
    if (!base.generators[key]) continue;
    base.generators[key] = {
      // Stored JSON can never activate an added model; only its own record can.
      enabled: customKeys.has(key) ? base.generators[key]!.enabled : entry?.enabled !== false,
      parallel: parallelOf((entry as GeneratorEntrySettings)?.parallel),
      // A spare-slot number can never leave a generator without a usable place.
      reserve: Math.min(
        maxReserve(parallelOf((entry as GeneratorEntrySettings)?.parallel)),
        Math.max(0, Math.round(Number((entry as GeneratorEntrySettings)?.reserve) || 0)),
      ),
      archived: (entry as GeneratorEntrySettings)?.archived === true,
      removed: base.generators[key]!.removed || (entry as GeneratorEntrySettings)?.removed === true,
      ...(typeof (entry as GeneratorEntrySettings)?.removedNote === "string"
        ? { removedNote: (entry as GeneratorEntrySettings).removedNote!.slice(0, 300) }
        : {}),
      cardPhotos: cardPhotoSettings(key, entry?.cardPhotos),
      livePhotos: cardPhotoSettings(key, entry?.livePhotos),
      // Song languages are kept for built-in and added music models alike, never wider than the model allows.
      ...(findMusicModel(key, custom) ? { songLanguages: allowedSongLanguages(findMusicModel(key, custom), entry?.songLanguages) } : {}),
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
      // Settings saved before the per-function checkbox existed: every listed
      // reserve was already sharing the load, so that is kept. From then on a
      // reserve takes part only when it is ticked explicitly.
      participating: Array.isArray((entry as FunctionSettings)?.participating)
        ? additional.filter((key) => (entry as FunctionSettings).participating.includes(key))
        : [...additional],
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
  action:
    | "add" | "remove" | "replace" | "priority" | "enable" | "disable" | "provider_limit"
    | "participation" | "capacity" | "failover" | "song_languages" | "card_photos" | "live_photos" | "card_prompt";
  /** Function or generator the change belongs to. */
  target: string;
  previous: unknown;
  next: unknown;
  /** The individual permission this change needs; a Super Admin holds all. */
  permission: GeneratorPermission;
}

/** Every routing change of one save, in the words the audit log keeps. */
export function generatorChanges(
  before: GeneratorControlSettings,
  after: GeneratorControlSettings,
): GeneratorChange[] {
  const changes: GeneratorChange[] = [];
  if (JSON.stringify(cardPromptSettings(before.createCardPrompt)) !== JSON.stringify(cardPromptSettings(after.createCardPrompt))) changes.push({ action: "card_prompt", target: "greeting_cards.image", permission: "generator_primary", previous: cardPromptSettings(before.createCardPrompt), next: cardPromptSettings(after.createCardPrompt) });
  for (const [id, next] of Object.entries(after.functions)) {
    const prev = before.functions[id];
    if (!prev) continue;
    for (const slot of ["primary", "backup"] as const) {
      if (prev[slot] !== next[slot]) {
        changes.push({
          action: "replace", target: id, permission: "generator_primary",
          previous: { slot, generator: prev[slot] }, next: { slot, generator: next[slot] },
        });
      }
    }
    if (prev.autoFailover !== next.autoFailover) {
      changes.push({
        action: "failover", target: id, permission: "generator_primary",
        previous: { autoFailover: prev.autoFailover }, next: { autoFailover: next.autoFailover },
      });
    }
    for (const key of next.additional) {
      // A reserve added already ticked needs the participation permission too.
      const was = prev.additional.includes(key) && prev.participating.includes(key);
      const now = next.participating.includes(key);
      if (was !== now) {
        changes.push({
          action: "participation", target: id, permission: "generator_participation",
          previous: { generator: key, participates: was }, next: { generator: key, participates: now },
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
        action: "replace", target: id, permission: "generator_reserves",
        previous: { slot: "additional", generator: removed[0] }, next: { slot: "additional", generator: added[0] },
      });
    } else {
      for (const key of added) changes.push({ action: "add", target: id, permission: "generator_reserves", previous: null, next: { generator: key, participates: next.participating.includes(key) } });
      for (const key of removed) changes.push({ action: "remove", target: id, permission: "generator_reserves", previous: { generator: key }, next: null });
    }
    const keptBefore = prev.additional.filter((k) => next.additional.includes(k));
    const keptAfter = next.additional.filter((k) => prev.additional.includes(k));
    if (keptBefore.join("|") !== keptAfter.join("|")) {
      changes.push({ action: "priority", target: id, permission: "generator_reserves", previous: prev.additional, next: next.additional });
    }
  }
  for (const [key, next] of Object.entries(after.generators)) {
    const prev = before.generators[key];
    if (prev && prev.enabled !== next.enabled) {
      changes.push({ action: next.enabled ? "enable" : "disable", target: key, permission: "generator_enable", previous: { enabled: prev.enabled }, next: { enabled: next.enabled } });
    }
    if (prev && JSON.stringify(prev.cardPhotos) !== JSON.stringify(next.cardPhotos)) {
      changes.push({ action: "card_photos", target: key, permission: "generator_models", previous: prev.cardPhotos, next: next.cardPhotos });
    }
    if (prev && JSON.stringify(prev.livePhotos) !== JSON.stringify(next.livePhotos)) {
      changes.push({ action: "live_photos", target: key, permission: "generator_models", previous: prev.livePhotos, next: next.livePhotos });
    }
    const langsBefore = [...(prev?.songLanguages ?? [])].sort().join(",");
    const langsAfter = [...(next.songLanguages ?? [])].sort().join(",");
    if (prev && langsBefore !== langsAfter) {
      changes.push({
        action: "song_languages", target: key, permission: "generator_song_languages",
        previous: { songLanguages: prev.songLanguages ?? [] }, next: { songLanguages: next.songLanguages ?? [] },
      });
    }
    if (prev && (prev.parallel !== next.parallel || prev.reserve !== next.reserve)) {
      changes.push({
        action: "capacity", target: key, permission: "generator_capacity",
        previous: { parallel: prev.parallel, reserve: prev.reserve }, next: { parallel: next.parallel, reserve: next.reserve },
      });
    }
  }
  for (const [provider, next] of Object.entries(after.providers)) {
    const prev = before.providers[provider];
    if (prev && prev.parallel !== next.parallel) {
      changes.push({ action: "provider_limit", target: provider, permission: "generator_capacity", previous: prev, next });
    }
  }
  return changes;
}
