// Order 35.4: the rules of financial documents, as the owner stated them.
import { describe, expect, it } from "vitest";
import {
  DOCUMENT_HARD_MAX_MB, contentFits, documentLimitSchema, documentsSearch, extOf, filterOf, recordSupport, registerDocumentSchema, sha256Hex,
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

  it("keeps the size limit between 1 and 20 MB", () => {
    expect(DOCUMENT_HARD_MAX_MB).toBe(20);
    expect(documentLimitSchema.safeParse({ maxMb: 10 }).success).toBe(true);
    expect(documentLimitSchema.safeParse({ maxMb: 0 }).success).toBe(false);
    expect(documentLimitSchema.safeParse({ maxMb: 21 }).success).toBe(false);
  });
});

describe("supporting-document state of a record", () => {
  it("says no document when nothing is attached", () => {
    expect(recordSupport([])).toBe("none");
  });
  it("is fully protected only when every attached document is", () => {
    expect(recordSupport(["protected"])).toBe("protected");
    expect(recordSupport(["protected", "protected"])).toBe("protected");
    expect(recordSupport(["protected", "backup_pending"])).toBe("backup_pending");
  });
  it("never shows a failed or missing copy as protected", () => {
    expect(recordSupport(["protected", "backup_failed"])).toBe("incomplete");
    expect(recordSupport(["primary_problem"])).toBe("incomplete");
    expect(recordSupport(["awaiting_upload"])).toBe("incomplete");
  });
  it("does not count a refused document as support", () => {
    expect(recordSupport(["rejected"])).toBe("none");
    expect(recordSupport(["rejected", "protected"])).toBe("protected");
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
    meta, fileName: "invoice.pdf", ext: "pdf", size: 1024, sha256: "a".repeat(64), replacesId: null, targets: [],
    clientKey: "3f2b8c1e-5d4a-4b6c-9e7f-0a1b2c3d4e5f",
  };
  it("needs a real checksum and an accepted file type", () => {
    expect(registerDocumentSchema.safeParse(base).success).toBe(true);
    expect(registerDocumentSchema.safeParse({ ...base, sha256: "abc" }).success).toBe(false);
    expect(registerDocumentSchema.safeParse({ ...base, ext: "exe" }).success).toBe(false);
    expect(registerDocumentSchema.safeParse({ ...base, size: 0 }).success).toBe(false);
    expect(registerDocumentSchema.safeParse({ ...base, size: 21 * 1024 * 1024 }).success).toBe(false);
  });
  it("drops unreadable filters from the page address instead of failing", () => {
    const search = documentsSearch({ page: "3", status: "nonsense", currency: "eur", from: "2026-01-01", doc: "not-an-id", q: "  acme  " });
    expect(search).toEqual({ page: 3, from: "2026-01-01", q: "acme" });
    expect(filterOf(search).q).toBe("acme");
    expect(filterOf(search).status).toBeNull();
  });
});
