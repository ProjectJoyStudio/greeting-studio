// Customer support administration (stage 2): browser-safe types and URL state.
import type { AiReason, AiState } from "./ai-model";
import { isSupportStatus, type SupportMessage, type SupportStatus, type SupportTranslation } from "./model";
import type { SupAssignment, SupPriority, SupRequestRights } from "./operators-model";

export type SupportAdminRights = { allowed: boolean };
export type SupResult<T> = { ok: true; data: T } | { ok: false; code: SupCode };
export type SupCode = "forbidden" | "unavailable" | "closed" | "invalid" | "not_found"
  | "taken" | "limit" | "not_assigned" | "not_operator" | "no_account" | "target" | "disabled" | "not_open";
export type SupPage<T> = { rows: T[]; total: number; page: number; pageSize: number };
export const SUP_PAGE_SIZE = 25;

/** What a refusal of a checked support operation means. */
export function supCodeOf(message: string): SupCode {
  if (message === "forbidden" || message.includes("support_forbidden")) return "forbidden";
  if (message.includes("support_closed")) return "closed";
  if (message.includes("support_invalid")) return "invalid";
  if (message.includes("support_not_found") || message === "not_found") return "not_found";
  if (message.includes("support_taken")) return "taken";
  if (message.includes("support_limit")) return "limit";
  if (message.includes("support_not_assigned")) return "not_assigned";
  if (message.includes("support_not_operator")) return "not_operator";
  if (message.includes("support_no_account")) return "no_account";
  if (message.includes("support_target")) return "target";
  if (message.includes("support_disabled")) return "disabled";
  if (message.includes("support_not_open")) return "not_open";
  return "unavailable";
}

/** new = open and not yet answered by staff. */
export const SUP_FILTERS = ["new", "active", "waiting", "done", "all"] as const;
/** Filters opened from a statistics counter; the request list shows one only while it is selected. */
export const SUP_EXTRA_FILTERS = ["unanswered", "overdue", "processing", "unassigned", "ai_resolved", "ai_escalated"] as const;
export const SUP_ALL_FILTERS = [...SUP_FILTERS, ...SUP_EXTRA_FILTERS] as const;
export type SupFilter = (typeof SUP_ALL_FILTERS)[number];
export const SUP_STATUSES: SupportStatus[] = ["open", "in_progress", "waiting_customer", "resolved", "closed"];

export type SupSearch = { filter?: string; q?: string; page?: number };
export type SupPatch = { [K in keyof SupSearch]?: SupSearch[K] | undefined };
const QUERY = /^[A-Za-z0-9-]{1,60}$/;
export const SUP_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function readSupSearch(search: Record<string, unknown>): SupSearch {
  const out: SupSearch = {};
  const filter = search["filter"];
  if (typeof filter === "string" && (SUP_ALL_FILTERS as readonly string[]).includes(filter)) out.filter = filter;
  const q = search["q"];
  if (typeof q === "string" && QUERY.test(q.trim())) out.q = q.trim();
  const page = Number(search["page"]);
  if (Number.isInteger(page) && page > 1 && page <= 100000) out.page = page;
  return out;
}
export function mergeSupSearch(prev: SupSearch, patch: SupPatch): SupSearch {
  const merged: Record<string, unknown> = { ...prev };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || value === "") delete merged[key]; else merged[key] = value;
  }
  return readSupSearch(merged);
}

/** What the search box means: a User ID, a request reference, or nothing usable. */
export function parseSupportQuery(q: string | undefined): { user: string | null; reference: string | null; unusable: boolean } {
  const text = (q ?? "").trim();
  if (!text) return { user: null, reference: null, unusable: false };
  if (SUP_UUID.test(text)) return { user: text.toLowerCase(), reference: null, unusable: false };
  const number = /^(?:SUP-)?(\d{1,12})$/i.exec(text)?.[1];
  return number ? { user: null, reference: `SUP-${number}`, unusable: false } : { user: null, reference: null, unusable: true };
}

export interface SupRequestRow {
  id: string; reference: string; userId: string; subject: string; status: SupportStatus; language: string;
  section: string | null; page: string | null; projectId: string | null; orderId: string | null; generationId: string | null; errorReference: string | null;
  /** Customer messages this viewer has not opened yet (individual, not shared between staff). */
  messageCount: number; staffUnread: number; lastMessageAt: string; lastAuthor: string; preview: string;
  createdAt: string; firstResponseAt: string | null; closedAt: string | null; closedBy: string | null;
  assignedTo: string | null; assigneeName: string | null; priority: SupPriority;
  /** The AI assistant on this request: answering, or handed over to people (with the reason). */
  aiState: AiState; aiReason: AiReason | null;
  /** Stage 8: protected from cleanup by an administrator / its conversation text was removed after its retention period. */
  held: boolean; contentExpired: boolean;
}
export interface SupHistoryRow {
  id: string; requestId: string; reference: string | null; userId: string | null;
  from: string | null; to: string; actorType: string; actorId: string | null; at: string;
}
/** An internal staff note on a request. Never part of the customer conversation. */
export interface SupNote { id: string; authorId: string; authorName: string | null; body: string; at: string; translation?: SupportTranslation }
export interface SupRequestDetail extends SupRequestRow {
  messages: SupportMessage[]; hasEarlier: boolean; history: SupHistoryRow[];
  /** null = the viewer has no permission for internal notes. */
  notes: SupNote[] | null;
  assignments: SupAssignment[]; rights: SupRequestRights; viewerId: string;
}
export interface SupOverview { fresh: number; active: number; waiting: number; done: number; unread: number; unassigned: number }
export interface SupCustomerRow { userId: string; requests: number; active: number; unread: number; lastAt: string; language: string | null }
export interface SupProject { id: string; section: string; status: string | null; createdAt: string | null; deleted: boolean; found: boolean }
export interface SupCustomer {
  userId: string;
  profile: { displayName: string | null; language: string | null; accountStatus: string | null; registeredAt: string | null } | null;
  requests: SupPage<SupRequestRow>;
  /** null = the viewer has no permission to see related project information. */
  projects: SupProject[] | null;
}

export const supStatus = (value: unknown): SupportStatus => (isSupportStatus(value) ? value : "open");

export function supAdminHead(title: string) {
  return { meta: [{ title: `${title} — Project Joy Admin` }, { name: "robots", content: "noindex" }] };
}

/** Query-cache prefix of every support administration read; invalidating it refreshes lists, counters and rights together. */
export const SUP_QUERY_KEY = "customer-support-admin";
