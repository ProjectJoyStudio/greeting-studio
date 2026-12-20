// Project Joy Accounting, financial documents (Orders 35.4 and 35.4.1): the browser-safe model. A document is the
// original file plus its metadata; the file lives in the site's two-storage system under its own private
// folder and its address never reaches a browser. Uploading a document never creates a transaction,
// changes an amount or confirms an expense. "Stored and verified" speaks about the file being unchanged in
// both storages, never about the document being financially or legally correct.
import { z } from "zod";

import { AMOUNT_TEXT, DATE_TEXT, isDateText } from "./income";
import type { AccountingRights, RecordNature } from "./model";

// ---- Kinds of documents: an open key in the database, so a new kind needs only its key and its texts ----
export const DOCUMENT_TYPES = [
  "provider_invoice", "provider_statement", "topup_confirmation", "bank_statement", "bank_transfer_confirmation",
  "purchase_receipt", "payment_processor_statement", "refund_confirmation", "advertising_invoice", "equipment_purchase",
  "personnel_document", "charity_transfer_confirmation", "tax_document", "other",
] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];
export const isDocumentType = (value: unknown): value is DocumentType =>
  typeof value === "string" && (DOCUMENT_TYPES as readonly string[]).includes(value);
const TYPE_KEY = /^[a-z][a-z0-9_]{1,39}$/;

// ---- File formats ----
export const DOCUMENT_EXTS = ["pdf", "jpg", "png", "csv", "xlsx", "xml"] as const;
export type DocumentExt = (typeof DOCUMENT_EXTS)[number];
/** The type the stored copy is labelled with. Files are always handed out as a download, never opened by the site. */
export const DOCUMENT_MIME: Record<DocumentExt, string> = {
  pdf: "application/pdf", jpg: "image/jpeg", png: "image/png", csv: "text/csv",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", xml: "application/xml",
};
export const DOCUMENT_ACCEPT = ".pdf,.jpg,.jpeg,.png,.csv,.xlsx,.xml";
export const MB = 1024 * 1024;
/**
 * The site has no size limit of its own; the owner may set one. What remains is the storage: one file of
 * at most about 5 TiB, sent in at most 10,000 parts.
 */
export const DOCUMENT_STORAGE_MAX_BYTES = 5 * 1024 * 1024 * MB;
export const DOCUMENT_LIMIT_MAX_MB = 5_000_000;
export const UPLOAD_MAX_PARTS = 10_000;
const UPLOAD_PART_BYTES = 16 * MB;
/** How a file of this size is cut: equal parts (the last may be shorter), as few as the storage allows. */
export function partPlan(size: number): { partSize: number; partCount: number } {
  const partSize = Math.max(UPLOAD_PART_BYTES, Math.ceil(size / UPLOAD_MAX_PARTS / MB) * MB);
  return { partSize, partCount: Math.max(1, Math.ceil(size / partSize)) };
}
/** The exact size the storage must report for one part. */
export const partBytes = (size: number, partSize: number, partCount: number, number: number): number =>
  number < partCount ? partSize : size - partSize * (partCount - 1);
/** How much of the beginning of a file is read to compare its content with its name. */
export const HEAD_BYTES = 64 * 1024;

export function extOf(fileName: string): DocumentExt | null {
  const match = /\.([A-Za-z0-9]{2,5})$/.exec(fileName.trim());
  const ext = match?.[1]?.toLowerCase();
  if (ext === "jpeg") return "jpg";
  return DOCUMENT_EXTS.find((e) => e === ext) ?? null;
}

const starts = (bytes: Uint8Array, ...signature: number[]): boolean => signature.every((b, i) => bytes[i] === b);
/**
 * Whether the file's own first bytes fit the format its name claims. Nothing is opened, parsed or run:
 * a spreadsheet is only recognised as a ZIP container, a text file only as text without binary zeros.
 */
export function contentFits(bytes: Uint8Array, ext: DocumentExt): boolean {
  if (bytes.length === 0) return false;
  if (ext === "pdf") return starts(bytes, 0x25, 0x50, 0x44, 0x46, 0x2d);
  if (ext === "jpg") return starts(bytes, 0xff, 0xd8, 0xff);
  if (ext === "png") return starts(bytes, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
  if (ext === "xlsx") return starts(bytes, 0x50, 0x4b, 0x03, 0x04);
  const head = bytes.subarray(0, 4096);
  const utf16 = starts(head, 0xff, 0xfe) || starts(head, 0xfe, 0xff);
  if (!utf16 && head.includes(0)) return false;
  if (ext === "csv") return !starts(head, 0x25, 0x50, 0x44, 0x46) && !starts(head, 0x50, 0x4b, 0x03, 0x04);
  // XML: the first visible character is "<".
  let at = starts(head, 0xef, 0xbb, 0xbf) ? 3 : utf16 ? 2 : 0;
  while (at < head.length && (head[at] === 0x20 || head[at] === 0x09 || head[at] === 0x0a || head[at] === 0x0d || head[at] === 0)) at += 1;
  return head[at] === 0x3c;
}

/** SHA-256 of a file as lowercase hex; the same routine in the browser and on the server. */
export async function sha256Hex(bytes: ArrayBuffer | Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function sizeText(bytes: number): string {
  if (bytes >= 1024 * MB) return `${(bytes / (1024 * MB)).toFixed(bytes >= 10 * 1024 * MB ? 1 : 2)} GB`;
  if (bytes >= MB) return `${(bytes / MB).toFixed(bytes >= 10 * MB ? 0 : 1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

// ---- Storage state ----
export const DOCUMENT_STATUSES = [
  "awaiting_upload", "verifying", "verification_interrupted", "primary_problem", "backup_pending", "backup_copying", "backup_interrupted",
  "backup_failed", "protected", "rejected", "deletion_incomplete", "deleted",
] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];
export const isDocumentStatus = (value: unknown): value is DocumentStatus =>
  typeof value === "string" && (DOCUMENT_STATUSES as readonly string[]).includes(value);
export const statusTone = (status: DocumentStatus): "good" | "warn" | "bad" | "muted" =>
  status === "protected" ? "good" : status === "backup_pending" || status === "backup_copying" || status === "verifying" ? "warn"
    : status === "awaiting_upload" || status === "deleted" ? "muted" : "bad";
/** Whether the register holds a stored, checked file for this document (whatever the state of its reserve copy). */
export const fileHeld = (status: DocumentStatus): boolean =>
  status === "primary_problem" || status === "backup_pending" || status === "backup_copying" || status === "backup_interrupted"
  || status === "backup_failed" || status === "protected";

// ---- Security check (antivirus). File type and SHA-256 checks are not a scan and never stand in for one. ----
// "not_scanned" exists only while antivirus scanning is switched off: the file is open, and it is not called safe.
export const DOCUMENT_SECURITY = ["pending", "scanning", "clean", "infected", "failed", "unavailable", "not_scanned"] as const;
export type DocumentSecurity = (typeof DOCUMENT_SECURITY)[number];
export const isDocumentSecurity = (value: unknown): value is DocumentSecurity =>
  typeof value === "string" && (DOCUMENT_SECURITY as readonly string[]).includes(value);
export const securityTone = (security: DocumentSecurity): "good" | "warn" | "bad" | "muted" =>
  security === "clean" ? "good" : security === "infected" || security === "failed" ? "bad"
    : security === "scanning" || security === "not_scanned" ? "warn" : "muted";
/** A file with a detected threat is never open. With scanning on, only a passed scan opens it; off, an unscanned file is open. */
export const securityOpen = (security: DocumentSecurity): boolean => security === "clean" || security === "not_scanned";
export const downloadOpen = (status: DocumentStatus, security: DocumentSecurity): boolean => fileHeld(status) && securityOpen(security);

/**
 * What a financial record shows about its supporting documents. The weakest document decides: a record is
 * "stored and verified" only when every attached document is, and a document that has not passed the
 * security check is never shown as support in good order.
 */
export type RecordSupport = "none" | "deleted" | "threat" | "incomplete" | "unchecked" | "backup_pending" | "protected";
export function recordSupport(docs: readonly { status: DocumentStatus; security: DocumentSecurity }[]): RecordSupport {
  const live = docs.filter((d) => d.status !== "rejected" && d.status !== "deleted");
  // A record whose only supporting document was permanently deleted says so; it is not shown as never supported.
  if (live.length === 0) return docs.some((d) => d.status === "deleted") ? "deleted" : "none";
  if (live.some((d) => fileHeld(d.status) && d.security === "infected")) return "threat";
  if (live.some((d) => !fileHeld(d.status) || d.status === "primary_problem" || d.status === "backup_failed" || d.status === "backup_interrupted")) return "incomplete";
  if (live.some((d) => !securityOpen(d.security))) return "unchecked";
  if (live.some((d) => d.status !== "protected")) return "backup_pending";
  return "protected";
}

// ---- Places in the register, retention, protection against deletion, permanent deletion ----
export const DOCUMENT_VIEWS = ["active", "archived", "protected", "eligible", "deleting", "deleted"] as const;
export type DocumentView = (typeof DOCUMENT_VIEWS)[number];
export const isDocumentView = (value: unknown): value is DocumentView =>
  typeof value === "string" && (DOCUMENT_VIEWS as readonly string[]).includes(value);
export const HOLD_KINDS = ["tax", "dispute", "unpaid", "reconciliation", "other"] as const;
export type HoldKind = (typeof HOLD_KINDS)[number];
export const RETENTION_BASES = ["document_date", "period_end", "stored_at"] as const;
export type RetentionBasis = (typeof RETENTION_BASES)[number];
export const RETENTION_MAX_MONTHS = 1200;
/** The confirmation word of a permanent deletion: the same in every language of the site. */
export const DELETE_WORD = "DELETE";
/** The retention in force for one document. `ruleActive` false = no rule for its kind, so it cannot be deleted. */
export interface DocumentRetention { ruleActive: boolean; fixed: boolean; indefinite: boolean; until: string | null }
export interface RetentionRule {
  docType: string; active: boolean; indefinite: boolean; months: number | null; startBasis: RetentionBasis; fromYearEnd: boolean;
  version: number; documents: number;
}
export interface RetentionData { antivirus: boolean; rules: RetentionRule[]; usedTypes: string[] }
export type RetentionSaved = { ok: true; set: number; extended: number; kept: number; shortened: number } | { ok: false; code: string };
export interface DocumentHold {
  id: string; kind: string; reason: string; placedAt: string; placedBy: string | null;
  releasedAt: string | null; releasedBy: string | null; releaseReason: string | null;
}
export type AreaState = "pending" | "verified_absent" | "failed" | "unknown";
export interface DocumentDeletion {
  reason: string; authorizedAt: string; authorizedBy: string | null; lastAuthorizedAt: string | null; lastAuthorizedBy: string | null;
  attempts: number; primary: AreaState; primaryAt: string | null; backup: AreaState; backupAt: string | null;
  error: string | null; completedAt: string | null; busy: boolean;
}
export interface CheckProgress { purpose: string; bytes: number; size: number; busy: boolean; updatedAt: string | null; done: boolean; mismatches: number; restarts: number }
export interface BackupProgress { status: string; stage: string | null; copiedBytes: number | null; verifiedBytes: number | null; busy: boolean; attempts: number; error: string | null; updatedAt: string | null }
/** One bounded step of a longer piece of work: `done` false means "call again", never "finished". */
export type StepResult = { ok: true; done: boolean; bytes: number; total: number } | { ok: false; code: string };
export type DeleteResult = { ok: true } | { ok: false; code: string; reason?: string };

// ---- What a document can be attached to ----
export const TARGET_KINDS = ["record", "provider_topup", "provider_month"] as const;
export type TargetKind = (typeof TARGET_KINDS)[number];
/** A financial record by its id; a provider top-up by its Provider Finance id; a month of a provider account. */
export interface DocTarget { kind: TargetKind; id: string; month: string | null }
export const targetKey = (t: DocTarget): string => `${t.kind}:${t.id}:${t.month ?? ""}`;
export const recordTarget = (id: string): DocTarget => ({ kind: "record", id, month: null });

export type RecordArea = "income" | "expenses" | "charity";
export function areaOfNature(nature: RecordNature | string | null): RecordArea | null {
  if (nature === "charity_bank_transfer") return "charity";
  if (nature === "monetary_income" || nature === "customer_refund" || nature === "payment_settlement") return "income";
  if (nature === "monetary_payment" || nature === "document_confirmed_expense" || nature === "provider_reported_expense"
    || nature === "estimated_cost" || nature === "provider_topup" || nature === "payment_fee") return "expenses";
  return null;
}

// ---- Shapes ----
export interface DocumentMeta {
  docType: string; title: string; number: string | null; issuer: string | null; sourceId: string | null;
  documentDate: string | null; periodStart: string | null; periodEnd: string | null;
  amount: string | null; currency: string | null; note: string | null;
}
export interface DocumentRow extends DocumentMeta {
  id: string; sourceName: string | null; fileName: string; ext: string; size: number; sha256: string;
  createdAt: string; createdBy: string | null; storedAt: string | null; stateReason: string | null;
  status: DocumentStatus; links: number; replacesId: string | null; replacedById: string | null; version: number;
  security: DocumentSecurity; scanAt: string | null; scanEngine: string | null; scanDetail: string | null; scanAttempts: number;
  replaceReason: string | null;
  /** Links chosen to move here from the replaced document that have not moved yet. */
  movesPlanned: number;
  archivedAt: string | null; deletionState: "deleting" | "partial" | "deleted" | null; deletedAt: string | null;
  /** Active protections against deletion. */
  holds: number;
  retention: DocumentRetention;
  /** Why the document may not be permanently deleted now; null = eligible for manual deletion. */
  deletionBlock: string | null;
  /** Bytes of an unfinished integrity check already verified. */
  checkBytes: number | null;
  backupBytes: number | null; backupVerifiedBytes: number | null;
  /** An upload in parts was opened and neither completed nor cancelled. */
  uploadOpen: boolean;
}
export interface DocumentLink {
  kind: TargetKind; id: string | null; month: string | null;
  /** False when the reader has no right for the linked record: only the existence of a link is told. */
  visible: boolean;
  nature: string | null; amount: string | null; currency: string | null; occurredAt: string | null;
  sourceName: string | null; reference: string | null; periodStart: string | null; out: boolean;
  active: boolean; linkedAt: string; linkedBy: string | null; endedAt: string | null; endedBy: string | null; endReason: string | null;
}
/** Saved values of a history entry, as plain texts (a value that is not a text, number or yes/no is left out). */
export type HistoryValues = Record<string, string | null>;
export interface DocumentHistory { action: string; at: string; by: string | null; previous: HistoryValues | null; next: HistoryValues | null }
export interface CopyState { status: string; verifiedAt: string | null; matches: boolean }
/** A link chosen to move from the replaced document: planned, moved, skipped (the link had ended) or refused. */
export interface PlannedMove {
  kind: TargetKind; id: string | null; month: string | null; visible: boolean; nature: string | null; amount: string | null;
  currency: string | null; occurredAt: string | null; sourceName: string | null; reference: string | null; state: string;
}
export interface DocumentDetail {
  document: DocumentRow; primary: CopyState | null; backup: CopyState | null; links: DocumentLink[];
  moves: PlannedMove[]; movesAppliedAt: string | null;
  replaces: { id: string; title: string } | null; replacedBy: { id: string; title: string } | null;
  antivirus: boolean; archivedBy: string | null; holds: DocumentHold[]; deletion: DocumentDeletion | null;
  check: CheckProgress | null; backupProgress: BackupProgress | null;
}
export const HISTORY_PAGE_SIZE = 20;
export interface HistoryPage { rows: DocumentHistory[]; total: number; page: number; pageSize: number }
export interface SourceChoice { id: string; name: string; active: boolean }
export interface DocumentsData {
  rights: AccountingRights; rows: DocumentRow[]; total: number; page: number; pageSize: number;
  /** The owner's optional size limit; null = the site imposes none. */
  maxMb: number | null;
  sources: SourceChoice[]; timeZone: string;
  /** Whether antivirus scanning is switched on (the Super Administrator's setting). */
  antivirus: boolean;
}
export interface TargetDocs { kind: TargetKind; id: string; month: string | null; docs: { id: string | null; title: string | null; docType: string; status: DocumentStatus; security: DocumentSecurity }[] }

export type DocumentSave = { ok: true } | { ok: false; code: string };
export type RegisterResult =
  | { ok: true; id: string; stored: boolean; antivirus: boolean }
  | { ok: false; code: string; documentId?: string | null; maxMb?: number };
/** Where an upload in parts stands: the parts the storage already holds are never sent again. */
export type UploadPlan =
  | { ok: true; stored: boolean; assembled: boolean; partSize: number; partCount: number; done: number[] }
  | { ok: false; code: string };
/** Write addresses, each for one part of this one document's upload and nothing else, valid for minutes. */
export type PartUrls = { ok: true; urls: { number: number; url: string }[] } | { ok: false; code: string };
export type ScanOutcome = { ok: true; security: DocumentSecurity } | { ok: false; code: string };
export type DownloadPass = { ok: true; pass: string } | { ok: false; code: string };

export const DOCUMENT_PAGE_SIZE = 20;
export const pageCount = (total: number, size: number): number => Math.max(1, Math.ceil(total / size));

// ---- Input checks (the database checks everything again) ----
const uuid = z.string().uuid();
const dateText = z.string().regex(DATE_TEXT);
const optional = (max: number) => z.string().trim().max(max).nullable();
export const documentMetaSchema = z.object({
  docType: z.string().regex(TYPE_KEY),
  title: z.string().trim().min(1).max(200),
  number: optional(120), issuer: optional(200), sourceId: uuid.nullable(),
  documentDate: dateText.nullable(), periodStart: dateText.nullable(), periodEnd: dateText.nullable(),
  amount: z.string().regex(AMOUNT_TEXT).nullable(), currency: z.string().regex(/^[A-Z]{3}$/).nullable(),
  note: optional(2000),
});
export const targetSchema = z.object({ kind: z.enum(TARGET_KINDS), id: uuid, month: dateText.nullable() });
export const registerDocumentSchema = z.object({
  meta: documentMetaSchema,
  fileName: z.string().trim().min(1).max(255),
  ext: z.enum(DOCUMENT_EXTS),
  size: z.number().int().min(1).max(DOCUMENT_STORAGE_MAX_BYTES),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  replacesId: uuid.nullable(),
  /** For a replacement only: why, the person's explicit confirmation, and the links chosen to move. */
  replaceReason: z.string().trim().max(500).nullable(),
  confirmed: z.boolean(),
  moves: z.array(targetSchema).max(200),
  targets: z.array(targetSchema).max(20),
  clientKey: uuid,
});
export const partUrlsSchema = z.object({ id: uuid, parts: z.array(z.number().int().min(1).max(UPLOAD_MAX_PARTS)).min(1).max(8) });
export const historyQuerySchema = z.object({ id: uuid, page: z.number().int().min(1).max(1_000_000) });
export const updateDocumentSchema = z.object({
  id: uuid, meta: documentMetaSchema, reason: z.string().trim().min(3).max(500), expectedVersion: z.number().int().min(0).max(1_000_000),
});
export const linkDocumentSchema = z.object({
  documentId: uuid, target: targetSchema, active: z.boolean(), reason: z.string().trim().max(500).nullable(),
});
export const documentIdSchema = z.object({ id: uuid });
export const cancelUploadSchema = z.object({ id: uuid, confirmed: z.boolean() });
export const archiveDocumentSchema = z.object({ id: uuid, archive: z.boolean(), reason: z.string().trim().max(500).nullable() });
export const holdSetSchema = z.object({ id: uuid, kind: z.enum(HOLD_KINDS), reason: z.string().trim().min(3).max(500) });
export const holdReleaseSchema = z.object({ holdId: uuid, reason: z.string().trim().min(3).max(500) });
export const antivirusSchema = z.object({ enabled: z.boolean() });
export const retentionSaveSchema = z.object({
  docType: z.string().regex(TYPE_KEY), active: z.boolean(), indefinite: z.boolean(),
  months: z.number().int().min(1).max(RETENTION_MAX_MONTHS).nullable(), startBasis: z.enum(RETENTION_BASES), fromYearEnd: z.boolean(),
  /** Also shorten the protection of documents already held: a deliberate choice that needs a reason. */
  shorten: z.boolean(), reason: z.string().trim().max(500).nullable(), expectedVersion: z.number().int().min(0).max(1_000_000),
});
/** The word and the reason are checked by the server and again by the database, never only here. */
export const deleteDocumentSchema = z.object({ id: uuid, reason: z.string().trim().max(500), confirmation: z.string().max(40) });
export const targetsSchema = z.object({ targets: z.array(targetSchema).max(60) });
/** null removes the limit. */
export const documentLimitSchema = z.object({ maxMb: z.number().int().min(1).max(DOCUMENT_LIMIT_MAX_MB).nullable() });

const filterText = z.string().trim().max(100).nullable();
export const documentFilterSchema = z.object({
  docType: z.string().regex(TYPE_KEY).nullable(), sourceId: uuid.nullable(),
  q: filterText, number: filterText, fileName: filterText,
  from: dateText.nullable(), to: dateText.nullable(), periodFrom: dateText.nullable(), periodTo: dateText.nullable(),
  currency: z.string().regex(/^[A-Z]{3}$/).nullable(), status: z.enum(DOCUMENT_STATUSES).nullable(),
  linked: z.enum(["yes", "no"]).nullable(), security: z.enum(DOCUMENT_SECURITY).nullable(), target: targetSchema.nullable(),
  /** The place in the register; null = the ordinary list of active documents. */
  view: z.enum([...DOCUMENT_VIEWS, "all"]).nullable(),
});
export type DocumentFilter = z.infer<typeof documentFilterSchema>;
export const documentsQuerySchema = z.object({ filter: documentFilterSchema, page: z.number().int().min(1).max(100_000) });

// ---- The page address: filters and the page live in the URL ----
export interface DocumentsSearch {
  page?: number; type?: string; source?: string; q?: string; number?: string; file?: string;
  from?: string; to?: string; pfrom?: string; pto?: string; currency?: string; status?: DocumentStatus; linked?: "yes" | "no"; sec?: DocumentSecurity;
  doc?: string; tk?: TargetKind; ti?: string; tm?: string; view?: DocumentView;
}
export type DocumentsPatch = { [K in keyof DocumentsSearch]?: DocumentsSearch[K] | null | undefined };
const UUID_TEXT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const short = (value: unknown): string | null => {
  const text = typeof value === "string" ? value.trim().slice(0, 100) : typeof value === "number" ? String(value) : "";
  return text.length > 0 ? text : null;
};
export function documentsSearch(raw: Record<string, unknown>): DocumentsSearch {
  const out: DocumentsSearch = {};
  const page = Number(raw["page"]);
  if (Number.isInteger(page) && page > 1 && page <= 100_000) out.page = page;
  const type = raw["type"];
  if (typeof type === "string" && TYPE_KEY.test(type)) out.type = type;
  const idOf = (key: string): string | null => { const v = raw[key]; return typeof v === "string" && UUID_TEXT.test(v) ? v : null; };
  const source = idOf("source"); if (source) out.source = source;
  const q = short(raw["q"]); if (q) out.q = q;
  const number = short(raw["number"]); if (number) out.number = number;
  const file = short(raw["file"]); if (file) out.file = file;
  for (const key of ["from", "to", "pfrom", "pto"] as const) { const v = raw[key]; if (isDateText(v)) out[key] = v; }
  const currency = raw["currency"];
  if (typeof currency === "string" && /^[A-Z]{3}$/.test(currency)) out.currency = currency;
  if (isDocumentStatus(raw["status"])) out.status = raw["status"];
  if (raw["linked"] === "yes" || raw["linked"] === "no") out.linked = raw["linked"];
  if (isDocumentSecurity(raw["sec"])) out.sec = raw["sec"];
  if (isDocumentView(raw["view"]) && raw["view"] !== "active") out.view = raw["view"];
  const doc = idOf("doc"); if (doc) out.doc = doc;
  const kind = TARGET_KINDS.find((k) => k === raw["tk"]);
  const target = idOf("ti");
  if (kind && target) {
    out.tk = kind; out.ti = target;
    if (kind === "provider_month" && isDateText(raw["tm"])) out.tm = raw["tm"];
  }
  return out;
}
export const mergeDocumentsSearch = (prev: DocumentsSearch, patch: DocumentsPatch): DocumentsSearch =>
  documentsSearch({ ...prev, ...patch } as Record<string, unknown>);
export function filterOf(search: DocumentsSearch): DocumentFilter {
  const target: DocTarget | null = search.tk && search.ti ? { kind: search.tk, id: search.ti, month: search.tk === "provider_month" ? search.tm ?? null : null } : null;
  return {
    docType: search.type ?? null, sourceId: search.source ?? null, q: search.q ?? null, number: search.number ?? null, fileName: search.file ?? null,
    from: search.from ?? null, to: search.to ?? null, periodFrom: search.pfrom ?? null, periodTo: search.pto ?? null,
    currency: search.currency ?? null, status: search.status ?? null, linked: search.linked ?? null, security: search.sec ?? null, target,
    view: search.view ?? null,
  };
}
export const hasFilters = (search: DocumentsSearch): boolean =>
  Object.keys(search).some((key) => key !== "page" && key !== "doc" && key !== "view");
