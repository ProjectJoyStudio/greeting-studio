import { describe, expect, it } from "vitest";
import { mayPvg, pvgCopyState, pvgRestoreRefusal, type PvgRights } from "./model";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const file = (primary: "recorded" | "no_record", removed = false) => ({ primary, removed });
const deleted = { deletedAt: "2026-12-09T12:00:00Z", purgeAfter: "2026-12-12T12:00:00Z", removed: false, cleanupStatus: null, files: [file("recorded")] };

describe("PVG staff permissions", () => {
  it("gives an Admin or Editor nothing from the role alone", () => {
    const admin: PvgRights = { superAdmin: false, role: "admin", permissions: [] };
    expect(mayPvg(admin, "pvg_view")).toBe(false);
    expect(mayPvg({ ...admin, role: "editor", permissions: ["pvg_view"] }, "pvg_media")).toBe(false);
    expect(mayPvg({ ...admin, permissions: ["pvg_recover"] }, "pvg_recover")).toBe(true);
    expect(mayPvg({ superAdmin: true, role: "super_admin", permissions: [] }, "pvg_delete")).toBe(true);
  });
});

describe("restoring a deleted video greeting", () => {
  it("allows a deleted project inside its deadline with recorded files", () => {
    expect(pvgRestoreRefusal(deleted, NOW)).toBeNull();
  });
  it("refuses a project that is not deleted, expired or already removed", () => {
    expect(pvgRestoreRefusal({ ...deleted, deletedAt: null }, NOW)).toBe("not_deleted");
    expect(pvgRestoreRefusal({ ...deleted, purgeAfter: "2026-12-10T11:59:00Z" }, NOW)).toBe("recovery_expired");
    expect(pvgRestoreRefusal({ ...deleted, removed: true }, NOW)).toBe("already_removed");
  });
  it("refuses once permanent removal started or every recorded file is gone", () => {
    expect(pvgRestoreRefusal({ ...deleted, cleanupStatus: "FAILED" }, NOW)).toBe("purge_in_progress");
    expect(pvgRestoreRefusal({ ...deleted, files: [file("no_record"), file("recorded", true)] }, NOW)).toBe("files_gone");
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
