// Release check of a free catalog source picture (ready-made cards and editable templates).
// The browser composes the finished picture itself, so a source whose marking must survive
// cannot be handed out: it is held until a verified final-composition mechanism exists.
import type { HoldKind } from "./hold";
import type { ContentKey } from "./products.server";

/** null = the source may be used for a browser-made picture; otherwise the customer message to show. */
export async function catalogSourceHold(key: ContentKey, file: { bucket: string; path: string }, createdAt: string): Promise<HoldKind | null> {
  const marking = await import("./products.server");
  const gate = await marking.openReleaseGate();
  const release = await gate.release({ key, file, createdAt }, { process: false });
  if (!release.allowed) return release.hold ?? "delayed";
  // Re-composition cannot claim that a source watermark or credential survived.
  if (release.marked || (gate.active && !["none", "legacy", "unknown"].includes(release.provenance) && release.reason !== "not_required")) return "delayed";
  return null;
}
