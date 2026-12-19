// Historical catalog pictures and the generated card they were copied from (order 32.1).
// Pure decision: whether stored records establish the source of one catalog picture. A link is
// established only by an identical file fingerprint (SHA-256) of a picture the product's own
// record says a generator made. Size, date, name or likeness establish nothing.

export type CatalogProof = "recorded_sha256" | "computed_sha256";

export interface CatalogCandidate {
  kind: "draft" | "card";
  id: string;
  // The product row carries the generator's prompt.
  generated: boolean;
  // The candidate file's SHA-256 (hex), when storage recorded it or the server computed it.
  sha256: string | null;
  proof: CatalogProof | null;
}

export interface CatalogSource { kind: "draft" | "card"; id: string; proof: CatalogProof }

const HEX = /^[0-9a-f]{64}$/;

/** A stored checksum as storage writes it ("sha256:<hex>") as bare lower-case hex, or null. */
export function sha256Of(checksum: string | null | undefined): string | null {
  if (typeof checksum !== "string" || !checksum.startsWith("sha256:")) return null;
  const hex = checksum.slice(7).toLowerCase();
  return HEX.test(hex) ? hex : null;
}

/**
 * The generated source of a catalog picture, or null when the records do not establish one:
 *   - the picture itself has no stored fingerprint;
 *   - no candidate file has exactly the same fingerprint;
 *   - the same file also exists as a picture that is NOT recorded as generated (the records
 *     contradict each other, so nothing is claimed).
 * A fingerprint storage recorded is preferred over one computed now.
 */
export function pickCatalogSource(assetSha256: string | null, candidates: readonly CatalogCandidate[]): CatalogSource | null {
  if (!assetSha256 || !HEX.test(assetSha256)) return null;
  const same = candidates.filter((c) => c.proof !== null && c.sha256 === assetSha256);
  if (same.length === 0 || same.some((c) => !c.generated)) return null;
  const chosen = same.find((c) => c.proof === "recorded_sha256") ?? same[0];
  return chosen && chosen.proof ? { kind: chosen.kind, id: chosen.id, proof: chosen.proof } : null;
}

export interface CatalogOriginSummary {
  // Catalog pictures without a link that were looked at in this run.
  checked: number;
  // A link to a generated card was established and saved.
  linked: number;
  // The picture has no stored fingerprint: nothing can be compared.
  noFingerprint: number;
  // No generated card picture with the same fingerprint exists in the records.
  noSource: number;
  // A link was established but could not be saved or recorded.
  failed: number;
}
export interface CatalogOriginState { unlinked: number; linked: number }
