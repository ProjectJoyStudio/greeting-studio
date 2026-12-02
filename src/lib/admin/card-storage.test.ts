import { describe, expect, it } from "vitest";
import { cardStorageVerdict, type FileInventory } from "./card-storage";

const r2 = (r2: FileInventory["r2"], b2: FileInventory["b2"], a = "x", b = "x"): FileInventory => ({ location: "r2", key: "k", r2, b2, legacy: "n/a", r2Sha: a, b2Sha: b, backupStatus: null, sizeBytes: 1 });

describe("Create Card restore eligibility", () => {
  it("final image in B2 only is still restorable", () => expect(cardStorageVerdict(r2("present", "present"), r2("missing", "present"))).toBe("final"));
  it("only original without text is flagged as a limitation", () => expect(cardStorageVerdict(r2("present", "missing"), null)).toBe("original_only"));
  it("no copy anywhere disables restore", () => expect(cardStorageVerdict(r2("missing", "missing"), r2("missing", "missing"))).toBe("none"));
  it("a checksum mismatch is never treated as a valid copy", () => expect(cardStorageVerdict(null, r2("present", "present", "a", "b"))).toBe("none"));
});
