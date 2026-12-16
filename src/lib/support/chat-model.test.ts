import { describe, expect, it } from "vitest";
import { parseChatReference } from "./chat-model";
import { NO_DESK, deskAttention, deskCan, type SupDesk } from "./operators-model";

const desk = (patch: Partial<SupDesk>): SupDesk => ({ ...NO_DESK, staff: true, ...patch });

describe("internal staff communication", () => {
  it("reads a shared request reference with or without the prefix and nothing else", () => {
    expect(parseChatReference("SUP-100001")).toBe("SUP-100001");
    expect(parseChatReference(" 100001 ")).toBe("SUP-100001");
    expect(parseChatReference("sup-42")).toBe("SUP-42");
    expect(parseChatReference("100001; drop")).toBeNull();
    expect(parseChatReference("")).toBeNull();
  });
  it("gives internal chat and notes only with their own permissions", () => {
    const d = desk({ permissions: ["view_requests", "answer_requests", "view_customer_history"] });
    expect(deskCan(d, "internal_chat")).toBe(false);
    expect(deskCan(d, "internal_notes")).toBe(false);
    expect(deskCan(d, "view_all_customers")).toBe(false);
    expect(deskCan(desk({ permissions: ["view_requests", "internal_chat"] }), "internal_chat")).toBe(true);
  });
  it("counts unread internal messages in the menu indicator", () => {
    expect(deskAttention(desk({ permissions: ["view_requests", "internal_chat"], counts: { ...NO_DESK.counts, chat: 3 } }))).toBe(3);
    expect(deskAttention({ ...NO_DESK, counts: { ...NO_DESK.counts, chat: 3 } })).toBe(0);
  });
});
