import { expect, it } from "vitest";
import { DRAFT_RETENTION_MS, draftRetentionReached } from "./draft-retention";
import { inScope } from "./engine";
import { rightsBlockFromFacts } from "./rights";

it("retired Admin drafts require exactly 30 days after deletion, not creation", () => {
  const deleted = "2026-12-01T18:25:00.000Z";
  const deadline = "2026-12-31T18:25:00.000Z";
  expect(DRAFT_RETENTION_MS).toBe(2592000000);
  expect(draftRetentionReached(deleted, deadline, new Date("2026-12-31T18:24:59.999Z"))).toBe(false);
  expect(draftRetentionReached(deleted, deadline, new Date(deadline))).toBe(true);
  expect(draftRetentionReached(null, deadline, new Date(deadline))).toBe(false);
  expect(draftRetentionReached(deleted, "2026-12-30T18:25:00.000Z", new Date(deadline))).toBe(false);
});

it("draft cleanup preserves unfinished orders and uncertain ownership", () => {
  const owner = "11111111-1111-4111-8111-111111111111";
  const project = "22222222-2222-4222-8222-222222222222";
  const key = `users/${owner}/standard-card/${project}/working/draft.webp`;
  expect(inScope("card_draft", owner, "r2", key, project)).toBe(true);
  expect(inScope("card_draft", owner, "r2", key, "another-project")).toBe(false);
  expect(inScope("card_draft", null, "r2", key, project)).toBe(false);
  const now = new Date("2026-12-31T18:25:00Z");
  expect(rightsBlockFromFacts("card_draft", { incomplete: true }, now)).toBe("rights_unknown");
  expect(rightsBlockFromFacts("card_draft", { jobStatuses: ["processing"] }, now)).toBe("job_unfinished");
  expect(rightsBlockFromFacts("card_draft", { activeDependents: 1 }, now)).toBe("dependent_item_active");
  expect(rightsBlockFromFacts("card_draft", { routing: "r2", jobStatuses: ["completed"] }, now)).toBe(null);
});