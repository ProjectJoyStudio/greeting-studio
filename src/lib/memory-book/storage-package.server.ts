import { storageFor } from "@/lib/storage/registry.server";
import { transferObject, deleteExactObjectVersions, type TransferState } from "@/lib/storage/transfer.server";
import { writePlacement, backupToReserve, appendPlacementHistory } from "@/lib/storage/backup.server";
import { isWorkingObject, pageDependencyIds, cleanupRetryDelayMs, cleanupErrorIsTerminal, CLEANUP_RETRY_LIMIT } from "./storage-policy";
import { MEMORY_BOOK_R2_BUCKET } from "./materials";
type Row = Record<string, any>;
export interface PackageAsset { bucket: string; path: string; target: string; shared: boolean; checksum?: string; sizeBytes?: number; primaryVerified?: boolean; backupVerified?: boolean; transfer?: TransferState | null }
async function db() { const { supabaseAdmin } = await import("@/integrations/supabase/client.server"); return supabaseAdmin as unknown as { from: (table: string) => any }; }
export async function storageOperation(bookId: string): Promise<Row | null> {
  const { data, error } = await (await db()).from("memory_book_storage_operations").select("*").eq("book_id", bookId).maybeSingle();
  if (error) throw new Error("operation_read_failed"); return data;
}
async function save(bookId: string, patch: Row, token?: string) {
  let q = (await db()).from("memory_book_storage_operations").update({ ...patch, updated_at: new Date().toISOString() }).eq("book_id", bookId);
  if (token) q = q.eq("lease_token", token);
  const { data, error } = await q.select("book_id").maybeSingle();
  if (error || !data) throw new Error("operation_save_failed");
}
export async function inventoryBook(userId: string, bookId: string) {
  const client = await db();
  const read = async (table: string) => {
    const { data, error } = await client.from(table).select("*").eq("book_id", bookId).eq("user_id", userId);
    if (error) throw new Error(`inventory_${table}`); return data as Row[];
  };
  const { data: book, error } = await client.from("memory_book_projects").select("*").eq("id", bookId).eq("user_id", userId).single();
  if (error || !book) throw new Error("book_not_found");
  const pages = await read("memory_book_pages");
  const materials = await read("memory_book_materials"), designs = await read("memory_book_designs"), music = await read("memory_book_music_variants");
  const backgrounds = await read("memory_book_page_backgrounds");
  const ids = pageDependencyIds(pages);
  const selected = [book.selected_cover_id, book.selected_leaf_id, ...(book.back_cover_overridden ? [book.back_cover_design_id] : [])].filter(Boolean);
  const missingDesigns = selected.filter(id => !designs.some(d => d.id === id));
  if (missingDesigns.length) {
    const { data: sharedDesigns, error: sharedError } = await client.from("memory_book_designs").select("*").in("id", missingDesigns).eq("source", "library");
    if (sharedError) throw new Error("shared_design_read_failed");
    designs.push(...(sharedDesigns ?? []));
  }
  for (const id of selected) if (!designs.some(d => d.id === id)) throw new Error("design_dependency_missing");
  for (const id of ids.materials) if (!materials.some(m => m.id === id)) throw new Error("material_dependency_missing");
  const { data: decorations, error: decorationError } = ids.decorations.size ? await client.from("memory_book_decorations").select("*").in("id", [...ids.decorations]) : { data: [], error: null };
  if (decorationError || decorations.length !== ids.decorations.size) throw new Error("decoration_dependency_missing");
  const manifest: PackageAsset[] = [];
  const add = (bucket: string, path: string) => {
    if (!bucket && !path) return;
    if (!bucket || !path) throw new Error("asset_dependency_incomplete");
    if (manifest.some(a => a.bucket === bucket && a.path === path)) return;
    const shared = path.startsWith("system/") || bucket === "memory-book-library" || bucket === "music-library" || bucket === "memory-book-decorations";
    // Existing nonworking files are inventoried but cannot be copied/cleaned without approved migration.
    if (!shared && !isWorkingObject(userId, bookId, path)) throw new Error("legacy_migration_approval_required");
    const target = shared ? path : `users/${userId}/memory-book/${bookId}/completed/${path.split("/working/")[1]}`;
    manifest.push({ bucket, path, target, shared });
  };
  for (const p of pages) add(p.background_bucket, p.background_path);
  for (const m of materials) if (ids.materials.has(m.id)) add(m.bucket, m.path);
  for (const d of designs) if (selected.includes(d.id)) add(d.bucket, d.path);
  for (const d of decorations) add(d.bucket, d.path);
  if (book.music_source === "library") add(book.music_track_bucket, book.music_track_path);
  if (book.music_source === "created") {
    const selectedMusic = music.find(m => m.id === book.music_variant_id);
    if (!selectedMusic) throw new Error("music_dependency_missing"); add(selectedMusic.bucket, selectedMusic.path);
  }
  return { manifest, snapshot: { book, pages, materials: materials.filter(m => ids.materials.has(m.id)), designs: designs.filter(d => selected.includes(d.id)), music: music.filter(m => m.id === book.music_variant_id), decorations, backgrounds } };
}

/** One asset per invocation: persisted cursor and lease make interruption safe. */
export async function advanceBookPackage(userId: string, bookId: string, method: string, retentionDays: number) {
  const client = await db();
  let op = await storageOperation(bookId);
  if (!op) {
    const { data: book } = await client.from("memory_book_projects").select("storage_version").eq("id", bookId).eq("user_id", userId).single();
    if (book?.storage_version !== 2) throw new Error("existing_book_protected");
    const inventory = await inventoryBook(userId, bookId);
    const { error } = await client.from("memory_book_storage_operations").upsert({ book_id: bookId, user_id: userId, kind: "finalize", method, ...inventory }, { onConflict: "book_id", ignoreDuplicates: true });
    if (error) throw new Error("operation_create_failed");
    op = await storageOperation(bookId);
  }
  if (!op || op.user_id !== userId) throw new Error("operation_not_found");
  if (op.activated_at) return { ok: true, pending: false };
  const token = crypto.randomUUID();
  const now = new Date().toISOString();
  const { data: locked, error } = await client.from("memory_book_storage_operations").update({ lease_token: token, lease_until: new Date(Date.now() + 15 * 60000).toISOString() }).eq("book_id", bookId).or(`lease_until.is.null,lease_until.lt.${now}`).select("*").maybeSingle();
  if (error) throw new Error("operation_lock_failed");
  if (!locked) return { ok: false, pending: true };
  op = locked;
  if (!op) throw new Error("operation_not_found");
  const manifest = op.manifest as PackageAsset[];
  let phase = "preparing";
  try {
    const primary = storageFor("primary"), backup = storageFor("backup");
    if (!primary || !backup) throw new Error("storage_not_configured");
    const index = Number(op.cursor);
    if (index < manifest.length) {
      const asset = manifest[index];
      // Shared legacy assets need explicit verified migration, not silent copies.
      if (asset.bucket !== MEMORY_BOOK_R2_BUCKET) throw new Error("shared_legacy_verification_required");
      await save(bookId, { stage: "preparing", last_error: null }, token);
      phase = "primary_verifying"; await save(bookId, { stage: "primary_verifying" }, token);
      const digest = asset.shared ? await primary.digest(asset.path) : await transferObject({ source: primary, destination: primary, sourceKey: asset.path, destinationKey: asset.target, state: asset.transfer,
        save: async state => { asset.transfer = state; await save(bookId, { manifest }, token); },
      });
      Object.assign(asset, { checksum: digest.checksum, sizeBytes: digest.sizeBytes, primaryVerified: true });
      await writePlacement(asset.target, primary.id, { role: "primary", status: "present", checksum: digest.checksum, sizeBytes: digest.sizeBytes, verifiedAt: new Date().toISOString(), lastError: null });
      phase = "backup_verifying"; await save(bookId, { stage: "backup_verifying", manifest }, token);
      // Finalization is customer-initiated: claim the reserve copy even inside a
      // scheduler back-off window. Leases still prevent concurrent writers.
      const reserve = await backupToReserve(asset.target, { manual: true });
      if (!reserve.ok) throw new Error(`backup_verifying:b2:${reserve.error || "backup_failed"}`);
      // A digest returned by this call was read back from B2 independently of
      // the source; otherwise (copy already present) re-read B2 ourselves.
      const reserveDigest = reserve.checksum && reserve.sizeBytes ? { checksum: reserve.checksum, sizeBytes: reserve.sizeBytes } : await backup.digest(asset.target);
      if (reserveDigest.checksum !== digest.checksum || reserveDigest.sizeBytes !== digest.sizeBytes) throw new Error("backup_integrity_mismatch");
      asset.backupVerified = true;
      await writePlacement(asset.target, backup.id, { role: "backup", status: "present", checksum: digest.checksum, sizeBytes: digest.sizeBytes, verifiedAt: new Date().toISOString(), lastError: null });
      await appendPlacementHistory(asset.target, backup.id, { stage: "finalize_verified", status: "present", provider: backup.id, checksum: digest.checksum, cursor: index, error: null });
      await save(bookId, { manifest, cursor: index + 1, lease_token: null, lease_until: null }, token);
      return { ok: false, pending: true };
    }
    if (!manifest.every(a => a.primaryVerified && a.backupVerified && a.checksum)) throw new Error("package_not_verified");
    await save(bookId, { stage: "activating" }, token);
    // Atomic activation: an interrupted request cannot publish half a transition.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: activated, error: activationError } = await supabaseAdmin.rpc("activate_memory_book_storage", { _book_id: bookId, _user_id: userId, _lease_token: token, _retention_days: retentionDays });
    if (activationError || !activated) throw new Error("activation_failed");
    // AI content marking: the finished book's files with a recorded origin get their background
    // marking jobs now, named by the reference the book stores and pointing at the completed
    // file. Family photos and other material without a record get none. Never interrupts.
    try {
      const marking = await import("@/lib/content-marking/products.server");
      await marking.queueFinishedFiles(manifest.map(a => ({ key: marking.contentKeys.bookFile(a.path), file: { bucket: MEMORY_BOOK_R2_BUCKET, path: a.target }, userId, projectId: bookId, usage: "component" as const })));
    } catch { /* the release check writes a missing job again */ }
    return { ok: true, pending: false };
  } catch (e) {
    const message = e instanceof Error ? e.message.slice(0, 300) : "package_failed";
    const failing = manifest[Number(op.cursor)];
    if (failing && phase === "backup_verifying") {
      const b = storageFor("backup");
      if (b) await appendPlacementHistory(failing.target, b.id, { stage: "finalize_failed", status: "unchanged", provider: b.id, cursor: Number(op.cursor), error: message });
    }
    await save(bookId, { stage: "failed", last_error: `${phase}:${message}`, lease_token: null, lease_until: null }, token);
    throw e;
  }
}

export async function resolvePackageAsset(bookId: string, bucket: string, path: string) {
  const op = await storageOperation(bookId);
  if (!op?.activated_at) return { bucket, path, emergency: false };
  const asset = (op.manifest as PackageAsset[]).find(a => a.bucket === bucket && a.path === path);
  if (!asset) return { bucket, path, emergency: false };
  return { bucket: MEMORY_BOOK_R2_BUCKET, path: asset.target, emergency: !!op.emergency_until && Date.parse(op.emergency_until) > Date.now() };
}

/** One read of the book's package, then any number of lookups of where a stored reference really is. */
export async function packageResolver(bookId: string): Promise<(bucket: string, path: string) => { bucket: string; path: string }> {
  const op = await storageOperation(bookId);
  const manifest = op?.activated_at ? (op.manifest as PackageAsset[]) : [];
  return (bucket, path) => {
    const asset = manifest.find(a => a.bucket === bucket && a.path === path);
    return asset ? { bucket: MEMORY_BOOK_R2_BUCKET, path: asset.target } : { bucket, path };
  };
}

/**
 * Automatic, resumable cleanup of ONE completed book's working/ area.
 * Bounded batch per call; the server dispatcher calls it again while work remains.
 * The physical provider listing is authoritative; the ledger only records progress.
 */
export async function cleanupBookWorking(userId: string, bookId: string, options: { budgetMs?: number; maxObjects?: number } = {}) {
  const started = Date.now(), budgetMs = options.budgetMs ?? 40_000, maxObjects = options.maxObjects ?? 25;
  const op = await storageOperation(bookId);
  if (!op?.activated_at || op.user_id !== userId || !(op.manifest as PackageAsset[]).every(a => a.primaryVerified && a.backupVerified && a.checksum)) throw new Error("cleanup_not_authorized");
  if (op.stage === "cleanup_completed") return { pending: false };
  if (!["cleanup_pending", "cleanup_running", "cleanup_failed"].includes(op.stage)) throw new Error("cleanup_not_authorized");
  const client = await db();
  const token = crypto.randomUUID(), now = new Date().toISOString();
  // One worker per book: the lease is claimed atomically; an expired lease is resumable.
  const { data: locked } = await client.from("memory_book_storage_operations").update({ lease_token: token, lease_until: new Date(Date.now() + 5 * 60000).toISOString(), stage: "cleanup_running" }).eq("book_id", bookId).or(`lease_until.is.null,lease_until.lt.${now}`).select("*").maybeSingle();
  if (!locked) return { pending: true, busy: true };
  const prefix = `users/${userId}/memory-book/${bookId}/working/`;
  const results: Row[] = Array.isArray(locked.cleanup_results) ? locked.cleanup_results : [];
  const entry = (key: string) => { let r = results.find(x => x.key === key); if (!r) { r = { key }; results.push(r); } return r; };
  const counts = () => ({ cleanup_deleted_primary: results.filter(r => r.primary || r.ok).length, cleanup_deleted_backup: results.filter(r => r.backup || r.ok).length });
  try {
    const primary = storageFor("primary"), backup = storageFor("backup");
    if (!primary || !backup) throw new Error("storage_not_configured");
    if (!primary.listKeys || !backup.listKeys) throw new Error("storage_listing_unsupported");
    const manifest = op.manifest as PackageAsset[];
    for (const asset of manifest) if (asset.target.startsWith(prefix)) throw new Error("cleanup_final_dependency_is_working");
    // Every final dependency is re-read from BOTH providers before any deletion in this batch.
    for (const asset of manifest) for (const adapter of [primary, backup]) {
      const digest = await adapter.digest(asset.target);
      if (digest.checksum !== asset.checksum || digest.sizeBytes !== asset.sizeBytes) throw new Error("cleanup_final_dependency_unverified");
    }
    const inventory = async () => {
      const { data: rows, error } = await client.from("storage_placements").select("object_key,provider,status").like("object_key", `${prefix}%`);
      if (error) throw new Error("cleanup_inventory_failed");
      const physical = { primary: new Set(await primary.listKeys!(prefix)), backup: new Set(await backup.listKeys!(prefix)) };
      const keys = new Set<string>([...physical.primary, ...physical.backup, ...(rows ?? []).filter((r: Row) => r.status !== "deleted").map((r: Row) => String(r.object_key))]);
      for (const key of keys) if (!isWorkingObject(userId, bookId, key)) throw new Error("cleanup_key_invalid");
      return { keys, physical };
    };
    let { keys, physical } = await inventory();
    const total = new Set([...keys, ...results.map(r => String(r.key))]).size;
    await save(bookId, { cleanup_total: total, cleanup_remaining: keys.size, last_error: null }, token);
    let processed = 0;
    for (const key of keys) {
      if (processed >= maxObjects || Date.now() - started > budgetMs) break;
      const r = entry(key);
      for (const role of ["primary", "backup"] as const) {
        const adapter = role === "primary" ? primary : backup;
        // Ledger is a hint only: anything still physically listed is deleted again (idempotent).
        if (r[role] && !physical[role].has(key)) continue;
        await deleteExactObjectVersions(adapter, key);
        await writePlacement(key, adapter.id, { role, status: "deleted", verifiedAt: null, lastError: null });
        r[role] = true; r.ok = !!(r.primary && r.backup); r.at = new Date().toISOString();
        await save(bookId, { cleanup_results: results, ...counts() }, token);
      }
      processed++;
    }
    ({ keys } = await inventory());
    if (keys.size) {
      await save(bookId, { stage: "cleanup_pending", cleanup_remaining: keys.size, cleanup_retry_count: 0, cleanup_next_at: null, cleanup_last_success_at: new Date().toISOString(), lease_token: null, lease_until: null, ...counts() }, token);
      return { pending: true, remaining: keys.size };
    }
    const done = new Date().toISOString();
    const { error: updateError } = await client.from("memory_book_projects").update({ working_cleaned_at: done }).eq("id", bookId).eq("user_id", userId);
    if (updateError) throw new Error("cleanup_timestamp_failed");
    await save(bookId, { stage: "cleanup_completed", cleanup_remaining: 0, cleanup_completed_at: done, cleanup_last_success_at: done, cleanup_next_at: null, cleanup_retry_count: 0, lease_token: null, lease_until: null, last_error: null, ...counts() }, token);
    return { pending: false, remaining: 0 };
  } catch (e) {
    const message = (e instanceof Error ? e.message : "cleanup_failed").slice(0, 300);
    const retry = Number(locked.cleanup_retry_count ?? 0) + 1;
    const terminal = cleanupErrorIsTerminal(message) || retry >= CLEANUP_RETRY_LIMIT;
    await save(bookId, { stage: terminal ? "cleanup_failed" : "cleanup_pending", last_error: message, cleanup_results: results, cleanup_retry_count: retry, cleanup_next_at: terminal ? null : new Date(Date.now() + cleanupRetryDelayMs(retry)).toISOString(), lease_token: null, lease_until: null, ...counts() }, token);
    throw e;
  }
}

/** Server-only: processes due cleanups (called by the authorized dispatcher). */
export async function runDueCleanups(limit = 2) {
  const client = await db(), now = new Date().toISOString();
  const { data, error } = await client.from("memory_book_storage_operations").select("book_id,user_id").not("activated_at", "is", null).in("stage", ["cleanup_pending", "cleanup_running"]).or(`cleanup_next_at.is.null,cleanup_next_at.lte.${now}`).or(`lease_until.is.null,lease_until.lt.${now}`).limit(limit);
  if (error) throw new Error("cleanup_queue_read_failed");
  const out: Row[] = [];
  for (const row of data ?? []) {
    try { out.push({ book: row.book_id, ...(await cleanupBookWorking(row.user_id, row.book_id)) }); }
    catch (e) { out.push({ book: row.book_id, error: e instanceof Error ? e.message.slice(0, 120) : "failed" }); }
  }
  return out;
}
