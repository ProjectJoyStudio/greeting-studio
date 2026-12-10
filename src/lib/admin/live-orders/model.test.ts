import { describe, expect, it } from "vitest";
import { backupState, fileUnconfirmed, generationState, liveErrorCode, mayLive, type LiveRights } from "./model";

describe("Live Cards staff permissions", () => {
  const editor: LiveRights = { superAdmin: false, role: "editor", permissions: [] };
  const admin: LiveRights = { superAdmin: false, role: "admin", permissions: [] };

  it("gives an Admin or Editor nothing from the role alone", () => {
    for (const rights of [editor, admin]) {
      expect(mayLive(rights, "live_view")).toBe(false);
      expect(mayLive(rights, "live_media")).toBe(false);
      expect(mayLive(rights, "live_recover")).toBe(false);
      expect(mayLive(rights, "live_delete")).toBe(false);
    }
  });

  it("keeps each permission separate", () => {
    const viewer: LiveRights = { ...editor, permissions: ["live_view"] };
    expect(mayLive(viewer, "live_view")).toBe(true);
    expect(mayLive(viewer, "live_media")).toBe(false);
    expect(mayLive(viewer, "live_recover")).toBe(false);
  });

  it("gives a Super Admin everything", () => {
    const owner: LiveRights = { superAdmin: true, role: "super_admin", permissions: [] };
    expect(mayLive(owner, "live_delete")).toBe(true);
  });

  it("ignores a grant left on someone who is no longer staff", () => {
    expect(mayLive({ superAdmin: false, role: null, permissions: ["live_recover"] }, "live_recover")).toBe(false);
  });
});

describe("Live Cards recorded states", () => {
  it("never reports a backup as verified while a copy is only pending", () => {
    expect(backupState({ r2Files: 3, b2Verified: 2, b2Failed: 0 })).toBe("pending");
    expect(backupState({ r2Files: 3, b2Verified: 3, b2Failed: 0 })).toBe("verified");
    expect(backupState({ r2Files: 3, b2Verified: 2, b2Failed: 1 })).toBe("failed");
    expect(backupState({ r2Files: 0, b2Verified: 0, b2Failed: 0 })).toBe("none");
  });

  it("treats a file without a storage record as unconfirmed", () => {
    expect(fileUnconfirmed({ primary: "no_record" })).toBe(true);
    expect(fileUnconfirmed({ primary: "recorded" })).toBe(false);
  });

  it("shows an unresolved generation before a finished one", () => {
    expect(generationState({ pending: 0, running: 0, ready: 2, failed: 0, review: 1 })).toBe("review");
    expect(generationState({ pending: 1, running: 0, ready: 2, failed: 0, review: 0 })).toBe("pending");
  });

  it("translates known refusals and nothing else", () => {
    expect(liveErrorCode("recovery_expired")).toBe("recovery_expired");
    expect(liveErrorCode("connection reset")).toBe("unavailable");
  });
});
