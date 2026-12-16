import { describe, expect, it } from "vitest";
import { NO_DESK, deskAttention, deskCan, deskTakes, type SupDesk } from "./operators-model";

const operator = { active: true, displayName: "Anna", jobTitle: null, availability: "online" as const, connected: true, load: 1, limit: 5 };
const desk = (patch: Partial<SupDesk>): SupDesk => ({ ...NO_DESK, staff: true, ...patch });

describe("support operator rights", () => {
  it("gives nothing to someone who is not support staff", () => {
    expect(deskCan({ ...NO_DESK, permissions: ["answer_requests"] }, "answer_requests")).toBe(false);
    expect(deskAttention({ ...NO_DESK, counts: { ...NO_DESK.counts, fresh: 3, unread: 2 } })).toBe(0);
  });
  it("uses only the permissions granted individually", () => {
    const d = desk({ permissions: ["view_requests", "answer_requests"], operator });
    expect(deskCan(d, "answer_requests")).toBe(true);
    expect(deskCan(d, "transfer_requests")).toBe(false);
    expect(deskCan(d, "close_reopen")).toBe(false);
  });
  it("does not give requests to a deactivated operator or to one who may not answer", () => {
    expect(deskTakes(desk({ permissions: ["view_requests", "answer_requests"], operator: { ...operator, active: false } }))).toBe(false);
    expect(deskTakes(desk({ permissions: ["view_requests"], operator }))).toBe(false);
    expect(deskTakes(desk({ permissions: ["view_requests", "answer_requests"], operator: null }))).toBe(false);
  });
  it("counts own unread requests, and free requests only for people who can take or assign them", () => {
    const counts = { ...NO_DESK.counts, fresh: 4, unread: 2 };
    expect(deskAttention(desk({ permissions: ["view_requests", "answer_requests"], operator, counts }))).toBe(6);
    expect(deskAttention(desk({ permissions: ["view_requests"], operator, counts }))).toBe(2);
    expect(deskAttention(desk({ seesAll: true, counts }))).toBe(6);
  });
});
