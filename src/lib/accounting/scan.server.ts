// Project Joy Accounting: the antivirus interface for financial documents (Order 35.4.1).
//
// A scanner is anything that fulfils DocumentScanner. Which one is used is decided here and nowhere else,
// so another engine is one more entry in SCANNERS. No scanner is connected by default: then every document
// stays "scanning unavailable" and closed, never let through. File type and SHA-256 checks are not a scan.
//
// The built-in entry speaks to a PRIVATE scanner the owner runs (for example ClamAV behind a small HTTPS
// service on the owner's own server). It is used only when both server settings exist:
//   ACCOUNTING_SCANNER_URL    https address of the scanner
//   ACCOUNTING_SCANNER_TOKEN  secret sent as "Authorization: Bearer ..."
//   ACCOUNTING_SCANNER_MAX_MB optional: the largest file that scanner accepts
// Contract: POST the file bytes as the request body (application/octet-stream), with the headers
// X-Content-Length and X-Content-Sha256. Answer 200 with JSON
//   { "status": "clean" | "infected", "bytes": <bytes scanned>, "engine": "<name and version>", "signature": "<threat name>" }
// "clean" is accepted only when "bytes" equals the size of the document and an engine is named.
// The file is streamed from the private storage through this server; no storage address is given out.

export type ScanState = "clean" | "infected" | "failed" | "unavailable";
export interface ScanVerdict { state: ScanState; engine: string | null; detail: string | null }
export interface ScanInput {
  size: number;
  sha256: string;
  /** Opens the stored original as a stream; null when it cannot be read now. */
  open: () => Promise<ReadableStream<Uint8Array> | null>;
}
export interface DocumentScanner {
  readonly id: string;
  isReady(): boolean;
  /** The largest file this scanner takes, in bytes; null when it states no limit. */
  maxBytes(): number | null;
  scan(input: ScanInput): Promise<ScanVerdict>;
}

const env = (name: string): string => process.env[name] ?? "";
const failed = (detail: string): ScanVerdict => ({ state: "failed", engine: null, detail });

const privateScanner: DocumentScanner = {
  id: "private-http",
  isReady() {
    return /^https:\/\/[^\s]+$/.test(env("ACCOUNTING_SCANNER_URL")) && env("ACCOUNTING_SCANNER_TOKEN").length >= 16;
  },
  maxBytes() {
    const mb = Number(env("ACCOUNTING_SCANNER_MAX_MB"));
    return Number.isFinite(mb) && mb > 0 ? Math.floor(mb * 1024 * 1024) : null;
  },
  async scan(input) {
    const body = await input.open();
    if (!body) return failed("file_unreadable");
    let response: Response;
    try {
      response = await fetch(env("ACCOUNTING_SCANNER_URL"), {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env("ACCOUNTING_SCANNER_TOKEN")}`, "Content-Type": "application/octet-stream",
          "X-Content-Length": String(input.size), "X-Content-Sha256": input.sha256,
        },
        body, duplex: "half",
      } as RequestInit);
    } catch {
      return failed("scanner_unreachable");
    }
    if (!response.ok) { await response.body?.cancel(); return failed(`scanner_http_${response.status}`); }
    let answer: Record<string, unknown>;
    try { answer = (await response.json()) as Record<string, unknown>; } catch { return failed("scanner_answer_unreadable"); }
    const engine = typeof answer["engine"] === "string" && answer["engine"].trim() ? answer["engine"].trim().slice(0, 80) : null;
    const signature = typeof answer["signature"] === "string" ? answer["signature"].slice(0, 200) : null;
    if (answer["status"] === "infected") return { state: "infected", engine, detail: signature };
    // A scan of part of the file, or by an unnamed engine, is not a passed scan.
    if (answer["status"] !== "clean") return failed("scanner_answer_unreadable");
    if (answer["bytes"] !== input.size) return failed("scanner_incomplete");
    if (!engine) return failed("scanner_unnamed");
    return { state: "clean", engine, detail: null };
  },
};

const SCANNERS: DocumentScanner[] = [privateScanner];

/** The scanner in use, or null when none is connected. */
export function activeScanner(): DocumentScanner | null {
  return SCANNERS.find((s) => s.isReady()) ?? null;
}

/** One scan. Without a scanner the answer is "unavailable"; a file too large for the scanner is reported, never skipped. */
export async function scanDocumentFile(input: ScanInput): Promise<ScanVerdict> {
  const scanner = activeScanner();
  if (!scanner) return { state: "unavailable", engine: null, detail: "no_scanner" };
  const max = scanner.maxBytes();
  if (max !== null && input.size > max) return { state: "failed", engine: null, detail: `too_large_for_scanner_${Math.floor(max / (1024 * 1024))}mb` };
  try {
    return await scanner.scan(input);
  } catch {
    return failed("scanner_error");
  }
}
