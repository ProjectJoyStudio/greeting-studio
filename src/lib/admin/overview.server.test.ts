import { describe, expect, it } from "vitest";
import { countCreateCardRecords, countLiveOverviewRows, countPvgOverviewRows } from "./overview.server";

const at = "2026-12-27T09:00:00Z";
const session = { id: "s", user_id: "u", session_key: "project" };
const card = { id: "c", user_id: "u", attempt_session_key: "project", status: "saved" };
const project = { id: "p", user_id: "u", status: "video_ready" };
const film = { project_id: "p", user_id: "u", status: "ready", completed_at: at, storage_path: "final.mp4" };
type Row = Record<string, unknown>;
const cards = (sessions: Row[], variants: Row[] = [], drafts: Row[] = [], activity: Row[] = [], films: Row[] = [], legacy: Row[] = []) =>
  countCreateCardRecords(sessions, variants, drafts, activity, films, legacy);

describe("Overview Create Card project evidence", () => {
  it("excludes initialization-only sessions", () => {
    expect(cards([session])).toEqual({ active: 0, completed: 0 });
  });
  it.each([
    { attempts_used: 1 }, { paid_attempts: 3 }, { paid_credits: 4 }, { extra_packs: 1 },
    { free_grant: true }, { free_order_id: "free-order" },
  ])("preserves meaningful attempt or entitlement evidence %j", evidence => {
    expect(cards([{ ...session, ...evidence }])).toEqual({ active: 1, completed: 0 });
  });
  it("preserves real reservations and generation logs without a stored card", () => {
    expect(cards([session], [], [], [{ user_id: "u", session_key: "project" }])).toEqual({ active: 1, completed: 0 });
  });
  it("groups linked cards and drafts, including multiple variants, once", () => {
    expect(cards([session], [card, { ...card, id: "c2" }], [{ id: "d", user_id: "u", source_session_key: "project" }]))
      .toEqual({ active: 1, completed: 0 });
  });
  it("never subtracts an orphan completed group from unrelated active sessions", () => {
    expect(cards([{ ...session, attempts_used: 1 }], [{ ...card, attempt_session_key: "orphan", delivered_at: at, delivered_final_storage_path: "final.png" }]))
      .toEqual({ active: 1, completed: 1 });
  });
  it("does not call ambiguous closed history active or completed", () => {
    expect(cards([{ ...session, closed_at: at, attempts_used: 1 }])).toEqual({ active: 0, completed: 0 });
  });
  it("does not verify completion from saved status and a mutable final reference", () => {
    expect(cards([session], [{ ...card, final_storage_path: "possibly-stale.png" }])).toEqual({ active: 1, completed: 0 });
  });
  it("counts a pinned composed PNG before delivery", () => {
    expect(cards([{ ...session, delivery_snapshot: { cardId: "c", bucket: "r2", path: "pinned.png", format: "image/png" } }], [card]))
      .toEqual({ active: 0, completed: 1 });
  });
  it("rejects a PNG receipt belonging to another owner", () => {
    expect(cards([{ ...session, delivery_snapshot: { cardId: "c", bucket: "r2", path: "pinned.png", format: "image/png" } }], [{ ...card, user_id: "other" }]))
      .toEqual({ active: 1, completed: 0 });
  });
  it("requires a valid historical retention anchor with a composed result", () => {
    expect(cards([], [{ ...card, retention_started_at: at, deleted_at: at, final_storage_path: "final.png" }]))
      .toEqual({ active: 0, completed: 0 });
    expect(cards([], [{ ...card, retention_started_at: at, deleted_at: "2026-12-28T09:00:00Z", final_storage_path: "final.png" }]))
      .toEqual({ active: 0, completed: 1 });
  });
  it("counts a server-verified completed MP4 before delivery", () => {
    expect(cards([session], [card], [], [], [{ order_id: "s", owner_user_id: "u", status: "ready", completed_at: at, output_key: "final.mp4", sha256: "sha256:recorded", size_bytes: 123 }]))
      .toEqual({ active: 0, completed: 1 });
  });
  it("does not double-count a linked legacy order or restored standalone draft", () => {
    expect(cards([{ ...session, free_order_id: "legacy" }], [card], [{ id: "d", user_id: "u", restored_to_card_id: "c" }], [], [], [{ id: "legacy", status: "queued" }]))
      .toEqual({ active: 1, completed: 0 });
  });
});

describe("Overview PVG final results", () => {
  it("counts ready undelivered final films once, never also active", () => {
    expect(countPvgOverviewRows([project], [film, film], [{ id: "p", stage: "film_ready" }])).toEqual({ active: 0, completed: 1 });
  });
  it.each(["film_processing", "failed", "review"])("a later %s variant does not undo completion", stage => {
    expect(countPvgOverviewRows([project], [film], [{ id: "p", stage }])).toEqual({ active: 0, completed: 1 });
  });
  it("retains finished-film history after deletion without requiring former project status", () => {
    expect(countPvgOverviewRows([{ ...project, deleted_at: at, permanently_deleted: true }], [{ ...film, storage_path: null }], []))
      .toEqual({ active: 0, completed: 1 });
  });
  it("does not infer a final result from an undated ready record or a missing live file reference", () => {
    expect(countPvgOverviewRows([project], [{ ...film, completed_at: null }, { ...film, storage_path: null }], [{ id: "p", stage: "film_ready" }]))
      .toEqual({ active: 1, completed: 0 });
  });
  it("ignores a final-film record from another owner", () => {
    expect(countPvgOverviewRows([project], [{ ...film, user_id: "other" }], [{ id: "p", stage: "draft" }]))
      .toEqual({ active: 1, completed: 0 });
  });
  it("keeps unfinished failed and deleted projects out of active", () => {
    expect(countPvgOverviewRows([project, { ...project, id: "deleted", deleted_at: at }], [], [{ id: "p", stage: "failed" }, { id: "deleted", stage: "draft" }]))
      .toEqual({ active: 0, completed: 0 });
  });
});

describe("Overview Live Card finalization", () => {
  it("keeps a finalized project completed while another variant generates", () => {
    expect(countLiveOverviewRows([{ userId: "u", key: "p", stage: "generating", finalized: 1, firstDeliveredAt: null }]))
      .toEqual({ active: 0, completed: 1 });
  });
  it("keeps generated but not finalized animations active", () => {
    expect(countLiveOverviewRows([{ userId: "u", key: "p", stage: "generated", finalized: 0, firstDeliveredAt: null }]))
      .toEqual({ active: 1, completed: 0 });
  });
  it("preserves deleted completion history but excludes deleted unfinished work", () => {
    expect(countLiveOverviewRows([
      { userId: "u", key: "finished", stage: "removed", finalized: 1, firstDeliveredAt: null },
      { userId: "u", key: "draft", stage: "deleted", finalized: 0, firstDeliveredAt: null },
    ])).toEqual({ active: 0, completed: 1 });
  });
});