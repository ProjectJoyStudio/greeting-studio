import { describe, expect, it } from "vitest";

import { isTransportFailure, recoveryRedirectUrl, safeReturnPath } from "./password-recovery";

describe("return path after password recovery", () => {
  it("keeps a gift page", () => {
    expect(safeReturnPath("/gift/abc.def")).toBe("/gift/abc.def");
  });

  it("refuses anything that could leave the site", () => {
    for (const v of ["https://evil.example", "//evil.example", "/\\evil.example", "gift/abc", "/gift/a b", "", null, 5]) {
      expect(safeReturnPath(v)).toBeNull();
    }
  });

  it("refuses the sign-in pages themselves", () => {
    for (const v of ["/login", "/reset-password?redirect=/gift/x", "/forgot-password", "/register"]) {
      expect(safeReturnPath(v)).toBeNull();
    }
  });

  it("always sends the e-mail link to the new-password page of this site", () => {
    expect(recoveryRedirectUrl("https://site.example", "/gift/abc")).toBe(
      "https://site.example/reset-password?redirect=%2Fgift%2Fabc",
    );
    expect(recoveryRedirectUrl("https://site.example", "https://evil.example")).toBe("https://site.example/reset-password");
    expect(recoveryRedirectUrl("https://site.example")).toBe("https://site.example/reset-password");
  });
});

describe("what the forgot-password page may show as an error", () => {
  it("shows only connection and service failures", () => {
    expect(isTransportFailure({ status: 0 })).toBe(true);
    expect(isTransportFailure({ status: 503 })).toBe(true);
    expect(isTransportFailure(new TypeError("Failed to fetch"))).toBe(true);
  });

  it("never shows an answer that depends on the address", () => {
    expect(isTransportFailure({ status: 429 })).toBe(false);
    expect(isTransportFailure({ status: 400 })).toBe(false);
  });
});
