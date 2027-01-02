// Real dependencies for the verified cleanup engine: Lovable Cloud storage,
// the authoritative storage metadata check and the server-only audit tables.
import type {
  ManualRequest,
  CleanupDeps,
  EntityState,
  EntityType,
  ObjectRow,
  OperationRow,
  PlannedObject,
  Presence,
} from "./engine";
import type { RightsFacts } from "./rights";
import { templateCleanupEnabled, templateRightsFacts, templateFileReferences } from "./template-files.server";
import { LEASE_SECONDS, runCleanup, runEntity } from "./engine";

type Admin = Awaited<typeof import("@/integrations/supabase/client.server")>["supabaseAdmin"];
// The audit tables are new; keep calls loosely typed to avoid coupling.
type Loose = { from: (t: string) => any; rpc: (f: string, a: Record<string, unknown>) => any; storage: Admin["storage"] };

const LIMITS: Record<EntityType, number> = { card: 500, card_draft: 100, card_order_media: 100, live_order_music: 100, live_order: 100, live_card: 500, live_animation: 500, pvg_project: 200, showcase_file: 100, template_file: 100 };
const TABLE: Record<EntityType, string> = {
  card: "user_greeting_cards",
  card_draft: "user_card_drafts",
  card_order_media: "user_card_attempt_sessions",
  live_order_music: "live_card_attempt_sessions",
  live_order: "live_card_attempt_sessions",
  live_card: "live_greeting_cards",
  live_animation: "live_card_animations",
  pvg_project: "pvg_projects",
  showcase_file: "showcase_retired_files",
  template_file: "catalog_template_retired_files",
};

/** The owner's switch for removing unused Showcase files; unreadable or missing = off. */
async function showcaseCleanupEnabled(db: Loose): Promise<boolean> {
  try {
    const { data, error } = await db.from("showcase_cleanup_config").select("cleanup_enabled").eq("id", true).maybeSingle();
    return !error && data?.cleanup_enabled === true;
  } catch {
    return false;
  }
}

async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Marked copies (AI content marking) share the lifecycle of the file they were made from: they
 * are planned, removed and verified with it, in R2 and B2, under the same scope rules. An
 * unreadable ledger stops the run: a cleanup never finishes with an unknown inventory.
 */
async function withMarkedCopies(objects: PlannedObject[]): Promise<PlannedObject[]> {
  if (objects.length === 0) return objects;
  const { markedCopiesOf } = await import("@/lib/content-marking/copies.server");
  const seen = new Set(objects.map((o) => `${o.bucket}/${o.key}`));
  const out = [...objects];
  for (const copy of await markedCopiesOf(objects)) {
    if (seen.has(`${copy.bucket}/${copy.key}`)) continue;
    seen.add(`${copy.bucket}/${copy.key}`);
    out.push({ bucket: copy.bucket, key: copy.key, role: "marked_copy" });
  }
  return out;
}

export interface ServerDepsOptions {
  /** Restrict a run to these item IDs (used by isolated tests only). */
  onlyIds?: string[];
  /** Overrides for simulated provider behaviour in isolated tests. */
  override?: Partial<Pick<CleanupDeps, "remove" | "present">>;
  /**
   * A staff member's explicitly confirmed removal of ONE R2-pinned video
   * greeting. It does not depend on the owner's switch for automatic PVG
   * cleanup, handles R2 and B2 only, never sends a deletion to Lovable Cloud
   * storage and never cancels a generation.
   */
  pvgManualR2?: boolean;
}

export async function serverDeps(opts: ServerDepsOptions = {}): Promise<CleanupDeps> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const db = supabaseAdmin as unknown as Loose;

  const opFromRow = (r: Record<string, unknown>): OperationRow => ({
    id: String(r["id"]),
    entityType: r["entity_type"] as EntityType,
    entityId: String(r["entity_id"]),
    status: r["status"] as OperationRow["status"],
    nextAttemptAt: (r["next_attempt_at"] as string | null) ?? null,
    deletedAtSnapshot: (r["deleted_at_snapshot"] as string | null) ?? null,
  });

  const present = async (bucket: string, key: string): Promise<Presence> => {
    if (bucket === "r2") return presentR2B2(db, key);
    const meta = await db.rpc("cleanup_object_present", { _bucket: bucket, _key: key });
    if (meta.error || typeof meta.data !== "boolean") return "unknown";
    let head: Presence;
    try {
      const r = await supabaseAdmin.storage.from(bucket).exists(key);
      const status = (r.error as { status?: number } | null)?.status;
      head = r.data === true ? "present" : status === 404 || status === 400 ? "absent" : "unknown";
    } catch {
      head = "unknown";
    }
    if (meta.data && head !== "unknown") return "present";
    if (!meta.data && head === "absent") return "absent";
    if (meta.data && head === "unknown") return "present";
    return "unknown";
  };

  // The owner's switch for the new PVG cleanup (R2/B2 removal, expired
  // downloaded films). Read fresh each time; unreadable = off.
  const pvgNew = async (): Promise<boolean> => {
    const { pvgNewCleanupEnabled } = await import("@/lib/personal-video/cleanup-switch.server");
    return pvgNewCleanupEnabled();
  };
  const manualR2 = opts.pvgManualR2 === true;
  // R2/B2 handling of a project's own folder: the owner's switch, or this one manual run.
  const pvgR2 = async (): Promise<boolean> => manualR2 || pvgNew();

  const deps: CleanupDeps = {
    now: () => new Date(),
    pvgR2CleanupEnabled: pvgR2,
    legacyExcluded: (type) => manualR2 && type === "pvg_project",
    newToken: () => crypto.randomUUID(),
    async listCandidates(type) {
      if (type === "template_file") {
        if (!(await templateCleanupEnabled(db))) return [];
        let q = db.from(TABLE.template_file).select("id").is("permanently_deleted_at", null).lte("purge_after", new Date().toISOString());
        if (opts.onlyIds) q = q.in("id", opts.onlyIds);
        const r = await q.order("purge_after", { ascending: true }).order("id", { ascending: true }).limit(LIMITS.template_file);
        if (r.error) throw new Error(`candidates ${type}: ${r.error.message}`);
        return (r.data ?? []).map((row: { id: string }) => row.id);
      }
      if (type === "showcase_file") {
        // Unused Showcase files are listed only while the owner's switch is on
        // and only with a recorded removal date; neither is set by default.
        if (!(await showcaseCleanupEnabled(db))) return [];
        let q = db.from(TABLE.showcase_file).select("id").is("permanently_deleted_at", null).lte("purge_after", new Date().toISOString());
        if (opts.onlyIds) q = q.in("id", opts.onlyIds);
        const r = await q.order("purge_after", { ascending: true }).limit(LIMITS.showcase_file);
        if (r.error) throw new Error(`candidates ${type}: ${r.error.message}`);
        return ((r.data ?? []) as { id: string }[]).map((row) => row.id);
      }
      if (type === "live_order") {
        const r = await db.from(TABLE.live_order).select("id").eq("lifecycle_version",1).is("permanently_deleted_at",null).or(`retention_deadline.lte.${new Date().toISOString()},recovery_deadline.lte.${new Date().toISOString()},purge_started_at.not.is.null`).limit(100);
        if(r.error) throw new Error(r.error.message);
        return (r.data ?? []).map((s: {id:string})=>s.id).filter((id:string)=> !opts.onlyIds || opts.onlyIds.includes(id));
      }
      if (type === "live_order_music") {
        const due = await db.rpc("list_due_live_order_music", {});
        if (due.error) throw new Error(due.error.message);
        return (due.data ?? []).filter((id: string) => !opts.onlyIds || opts.onlyIds.includes(id));
      }
      if (type === "card_order_media") {
        const due = await db.rpc("list_due_card_order_media", {});
        if (due.error) throw new Error(due.error.message);
        return (due.data ?? []).filter((id: string) => !opts.onlyIds || opts.onlyIds.includes(id));
      }
      const now = new Date().toISOString();
      let q = db.from(TABLE[type]).select("id");
      if (type === "card_draft") {
        // Explicit R2 retirement uses the existing 30-day rule. A completed
        // order's drafts (R2 or legacy) use their separate order deadline.
        q = q.or(`and(storage_bucket.eq.r2,deleted_at.not.is.null,purge_after.lte.${now}),order_purge_after.lte.${now}`).is("permanently_deleted_at", null).is("restored_to_card_id", null);
      } else {
        q = q.lte("purge_after", now);
        // Create Card: deleted cards, plus every variant covered by the order countdown.
        q = type === "card" ? q.or("deleted_at.not.is.null,delivered_at.not.is.null,and(generation_package_id.is.null,retention_started_at.not.is.null)").is("permanently_deleted_at", null) : q.not("deleted_at", "is", null);
      }
      if (type === "pvg_project") q = q.eq("permanently_deleted", false);
      if (opts.onlyIds) q = q.in("id", opts.onlyIds);
      const { data, error } = await q.order("purge_after", { ascending: true }).limit(LIMITS[type]);
      if (error) throw new Error(`candidates ${type}: ${error.message}`);
      const ids = ((data ?? []) as { id: string }[]).map((r) => r.id);
      if (type === "pvg_project" && (await pvgNew())) {
        // Finished films past the retention deadline recorded at their first
        // download. Only while the owner's switch is on; a project without a
        // recorded deadline is never listed.
        let d = db.from(TABLE[type]).select("id").is("deleted_at", null).eq("permanently_deleted", false)
          .not("first_download_at", "is", null).lte("retention_deadline", now);
        if (opts.onlyIds) d = d.in("id", opts.onlyIds);
        const due = await d.order("retention_deadline", { ascending: true }).limit(LIMITS[type]);
        if (due.error) throw new Error(`candidates ${type}: ${due.error.message}`);
        for (const r of (due.data ?? []) as { id: string }[]) if (!ids.includes(r.id)) ids.push(r.id);
      }
      return ids;
    },
    async loadEntity(type, id): Promise<EntityState | null> {
      if (type === "template_file") {
        const { data, error } = await db.from(TABLE.template_file).select("id,template_id,retired_at,purge_after,permanently_deleted_at").eq("id", id).maybeSingle();
        if (error) throw new Error(`load ${type}: ${error.message}`);
        return data ? { id: data.id, ownerUserId: null, deletedAt: data.retired_at, purgeAfter: data.purge_after ?? null, permanentlyDeleted: data.permanently_deleted_at !== null, storageProjectId: data.template_id } : null;
      }
      if (type === "showcase_file") {
        const { data, error } = await db.from(TABLE.showcase_file).select("id,work_id,retired_at,purge_after,permanently_deleted_at").eq("id", id).maybeSingle();
        if (error) throw new Error(`load ${type}: ${error.message}`);
        return data ? { id: data.id, ownerUserId: null, deletedAt: data.retired_at, purgeAfter: data.purge_after ?? null, permanentlyDeleted: data.permanently_deleted_at !== null, storageProjectId: data.work_id } : null;
      }
      if (type === "live_order") {
        const { liveOrderInventory } = await import("@/lib/live-cards/cleanup-inventory.server");
        const {order,projects} = await liveOrderInventory(id);
        const r = await db.rpc("live_order_deadline",{_id:id});
        if(r.error) throw new Error(r.error.message);
        return { id, ownerUserId:order.user_id, deletedAt:order.deleted_at ?? order.first_delivered_at, purgeAfter:order.purge_started_at ?? r.data, permanentlyDeleted:!!order.permanently_deleted_at, storageProjectIds:projects, retentionKind:"order_completed" };
      }
      if (type === "card_order_media") {
        const { data, error } = await db.from(TABLE.card_order_media).select("id,user_id,completed_at,purge_after,music_files_deleted_at").eq("id", id).maybeSingle();
        if (error) throw new Error(error.message);
        return data ? { id: data.id, ownerUserId: data.user_id, deletedAt: data.completed_at, purgeAfter: data.purge_after, permanentlyDeleted: Boolean(data.music_files_deleted_at), retentionKind: "order_completed" } : null;
      }
      if (type === "live_order_music") {
        const result = await db.from(TABLE.live_order_music).select("id,user_id,music_files_deleted_at").eq("id", id).maybeSingle();
        if (result.error) throw new Error(result.error.message);
        if (!result.data) return null;
        const state = await db.rpc("live_music_retention_state", { _user: result.data.user_id, _order: id });
        if (state.error) throw new Error(state.error.message);
        return { id, ownerUserId: result.data.user_id, deletedAt: state.data.startedAt, purgeAfter: state.data.deadline, permanentlyDeleted: Boolean(result.data.music_files_deleted_at), retentionKind: "order_completed" };
      }
      const cols = type === "pvg_project" ? "id, user_id, deleted_at, purge_after, permanently_deleted, first_download_at, retention_deadline" : type === "card_draft" ? "id, user_id, deleted_at, purge_after, source_card_id, order_retention_started_at, order_purge_after, permanently_deleted_at" : type === "card" ? "id, user_id, deleted_at, purge_after, retention_started_at, permanently_deleted_at" : "id, user_id, deleted_at, purge_after";
      const { data, error } = await db.from(TABLE[type]).select(cols).eq("id", id).maybeSingle();
      if (error) throw new Error(`load ${type}: ${error.message}`);
      if (!data) return null;
      if (type === "pvg_project" && !data.deleted_at && data.first_download_at && data.retention_deadline && (await pvgNew())) {
        // A finished, downloaded film: the first download anchors the
        // operation and the recorded retention deadline is its due date.
        return { id: data.id, ownerUserId: data.user_id ?? null, deletedAt: data.first_download_at, purgeAfter: data.retention_deadline, permanentlyDeleted: data.permanently_deleted === true, retentionKind: "order_completed" };
      }
      return {
        id: data.id,
        ownerUserId: data.user_id ?? null,
        // The card's immutable retention anchor fences cleanup like a deletion time.
        deletedAt: (type === "card" ? data.retention_started_at ?? data.deleted_at : type === "card_draft" ? data.deleted_at ?? data.order_retention_started_at : data.deleted_at) ?? null,
        purgeAfter: (type === "card_draft" ? data.deleted_at ? data.purge_after : data.order_purge_after : data.purge_after) ?? null,
        permanentlyDeleted: type === "card" || type === "card_draft" ? data.permanently_deleted_at !== null : data.permanently_deleted === true,
        ...(type === "card_draft" ? { storageProjectId: data.source_card_id ?? null, retentionKind: data.deleted_at ? "explicit_retirement" as const : "order_completed" as const } : {}),
      };
    },
    async planObjects(type, id): Promise<PlannedObject[]> {
      const out: PlannedObject[] = [];
      const add = (bucket: unknown, key: unknown, role: string) => {
        if (typeof bucket === "string" && bucket && typeof key === "string" && key) out.push({ bucket, key, role });
      };
      if (type === "template_file") {
        const { data, error } = await db.from(TABLE.template_file).select("role,storage_path").eq("id", id).single();
        if (error) throw new Error(error.message);
        return withMarkedCopies([{ bucket: "r2", key: data.storage_path, role: data.role === "thumbnail" ? "template_thumbnail" : "template_image" }]);
      }
      if (type === "showcase_file") {
        // Exactly the one recorded file; a Showcase folder is never enumerated.
        const { data, error } = await db.from(TABLE.showcase_file).select("role,storage_path").eq("id", id).single();
        if (error) throw new Error(error.message);
        return [{ bucket: "r2", key: data.storage_path, role: data.role === "cover" ? "showcase_cover" : "showcase_media" }];
      }
      if (type === "live_order") return withMarkedCopies((await (await import("@/lib/live-cards/cleanup-inventory.server")).liveOrderInventory(id,true)).objects);
      if (type === "card_order_media") {
        const { data: order, error } = await db.from(TABLE.card_order_media).select("id,user_id").eq("id", id).single();
        if (error) throw new Error(error.message);
        const [audio, jobs, placements, photos] = await Promise.all([
          db.from("music_generation_operations").select("storage_bucket,storage_path").eq("order_id", id).eq("owner_user_id", order.user_id).eq("origin", "customer"),
          db.from("create_card_mp4_jobs").select("output_key").eq("order_id", id).eq("owner_user_id", order.user_id),
          db.from("storage_placements").select("object_key").like("object_key", `users/${order.user_id}/standard-card/${id}/%`),
          db.from("create_card_photos").select("storage_bucket,storage_path").eq("order_id",id).eq("user_id",order.user_id).is("files_deleted_at",null),
        ]);
        for (const result of [audio, jobs, placements, photos]) if (result.error) throw new Error(result.error.message);
        for (const file of photos.data ?? []) add(file.storage_bucket, file.storage_path, "reference_photo");
        for (const file of audio.data ?? []) add(file.storage_bucket, file.storage_path, "order_audio");
        for (const job of jobs.data ?? []) add("r2", job.output_key, "order_mp4");
        for (const file of placements.data ?? []) add("r2", file.object_key, "order_owned_intermediate");
        // Provider listing is authoritative for uploads interrupted before a
        // placement could be recorded; never enumerate outside this order.
        const { providerById } = await import("@/lib/storage/registry.server");
        for (const provider of [providerById("r2"), providerById("b2")]) {
          if (!provider?.isReady() || !provider.listKeys) throw new Error("order_media_inventory_unknown");
          for (const key of await provider.listKeys(`users/${order.user_id}/standard-card/${id}/`)) add("r2", key, "order_owned_physical");
        }
      } else if (type === "live_order_music") {
        const order = await db.from(TABLE.live_order_music).select("user_id").eq("id", id).single();
        if (order.error) throw new Error(order.error.message);
        const prefix = `users/${order.data.user_id}/live-card/${id}/source/music-`;
        const { providerById } = await import("@/lib/storage/registry.server");
        for (const provider of [providerById("r2"), providerById("b2")]) {
          if (!provider?.isReady() || !provider.listKeys) throw new Error("order_media_inventory_unknown");
          for (const key of await provider.listKeys(prefix)) add("r2", key, "live_order_audio");
        }
        const audio = await db.from("music_generation_operations").select("storage_bucket,storage_path").eq("product", "live_cards").eq("product_order_id", id).eq("owner_user_id", order.data.user_id);
        if (audio.error) throw new Error(audio.error.message);
        for (const file of audio.data ?? []) add(file.storage_bucket, file.storage_path, "live_order_audio");
      } else if (type === "card") {
        const { data } = await db.from(TABLE.card).select("user_id, storage_bucket, storage_path, final_storage_bucket, final_storage_path, delivered_final_storage_bucket, delivered_final_storage_path").eq("id", id).maybeSingle();
        if (data) {
          add(data.storage_bucket || "user-greeting-cards", data.storage_path, "artwork");
          add(data.final_storage_bucket || "user-greeting-cards", data.final_storage_path, "final");
          // An MP4 belongs to the order, not the image variant's namespace.
          if (!data.delivered_final_storage_path?.startsWith(`users/${data.user_id}/standard-card/`) || data.delivered_final_storage_path.startsWith(`users/${data.user_id}/standard-card/${id}/`)) add(data.delivered_final_storage_bucket || "user-greeting-cards", data.delivered_final_storage_path, "delivered_final");
          // Every recorded R2 revision/temp file of this exact variant, including
          // superseded composed finals, without treating them as new generations.
          const { data: owned, error: ownedError } = await db.from("storage_placements").select("object_key").like("object_key", `users/${data.user_id}/standard-card/${id}/%`);
          if (ownedError) throw new Error(ownedError.message);
          for (const file of owned ?? []) add("r2", file.object_key, "variant_owned_revision");
          const { data: restoredDrafts, error: restoredError } = await db.from(TABLE.card_draft).select("storage_bucket, storage_path, source_storage_bucket, source_storage_path").eq("restored_to_card_id", id);
          if (restoredError) throw new Error(restoredError.message);
          for (const draft of restoredDrafts ?? []) {
            add(draft.storage_bucket, draft.storage_path, "restored_draft_copy");
            add(draft.source_storage_bucket, draft.source_storage_path, "restored_draft_source");
          }
        }
      } else if (type === "card_draft") {
        const { data, error } = await db.from(TABLE.card_draft).select("user_id, source_card_id, storage_bucket, storage_path, source_storage_bucket, source_storage_path").eq("id", id).single();
        if (error) throw new Error(error.message);
        add(data.storage_bucket, data.storage_path, "admin_draft");
        add(data.source_storage_bucket, data.source_storage_path, "admin_draft_source");
        if (data.user_id && data.source_card_id) {
          const { data: owned, error: ownedError } = await db.from("storage_placements").select("object_key").like("object_key", `users/${data.user_id}/standard-card/${data.source_card_id}/%`);
          if (ownedError) throw new Error(ownedError.message);
          for (const file of owned ?? []) add("r2", file.object_key, "draft_owned_revision");
        }
      } else if (type === "live_card") {
        const { data } = await db.from(TABLE.live_card).select("storage_bucket, storage_path, video_storage_bucket, video_storage_path").eq("id", id).maybeSingle();
        if (data) {
          add(data.storage_bucket, data.storage_path, "source_image");
          add(data.video_storage_bucket, data.video_storage_path, "video");
        }
      } else if (type === "live_animation") {
        const { data } = await db.from(TABLE.live_animation).select("storage_bucket, storage_path, music_storage_bucket, music_storage_path, final_bucket, final_path").eq("id", id).maybeSingle();
        if (data) {
          add(data.storage_bucket, data.storage_path, "animation");
          add(data.music_storage_bucket, data.music_storage_path, "music");
          // Delivered (finished) animation; the source image belongs to its live card and is never planned here.
          add(data.final_bucket, data.final_path, "final_animation");
        }
      } else {
        const { collectProjectFiles } = await import("@/lib/personal-video/pvg.server");
        for (const f of await collectProjectFiles(id)) add(f.bucket, f.path, f.role);
        if (await pvgR2()) {
          // R2 primary + B2 backup: every recorded placement of this project's
          // own folder and, as the authority, what each provider really lists
          // there (customer music, interrupted uploads, superseded files).
          const project = await db.from(TABLE.pvg_project).select("user_id, storage_routing").eq("id", id).maybeSingle();
          if (project.error) throw new Error(project.error.message);
          if (project.data?.user_id) {
            const prefix = `users/${project.data.user_id}/personal-video-greeting/${id}/`;
            const placed = await db.from("storage_placements").select("object_key").like("object_key", `${prefix}%`);
            if (placed.error) throw new Error(placed.error.message);
            for (const file of placed.data ?? []) add("r2", file.object_key, "project_owned_recorded");
            if (project.data.storage_routing === "r2" || out.some((o) => o.bucket === "r2")) {
              const { providerById } = await import("@/lib/storage/registry.server");
              for (const provider of [providerById("r2"), providerById("b2")]) {
                if (!provider?.isReady() || !provider.listKeys) throw new Error("pvg_media_inventory_unknown");
                for (const key of await provider.listKeys(prefix)) add("r2", key, "project_owned_physical");
              }
            }
          }
        }
      }
      const seen = new Set<string>();
      return withMarkedCopies(out.filter((o) => (seen.has(`${o.bucket}/${o.key}`) ? false : (seen.add(`${o.bucket}/${o.key}`), true))));
    },
    async activeRightsBlock(type, id) {
      const { rightsBlockFromFacts } = await import("./rights");
      const blocked = rightsBlockFromFacts(type, await loadRightsFacts(db, type, id, manualR2), new Date());
      if (!blocked && (type === "showcase_file" || type === "template_file")) {
        for (const o of await deps.planObjects(type, id)) {
          if (await deps.referenceCount(o.bucket, o.key, type, id) !== 0) return type === "template_file" ? "template_file_still_referenced" : "showcase_file_still_referenced";
        }
        return null;
      }
      if (blocked || type !== "card_draft") return blocked;
      for (const o of await deps.planObjects(type, id)) {
        if (await deps.referenceCount(o.bucket, o.key, type, id) !== 0) return "draft_still_referenced";
      }
      return null;
    },
    async beforeInventory(type,id,manual) {
      if(type!=="live_order") return;
      const r=await db.rpc("begin_live_order_purge",{_id:id,_early:manual?.allowBeforeRetention ?? false});
      if(r.error || r.data!==true) throw new Error("live_order_purge_blocked");
    },
    async beforeDelete(type, id) {
      // A manual staff removal never cancels provider work; running work blocks it earlier.
      if (type === "pvg_project" && !manualR2) {
        const { cancelRunningScenes } = await import("@/lib/personal-video/pvg.server");
        await cancelRunningScenes(id);
      }
    },
    async finalize(type, id) {
      if(type === "live_order") {
        for(const f of await deps.planObjects(type,id)) {
          if(await deps.referenceCount(f.bucket,f.key,type,id)===0 && await present(f.bucket,f.key)!=="absent") throw new Error("live_order_copy_remaining");
        }
        const r=await db.rpc("finish_live_order_purge",{_id:id});
        if(r.error) throw new Error(r.error.message);
      } else if (type === "card_order_media") {
        const at = new Date().toISOString();
        // Re-plan after the pass: a late upload cannot disappear from the audit
        // merely because the initial inventory was empty or incomplete.
        for (const file of await deps.planObjects(type, id)) {
          const refs = await deps.referenceCount(file.bucket, file.key, type, id);
          if (refs === 0 && await present(file.bucket, file.key) !== "absent") throw new Error("order_media_still_present");
        }
        await must(db.from("create_card_photos").update({ files_deleted_at: at }).eq("order_id",id));
        await must(db.from("music_generation_operations").update({ files_deleted_at: at }).eq("order_id", id).eq("origin", "customer"));
        await must(db.from("create_card_mp4_jobs").update({ files_deleted_at: at }).eq("order_id", id));
        await must(db.from(TABLE.card_order_media).update({ music_files_deleted_at: at }).eq("id", id));
      } else if (type === "live_order_music") {
        for (const file of await deps.planObjects(type, id)) {
          if (await deps.referenceCount(file.bucket, file.key, type, id) === 0 && await present(file.bucket, file.key) !== "absent") throw new Error("order_media_still_present");
        }
        const at = new Date().toISOString();
        await must(db.from("music_generation_operations").update({ files_deleted_at: at }).eq("product", "live_cards").eq("product_order_id", id));
        await must(db.from(TABLE.live_order_music).update({ music_files_deleted_at: at }).eq("id", id));
      } else if (type === "card") {
        // Keep an unavailable tombstone in the unified Admin order; the audit
        // and cleanup objects retain the exact verified deletion history.
        await must(db.from(TABLE.card).update({ permanently_deleted_at: new Date().toISOString(), is_shared: false }).eq("id", id).is("permanently_deleted_at", null));
        await must(db.from(TABLE.card_draft).update({ permanently_deleted_at: new Date().toISOString() }).eq("restored_to_card_id", id).is("permanently_deleted_at", null));
      } else if (type === "card_draft") {
        await must(db.from(TABLE.card_draft).update({ permanently_deleted_at: new Date().toISOString() }).eq("id", id).is("permanently_deleted_at", null));
      } else if (type === "live_card") {
        await must(db.from(TABLE.live_card).delete().eq("id", id));
      } else if (type === "live_animation") {
        await must(db.from(TABLE.live_animation).delete().eq("id", id));
      } else if (type === "showcase_file" || type === "template_file") {
        // The record is closed only when nothing uses the file and both
        // providers confirm it is gone.
        for (const f of await deps.planObjects(type, id)) {
          if (await deps.referenceCount(f.bucket, f.key, type, id) !== 0) throw new Error(`${type}_still_referenced`);
          if (await present(f.bucket, f.key) !== "absent") throw new Error(`${type}_still_present`);
        }
        await must(db.from(TABLE[type]).update({ permanently_deleted_at: new Date().toISOString() }).eq("id", id).is("permanently_deleted_at", null));
      } else {
        if (await pvgR2()) {
          // Never call a project removed while a file of its own folder is
          // still in R2, B2 or the earlier storage.
          const { inScope } = await import("./engine");
          const owner = await db.from(TABLE.pvg_project).select("user_id").eq("id", id).maybeSingle();
          if (owner.error || !owner.data?.user_id) throw new Error("pvg_owner_unknown");
          for (const f of await deps.planObjects(type, id)) {
            if (!inScope(type, owner.data.user_id, f.bucket, f.key, id)) continue;
            if (await deps.referenceCount(f.bucket, f.key, type, id) === 0 && await present(f.bucket, f.key) !== "absent") throw new Error("pvg_media_still_present");
          }
        }
        const { finalizePvgProjectRecord } = await import("@/lib/personal-video/order.server");
        await finalizePvgProjectRecord(id);
      }
    },
    present: opts.override?.present ?? present,
    remove:
      opts.override?.remove ??
      (async (bucket, key, guard) => {
        if (manualR2) {
          // R2 and B2 only: nothing is ever asked of Lovable Cloud storage here.
          if (bucket !== "r2") return { ok: false, listed: false, status: 403, message: "legacy_storage_excluded" };
          const { readPlatformState, primaryWritesBlocked } = await import("@/lib/storage/platform-state.server");
          if (primaryWritesBlocked((await readPlatformState("global", true)).mode)) return { ok: false, listed: false, status: 503, message: "storage_mode_blocks_delete" };
        }
        if (bucket === "r2") return removeR2B2(db, key, guard);
        const { data, error } = await supabaseAdmin.storage.from(bucket).remove([key]);
        if (error) {
          const e = error as { status?: number; statusCode?: string };
          const status = e.status ?? (Number(e.statusCode) || undefined);
          return { ok: false, listed: false, status, message: error.message };
        }
        return { ok: true, listed: (data ?? []).some((f) => f.name === key) };
      }),
    async referenceCount(bucket, key, type, id) {
      const { data, error } = await db.rpc("cleanup_object_reference_count", { _bucket: bucket, _key: key, _entity_type: type, _entity_id: id });
      if (error) throw new Error(error.message);
      let refs = Number(data ?? 0);
      if (type === "card" || type === "card_draft") {
        let q = db.from(TABLE.card_draft).select("id").eq("storage_bucket", bucket).eq("storage_path", key).is("permanently_deleted_at", null);
        if (type === "card_draft") q = q.neq("id", id);
        else q = q.or(`restored_to_card_id.is.null,restored_to_card_id.neq.${id}`);
        const drafts = await q;
        if (drafts.error) throw new Error(drafts.error.message);
        refs += (drafts.data ?? []).length;
      }
      if (type === "card_draft") {
        const other = await db.from("storage_file_refs").select("source_table, file_id").eq("bucket", bucket).eq("object_path", key);
        if (other.error) throw new Error(other.error.message);
        // A marked copy's own ledger row is not another owner of the file.
        refs += (other.data ?? []).filter((r: { source_table: string; file_id: string }) => r.source_table !== "content_marked_copies" && (r.source_table !== TABLE.card_draft || r.file_id !== id)).length;
      }
      if (type === "template_file") refs += await templateFileReferences(db, bucket, key);
      if (type === "showcase_file") {
        // Active works and drafts (published or hidden), the other website
        // sections and every product record that names this exact file.
        const uses = await Promise.all([
          db.from("showcase_works").select("id").is("deleted_at", null).eq("storage_path", key),
          db.from("showcase_works").select("id").is("deleted_at", null).eq("cover_storage_path", key),
          db.from("hero_showcase_cards").select("id").eq("storage_bucket", bucket).eq("storage_path", key),
          db.from("studio_promo_windows").select("id").eq("storage_bucket", bucket).eq("storage_path", key),
          db.from("storage_file_refs").select("file_id").eq("bucket", bucket).eq("object_path", key),
        ]);
        for (const use of uses) {
          if (use.error) throw new Error(use.error.message);
          refs += (use.data ?? []).length;
        }
      }
      if (!Number.isFinite(refs) || refs < 0) throw new Error("reference_count_unknown");
      return refs;
    },
    store: {
      async getOperation(type, id) {
        const { data, error } = await db.from("cleanup_operations").select("*").eq("entity_type", type).eq("entity_id", id).maybeSingle();
        if (error) throw new Error(error.message);
        return data ? opFromRow(data) : null;
      },
      async createOperation(type, e, manual) {
        const row = { entity_type: type, entity_id: e.id, owner_user_id: e.ownerUserId, deleted_at_snapshot: e.deletedAt, purge_after_snapshot: e.purgeAfter, is_test: !!opts.onlyIds, ...manualMeta(e, manual) };
        await db.from("cleanup_operations").upsert(row, { onConflict: "entity_type,entity_id", ignoreDuplicates: true });
        const op = await deps.store.getOperation(type, e.id);
        if (!op) throw new Error("operation not created");
        return op;
      },
      async resetOperation(opId, e, manual) {
        await must(
          db.from("cleanup_operations").update({ status: "PENDING", next_attempt_at: null, last_error: null, deleted_at_snapshot: e.deletedAt, purge_after_snapshot: e.purgeAfter, updated_at: new Date().toISOString(), ...(manual ? manualMeta(e, manual) : {}) }).eq("id", opId).is("lease_token", null),
        );
      },
      async claim(opId, token) {
        const { data, error } = await db.rpc("claim_cleanup_operation", { _op: opId, _token: token, _seconds: LEASE_SECONDS });
        return !error && data === true;
      },
      async finishOperation(opId, token, p) {
        const now = new Date().toISOString();
        await must(
          db.from("cleanup_operations").update({
            status: p.status,
            next_attempt_at: p.nextAttemptAt,
            last_error: p.lastError,
            objects_total: p.counts.total,
            objects_verified: p.counts.verified,
            objects_absent: p.counts.absent,
            objects_protected: p.counts.protected,
            objects_unresolved: p.counts.unresolved,
            record_finalized_at: p.finalized ? now : null,
            lease_token: null,
            lease_until: null,
            updated_at: now,
          }).eq("id", opId).eq("lease_token", token),
        );
      },
      async upsertObjects(op, e, objects, eligibility) {
        if (objects.length === 0) return;
        const rows = await Promise.all(
          objects.map(async (o) => ({
            operation_id: op.id,
            entity_type: op.entityType,
            entity_id: op.entityId,
            bucket: o.bucket,
            object_key: o.key,
            key_hash: await sha256(`${o.bucket}/${o.key}`),
            role: o.role,
            eligibility,
            deleted_at_snapshot: e.deletedAt,
            purge_after_snapshot: e.purgeAfter,
          })),
        );
        await must(db.from("cleanup_object_audit").upsert(rows, { onConflict: "operation_id,bucket,object_key", ignoreDuplicates: true }));
      },
      async listObjects(opId): Promise<ObjectRow[]> {
        const { data, error } = await db.from("cleanup_object_audit").select("id, bucket, object_key, status, attempt, next_attempt_at").eq("operation_id", opId).order("created_at");
        if (error) throw new Error(error.message);
        return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
          id: String(r["id"]),
          bucket: String(r["bucket"]),
          key: String(r["object_key"]),
          status: r["status"] as ObjectRow["status"],
          attempt: Number(r["attempt"] ?? 0),
          nextAttemptAt: (r["next_attempt_at"] as string | null) ?? null,
        }));
      },
      async updateObject(obj, opId, u) {
        const now = new Date().toISOString();
        await must(
          db.from("cleanup_object_audit").update({ status: u.status, attempt: u.attempt, api_result: u.apiResult, verification: u.verification, error: u.error, next_attempt_at: u.nextAttemptAt, last_attempt_at: now, updated_at: now }).eq("id", obj.id),
        );
        await must(
          db.from("cleanup_object_attempts").insert({ object_id: obj.id, operation_id: opId, attempt: u.attempt, api_result: u.apiResult, verification: u.verification, status: u.status, error: u.error }),
        );
      },
    },
  };
  return deps;
}

type Res = { data: any; error: { message: string } | null };
/** Loads every fact the rights decision needs; any read error marks the facts incomplete. */
async function loadRightsFacts(db: Loose, type: EntityType, id: string, pvgManualR2 = false): Promise<RightsFacts | null> {
  const q = async (p: PromiseLike<Res>) => {
    const r = await p;
    if (r.error) throw new Error(r.error.message);
    return r.data;
  };
  try {
    if (type === "template_file") return templateRightsFacts(db, id);
    if (type === "showcase_file") {
      const file = await q(db.from(TABLE.showcase_file).select("work_id,role,permanently_deleted_at").eq("id", id).maybeSingle());
      if (!file || file.permanently_deleted_at) return null;
      const work = await q(db.from("showcase_works").select("storage_path,cover_storage_path,deleted_at").eq("id", file.work_id).maybeSingle());
      // A work that cannot be found leaves the file's ownership uncertain.
      if (!work) return { incomplete: true };
      let replacementProtected = true;
      const current = work.deleted_at ? null : file.role === "cover" ? work.cover_storage_path : work.storage_path;
      if (current) {
        const copies = await q(db.from("storage_placements").select("provider,status,checksum,verified_at").eq("object_key", current));
        const verified = (provider: string) => copies.some((c: { provider: string; status: string; checksum: string | null; verified_at: string | null }) => c.provider === provider && c.status === "present" && !!c.checksum && !!c.verified_at);
        replacementProtected = verified("r2") && verified("b2");
      }
      return { showcaseCleanup: await showcaseCleanupEnabled(db), showcaseReplacementProtected: replacementProtected };
    }
    if (type === "live_order") {
      const blocked=await q(db.rpc("live_order_blocked",{_id:id}));
      return blocked ? {incomplete:true} : {jobStatuses:["completed"]};
    }
    if (type === "live_order_music") {
      const order = await q(db.from(TABLE.live_order_music).select("user_id").eq("id", id).single());
      const state = await q(db.rpc("live_music_retention_state", { _user: order.user_id, _order: id }));
      if (!state.deadline || Date.parse(state.deadline) > Date.now() || state.blocked) return { incomplete: true };
      const operations = await q(db.from("music_generation_operations").select("status").eq("product", "live_cards").eq("product_order_id", id));
      return { routing: "r2", buckets: ["r2"], jobStatuses: operations.map((op: { status: string }) => op.status) };
    }
    if (type === "card_order_media") {
      const order = await q(db.from(TABLE.card_order_media).select("user_id,closed_at,completed_at,purge_after,generation_package_id,paid_attempts,attempts_used").eq("id", id).maybeSingle());
      if (!order?.closed_at || !order.completed_at || !order.purge_after || Date.parse(order.purge_after) > Date.now()) return { incomplete: true };
      if (!order.generation_package_id) {
        if (order.paid_attempts>order.attempts_used) return {incomplete:true};
        const children = await q(db.from(TABLE.card).select("id").eq("generation_package_id",id).eq("user_id",order.user_id).is("delivered_at",null).is("deleted_at",null).is("permanently_deleted_at",null).limit(1));
        if (children.length) return {activeDependents:1};
      }
      const [music, jobs] = await Promise.all([
        q(db.from("music_generation_operations").select("status").eq("order_id", id)),
        q(db.from("create_card_mp4_jobs").select("status").eq("order_id", id)),
      ]);
      return { routing: "r2", buckets: ["r2"], jobStatuses: [...music.map((m: { status: string }) => m.status), ...jobs.map((j: { status: string }) => j.status)] };
    }
    if (type === "card_draft") {
      const d = await q(db.from(TABLE.card_draft).select("user_id, source_card_id, source_session_key, storage_bucket, deleted_at, order_retention_started_at, order_purge_after").eq("id", id).maybeSingle());
      if (!d?.user_id || !d.source_card_id || !d.source_session_key) return { incomplete: true };
      const session = await q(db.from("user_card_attempt_sessions").select("closed_at, completed_at, delivered_card_id,generation_package_id").eq("user_id", d.user_id).eq("session_key", d.source_session_key).maybeSingle());
      if (!session) return { incomplete: true };
      if (!d.deleted_at) {
        // Completed-order draft cleanup is independent of the separate explicit
        // retirement rule, but still requires a recorded, identifiable delivery.
        const due = d.order_retention_started_at && d.order_purge_after && Date.parse(d.order_purge_after) <= Date.now();
        if (session.generation_package_id) {
          const exact = await q(db.from(TABLE.card).select("id,delivered_at,purge_after").eq("id",d.source_card_id).eq("user_id",d.user_id).eq("generation_package_id",session.generation_package_id).maybeSingle());
          if (!due || !exact?.delivered_at || !exact.purge_after || Date.parse(exact.purge_after)>Date.now()) return {incomplete:true};
          return {routing:d.storage_bucket === "r2" ? "r2" : "legacy",buckets:[d.storage_bucket],jobStatuses:["completed"]};
        }
        let delivered = !!session.delivered_card_id;
        if (!delivered) {
          const deliveredCards = await q(db.from(TABLE.card).select("id").eq("user_id", d.user_id).eq("attempt_session_key", d.source_session_key).not("delivered_at", "is", null));
          delivered = (deliveredCards ?? []).length === 1;
        }
        if (!due || !session.closed_at || !(session.completed_at || delivered)) return { incomplete: true };
        return { routing: d.storage_bucket === "r2" ? "r2" : "legacy", buckets: [d.storage_bucket], jobStatuses: ["completed"] };
      }
      // Existing explicit retirement remains R2-only and requires the source
      // card to be gone; legacy explicitly retired drafts stay protected.
      if (d.storage_bucket !== "r2") return { incomplete: true };
      const source = await q(db.from(TABLE.card).select("id").eq("id", d.source_card_id).maybeSingle());
      if (source) return { activeDependents: 1 };
      return { routing: "r2", buckets: ["r2"], jobStatuses: [session.closed_at ? "completed" : "processing"] };
    }
    if (type === "card") {
      const c = await q(db.from(TABLE.card).select("status, storage_routing, storage_bucket, final_storage_bucket, is_shared, scheduled_send_at, delivered_at, deleted_at, attempt_session_key, user_id,generation_package_id").eq("id", id).maybeSingle());
      if (!c) return null;
      let openOrder = Boolean(c.generation_package_id && !c.delivered_at && !c.deleted_at);
      if (!c.generation_package_id && c.attempt_session_key) {
        const session = await q(db.from("user_card_attempt_sessions").select("closed_at").eq("user_id", c.user_id).eq("session_key", c.attempt_session_key).maybeSingle());
        openOrder = !!session && !session.closed_at && !c.deleted_at;
      }
      return { routing: c.storage_routing, buckets: [c.storage_bucket, c.final_storage_bucket], isShared: !!c.is_shared, scheduledSendAt: c.scheduled_send_at, delivered: !!c.delivered_at || c.status === "delivered", jobStatuses: [c.status], activeDependents: openOrder ? 1 : 0 };
    }
    if (type === "live_card") {
      const c = await q(db.from(TABLE.live_card).select("user_id, session_id, status, video_status, storage_routing, storage_bucket, video_storage_bucket").eq("id", id).maybeSingle());
      if (!c) return null;
      const parentOrder=await q(db.from("live_card_attempt_sessions").select("lifecycle_version").eq("user_id",c.user_id).eq("session_key",String(c.session_id ?? "")).maybeSingle());
      if(!parentOrder || parentOrder.lifecycle_version>=0) return {incomplete:true};
      const kids = (await q(db.from(TABLE.live_animation).select("deleted_at, is_shared, scheduled_send_at, delivery_status, status").eq("source_card_id", id))) as Record<string, any>[];
      const active = kids.filter((k) => !k.deleted_at || k.is_shared || (k.scheduled_send_at && Date.parse(k.scheduled_send_at) > Date.now() && k.delivery_status !== "sent") || !["ready", "failed", "discarded"].includes(k.status)).length;
      return { routing: c.storage_routing, buckets: [c.storage_bucket, c.video_storage_bucket], jobStatuses: [c.status, ...(c.video_status ? [c.video_status] : [])], activeDependents: active };
    }
    if (type === "live_animation") {
      const a = await q(db.from(TABLE.live_animation).select("user_id, session_id, status, source_card_id, storage_bucket, music_storage_bucket, final_bucket, source_bucket, is_shared, scheduled_send_at, delivery_status").eq("id", id).maybeSingle());
      if (!a) return null;
      const parentOrder=await q(db.from("live_card_attempt_sessions").select("lifecycle_version").eq("user_id",a.user_id).eq("session_key",String(a.session_id ?? "")).maybeSingle());
      if(!parentOrder || parentOrder.lifecycle_version>=0) return {incomplete:true};
      let routing: string | null = null;
      if (a.source_card_id) {
        const parent = await q(db.from(TABLE.live_card).select("storage_routing").eq("id", a.source_card_id).maybeSingle());
        routing = parent?.storage_routing ?? null;
      }
      return { routing, buckets: [a.storage_bucket, a.music_storage_bucket, a.final_bucket, a.source_bucket], isShared: !!a.is_shared, scheduledSendAt: a.scheduled_send_at, delivered: a.delivery_status === "sent", jobStatuses: [a.status] };
    }
    const p = await q(db.from("pvg_projects").select("status, storage_routing, delivered_at, access_expires_at, access_restored_at, retention_deadline").eq("id", id).maybeSingle());
    if (!p) return null;
    const { pvgAccessEnd } = await import("@/lib/personal-video/delivery");
    const { pvgNewCleanupEnabled } = await import("@/lib/personal-video/cleanup-switch.server");
    const vids = (await q(db.from("pvg_videos").select("status, needs_review, storage_bucket, silent_bucket, delivered_at").eq("project_id", id))) as Record<string, any>[];
    const scenes = (await q(db.from("pvg_scenes").select("status, storage_bucket").eq("project_id", id))) as Record<string, any>[];
    // Source files held by a film that waits, is being made or awaits a decision.
    const holds = (await q(db.from("pvg_media_dependencies").select("id").eq("project_id", id).is("released_at", null).limit(1))) as unknown[];
    const buckets = [...vids.flatMap((v) => [v.storage_bucket, v.silent_bucket]), ...scenes.map((s) => s.storage_bucket)];
    const legacy = p.storage_routing !== "r2" || buckets.some((b) => !!b && b !== "r2");
    return {
      activeDependents: (holds ?? []).length,
      routing: p.storage_routing,
      buckets,
      pvgLegacyReserved: legacy && (pvgManualR2 || p.status === "deleted_by_admin"),
      reviewPending: vids.some((v) => v.needs_review === true),
      jobStatuses: [...vids.map((v) => v.status), ...scenes.map((s) => s.status)],
      deliveredAt: p.delivered_at ?? vids.find((v) => v.status === "ready" && v.delivered_at)?.delivered_at ?? null,
      // A film an administrator gave back stays protected until its retention deadline.
      accessExpiresAt: pvgAccessEnd(p.access_expires_at, p.access_restored_at, p.retention_deadline),
      pvgR2Cleanup: pvgManualR2 || (await pvgNewCleanupEnabled()),
      // Only the staff member's own confirmed removal may precede the end of customer access.
      pvgStaffForce: pvgManualR2,
    };
  } catch {
    return { incomplete: true };
  }
}

function manualMeta(e: EntityState, manual?: ManualRequest) {
  if (!manual) return { trigger_kind: "automatic", reason: "retention_expired" };
  const early = !e.purgeAfter || Date.parse(e.purgeAfter) > Date.now();
  return { trigger_kind: "manual", initiated_by: manual.actorUserId, manual_early: early, reason: early ? "admin_manual_before_retention" : "admin_manual" };
}

/** Administrator-initiated permanent deletion through the same verified engine. */
export async function runManualCleanup(type: EntityType, id: string, manual: ManualRequest, opts: ServerDepsOptions = {}) {
  return runEntity(await serverDeps(opts), type, id, manual);
}

async function must(p: PromiseLike<{ error: { message: string } | null }>) {
  const { error } = await p;
  if (error) throw new Error(error.message);
}

export async function runVerifiedCleanup(opts: ServerDepsOptions = {}) {
  return runCleanup(await serverDeps(opts));
}

// ---- Create Card R2 PRIMARY + B2 BACKUP ----------------------------------
// One logical file = the same key in R2 and B2. It counts as absent only when
// both providers authoritatively answer "missing" and B2 holds no version.
async function providers() {
  const { providerById } = await import("@/lib/storage/registry.server");
  return { r2: providerById("r2"), b2: providerById("b2") };
}

async function presentR2B2(db: Loose, key: string): Promise<Presence> {
  const { r2, b2 } = await providers();
  if (!r2?.isReady() || !b2?.isReady()) return "unknown";
  // A backup copy in flight could recreate the file after deletion: wait.
  const { data: rows, error } = await db.from("storage_placements").select("status, backup_lease_until").eq("object_key", key);
  if (error) return "unknown";
  const now = Date.now();
  if ((rows ?? []).some((r: { status: string; backup_lease_until: string | null }) => r.status === "copying" || (r.backup_lease_until && Date.parse(r.backup_lease_until) > now))) return "unknown";
  try {
    const [a, b] = await Promise.all([r2.check(key), b2.check(key)]);
    if (a.state === "exists" || b.state === "exists") return "present";
    if (a.state !== "missing" || b.state !== "missing") return "unknown";
    const versions = (await b2.listVersions(key)).filter((v) => v.key === key);
    return versions.length === 0 ? "absent" : "present";
  } catch {
    return "unknown";
  }
}

async function removeR2B2(db: Loose, key: string, guard?: () => Promise<boolean>) {
  const p = await providers();
  const { storageFor } = await import("@/lib/storage/registry.server");
  const r2 = guard ? storageFor("primary") : p.r2;
  const b2 = p.b2;
  if (!r2?.isReady() || !b2?.isReady()) return { ok: false, listed: false, status: 503, message: "provider_not_ready" };
  const mark = (status: string, provider?: string) => {
    let q = db.from("storage_placements").update({ status, updated_at: new Date().toISOString() }).eq("object_key", key);
    if (provider) q = q.eq("provider", provider);
    return q;
  };
  try {
    // Stop the backup scheduler from copying it again while we delete.
    if (guard && !(await guard())) return { ok: false, listed: false, status: 409, message: "draft_eligibility_lost" };
    if (guard && key.startsWith("system/other/site/templates/")) {
      const frozen = await db.rpc("freeze_catalog_template_backup", { _key: key });
      if (frozen.error || frozen.data !== true) return { ok: false, listed: false, status: 503, message: "template_backup_busy_or_unknown" };
    } else if (guard) {
      const match = key.match(/^users\/([0-9a-f-]+)\/standard-card\/([0-9a-f-]+)\//i);
      const order = match?.[2] ? await db.from("user_card_attempt_sessions").select("id").eq("id", match[2]).maybeSingle() : { data: null, error: null };
      if (order.error) return { ok: false, listed: false, status: 503, message: "order_scope_unknown" };
      const live = key.includes("/live-card/") ? await db.from("live_card_attempt_sessions").select("id,purge_started_at").or(`session_key.eq.${key.split("/")[3]},id.eq.${key.split("/")[3]}`).eq("user_id",key.split("/")[1]).maybeSingle() : {data:null,error:null};
      if(live.error) return {ok:false,listed:false,status:503,message:"live_order_scope_unknown"};
      const frozen = await db.rpc(key.includes("/live-card/") ? live.data?.purge_started_at ? "freeze_live_order_backup" : "freeze_live_order_music_backup" : order.data ? "freeze_create_card_order_backup" : "freeze_card_draft_backup", { _key: key });
      if (frozen.error || frozen.data !== true) return { ok: false, listed: false, status: 503, message: "draft_backup_busy_or_unknown" };
    } else await mark("deleting");
    if (guard && !(await guard())) return { ok: false, listed: false, status: 409, message: "draft_eligibility_lost" };
    if (!(await r2.deleteObject(key))) return { ok: false, listed: false, status: 503, message: "r2_delete_failed" };
    if(key.includes("/live-card/") && (await r2.check(key)).state!=="missing") return {ok:false,listed:false,status:503,message:"r2_absence_not_verified"};
    await mark("deleted", "r2");
    // B2 keeps versions: remove every version of exactly this key, then the current object.
    for (const v of (await b2.listVersions(key)).filter((x) => x.key === key)) {
      if (guard && !(await guard())) return { ok: false, listed: false, status: 409, message: "draft_eligibility_lost" };
      await b2.deleteVersion(key, v.versionId);
    }
    const rest = (await b2.listVersions(key)).filter((x) => x.key === key);
    if (rest.length > 0) return { ok: false, listed: false, status: 503, message: "b2_versions_remaining" };
    if(key.includes("/live-card/") && (await b2.check(key)).state!=="missing") return {ok:false,listed:false,status:503,message:"b2_absence_not_verified"};
    await mark("deleted", "b2");
    return { ok: true, listed: true };
  } catch (e) {
    return { ok: false, listed: false, status: 503, message: (e as Error).message };
  }
}
