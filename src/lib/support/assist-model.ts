// Joint customer assistance (stage 6): browser-safe types and the one list of changes an
// operator may propose. The database checks the same list again (support_assist_valid);
// nothing outside it can be sent, and nothing is applied except by the customer's own
// open editor.
export const ASSIST_PRODUCTS = ["create_card", "live_card", "video_greeting", "memory_book"] as const;
export type AssistProduct = (typeof ASSIST_PRODUCTS)[number];
export const isAssistProduct = (value: unknown): value is AssistProduct => (ASSIST_PRODUCTS as readonly unknown[]).includes(value);

export type AssistValue = string | number;
/** The few fields of the open editor: field name → current value. */
export type AssistState = Record<string, AssistValue>;

/** Text and its look: the shared Project Joy text design. */
export const ASSIST_TEXT_FIELDS = ["text", "fontSize", "color", "x", "y", "width", "align"] as const;
export const ASSIST_VIDEO_FIELDS = ["recipient", "occasion", "scene", "greeting"] as const;
const TEXT_MAX: Record<AssistProduct, number> = { create_card: 2000, live_card: 2000, video_greeting: 0, memory_book: 4000 };
const VIDEO_MAX: Record<string, number> = { recipient: 120, occasion: 120, scene: 4000, greeting: 2000 };
const PAGE_FIELD = /^p(-1|[0-9]{1,3})\.([A-Za-z]{1,12})$/;

/** The part of a field name that says what it is: "p3.text" → "text". */
export function assistFieldKind(product: AssistProduct, field: string): string | null {
  if (product === "video_greeting") return (ASSIST_VIDEO_FIELDS as readonly string[]).includes(field) ? field : null;
  const kind = product === "memory_book" ? PAGE_FIELD.exec(field)?.[2] : field;
  return kind && (ASSIST_TEXT_FIELDS as readonly string[]).includes(kind) ? kind : null;
}
/** The Memory Book page a field belongs to (0 = front cover, -1 = back cover). */
export function assistFieldPage(field: string): number | null {
  const page = PAGE_FIELD.exec(field)?.[1];
  return page === undefined ? null : Number(page);
}

/** Is this a change an operator may propose for this product? */
export function assistValueOk(product: AssistProduct, field: string, value: unknown): value is AssistValue {
  const kind = assistFieldKind(product, field);
  if (!kind) return false;
  if (product === "video_greeting") return typeof value === "string" && value.length <= (VIDEO_MAX[kind] ?? 0);
  if (kind === "text") return typeof value === "string" && value.length <= TEXT_MAX[product];
  if (kind === "color") return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value);
  if (kind === "align") return value === "left" || value === "center" || value === "right";
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100;
}

/** Only fields the list above knows are ever reported to the operator. */
export function cleanAssistState(product: AssistProduct, state: unknown): AssistState {
  const out: AssistState = {};
  if (!state || typeof state !== "object") return out;
  for (const [field, value] of Object.entries(state as Record<string, unknown>)) {
    if (assistValueOk(product, field, value)) out[field] = value;
  }
  return out;
}

export const sameAssistValue = (a: unknown, b: unknown): boolean =>
  typeof a === "number" && typeof b === "number" ? Math.abs(a - b) < 0.001 : a === b;

export type AssistStatus = "pending" | "active" | "declined" | "ended";
export const ASSIST_REASONS = [
  "declined", "cancelled", "customer_stopped", "operator_stopped", "admin_terminated", "expired", "request_expired",
  "customer_absent", "permission_revoked", "disabled",
] as const;

/** What the customer sees of a question or a running session. Never an employee identifier. */
export interface AssistMine {
  id: string; requestId: string; operatorName: string; product: AssistProduct; projectId: string;
  purpose: string; minutes: number; status: "pending" | "active"; expiresAt: string | null;
}
export interface AssistPending { id: string; field: string; value: AssistValue; base: AssistValue | null }
export type AssistBeat = { status: "active"; expiresAt: string | null; actions: AssistPending[] } | { status: "over"; reason: string | null };

export interface AssistAction {
  id: string; field: string; value: AssistValue; base: AssistValue | null; status: "sent" | "applied" | "conflict" | "rejected";
  operatorId: string; at: string; resolvedAt: string | null;
}
export interface AssistEvent { id: number; kind: string; actorType: string; actorId: string | null; actorName: string | null; field: string | null; reason: string | null; at: string }
export interface AssistSession {
  id: string; requestId: string; reference: string | null; customerId: string; operatorId: string; operatorName: string;
  product: AssistProduct; projectId: string; purpose: string; minutes: number; status: AssistStatus; reason: string | null;
  requestedAt: string; consentAt: string | null; startedAt: string | null; expiresAt: string | null; endedAt: string | null;
}
/** A session as its own operator sees it while working. */
export interface AssistWork extends AssistSession {
  mine: boolean;
  /** The customer's tab is open and visible; their editor with this project is open. */
  customerPresent: boolean; editorOpen: boolean;
  state: AssistState; actions: AssistAction[];
}
export interface AssistForRequest {
  enabled: boolean; minutes: number;
  /** The viewer holds the permission and handles this request. */
  canRequest: boolean;
  product: AssistProduct | null; suggestedProject: string | null;
  open: AssistWork | null; earlier: AssistSession[];
}
export interface AssistAdminPage {
  settings: { enabled: boolean; minutes: number };
  counts: { pending: number; active: number };
  rows: AssistSession[]; total: number; page: number; pageSize: number;
}
export interface AssistDetail extends AssistSession { events: AssistEvent[]; actions: AssistAction[] }

export const ASSIST_PURPOSE_MAX = 300;
export const ASSIST_MINUTES_MIN = 5;
export const ASSIST_MINUTES_MAX = 120;

/** The customer's own open questions and sessions as the database returns them. */
export function assistMineOf(raw: unknown): AssistMine[] {
  if (!Array.isArray(raw)) return [];
  const out: AssistMine[] = [];
  for (const item of raw as Array<Record<string, unknown>>) {
    const product = item["product"];
    const status = item["status"];
    if (!isAssistProduct(product) || (status !== "pending" && status !== "active")) continue;
    out.push({
      id: String(item["id"]), requestId: String(item["request_id"]), operatorName: String(item["operator_name"] ?? ""), product,
      projectId: String(item["project_id"]), purpose: String(item["purpose"] ?? ""), minutes: Number(item["minutes"] ?? 0), status,
      expiresAt: typeof item["expires_at"] === "string" ? item["expires_at"] : null,
    });
  }
  return out;
}
