// SHA-256 of a whole stored object, computed in bounded sections that can stop and continue.
//
// The checksum is the ordinary SHA-256 of the complete file, never a combination of checksums of parts.
// SHA-256 works through its input in 64-byte blocks and keeps eight 32-bit words between blocks; at a
// position that is a multiple of 64 bytes nothing else is pending, so those eight words and the position
// are the whole state of the calculation. A checkpoint is exactly that, and it is taken only at such a
// position. Who may use a checkpoint, and for which stored object, is the caller's business: a checkpoint
// proves nothing about an object that changed.
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

/** One section read from the storage; a multiple of 64 bytes, so every section boundary can be a checkpoint. */
export const DIGEST_SECTION = 8 * 1024 * 1024;

export interface DigestCheckpoint { offset: number; words: number[] }
type Hash = ReturnType<typeof sha256.create>;
interface Inner { get(): number[]; set(...words: number[]): void; length: number; pos: number }
const inner = (hash: Hash): Inner => hash as unknown as Inner;

export function isDigestCheckpoint(value: unknown, size: number): value is DigestCheckpoint {
  if (!value || typeof value !== "object") return false;
  const { offset, words } = value as { offset?: unknown; words?: unknown };
  return typeof offset === "number" && Number.isSafeInteger(offset) && offset > 0 && offset <= size && offset % 64 === 0
    && Array.isArray(words) && words.length === 8 && words.every((w) => typeof w === "number" && Number.isInteger(w) && w >= -2147483648 && w <= 4294967295);
}

/** A calculation at the start, or continued from a checkpoint. */
export function resumeDigest(checkpoint: DigestCheckpoint | null): Hash {
  const hash = sha256.create();
  if (checkpoint) {
    const state = inner(hash);
    state.set(...checkpoint.words.map((w) => w | 0));
    state.length = checkpoint.offset;
    state.pos = 0;
  }
  return hash;
}

/** The state after `offset` bytes. Refused anywhere but on a block boundary, where it would not be the whole state. */
export function checkpointOf(hash: Hash, offset: number): DigestCheckpoint {
  const state = inner(hash);
  if (offset <= 0 || offset % 64 !== 0 || state.pos !== 0 || state.length !== offset) throw new Error("digest_checkpoint_unaligned");
  const words = state.get().map((w) => w | 0);
  if (words.length !== 8) throw new Error("digest_checkpoint_unaligned");
  return { offset, words };
}

export const finishDigest = (hash: Hash): string => bytesToHex(hash.digest());

/**
 * Works through a stored object section by section until it ends, the time is up or enough bytes were read
 * for one step. Progress is saved after every section (except the last, which ends the calculation), so an
 * interruption loses at most one section. The caller checks that the object is still the same one.
 */
export async function digestSections(options: {
  read: (start: number, end: number) => Promise<Uint8Array>;
  size: number;
  from: DigestCheckpoint | null;
  save: (checkpoint: DigestCheckpoint) => Promise<void>;
  deadline: number;
  maxBytes: number;
}): Promise<{ done: true; checksum: string } | { done: false; offset: number }> {
  const { size } = options;
  const hash = resumeDigest(options.from);
  let offset = options.from?.offset ?? 0;
  let read = 0;
  while (offset < size) {
    const end = Math.min(size, offset + DIGEST_SECTION);
    const bytes = await options.read(offset, end - 1);
    if (bytes.byteLength !== end - offset) throw new Error("digest_section_size");
    hash.update(bytes);
    read += bytes.byteLength;
    offset = end;
    if (offset < size) {
      await options.save(checkpointOf(hash, offset));
      if (Date.now() >= options.deadline || read >= options.maxBytes) return { done: false, offset };
    }
  }
  return { done: true, checksum: finishDigest(hash) };
}
