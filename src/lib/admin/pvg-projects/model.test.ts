import { describe, expect, it } from "vitest";
import { mayPvg, pvgCopyState, pvgRecoveryOf, pvgRestoreRefusal, pvgTimeLeft, type PvgRights } from "./model";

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
