import { describe, expect, it } from "vitest";
import { inScope } from "./engine";
import { rightsBlockFromFacts } from "./rights";

const WORK = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2027-01-01T00:00:00Z");

describe("unused Showcase files in verified cleanup", () => {
  it("stays blocked until the owner authorizes it and the replacement is protected", () => {
    expect(rightsBlockFromFacts("showcase_file", {}, NOW)).toBe("showcase_cleanup_not_authorized");
    expect(rightsBlockFromFacts("showcase_file", { showcaseCleanup: true }, NOW)).toBe("showcase_replacement_not_protected");
    expect(rightsBlockFromFacts("showcase_file", { showcaseCleanup: true, showcaseReplacementProtected: true, activeDependents: 1 }, NOW)).toBe("showcase_file_still_referenced");
    expect(rightsBlockFromFacts("showcase_file", { showcaseCleanup: true, showcaseReplacementProtected: true }, NOW)).toBeNull();
    expect(rightsBlockFromFacts("showcase_file", null, NOW)).toBe("rights_unknown");
  });

  it("covers only the retiring work's own Showcase folder in R2", () => {
    expect(inScope("showcase_file", null, "r2", `system/other/site/showcase/${WORK}/a.mp4`, WORK)).toBe(true);
    expect(inScope("showcase_file", null, "r2", `system/other/site/showcase/22222222-2222-4222-8222-222222222222/a.mp4`, WORK)).toBe(false);
    expect(inScope("showcase_file", null, "r2", `system/other/site/hero/${WORK}/a.png`, WORK)).toBe(false);
    expect(inScope("showcase_file", null, "r2", `users/${WORK}/standard-card/${WORK}/a.png`, WORK)).toBe(false);
    expect(inScope("showcase_file", null, "user-greeting-cards", `system/other/site/showcase/${WORK}/a.mp4`, WORK)).toBe(false);
  });
});
