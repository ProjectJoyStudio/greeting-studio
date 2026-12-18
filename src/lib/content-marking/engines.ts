// One interface for every way a marking can be applied or checked: by the provider that generated
// the content, by Project Joy's own engines, or by an outside marking service added later.
// An engine never reports success on its own: the processor accepts a result only after verify().
import type { FileFormat } from "./formats";
import type { IconStyle } from "./icon";
import type { Channel, Media, PublicMarkingClaims } from "./model";

// provider = the generator's own provider; marking_service = an outside marking provider (none yet).
export type MarkingSource = "provider" | "project_joy" | "marking_service";

export interface MarkingFile {
  bytes: Uint8Array;
  contentType: string;
  media: Media;
}

// A file that stays in private storage (order 30). The web server never loads it: the marking
// worker reads and writes it through short-lived links to exactly this object.
export interface StoredMarkingFile {
  key: string;
  // "sha256:<hex>" of the stored object, as storage reports it.
  sha256: string;
  size: number;
  format: FileFormat;
  contentType: string;
  media: Media;
}

export type EngineAvailability = { available: true } | { available: false; reason: string };

export interface ApplyResult {
  file: MarkingFile;
  // Only when the engine really reports what the operation cost.
  cost?: { amount: number; currency: string };
}

// Thrown by an engine that could not start: nothing was sent and nothing was charged,
// so the next engine in the order may be tried. Any other error stops the channel.
export class EngineNotStartedError extends Error {
  readonly notStarted = true;
}

// What an engine is told besides the public claims (order 32): the icon appearance saved in the
// administration, already resolved for this file. Engines that draw no icon ignore it.
// Thrown by an engine whose outside operation ended without a clear answer (a timeout, a broken
// connection, an answer that cannot be trusted): it may have run, so no other engine is tried
// and the operation is never repeated automatically (order 32).
export class EngineOutcomeUncertainError extends Error {
  readonly uncertain = true;
}

export interface MarkOptions {
  icon?: IconStyle;
}

export interface MarkingEngine {
  id: string;
  source: MarkingSource;
  channel: Channel;
  media: readonly Media[];
  formats: readonly FileFormat[];
  // Provider engines only: the provider whose output they can mark.
  provider?: string;
  // Order among engines that are not the generator's own provider. Default: primary.
  role?: "primary" | "backup";
  // True when applying rewrites the picture, sound or file (which drops embedded credentials).
  alters: boolean;
  // True when the engine charges for each file (an outside marking provider). Such an engine is
  // left out where paid processing is not permitted: historical files outside an approved batch.
  paid?: boolean;
  // Whether everything the engine needs (libraries, certificates, credentials) is in place.
  availability(): EngineAvailability;
  // Returns the marked file. `claims` is all the engine may embed.
  apply(file: MarkingFile, claims: PublicMarkingClaims, options?: MarkOptions): Promise<ApplyResult>;
  // True only when the marking is really found in the file. `before` is the file as it was.
  verify(file: MarkingFile, context?: { before?: MarkingFile; icon?: IconStyle }): Promise<{ verified: boolean; indicatesAi?: boolean }>;
  // Only engines that can work on a file in storage without the web server loading it. The same
  // rules: apply writes the result to targetKey (a new object), verify reads it back.
  stored?: {
    apply(file: StoredMarkingFile, targetKey: string, claims: PublicMarkingClaims, options?: MarkOptions): Promise<{ file: StoredMarkingFile; cost?: { amount: number; currency: string } }>;
    verify(file: StoredMarkingFile): Promise<{ verified: boolean; indicatesAi?: boolean }>;
  };
}

// Engines for one channel, in the order they may be tried: the generator's own provider first,
// then the primary engine, then the backup. Each is tried only if the one before could not start.
export function engineOrder(engines: readonly MarkingEngine[], channel: Channel, media: Media, provider: string | null): MarkingEngine[] {
  const fit = engines.filter((e) => e.channel === channel && e.media.includes(media));
  const own = fit.filter((e) => e.source === "provider" && !!provider && e.provider === provider);
  const others = fit.filter((e) => e.source !== "provider");
  return [...own, ...others.filter((e) => e.role !== "backup"), ...others.filter((e) => e.role === "backup")];
}

export const selectEngine = (engines: readonly MarkingEngine[], channel: Channel, media: Media, provider: string | null): MarkingEngine | null =>
  engineOrder(engines, channel, media, provider)[0] ?? null;
