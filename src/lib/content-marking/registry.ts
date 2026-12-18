// The marking engines. The picture icon engine runs on the web server itself; every other engine
// runs in the independent marking worker (services/content-marking) and reports
// "worker_not_configured" until that worker is deployed and its address and secret are saved.
// The worker in turn answers "cannot do this" for anything it lacks (for example the signing
// certificate). Nothing pretends to apply or verify a marking.
import type { MarkingEngine } from "./engines";
import { visibleImageEngine } from "./visible-image";
import { WORKER_ENGINES } from "./worker.server";

export const MARKING_ENGINES: readonly MarkingEngine[] = [visibleImageEngine, ...WORKER_ENGINES];

export interface EngineStatus {
  id: string;
  channel: string;
  media: readonly string[];
  formats: readonly string[];
  available: boolean;
  reason: string | null;
}

// For reports and later administrative pages. "available" means configured, not proven to work.
export function engineStatus(engines: readonly MarkingEngine[] = MARKING_ENGINES): EngineStatus[] {
  return engines.map((e): EngineStatus => {
    const a = e.availability();
    return { id: e.id, channel: e.channel, media: e.media, formats: e.formats, available: a.available, reason: a.available ? null : a.reason };
  });
}
