import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readCustomers } from "./customers.server";

const fixtures = vi.hoisted(() => ({
  users: [] as Record<string, unknown>[],
  profiles: [] as Record<string, unknown>[],
}));

// All reads are mocked: no accounts, database or external services are contacted.
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    auth: { admin: { listUsers: async () => ({ data: { users: fixtures.users }, error: null }) } },
    from: () => ({ select: () => ({ in: async () => ({ data: [], error: null }) }) }),
  },
}));
vi.mock("./reward-candidates.server", () => ({
  staffIds: async () => new Set<string>(),
  scan: async (_db: unknown, _table: string, _columns: string, _filter: unknown, visit: (r: Record<string, unknown>) => void) => {
    fixtures.profiles.forEach(visit);
  },
  inBatches: async (items: unknown[], visit: (item: unknown) => Promise<unknown>) => Promise.all(items.map(visit)),
  measureCustomer: async () => ({ completedOrders: 0 }),
}));

const now = "2026-12-27T10:00:00Z";
function add(id: string, status: string | null, bannedUntil: string | null = null) {
  fixtures.users.push({ id, email: `${id}@example.test`, created_at: now, banned_until: bannedUntil });
  if (status !== null) fixtures.profiles.push({ id, account_status: status, display_name: id });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(now));
  fixtures.users.length = 0;
  fixtures.profiles.length = 0;
  add("active", "active");
  add("blocked-active", "active", "2026-12-28T10:00:00Z");
  add("expired-active", "active", "2026-12-26T10:00:00Z");
  add("boundary-active", "active", now);
  add("suspended", "suspended");
  add("deleted", "deleted");
  add("blocked-deleted", "deleted", "2026-12-28T10:00:00Z");
  add("no-status", null);
  add("blocked-no-status", null, "2026-12-28T10:00:00Z");
});
afterEach(() => vi.useRealTimers());

describe("Customers status filtering (Order 48)", () => {
  it("includes every profile and sign-in condition in All statuses", async () => {
    const result = await readCustomers("", "all", 1);
    expect(result.unavailable).toBe(false);
    expect(result.total).toBe(9);
    expect(result.rows).toHaveLength(9);
  });
  it("includes suspended profiles OR active sign-in blocks in Blocked", async () => {
    const result = await readCustomers("", "suspended", 1);
    expect(result.rows.map(r => r.userId).sort()).toEqual(["blocked-active", "blocked-deleted", "blocked-no-status", "suspended"]);
    expect(result.total).toBe(4);
  });
  it("includes only active profiles without a current block in Active", async () => {
    const result = await readCustomers("", "active", 1);
    expect(result.rows.map(r => r.userId).sort()).toEqual(["active", "boundary-active", "expired-active"]);
  });
  it("keeps Deleted based on profile status, including blocked deleted accounts", async () => {
    const result = await readCustomers("", "deleted", 1);
    expect(result.rows.map(r => r.userId).sort()).toEqual(["blocked-deleted", "deleted"]);
  });
  it("keeps Status not recorded independent of sign-in blocks", async () => {
    const result = await readCustomers("", "none", 1);
    expect(result.rows.map(r => r.userId).sort()).toEqual(["blocked-no-status", "no-status"]);
  });
  it("preserves the recorded active status alongside the blocked indicator", async () => {
    const result = await readCustomers("blocked-active", "suspended", 1);
    expect(result.rows).toEqual([expect.objectContaining({ userId: "blocked-active", status: "active", signInBlocked: true })]);
    expect(fixtures.profiles.find(p => p["id"] === "blocked-active")?.["account_status"]).toBe("active");
  });
  it("re-evaluates ban expiry against the current time on the next read", async () => {
    vi.setSystemTime(new Date("2026-12-28T10:00:00Z"));
    const result = await readCustomers("blocked-active", "active", 1);
    expect(result.rows).toEqual([expect.objectContaining({ userId: "blocked-active", signInBlocked: false })]);
  });
  it("filters before pagination and calculates the matching total", async () => {
    fixtures.users.length = 0;
    fixtures.profiles.length = 0;
    for (let i = 0; i < 40; i++) add(`active-${i}`, "active");
    for (let i = 0; i < 27; i++) add(`blocked-${i}`, "active", "2026-12-28T10:00:00Z");
    const result = await readCustomers("", "suspended", 2);
    expect(result.total).toBe(27);
    expect(result.rows).toHaveLength(2);
    expect(result.rows.every(r => r.signInBlocked && r.status === "active")).toBe(true);
  });
});