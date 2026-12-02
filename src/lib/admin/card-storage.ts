// Client-safe Create Card storage verdict (pure; unit-tested).
export type CopyState = "present" | "missing" | "unknown" | "n/a";
export interface FileInventory {
  location: "r2" | "legacy";
  key: string;
  r2: CopyState;
  b2: CopyState;
  legacy: CopyState;
  r2Sha: string | null;
  b2Sha: string | null;
  backupStatus: string | null;
  sizeBytes: number | null;
}
export type Integrity = "verified" | "mismatch" | "unrecorded" | "n/a";
/** final = final image with text restorable; original_only = only the picture without text; none = nothing left. */
export type Restorable = "final" | "original_only" | "none" | "unknown";

export function available(f: FileInventory | null): CopyState {
  if (!f) return "missing";
  const states = f.location === "r2" ? [f.r2, f.b2] : [f.legacy];
  if (states.includes("present")) return "present";
  if (states.every((s) => s === "missing")) return "missing";
  return "unknown";
}

export function integrity(f: FileInventory | null): Integrity {
  if (!f || f.location !== "r2") return "n/a";
  if (!f.r2Sha || !f.b2Sha) return "unrecorded";
  return f.r2Sha === f.b2Sha ? "verified" : "mismatch";
}

export function cardStorageVerdict(original: FileInventory | null, final: FileInventory | null): Restorable {
  const fa = available(final);
  if (fa === "present" && integrity(final) !== "mismatch") return "final";
  const oa = available(original);
  if (oa === "present" && integrity(original) !== "mismatch") return "original_only";
  if (fa === "unknown" || oa === "unknown") return "unknown";
  return "none";
}
