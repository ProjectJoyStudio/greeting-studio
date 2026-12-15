import { describe, expect, it } from "vitest";
import { ackToken, readAckToken } from "./ack-token.server";

const SECRET = "s".repeat(64);
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

describe("calendar acknowledgement token", () => {
  it("names exactly the occurrence it was issued for", () => {
    expect(readAckToken(ackToken(A, SECRET), SECRET)).toBe(A);
  });
  it("cannot be moved to another occurrence", () => {
    const signature = ackToken(A, SECRET).split(".")[1] ?? "";
    expect(readAckToken(`${B}.${signature}`, SECRET)).toBeNull();
  });
  it("is rejected with another secret or when damaged", () => {
    expect(readAckToken(ackToken(A, SECRET), "x".repeat(64))).toBeNull();
    expect(readAckToken(A, SECRET)).toBeNull();
    expect(readAckToken("not-a-token.abc", SECRET)).toBeNull();
  });
});
