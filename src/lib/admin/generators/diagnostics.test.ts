import { describe, expect, it } from "vitest";
import { runwareLookupResult, safeGeneratorDiagnostic } from "./diagnostics";

describe("non-generative music diagnostics", () => {
  it("does not classify an empty Runware search as rejected generation", () => {
    expect(runwareLookupResult("minimax:music@2.6", [{ results: [] }]).state).toBe("unknown");
  });
  it("recognizes the exact configured Lyria identifier", () => {
    expect(runwareLookupResult("google:lyria@3-pro", [{ results: [{ air: "google:lyria@3-pro" }] }]).state).toBe("working");
  });
  it("removes actual credential strings and signed URLs from error details", () => {
    const secret = "private-diagnostic-test-key";
    const result = safeGeneratorDiagnostic(new Error(`HTTP 401 Bearer ${secret} https://storage.example/file?signature=private`), [secret]);
    expect(result).toContain("401");
    expect(result).not.toContain(secret);
    expect(result).not.toContain("signature=private");
  });
});