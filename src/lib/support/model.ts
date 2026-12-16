// Customer support (stage 1): client-safe types, limits and rules shared by the
// floating support button, the dashboard section and the server functions.

import type { AiCustomerState } from "./ai-model";
import type { SupportRating } from "./stats-model";

export type SupportStatus = "open" | "in_progress" | "waiting_customer" | "resolved" | "closed";
export const SUPPORT_ACTIVE: SupportStatus[] = ["open", "in_progress", "waiting_customer"];
export const SUPPORT_DONE: SupportStatus[] = ["resolved", "closed"];
export type SupportScope = "active" | "done";
export type SupportAuthor = "customer" | "operator" | "system" | "assistant";

export const SUPPORT_SUBJECT_MAX = 150;
export const SUPPORT_BODY_MAX = 4000;
export const SUPPORT_FILES_MAX = 5;
export const SUPPORT_FILE_BYTES_MAX = 10 * 1024 * 1024;
export const SUPPORT_PAGE_SIZE = 20;
export const SUPPORT_MESSAGES_PAGE = 30;
export const SUPPORT_FILE_ACCEPT = ".png,.jpg,.jpeg,.webp,.gif,.pdf,.txt,.log";

export interface SupportSummary {
  id: string;
  reference: string;
  subject: string;
  status: SupportStatus;
  lastMessageAt: string;
  preview: string;
  unread: number;
  createdAt: string;
}
export const SUPPORT_LANGS = ["en", "ru", "uk", "pl", "de", "fr"] as const;
export type SupportLang = (typeof SUPPORT_LANGS)[number];
export const isSupportLang = (value: unknown): value is SupportLang => (SUPPORT_LANGS as readonly unknown[]).includes(value);

/**
 * An automatic translation of a message into the reader's language. The original always
 * stays in `body`. `due` = the translation can be asked for now.
 */
export type SupportTranslation =
  | { state: "done"; text: string; from: string | null }
  | { state: "pending"; due: boolean }
  | { state: "failed"; due: boolean };

export interface SupportAttachment { id: string; name: string; type: string; size: number }
export interface SupportMessage {
  id: string;
  seq: number;
  author: SupportAuthor;
  body: string;
  createdAt: string;
  attachments: SupportAttachment[];
  /** Only in the administration: who wrote the message. Never sent to customers. */
  authorId?: string | null;
  /** The public display name of the operator who wrote it (or of a colleague in the internal chat). Never an identifier. */
  authorName?: string;
  /** The text was removed after its retention period; the message stays in place so the conversation keeps its order. */
  expired?: boolean;
  /** Present only when the reader's language differs from the message's and translation is on. */
  translation?: SupportTranslation;
}
export interface SupportDetail extends SupportSummary {
  section: string | null;
  errorReference: string | null;
  messages: SupportMessage[];
  hasEarlier: boolean;
  /** The AI support assistant on this request (stage 7). */
  ai: AiCustomerState;
  /** The customer's own latest rating of this request (stage 8); null = not rated. */
  rating: SupportRating | null;
}

export type SupportListResult = { ok: true; items: SupportSummary[]; hasMore: boolean } | { ok: false };
export type SupportDetailResult = { ok: true; request: SupportDetail } | { ok: false; code: "not_found" | "failed" };
export type SupportEarlierResult = { ok: true; messages: SupportMessage[]; hasEarlier: boolean } | { ok: false };
export type SupportSendError = "invalid" | "closed" | "not_found" | "failed";
export type SupportSendResult =
  | { ok: true; requestId: string; messageId: string; reference: string | null }
  | { ok: false; code: SupportSendError };
export type SupportUploadError = "type" | "size" | "limit" | "closed" | "storage" | "failed";
export type SupportUploadResult = { ok: true; attachment: SupportAttachment } | { ok: false; code: SupportUploadError };

export function isSupportStatus(value: unknown): value is SupportStatus {
  return typeof value === "string" && ([...SUPPORT_ACTIVE, ...SUPPORT_DONE] as string[]).includes(value);
}

/** What the request records about where it was opened. Never a query string, token or credential. */
export interface SupportContext {
  section: string;
  page: string;
  project?: string;
  order?: string;
  generation?: string;
  error?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

const SECTIONS: Array<[RegExp, string]> = [
  [/^\/(create-card|create|free-greeting)(\/|$)/, "create_card"],
  [/^\/(live-cards|live-editor)(\/|$)/, "live_card"],
  [/^\/(video-greeting|video-greeting-setup|personal-orders)(\/|$)/, "video_greeting"],
  [/^\/memory-book/, "memory_book"],
  [/^\/dashboard\/cards(\/|$)/, "create_card"],
  [/^\/dashboard\/live-cards(\/|$)/, "live_card"],
  [/^\/dashboard\/video-greetings(\/|$)/, "video_greeting"],
  [/^\/dashboard\/voices(\/|$)/, "voices"],
  [/^\/dashboard\/memory-books(\/|$)/, "memory_book"],
  [/^\/(dashboard\/gifts|gift)(\/|$)/, "gift_card"],
  [/^\/(dashboard\/calendar|calendar)(\/|$)/, "greeting_calendar"],
  [/^\/(dashboard\/credits|credits|pricing)(\/|$)/, "credits"],
  [/^\/dashboard\/orders(\/|$)/, "orders"],
  [/^\/dashboard(\/|$)/, "account"],
  [/^\/(login|register|forgot-password|reset-password|verify-email)(\/|$)/, "sign_in"],
  [/^\/(catalog|c|showcase|daily)(\/|$)/, "catalog"],
  [/^\/studio(\/|$)/, "studio"],
];

/** A page address safe to store: long opaque segments (share and gift tokens) are never kept. */
export function safeSupportPage(pathname: string): string {
  return pathname
    .split("/")
    .map((part) => (part.length > 24 && !UUID.test(part) ? "…" : part))
    .join("/")
    .slice(0, 300) || "/";
}

const PROJECT_KEYS = ["project", "projectId", "book", "bookId", "card", "cardId", "draft"];
const ORDER_KEYS = ["order", "orderId"];
const GENERATION_KEYS = ["generation", "job", "animation", "animationId", "material", "variant"];

function pick(search: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = search[key];
    if (typeof value === "string" && SAFE_ID.test(value)) return value;
  }
  return undefined;
}

/** The request context for the page the customer is on. Only known identifier parameters are read. */
export function supportContextFor(pathname: string, search: Record<string, unknown>, errorReference?: string | null): SupportContext {
  const section = SECTIONS.find(([pattern]) => pattern.test(pathname))?.[1] ?? "site";
  const context: SupportContext = { section, page: safeSupportPage(pathname) };
  const fromPath = pathname.split("/").find((part) => UUID.test(part));
  const project = pick(search, PROJECT_KEYS);
  const order = pick(search, ORDER_KEYS);
  const generation = pick(search, GENERATION_KEYS) ?? (section === "live_card" ? fromPath : undefined);
  const projectId = project ?? (generation === fromPath ? undefined : fromPath);
  if (projectId) context.project = projectId;
  if (order) context.order = order;
  if (generation) context.generation = generation;
  if (errorReference && /^PJ-[A-Z0-9]{6}$/.test(errorReference)) context.error = errorReference;
  return context;
}

const starts = (bytes: Uint8Array, signature: number[], offset = 0): boolean =>
  signature.every((value, index) => bytes[offset + index] === value);

/**
 * The real type of an attached file, read from its content — never from the name or the
 * type the browser reports. Null means the file is not accepted.
 */
export function detectSupportFile(bytes: Uint8Array, fileName: string): { type: string; ext: string } | null {
  if (starts(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { type: "image/png", ext: "png" };
  if (starts(bytes, [0xff, 0xd8, 0xff])) return { type: "image/jpeg", ext: "jpg" };
  if (starts(bytes, [0x47, 0x49, 0x46, 0x38]) && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61) return { type: "image/gif", ext: "gif" };
  if (starts(bytes, [0x52, 0x49, 0x46, 0x46]) && starts(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return { type: "image/webp", ext: "webp" };
  if (starts(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return { type: "application/pdf", ext: "pdf" };
  if (/\.(txt|log)$/i.test(fileName) && bytes.length > 0) {
    // Plain text only: no zero bytes and valid UTF-8.
    if (bytes.includes(0)) return null;
    try { new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return null; }
    return { type: "text/plain; charset=utf-8", ext: "txt" };
  }
  return null;
}

/** A file name safe to store and show: no folders, no control characters. */
export function safeSupportFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex
  return base.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 120) || "file";
}

const ERROR_KEY = "pj_support_last_error";

/** Remembers the reference of a full-page error for this tab, so a request opened afterwards can carry it. */
export function rememberSupportError(errorId: string): void {
  try { window.sessionStorage.setItem(ERROR_KEY, JSON.stringify({ id: errorId, at: Date.now() })); } catch { /* storage unavailable */ }
}

/** The error reference shown in this tab during the last 30 minutes, if any. */
export function recentSupportError(): string | null {
  try {
    const raw = window.sessionStorage.getItem(ERROR_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as { id?: unknown; at?: unknown };
    if (typeof saved.id !== "string" || typeof saved.at !== "number") return null;
    return Date.now() - saved.at < 30 * 60_000 ? saved.id : null;
  } catch { return null; }
}
