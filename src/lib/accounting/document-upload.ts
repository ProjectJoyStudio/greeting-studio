// Project Joy Accounting: the browser side of sending a financial document (Order 35.4.1).
// The file is never loaded whole: its SHA-256 is computed piece by piece, and it is sent in parts straight
// to the private working storage, each part to an address the server made for that one part. An
// interrupted upload continues with the parts the storage does not hold yet.
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

import { HEAD_BYTES, MB, partBytes, type PartUrls } from "./documents";

const HASH_STEP = 8 * MB;
const PARALLEL = 3;
const ATTEMPTS = 3;

/** SHA-256 of a file of any size, read in bounded pieces. */
export async function hashFile(file: Blob, onProgress?: (share: number) => void): Promise<string> {
  const hash = sha256.create();
  for (let at = 0; at < file.size; at += HASH_STEP) {
    hash.update(new Uint8Array(await file.slice(at, at + HASH_STEP).arrayBuffer()));
    onProgress?.(Math.min(1, (at + HASH_STEP) / file.size));
  }
  return bytesToHex(hash.digest());
}

/** The beginning of the file, enough to compare its content with its name. */
export async function headOf(file: Blob): Promise<Uint8Array> {
  return new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer());
}

function putPart(url: string, body: Blob, onProgress: (loaded: number) => void): Promise<boolean> {
  return new Promise((resolve) => {
    const request = new XMLHttpRequest();
    request.open("PUT", url);
    request.upload.onprogress = (event) => onProgress(event.loaded);
    request.onload = () => resolve(request.status >= 200 && request.status < 300);
    request.onerror = () => resolve(false);
    request.onabort = () => resolve(false);
    request.send(body);
  });
}

/**
 * Sends the parts the storage does not hold yet, three at a time. A part that fails is asked for again
 * with a fresh address, at most three times; then the upload stops and can be continued later.
 */
export async function sendParts(options: {
  file: Blob; partSize: number; partCount: number; done: readonly number[];
  urlFor: (number: number) => Promise<PartUrls>;
  onProgress?: (share: number) => void;
}): Promise<{ ok: true } | { ok: false; code: string }> {
  const { file, partSize, partCount } = options;
  const have = new Set(options.done);
  const queue: number[] = [];
  let settled = 0;
  for (let number = 1; number <= partCount; number += 1) {
    if (have.has(number)) settled += partBytes(file.size, partSize, partCount, number);
    else queue.push(number);
  }
  const moving = new Map<number, number>();
  const report = () => {
    let now = settled;
    for (const loaded of moving.values()) now += loaded;
    options.onProgress?.(Math.min(1, now / file.size));
  };
  report();
  let failure: string | null = null;
  async function worker(): Promise<void> {
    while (failure === null) {
      const number = queue.shift();
      if (number === undefined) return;
      const start = (number - 1) * partSize;
      const body = file.slice(start, start + partBytes(file.size, partSize, partCount, number));
      let sent = false;
      for (let attempt = 0; attempt < ATTEMPTS && !sent && failure === null; attempt += 1) {
        let answer: PartUrls;
        try { answer = await options.urlFor(number); } catch { answer = { ok: false, code: "failed" }; }
        // A refusal (a revoked right, a closed registration) ends the upload at once; it is never retried around.
        if (!answer.ok) { failure = answer.code; return; }
        const url = answer.urls.find((u) => u.number === number)?.url;
        if (!url) { failure = "failed"; return; }
        sent = await putPart(url, body, (loaded) => { moving.set(number, loaded); report(); });
        if (!sent) moving.delete(number);
      }
      if (!sent) { failure ??= "doc_upload_interrupted"; return; }
      moving.delete(number);
      settled += body.size;
      report();
    }
  }
  await Promise.all(Array.from({ length: Math.min(PARALLEL, queue.length) }, () => worker()));
  return failure === null ? { ok: true } : { ok: false, code: failure };
}
