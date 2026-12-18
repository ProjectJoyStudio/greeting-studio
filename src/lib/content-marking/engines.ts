// Interfaces for the two ways a marking can be applied: by the provider that generated the content,
// or by Project Joy itself. Stage 1 defines the contract only; no engine exists or is registered yet,
// and nothing here sends a request.
import type { Channel, Media, PublicMarkingClaims } from "./model";

export type MarkingSource = "provider" | "project_joy";

export interface MarkingFile {
  bytes: Uint8Array;
  contentType: string;
  media: Media;
}

export interface MarkingEngine {
  id: string;
  source: MarkingSource;
  channel: Channel;
  media: readonly Media[];
  // Provider engines only: the provider whose output they can mark or verify.
  provider?: string;
  // Returns the marked file. `claims` is all the engine may embed.
  apply(file: MarkingFile, claims: PublicMarkingClaims): Promise<MarkingFile>;
  // True only when the marking is really found in the file.
  verify(file: MarkingFile): Promise<{ verified: boolean; indicatesAi?: boolean }>;
}

// The engine for one channel: a provider's own marking for its content first, then Project Joy's.
export function selectEngine(engines: readonly MarkingEngine[], channel: Channel, media: Media, provider: string | null): MarkingEngine | null {
  const fit = engines.filter((e) => e.channel === channel && e.media.includes(media));
  return fit.find((e) => e.source === "provider" && !!provider && e.provider === provider) ?? fit.find((e) => e.source === "project_joy") ?? null;
}
