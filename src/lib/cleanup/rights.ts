// Pure active-rights decision shared by automatic and manual cleanup.
// Any uncertainty (missing facts, unknown status) blocks deletion.
import type { EntityType } from "./engine";

export interface RightsFacts {
  /** Facts could not be loaded completely. */
  incomplete?: boolean;
  /** Storage routing pin of the item (or its parent card). */
  routing?: string | null;
  /** Every bucket referenced by the item's records. */
  buckets?: (string | null | undefined)[];
  isShared?: boolean;
  scheduledSendAt?: string | null;
  delivered?: boolean;
  /** Statuses of generation/processing jobs belonging to the item. */
  jobStatuses?: (string | null | undefined)[];
  /** PVG videos flagged for administrator review. */
  reviewPending?: boolean;
  /** Dependent (child) items that are still live, shared or scheduled. */
  activeDependents?: number;
  /** PVG delivery access. */
  deliveredAt?: string | null;
  accessExpiresAt?: string | null;
  /**
   * PVG only: the owner's switch for the new PVG cleanup is on, which is the
   * only thing that lets an R2-pinned project (R2 primary + B2 backup) into
   * verified removal. Absent or false = blocked, as before. An authorized
   * staff member's manual removal of one project sets it as well.
   */
  pvgR2Cleanup?: boolean;
  /**
   * PVG only: the project has files in the earlier storage and the removal
   * would be caused by staff (manual run, or a staff-made recycle-bin entry).
   */
  pvgLegacyReserved?: boolean;
  /**
   * PVG only: an authorized staff member's explicitly confirmed permanent
   * removal of ONE project in the recycle bin (owner's order 2026-12-10). It
   * lifts the customer-access wait below and nothing else; automatic cleanup
   * never sets it.
   */
  pvgStaffForce?: boolean;
  /** Showcase only: the owner's switch for removing unused Showcase files is exactly on. */
  showcaseCleanup?: boolean;
  templateCleanup?: boolean;
  templateReplacementProtected?: boolean;
  /**
   * Showcase only: the material that replaced this file is saved and has a
   * verified reserve copy (or the work has no current material of that kind).
   */
  showcaseReplacementProtected?: boolean;
}

const FINISHED = new Set(["ready", "failed", "discarded", "not_selected", "selected", "saved", "preview", "delivered", "cancelled", "canceled", "completed", "succeeded", "error"]);

export function rightsBlockFromFacts(type: EntityType, f: RightsFacts | null, now: Date): string | null {
  if (!f || f.incomplete) return "rights_unknown";
  if (type === "template_file") {
    if (f.templateCleanup !== true) return "template_cleanup_not_authorized";
    if (f.templateReplacementProtected !== true) return "template_replacement_not_protected";
    return (f.activeDependents ?? 0) > 0 ? "template_file_still_referenced" : null;
  }
  if (type === "showcase_file") {
    // Off until the owner authorizes it; a previous file outlives its replacement's protection.
    if (f.showcaseCleanup !== true) return "showcase_cleanup_not_authorized";
    if (f.showcaseReplacementProtected !== true) return "showcase_replacement_not_protected";
    return (f.activeDependents ?? 0) > 0 ? "showcase_file_still_referenced" : null;
  }
  // Staff never cause a removal from the earlier storage (Lovable Cloud): a
  // manual removal, or a project a staff member put in the recycle bin, stops
  // here when any of its files is kept there. A project its own customer
  // deleted follows the ordinary automatic cleanup, as before.
  if (type === "pvg_project" && f.pvgLegacyReserved === true) return "pvg_legacy_storage_reserved";
  // R2/B2 cleanup is supported for Create Card only.
  if (type !== "card" && type !== "card_draft" && type !== "card_order_media" && type !== "live_order_music" && type !== "live_order" && !(type === "pvg_project" && f.pvgR2Cleanup === true) && (f.routing === "r2" || (f.buckets ?? []).some((b) => b === "r2"))) return "r2_cleanup_not_supported";
  if (f.isShared) return "shared_link_active";
  if (f.scheduledSendAt && !f.delivered && Date.parse(f.scheduledSendAt) > now.getTime()) return "scheduled_delivery_pending";
  if (f.reviewPending) return "video_job_unresolved";
  if ((f.jobStatuses ?? []).some((s) => !s || !FINISHED.has(s))) return "job_unfinished";
  if ((f.activeDependents ?? 0) > 0) return "dependent_item_active";
  if (type === "pvg_project" && f.deliveredAt && f.pvgStaffForce !== true) {
    // Guaranteed 7-day download access: blocked until access has started and expired.
    if (!f.accessExpiresAt) return "pvg_access_not_expired";
    const t = Date.parse(f.accessExpiresAt);
    if (!Number.isFinite(t) || t > now.getTime()) return "pvg_access_not_expired";
  }
  return null;
}
