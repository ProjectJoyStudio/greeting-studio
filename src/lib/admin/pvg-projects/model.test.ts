import { describe, expect, it } from "vitest";
import { mayPvg, pvgDeleteOverrideOf, pvgDeletePlanOf, pvgDeleteStateOf, pvgRightsRefusal, pvgCopyState, pvgRecoveryOf, pvgRestoreRefusal, pvgTimeLeft, type PvgRights } from "./model";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const file = (primary: "recorded" | "no_record", removed = false) => ({ primary, removed });

describe("PVG staff permissions", () => {
  it("gives an Admin or Editor nothing from the role alone", () => {
    const admin: PvgRights = { superAdmin: false, role: "admin", permissions: [] };
    expect(mayPvg(admin, "pvg_view")).toBe(false);
    expect(mayPvg({ ...admin, role: "editor", permissions: ["pvg_view"] }, "pvg_media")).toBe(false);
    expect(mayPvg({ ...admin, permissions: ["pvg_recover"] }, "pvg_recover")).toBe(true);
    expect(mayPvg({ superAdmin: true, role: "super_admin", permissions: [] }, "pvg_delete")).toBe(true);
  });
});

describe("restoring a video greeting", () => {
  const allowed = { eligible: true, reason: null };
  it("allows what the server allows when recorded files are left", () => {
    expect(pvgRestoreRefusal(allowed, [file("recorded")])).toBeNull();
    expect(pvgRestoreRefusal(allowed, [])).toBeNull();
  });
  it("never overrides a server refusal", () => {
    expect(pvgRestoreRefusal({ eligible: false, reason: "recovery_expired" }, [file("recorded")])).toBe("recovery_expired");
    expect(pvgRestoreRefusal({ eligible: false, reason: "needs_review" }, [file("recorded")])).toBe("needs_review");
    expect(pvgRestoreRefusal({ eligible: false, reason: null }, [file("recorded")])).toBe("unavailable");
  });
  it("refuses when every recorded file is gone", () => {
    expect(pvgRestoreRefusal(allowed, [file("no_record"), file("recorded", true)])).toBe("files_gone");
  });
});

describe("the server's recovery decision", () => {
  it("treats a project without a recorded deadline as needing review, never as restorable", () => {
    const state = pvgRecoveryOf({ kind: "deleted", eligible: false, reason: "needs_review", deadline: null });
    expect(state.eligible).toBe(false);
    expect(state.reason).toBe("needs_review");
    expect(pvgTimeLeft(state.deadline, NOW)).toBeNull();
  });
  it("is not eligible when the answer is unreadable or carries a reason", () => {
    expect(pvgRecoveryOf(null).eligible).toBe(false);
    expect(pvgRecoveryOf({ kind: "deleted", eligible: true, reason: "recovery_expired" }).eligible).toBe(false);
  });
  it("reports an expired deadline and the time left before it", () => {
    expect(pvgTimeLeft("2026-12-10T11:59:00Z", NOW)).toEqual({ days: 0, hours: 0, expired: true });
    expect(pvgTimeLeft("2026-12-12T16:00:00Z", NOW)).toEqual({ days: 2, hours: 4, expired: false });
  });
});

describe("backup state", () => {
  it("counts only a recorded SHA-256 verification as verified", () => {
    expect(pvgCopyState("r2", "verified")).toBe("verified");
    expect(pvgCopyState("r2", "size_only")).toBe("unverified");
    expect(pvgCopyState("r2", "pending")).toBe("pending");
    expect(pvgCopyState("legacy", "not_configured")).toBe("none");
  });
});

describe("permanent removal of a video greeting", () => {
  const ok = { legacyRefs: 0, rights: null, providersReady: true };
  const r2 = { eligible: true, reason: null, storage_routing: "r2", user_id: "u1", files: 16, purge_after: "2026-12-12T12:00:00Z" };
  it("allows an R2 project in the recycle bin with every check passed", () => {
    const plan = pvgDeletePlanOf("p1", r2, ok, NOW);
    expect(plan.eligible).toBe(true);
    expect(plan.files).toBe(16);
    expect(plan.early).toBe(true);
  });
  it("never allows a project with files in the earlier storage", () => {
    expect(pvgDeletePlanOf("p1", { ...r2, eligible: false, reason: "legacy_storage" }, ok, NOW).reason).toBe("legacy_storage");
    expect(pvgDeletePlanOf("p1", { ...r2, storage_routing: "legacy" }, ok, NOW).reason).toBe("legacy_storage");
    expect(pvgDeletePlanOf("p1", r2, { ...ok, legacyRefs: 1 }, NOW).reason).toBe("mixed_storage");
    expect(pvgDeletePlanOf("p1", { ...r2, legacy_files: 2 }, ok, NOW).eligible).toBe(false);
    expect(pvgRightsRefusal("pvg_legacy_storage_reserved")).toBe("legacy_storage");
  });
  it("refuses whatever cannot be established", () => {
    expect(pvgDeletePlanOf("p1", null, ok, NOW).reason).toBe("unavailable");
    expect(pvgDeletePlanOf("p1", r2, { ...ok, legacyRefs: null }, NOW).reason).toBe("unknown_location");
    expect(pvgDeletePlanOf("p1", r2, { ...ok, rights: undefined }, NOW).reason).toBe("unavailable");
    expect(pvgDeletePlanOf("p1", r2, { ...ok, rights: "rights_unknown" }, NOW).reason).toBe("unavailable");
    expect(pvgDeletePlanOf("p1", r2, { ...ok, providersReady: false }, NOW).reason).toBe("storage_not_ready");
  });
  it("refuses a project with running work or open customer access", () => {
    expect(pvgDeletePlanOf("p1", r2, { ...ok, rights: "job_unfinished" }, NOW).reason).toBe("generation_active");
    expect(pvgDeletePlanOf("p1", r2, { ...ok, rights: "video_job_unresolved" }, NOW).reason).toBe("generation_active");
    expect(pvgDeletePlanOf("p1", r2, { ...ok, rights: "pvg_access_not_expired" }, NOW).reason).toBe("access_not_expired");
  });
  it("names the customer periods a manual removal cuts short without refusing it", () => {
    const later = new Date(NOW + 86_400_000).toISOString();
    const earlier = new Date(NOW - 86_400_000).toISOString();
    expect(pvgDeleteOverrideOf({ filmReady: true, firstDownloadAt: null, accessEnd: null, retentionDeadline: null }, NOW))
      .toEqual({ notDownloaded: true, accessOpen: false, retentionOpen: false });
    expect(pvgDeleteOverrideOf({ filmReady: true, firstDownloadAt: earlier, accessEnd: later, retentionDeadline: later }, NOW))
      .toEqual({ notDownloaded: false, accessOpen: true, retentionOpen: true });
    expect(pvgDeleteOverrideOf({ filmReady: true, firstDownloadAt: earlier, accessEnd: earlier, retentionDeadline: earlier }, NOW)).toBeNull();
    expect(pvgDeleteOverrideOf({ filmReady: false, firstDownloadAt: null, accessEnd: null, retentionDeadline: null }, NOW)).toBeNull();
    const override = { notDownloaded: true, accessOpen: false, retentionOpen: false };
    expect(pvgDeletePlanOf("p1", r2, { ...ok, override }, NOW)).toMatchObject({ eligible: true, override });
  });
  it("reports a deletion only when the engine completed it", () => {
    expect(pvgDeleteStateOf("COMPLETED")).toEqual({ state: "deleted", code: null });
    for (const o of ["RETRY_REQUIRED", "BUSY"]) expect(pvgDeleteStateOf(o).state).toBe("pending");
    for (const o of ["FAILED", "NOT_VERIFIED", "CANCELLED", "REFUSED_ACTIVE", "REFUSED_NOT_IN_TRASH", "ERROR", "SKIPPED"]) expect(pvgDeleteStateOf(o).state).toBe("failed");
  });
  it("keeps moving to the recycle bin and permanent deletion as separate permissions", () => {
    const staff: PvgRights = { superAdmin: false, role: "admin", permissions: ["pvg_trash", "pvg_recover"] };
    expect(mayPvg(staff, "pvg_trash")).toBe(true);
    expect(mayPvg(staff, "pvg_delete")).toBe(false);
  });
});
