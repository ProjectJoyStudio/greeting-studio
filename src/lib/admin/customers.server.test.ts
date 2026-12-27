import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readCustomerDetails, readCustomers } from "./customers.server";

const fixtures = vi.hoisted(() => ({
  users: [] as Record<string, unknown>[],
  profiles: [] as Record<string, unknown>[],
  roles: [] as Record<string, unknown>[],
}));

// All reads are mocked: no accounts, database or external services are contacted.
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    auth: { admin: {
      listUsers: async () => ({ data: { users: fixtures.users }, error: null }),
      getUserById: async (id: string) => ({ data: { user: fixtures.users.find(u => u["id"] === id) }, error: null }),
    } },
    from: () => ({ select: () => ({
      in: async () => ({ data: [], error: null }),
      eq: (_column: string, id: string) => ({ maybeSingle: async () => ({ data: fixtures.profiles.find(p => p["id"] === id) ?? null, error: null }) }),
    }) }),
  },
}));
vi.mock("./reward-candidates.server", () => ({
  scan: async (_db: unknown, table: string, _columns: string, userId: string | null, visit: (r: Record<string, unknown>) => void) => {
    const rows = table === "user_roles" ? fixtures.roles : fixtures.profiles;
    rows.filter(r => !userId || r["user_id"] === userId).forEach(visit);
  },
  inBatches: async (items: unknown[], visit: (item: unknown) => Promise<unknown>) => Promise.all(items.map(visit)),
  measureCustomer: async () => ({ completedOrders: 0, activeDays: 0, lastActivity: null, products: null }),
}));

vi.mock("./completed-orders.server", async importOriginal => {
  const original = await importOriginal<typeof import("./completed-orders.server")>();
  return { ...original, readCompletedOrders: async () => [] };
});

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
  fixtures.roles.length = 0;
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

describe("All registered accounts and role labels (Order 49)", () => {
  it("includes customers and every existing staff role without requiring profile or wallet records", async () => {
    fixtures.users.length = 0;
    fixtures.profiles.length = 0;
    for (const role of ["customer", "editor", "admin", "super_admin"]) {
      add(role, null);
      fixtures.roles.push({ user_id: role, role });
    }
    add("no-role", null);
    const result = await readCustomers("", "all", 1);
    expect(result.total).toBe(5);
    expect(result.rows.map(r => [r.userId, r.role]).sort()).toEqual([
      ["admin", "admin"], ["customer", "customer"], ["editor", "editor"], ["no-role", "customer"], ["super_admin", "super_admin"],
    ]);
    expect(result.rows.every(r => r.status === null && r.credits?.bonus === 0 && r.completedOrders === 0)).toBe(true);
  });
  it.each([
    [["customer", "editor", "admin", "super_admin"], "super_admin"],
    [["super_admin", "admin", "editor", "customer"], "super_admin"],
    [["editor", "customer", "admin"], "admin"],
    [["customer", "editor"], "editor"],
  ])("uses existing role precedence independently of row order %j", async (roles, expected) => {
    const target = fixtures.users.find(u => u["id"] === "active");
    if (!target) throw new Error("Missing account fixture");
    target["email"] = "role-target@example.test";
    for (const role of roles) fixtures.roles.push({ user_id: "active", role });
    const result = await readCustomers("role-target@example.test", "active", 1);
    expect(result.rows).toEqual([expect.objectContaining({ userId: "active", role: expected })]);
  });
  it("opens staff details through the same reader without changing the order figures", async () => {
    fixtures.roles.push({ user_id: "active", role: "customer" }, { user_id: "active", role: "super_admin" });
    const result = await readCustomerDetails("active");
    expect(result.unavailable).toBe(false);
    expect(result.customer).toEqual(expect.objectContaining({ userId: "active", role: "super_admin", completedOrders: 0, activeDays: 0, hasProfile: true }));
  });
  it("opens staff without a profile or wallet", async () => {
    fixtures.roles.push({ user_id: "no-status", role: "editor" });
    const result = await readCustomerDetails("no-status");
    expect(result.customer).toEqual(expect.objectContaining({ userId: "no-status", role: "editor", hasProfile: false, credits: { bonus: 0, purchased: 0, reserved: 0 } }));
  });
  it("preserves blocked staff filtering and separate recorded status", async () => {
    fixtures.roles.push({ user_id: "blocked-active", role: "admin" });
    expect((await readCustomers("blocked-active@example.test", "active", 1)).total).toBe(0);
    expect((await readCustomers("blocked-active@example.test", "suspended", 1)).rows).toEqual([
      expect.objectContaining({ role: "admin", status: "active", signInBlocked: true }),
    ]);
  });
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