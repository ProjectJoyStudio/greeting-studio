// Orders 35.4 and 35.4.1: the rules of financial documents, as the owner stated them.
import { describe, expect, it } from "vitest";
import {
  DOCUMENT_STORAGE_MAX_BYTES, MB, UPLOAD_MAX_PARTS, contentFits, documentLimitSchema, documentsSearch, downloadOpen, extOf, filterOf,
  partBytes, partPlan, recordSupport, registerDocumentSchema, sha256Hex,
  type DocumentSecurity, type DocumentStatus,
} from "./documents";
import { ACCOUNTING_PERMISSIONS, hasAccounting, sectionState, type AccountingRights } from "./model";

const bytes = (...v: number[]) => new Uint8Array(v);
const ascii = (s: string) => new TextEncoder().encode(s);

describe("accepted document files", () => {
  it("accepts only PDF, JPG, PNG, CSV, XLSX and XML", () => {
    expect(extOf("Invoice.PDF")).toBe("pdf");
    expect(extOf("scan.jpeg")).toBe("jpg");
    expect(extOf("scan.png")).toBe("png");
    expect(extOf("export.csv")).toBe("csv");
    expect(extOf("book.xlsx")).toBe("xlsx");
    expect(extOf("invoice.xml")).toBe("xml");
    for (const name of ["run.exe", "page.html", "macro.xlsm", "archive.zip", "old.xls", "picture.svg", "noextension"]) expect(extOf(name)).toBeNull();
  });

  it("refuses a file whose content is not what its name says", () => {
    expect(contentFits(ascii("%PDF-1.7 ..."), "pdf")).toBe(true);
    expect(contentFits(ascii("MZ executable"), "pdf")).toBe(false);
    expect(contentFits(bytes(0xff, 0xd8, 0xff, 0xe0), "jpg")).toBe(true);
    expect(contentFits(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), "png")).toBe(true);
    expect(contentFits(bytes(0xff, 0xd8, 0xff, 0xe0), "png")).toBe(false);
    expect(contentFits(bytes(0x50, 0x4b, 0x03, 0x04, 1, 2), "xlsx")).toBe(true);
    expect(contentFits(ascii("date,amount\n2026-01-01,10.00\n"), "csv")).toBe(true);
    expect(contentFits(bytes(0x50, 0x4b, 0x03, 0x04, 1, 2), "csv")).toBe(false);
    expect(contentFits(ascii("%PDF-1.7"), "csv")).toBe(false);
    expect(contentFits(ascii("<?xml version=\"1.0\"?><Invoice/>"), "xml")).toBe(true);
    expect(contentFits(ascii("not xml"), "xml")).toBe(false);
  });

  it("identifies a file by its SHA-256", async () => {
    expect(await sha256Hex(ascii("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("has no size limit of its own: the owner's limit is optional", () => {
    expect(documentLimitSchema.safeParse({ maxMb: null }).success).toBe(true);
    expect(documentLimitSchema.safeParse({ maxMb: 10 }).success).toBe(true);
    expect(documentLimitSchema.safeParse({ maxMb: 50_000 }).success).toBe(true);
    expect(documentLimitSchema.safeParse({ maxMb: 0 }).success).toBe(false);
  });
});

describe("upload in parts", () => {
  it("cuts a file into equal parts that add up to the file, never more than the storage allows", () => {
    for (const size of [1, 5 * MB, 16 * MB, 16 * MB + 1, 700 * MB, 300 * 1024 * MB, DOCUMENT_STORAGE_MAX_BYTES]) {
      const { partSize, partCount } = partPlan(size);
      expect(partCount).toBeGreaterThanOrEqual(1);
      expect(partCount).toBeLessThanOrEqual(UPLOAD_MAX_PARTS);
      let total = 0;
      for (const number of [1, partCount]) expect(partBytes(size, partSize, partCount, number)).toBeGreaterThan(0);
      total = partSize * (partCount - 1) + partBytes(size, partSize, partCount, partCount);
      expect(total).toBe(size);
    }
  });
});

const doc = (status: DocumentStatus, security: DocumentSecurity = "clean") => ({ status, security });
describe("supporting-document state of a record", () => {
  it("says no document when nothing is attached", () => {
    expect(recordSupport([])).toBe("none");
  });
  it("is fully protected only when every attached document is", () => {
    expect(recordSupport([doc("protected")])).toBe("protected");
    expect(recordSupport([doc("protected"), doc("protected")])).toBe("protected");
    expect(recordSupport([doc("protected"), doc("backup_pending")])).toBe("backup_pending");
  });
  it("never shows a failed or missing copy as protected", () => {
    expect(recordSupport([doc("protected"), doc("backup_failed")])).toBe("incomplete");
    expect(recordSupport([doc("primary_problem")])).toBe("incomplete");
    expect(recordSupport([doc("awaiting_upload", "pending")])).toBe("incomplete");
  });
  it("does not count a refused document as support", () => {
    expect(recordSupport([doc("rejected")])).toBe("none");
    expect(recordSupport([doc("rejected"), doc("protected")])).toBe("protected");
  });
  it("never shows a document that has not passed the security check as support in good order", () => {
    for (const security of ["pending", "scanning", "failed", "unavailable"] as const) {
      expect(recordSupport([doc("protected", security)])).toBe("unchecked");
    }
    expect(recordSupport([doc("protected"), doc("protected", "infected")])).toBe("threat");
  });
});

describe("security check", () => {
  it("with scanning on, opens a download only after a scan found no threat", () => {
    expect(downloadOpen("protected", "clean")).toBe(true);
    expect(downloadOpen("backup_pending", "clean")).toBe(true);
    for (const security of ["pending", "scanning", "infected", "failed", "unavailable"] as const) {
      expect(downloadOpen("protected", security)).toBe(false);
    }
    expect(downloadOpen("awaiting_upload", "clean")).toBe(false);
    expect(downloadOpen("rejected", "clean")).toBe(false);
  });
  it("with scanning off, opens an unscanned stored file but never one with a detected threat", () => {
    expect(downloadOpen("protected", "not_scanned")).toBe(true);
    expect(downloadOpen("backup_pending", "not_scanned")).toBe(true);
    expect(downloadOpen("protected", "infected")).toBe(false);
    expect(recordSupport([doc("protected", "not_scanned")])).toBe("protected");
    expect(recordSupport([doc("protected", "not_scanned"), doc("protected", "infected")])).toBe("threat");
  });
  it("never opens a file that is not stored, is being deleted or was deleted", () => {
    for (const status of ["verifying", "verification_interrupted", "deletion_incomplete", "deleted"] as const) {
      expect(downloadOpen(status, "clean")).toBe(false);
      expect(downloadOpen(status, "not_scanned")).toBe(false);
    }
  });
  it("tells a record whose supporting document was permanently deleted from one never supported", () => {
    expect(recordSupport([doc("deleted")])).toBe("deleted");
    expect(recordSupport([doc("deleted"), doc("protected")])).toBe("protected");
    expect(recordSupport([doc("protected"), doc("backup_interrupted")])).toBe("incomplete");
  });
});

describe("document rights", () => {
  const viewer: AccountingRights = { superAdmin: false, permissions: ["view_documents"] };
  it("keeps viewing apart from downloading, uploading, attaching and correcting", () => {
    expect(hasAccounting(viewer, "view_documents")).toBe(true);
    for (const p of ["download_documents", "upload_documents", "link_documents", "correct_documents"] as const) {
      expect(ACCOUNTING_PERMISSIONS).toContain(p);
      expect(hasAccounting(viewer, p)).toBe(false);
    }
    expect(sectionState(viewer, "documents")).toBe("open");
  });
  it("gives the Super Admin every document right without a grant", () => {
    const owner: AccountingRights = { superAdmin: true, permissions: [] };
    for (const p of ["view_documents", "download_documents", "upload_documents", "link_documents", "correct_documents"] as const) {
      expect(hasAccounting(owner, p)).toBe(true);
    }
  });
});

describe("document registration and search input", () => {
  const meta = {
    docType: "provider_invoice", title: "Invoice 12", number: null, issuer: null, sourceId: null, documentDate: null,
    periodStart: null, periodEnd: null, amount: null, currency: null, note: null,
  };
  const base = {
    meta, fileName: "invoice.pdf", ext: "pdf", size: 1024, sha256: "a".repeat(64), replacesId: null, replaceReason: null, confirmed: false, moves: [], targets: [],
    clientKey: "3f2b8c1e-5d4a-4b6c-9e7f-0a1b2c3d4e5f",
  };
  it("needs a real checksum and an accepted file type", () => {
    expect(registerDocumentSchema.safeParse(base).success).toBe(true);
    expect(registerDocumentSchema.safeParse({ ...base, sha256: "abc" }).success).toBe(false);
    expect(registerDocumentSchema.safeParse({ ...base, ext: "exe" }).success).toBe(false);
    expect(registerDocumentSchema.safeParse({ ...base, size: 0 }).success).toBe(false);
    expect(registerDocumentSchema.safeParse({ ...base, size: 3 * 1024 * MB }).success).toBe(true);
    expect(registerDocumentSchema.safeParse({ ...base, size: DOCUMENT_STORAGE_MAX_BYTES + 1 }).success).toBe(false);
  });
  it("drops unreadable filters from the page address instead of failing", () => {
    const search = documentsSearch({ page: "3", status: "nonsense", currency: "eur", from: "2026-01-01", doc: "not-an-id", q: "  acme  " });
    expect(search).toEqual({ page: 3, from: "2026-01-01", q: "acme" });
    expect(filterOf(search).q).toBe("acme");
    expect(filterOf(search).status).toBeNull();
  });
});
