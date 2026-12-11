// Read-only inventory of the studio's stored files: which are temporary and
// unreferenced (possible candidates for a FUTURE cleanup) and which are
// protected. Nothing here deletes, moves or changes anything, and no cleanup
// job, schedule or delete action exists for these files.
import { service } from "./access.server";
import { storageStates } from "./files.server";
import { TEMP_ASSET_GRACE_DAYS, classifyDesignAsset, isUuid, type AssetLifecycleReport } from "./model";

type AssetRow = { id: string; kind: string; status: string; name: string; bucket: string; path: string; byte_size: number | null; updated_at: string; removal_state: string | null };
const LIMIT = 5000;
const SHOWN = 50;

/** Every file address and background id any theme version points at — drafts, published versions and removed themes alike. */
function themeReferences(rows: Array<{ draft: unknown; published: unknown }>): { paths: Set<string>; ids: Set<string> } {
  const paths = new Set<string>();
  const ids = new Set<string>();
  const noteDesign = (design: unknown) => {
    const id = design && typeof design === "object" ? (design as Record<string, unknown>)["backgroundAssetId"] : null;
    if (isUuid(id)) ids.add(id);
  };
  const notePath = (ref: unknown) => {
    const path = ref && typeof ref === "object" ? (ref as Record<string, unknown>)["path"] : null;
    if (typeof path === "string" && path) paths.add(path);
  };
  for (const row of rows) {
    noteDesign(row.draft);
    const published = row.published && typeof row.published === "object" ? (row.published as Record<string, unknown>) : null;
    if (!published) continue;
    noteDesign(published["design"]);
    notePath(published["background"]);
    const files = published["files"];
    if (files && typeof files === "object") for (const ref of Object.values(files as Record<string, unknown>)) notePath(ref);
  }
  return { paths, ids };
}

export async function assetLifecycleReport(): Promise<AssetLifecycleReport> {
  const db = await service();
  const [assets, themes, decorations, stored] = await Promise.all([
    db.from("site_design_assets").select("id, kind, status, name, bucket, path, byte_size, updated_at, removal_state").order("updated_at", { ascending: true }).limit(LIMIT),
    // Removed themes are read too: a file they point at stays protected.
    db.from("site_design_themes").select("draft, published").limit(LIMIT),
    db.from("memory_book_decorations").select("path, deleted_at, superseded_at").limit(LIMIT),
    db.from("storage_placements").select("object_key").eq("role", "primary").like("object_key", "system/site-design/%").limit(LIMIT),
  ]);
  // An unreadable reference source means "cannot prove unused": report nothing rather than a wrong list.
  if (assets.error || themes.error || decorations.error || stored.error) throw new Error("unavailable");
  const assetRows = (assets.data ?? []) as AssetRow[];
  const themeRows = (themes.data ?? []) as Array<{ draft: unknown; published: unknown }>;
  const decorationRows = (decorations.data ?? []) as Array<{ path: string; deleted_at: string | null; superseded_at: string | null }>;
  const complete = assetRows.length < LIMIT && themeRows.length < LIMIT && decorationRows.length < LIMIT;

  const refs = themeReferences(themeRows);
  const decorationPaths = new Set(decorationRows.map((d) => d.path));
  const now = Date.now();
  const report: AssetLifecycleReport = {
    cleanupEnabled: false,
    graceDays: TEMP_ASSET_GRACE_DAYS,
    temporary: { awaitingDecision: 0, waiting: 0, referenced: 0, candidates: 0, candidateBytes: 0 },
    protectedFiles: {
      backgrounds: 0,
      decorationsActive: decorationRows.filter((d) => !d.deleted_at && !d.superseded_at).length,
      decorationVersions: decorationRows.filter((d) => d.superseded_at).length,
      decorationsRemoved: decorationRows.filter((d) => d.deleted_at && !d.superseded_at).length,
    },
    unregistered: 0,
    candidates: [],
    truncated: !complete,
  };
  const candidates: AssetRow[] = [];
  for (const row of assetRows) {
    // A background that was permanently removed has no file any more.
    if (row.removal_state === "deleted") continue;
    const referenced = refs.ids.has(row.id) || refs.paths.has(row.path) || decorationPaths.has(row.path);
    // With an incomplete reading nothing can be proven unused, so nothing becomes a candidate.
    const kind = classifyDesignAsset({ kind: row.kind, status: row.status, settledAt: row.updated_at, referenced: referenced || !complete }, now);
    if (kind === "awaiting_decision") report.temporary.awaitingDecision += 1;
    else if (kind === "listed") report.protectedFiles.backgrounds += 1;
    else if (kind === "referenced") report.temporary.referenced += 1;
    else if (kind === "waiting") report.temporary.waiting += 1;
    else {
      report.temporary.candidates += 1;
      report.temporary.candidateBytes += Number(row.byte_size ?? 0);
      candidates.push(row);
    }
  }
  const known = new Set(assetRows.map((r) => r.path));
  report.unregistered = complete ? ((stored.data ?? []) as Array<{ object_key: string }>).filter((s) => !known.has(s.object_key)).length : 0;

  const shown = candidates.slice(0, SHOWN);
  const states = await storageStates(shown);
  report.candidates = shown.map((row, i) => ({
    id: row.id, name: row.name, kind: row.kind === "background" ? "background" : "generated", status: row.status,
    bytes: row.byte_size === null ? null : Number(row.byte_size), settledAt: row.updated_at, storage: states[i] ?? { primary: "unknown", backup: "none" },
  }));
  if (candidates.length > SHOWN) report.truncated = true;
  return report;
}
