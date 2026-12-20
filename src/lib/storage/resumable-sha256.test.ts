// Written for Order 35.4.2 and not run: the owner has not authorized tests.
import { describe, expect, it } from "vitest";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

import { DIGEST_SECTION, checkpointOf, digestSections, finishDigest, isDigestCheckpoint, resumeDigest, type DigestCheckpoint } from "./resumable-sha256";

const bytesOf = (length: number): Uint8Array => Uint8Array.from({ length }, (_, i) => (i * 31 + 7) % 251);

describe("resumable SHA-256", () => {
  it("gives the checksum of the whole file when continued from a checkpoint", () => {
    const data = bytesOf(1000);
    const first = resumeDigest(null);
    first.update(data.subarray(0, 640));
    const saved = JSON.parse(JSON.stringify(checkpointOf(first, 640))) as DigestCheckpoint;
    const second = resumeDigest(saved);
    second.update(data.subarray(640));
    expect(finishDigest(second)).toBe(bytesToHex(sha256(data)));
  });
  it("refuses a checkpoint that is not on a block boundary", () => {
    const hash = resumeDigest(null);
    hash.update(bytesOf(100));
    expect(() => checkpointOf(hash, 100)).toThrow();
  });
  it("accepts only a well-formed checkpoint inside the file", () => {
    const words = [1, 2, 3, 4, 5, 6, 7, 8];
    expect(isDigestCheckpoint({ offset: 128, words }, 1000)).toBe(true);
    expect(isDigestCheckpoint({ offset: 100, words }, 1000)).toBe(false);
    expect(isDigestCheckpoint({ offset: 2048, words }, 1000)).toBe(false);
    expect(isDigestCheckpoint({ offset: 128, words: [1, 2] }, 1000)).toBe(false);
  });
  it("stops after one step and continues to the same checksum", async () => {
    const data = bytesOf(DIGEST_SECTION * 2 + 123);
    const read = async (start: number, end: number) => data.subarray(start, end + 1);
    let saved: DigestCheckpoint | null = null;
    const step = () => digestSections({ read, size: data.length, from: saved, deadline: 0, maxBytes: 1, save: async (c) => { saved = c; } });
    expect((await step()).done).toBe(false);
    expect((await step()).done).toBe(false);
    const last = await step();
    expect(last.done && last.checksum).toBe(bytesToHex(sha256(data)));
  });
});
