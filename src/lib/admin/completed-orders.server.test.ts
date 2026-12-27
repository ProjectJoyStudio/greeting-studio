// Isolated invented records only. Execution awaits separate owner approval.
import { describe, expect, it } from "vitest";
import { completedCreateCards, completedPvg, completedLive, completedBooks, mergeCompletedOrders, ownerCompletedCounts } from "./completed-orders.server";
const at = "2026-12-27T09:00:00Z";
const card = { id: "c", user_id: "u", attempt_session_key: "project", status: "delivered" };
const session = { id: "s", user_id: "u", session_key: "project" };

describe("Shared completed-project evidence", () => {
  it("counts owner-linked pinned PNG results before delivery once across variants", () => {
    const rows = completedCreateCards([{ ...session, delivery_snapshot: { cardId: "c", bucket: "r2", path: "pinned.png", format: "image/png" } }], [card, { ...card, id: "c2", delivered_at: at }], [], []);
    expect(rows).toHaveLength(1);
    expect(ownerCompletedCounts(rows, "u").cards).toBe(1);
  });
  it("keeps dated historical delivery after file cleanup without requiring a surviving session", () => {
    expect(completedCreateCards([], [{ ...card, delivered_at: at, final_storage_path: null, deleted_at: "2026-12-28T09:00:00Z" }], [], [])).toEqual([
      expect.objectContaining({ ownerId: "u", product: "cards", projectKey: "u|project", evidence: ["historical_card_delivery"] }),
    ]);
  });
  it("rejects deletion-only retention, closure-only sessions and mutable pointers", () => {
    expect(completedCreateCards([{ ...session, closed_at: at }], [
      { ...card, id: "deleted", retention_started_at: at, deleted_at: at, final_storage_path: "final.png" },
      { ...card, id: "mutable", final_storage_path: "final.png" },
    ], [], [])).toEqual([]);
  });
  it("rejects invalid delivery dates and delivery recorded after deletion", () => {
    expect(completedCreateCards([], [{ ...card, delivered_at: "invalid" }, { ...card, delivered_at: at, deleted_at: "2026-12-26T09:00:00Z" }], [], [])).toEqual([]);
  });
  it("groups derived variants even if a later variant has another session", () => {
    expect(completedCreateCards([], [{ ...card, delivered_at: at }, { ...card, id: "derived", source_card_id: "c", attempt_session_key: "later", delivered_at: at }], [], [])).toHaveLength(1);
  });
  it("rejects another owner's pinned receipt", () => {
    expect(completedCreateCards([{ ...session, completed_at: at, delivered_card_id: "c", delivery_snapshot: { cardId: "c", bucket: "r2", path: "pinned.png", format: "image/png" } }], [{ ...card, user_id: "another" }], [], [])).toEqual([]);
  });
  it("counts verified MP4 and legacy completion once without linked legacy duplication", () => {
    expect(completedCreateCards([{ ...session, free_order_id: "legacy" }], [], [{ order_id: "s", owner_user_id: "u", status: "ready", completed_at: at, output_key: "film", sha256: "recorded", size_bytes: 10 }], [{ id: "legacy", user_id: "u", status: "completed", completed_at: at }])).toHaveLength(1);
  });
  it("counts undelivered and deleted PVG films once despite later processing", () => {
    const p = { id: "p", user_id: "u", status: "processing" };
    const f = { project_id: "p", user_id: "u", status: "ready", completed_at: at, storage_path: "final.mp4" };
    expect(completedPvg([p], [f, f])).toHaveLength(1);
    expect(completedPvg([{ ...p, permanently_deleted: true }], [{ ...f, storage_path: null }])).toHaveLength(1);
    expect(completedPvg([p], [{ ...f, user_id: "other" }])).toEqual([]);
  });
  it("preserves Live finalization and expired completed books, not raw animations", () => {
    expect(completedLive([{ userId: "u", key: "p", finalized: 1, firstDeliveredAt: null }, { userId: "u", key: "raw", finalized: 0, firstDeliveredAt: null }])).toHaveLength(1);
    expect(completedBooks([{ id: "b", user_id: "u", status: "completed", expires_at: "2020-01-01" }])).toHaveLength(1);
  });
  it("keeps missing owners in global history without assigning their orders to registered accounts", () => {
    const rows = mergeCompletedOrders(completedCreateCards([], [{ ...card, user_id: "missing", delivered_at: at }], [], []));
    expect(rows).toHaveLength(1);
    expect(ownerCompletedCounts(rows, "u")).toEqual({ cards: 0, live: 0, video: 0, books: 0, other: 0 });
    expect(rows[0]?.ownerId).toBe("missing");
  });
});
