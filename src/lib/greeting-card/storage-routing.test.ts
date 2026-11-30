import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/storage/registry.server", () => ({ storageFor: () => null }));
vi.mock("@/lib/storage/backup.server", () => ({ recordPrimary: vi.fn(), backupToReserve: vi.fn(), writePlacement: vi.fn() }));
import { routingOfCard } from "./storage-routing.server";
import { isOwnedCustomerKey, requireR2 } from "@/lib/storage/customer-files.server";

const U = "11111111-1111-4111-8111-111111111111";
const C = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";

describe("Create Card storage pinning", () => {
  it("a pinned card keeps its recorded provider", () => {
    expect(routingOfCard({ storage_routing: "r2", storage_bucket: "user-greeting-cards" })).toBe("r2");
    expect(routingOfCard({ storage_routing: "legacy", storage_bucket: "r2" })).toBe("legacy");
  });
  it("pre-pinning cards follow the provider recorded on their file", () => {
    expect(routingOfCard({ storage_routing: null, storage_bucket: "user-greeting-cards" })).toBe("legacy");
    expect(routingOfCard({ storage_routing: null, storage_bucket: "r2" })).toBe("r2");
  });
  it("R2 explicitly selected but unavailable is an error, never a silent legacy write", () => {
    expect(() => requireR2()).toThrow("r2_unavailable");
  });
});

describe("Create Card R2 key ownership", () => {
  it("accepts only the owner's own standard-card namespace", () => {
    expect(isOwnedCustomerKey(`users/${U}/standard-card/${C}/source/x.png`, U, "create_card")).toBe(true);
    expect(isOwnedCustomerKey(`users/${OTHER}/standard-card/${C}/source/x.png`, U, "create_card")).toBe(false);
    expect(isOwnedCustomerKey(`users/${U}/memory-book/${C}/working/x.png`, U, "create_card")).toBe(false);
    expect(isOwnedCustomerKey(`users/${U}/standard-card/${C}/../../${OTHER}/x`, U, "create_card")).toBe(false);
  });
});
