import { describe, expect, it } from "vitest";
import { inScope } from "./engine";
import { rightsBlockFromFacts } from "./rights";
const ID = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2027-01-01T00:00:00Z");
describe("unused editable template files", () => {
  it("requires separate authorization", () => {
    expect(rightsBlockFromFacts("template_file", { templateReplacementProtected: true }, NOW)).toBe("template_cleanup_not_authorized");
  });
  it("retains old files until replacements are protected", () => {
    expect(rightsBlockFromFacts("template_file", { templateCleanup: true }, NOW)).toBe("template_replacement_not_protected");
  });
  it("protects referenced files", () => {
    expect(rightsBlockFromFacts("template_file", { templateCleanup: true, templateReplacementProtected: true, activeDependents: 1 }, NOW)).toBe("template_file_still_referenced");
  });
  it("never deletes outside the original template folder", () => {
    expect(inScope("template_file", null, "r2", `system/other/site/templates/${ID}/a.png`, ID)).toBe(true);
    expect(inScope("template_file", null, "r2", `system/other/site/showcase/${ID}/a.png`, ID)).toBe(false);
    expect(inScope("template_file", null, "r2", `system/other/site/templates/another/a.png`, ID)).toBe(false);
    expect(inScope("template_file", null, "legacy", `system/other/site/templates/${ID}/a.png`, ID)).toBe(false);
  });
});
