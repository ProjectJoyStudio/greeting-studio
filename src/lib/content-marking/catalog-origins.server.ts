// Recovery of missing origin links of historical catalog pictures (order 32.1). Started only by
// an administrator's button. For each catalog picture without a link the database answers its
// stored fingerprint and the card pictures of exactly the same size that existed before it; a
// link is saved only when one of them has the identical SHA-256 and its product row says a
// generator made it (catalog-origins.ts). A candidate kept in the site's own file storage
// without a recorded SHA-256 is read once and hashed here; nothing is fetched from outside
// storage, nothing is guessed, no file is changed and no processing is started. The saved link
// lets the picture's origin be recorded (expected.server.ts), dated as the historical content it is.
import { pickCatalogSource, sha256Of, type CatalogCandidate, type CatalogOriginState, type CatalogOriginSummary } from "./catalog-origins";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;
type Row = Record<string, unknown>;
async function service(): Promise<Loose> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

const MAX_PICTURES = 100;
const MAX_HASHED = 40;
const MAX_HASH_BYTES = 30 * 1024 * 1024;

async function hashStoredFile(db: Loose, bucket: string, path: string): Promise<string | null> {
  try {
    const { data, error } = await db.storage.from(bucket).download(path);
    if (error || !data) return null;
    const bytes = new Uint8Array(await (data as Blob).arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_HASH_BYTES) return null;
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return null;
  }
}

/** How many catalog pictures have a saved link to their source and how many have none. */
export async function catalogOriginState(): Promise<CatalogOriginState> {
  const db = await service();
  const base = () => db.from("media_assets").select("id", { count: "exact", head: true }).eq("purpose", "catalog_background").is("deleted_at", null);
  const [all, unlinked] = await Promise.all([
    base(),
    base().is("metadata->source_card_id", null).is("metadata->source_link", null),
  ]);
  if (all.error || unlinked.error) throw new Error("unavailable");
  const total = Number(all.count ?? 0), open = Number(unlinked.count ?? 0);
  return { unlinked: open, linked: Math.max(0, total - open) };
}

export async function recoverCatalogOrigins(adminId: string): Promise<CatalogOriginSummary> {
  const db = await service();
  const { data, error } = await db.rpc("content_marking_catalog_candidates", { p_limit: MAX_PICTURES });
  if (error) throw new Error("unavailable");
  const pictures = (Array.isArray(data) ? data : []) as Row[];
  const summary: CatalogOriginSummary = { checked: pictures.length, linked: 0, noFingerprint: 0, noSource: 0, failed: 0 };
  let hashed = 0;
  const computed = new Map<string, string | null>();
  for (const picture of pictures) {
    const asset = String(picture["asset"]);
    const fingerprint = sha256Of(picture["checksum"] as string | null);
    if (!fingerprint) { summary.noFingerprint++; continue; }
    const candidates: CatalogCandidate[] = [];
    for (const raw of (Array.isArray(picture["candidates"]) ? picture["candidates"] : []) as Row[]) {
      const kind = raw["kind"] === "card" ? "card" : "draft";
      const base = { kind, id: String(raw["id"]), generated: raw["generated"] === true } as const;
      const recorded = sha256Of(raw["checksum"] as string | null);
      if (recorded) { candidates.push({ ...base, sha256: recorded, proof: "recorded_sha256" }); continue; }
      const bucket = String(raw["bucket"] ?? ""), path = String(raw["path"] ?? "");
      // A file in the outside storage without a recorded fingerprint is not fetched: no proof.
      if (!bucket || bucket === "r2" || !path) { candidates.push({ ...base, sha256: null, proof: null }); continue; }
      const name = `${bucket}\n${path}`;
      if (!computed.has(name)) {
        if (hashed >= MAX_HASHED) { candidates.push({ ...base, sha256: null, proof: null }); continue; }
        hashed++;
        computed.set(name, await hashStoredFile(db, bucket, path));
      }
      const sha256 = computed.get(name) ?? null;
      candidates.push({ ...base, sha256, proof: sha256 ? "computed_sha256" : null });
    }
    const source = pickCatalogSource(fingerprint, candidates);
    if (!source) { summary.noSource++; continue; }
    const saved = await db.rpc("content_marking_admin_catalog_link", {
      p_admin: adminId, p_asset: asset, p_kind: source.kind, p_source: source.id, p_proof: source.proof, p_sha256: fingerprint,
    });
    if (saved.error || saved.data?.ok !== true) {
      if (saved.data?.error === "forbidden") throw new Error("forbidden");
      summary.failed++;
      continue;
    }
    // The origin record of the picture, from the link just saved. No job is written: historical
    // content is processed only on a customer's request or in an approved batch.
    try {
      const marking = await import("./products.server");
      const { readMarkingSettings } = await import("./records.server");
      const { recordingSince } = await readMarkingSettings();
      const state = await marking.establishProvenance(marking.contentKeys.catalogAsset(asset), recordingSince);
      if (state === "unresolved") summary.failed++; else summary.linked++;
    } catch {
      summary.failed++;
    }
  }
  return summary;
}
