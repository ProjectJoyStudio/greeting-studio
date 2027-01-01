import { describe, expect, it } from "vitest";
import { accessForPath, mayOpen, type StaffAccess } from "./sections";

const editor = (sections: StaffAccess["sections"], permissions: string[] = []): StaffAccess => ({ role: "editor", sections, permissions });

describe("Editor section access", () => {
  it("opens only sections the Super Admin granted", () => {
    expect(mayOpen(editor([]), accessForPath("/admin/catalog"))).toBe(false);
    expect(mayOpen(editor(["catalog"]), accessForPath("/admin/catalog/variants/new"))).toBe(true);
    expect(mayOpen(editor(["catalog"]), accessForPath("/admin/music"))).toBe(false);
    expect(mayOpen(editor([]), accessForPath("/admin/generator-incidents"))).toBe(false);
  });

  it("never opens prices, customers, credits, platform settings or the overview for an Editor", () => {
    const all = editor(["catalog", "music", "memory_book", "notifications", "activity_log"]);
    for (const path of ["/admin", "/admin/pricing", "/admin/users", "/admin/your-credits", "/admin/dev-credits", "/admin/platform-settings", "/admin/provider-finance", "/admin/charity", "/admin/deleted-video-drafts"]) {
      expect(mayOpen(all, accessForPath(path))).toBe(false);
    }
  });

  it("keeps Admin and Super Admin access", () => {
    expect(mayOpen({ role: "admin", sections: [], permissions: [] }, accessForPath("/admin/pricing"))).toBe(true);
    expect(mayOpen({ role: "super_admin", sections: [], permissions: [] }, accessForPath("/admin/showcase-works"))).toBe(true);
  });

  it("shows Live Cards and Video greetings entries only with one of their existing permissions", () => {
    expect(mayOpen(editor([]), accessForPath("/admin/user-live-cards"))).toBe(false);
    expect(mayOpen(editor([], ["live_view"]), accessForPath("/admin/user-live-cards"))).toBe(true);
    expect(mayOpen(editor([], ["live_view"]), accessForPath("/admin/user-video-greetings"))).toBe(false);
  });
});
