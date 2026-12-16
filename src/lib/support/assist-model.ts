// Joint customer assistance (stage 6): browser-safe types and the one list of changes an
// operator may propose. The database checks the same list again (support_assist_valid);
// nothing outside it can be sent, and nothing is applied except by the customer's own
// open editor.
import { CARD_FONTS } from "@/lib/greeting-card/types";

export const ASSIST_PRODUCTS = ["create_card", "live_card", "video_greeting", "memory_book"] as const;
export type AssistProduct = (typeof ASSIST_PRODUCTS)[number];
export const isAssistProduct = (value: unknown): value is AssistProduct => (ASSIST_PRODUCTS as readonly unknown[]).includes(value);

export type AssistValue = string | number | boolean;
/** The permitted fields of the open editor: field name → current value. */
export type AssistState = Record<string, AssistValue>;

/** Text and its look: the shared Project Joy text design. */
export const ASSIST_TEXT_FIELDS = [
  "text", "fontFamily", "fontSize", "color", "x", "y", "width", "align",
  "shadow", "outline", "outlineColor", "background", "backgroundColor", "backgroundOpacity",
] as const;
/** What an operator may propose besides the text look, per product. Free, non-destructive editor functions only. */
const EXTRA_FIELDS: Record<AssistProduct, readonly string[]> = {
  create_card: ["variant"],
  live_card: ["music", "musicVolume"],
  video_greeting: ["recipient", "occasion", "scene", "greeting", "action", "music", "voiceLevel", "musicLevel"],
  memory_book: ["layout", "slots", "frame", "decorations"],
};
/** Reported by the customer's editor so the preview is complete; never changeable by an operator. */
const READ_ONLY_FIELDS: Record<AssistProduct, readonly string[]> = {
  create_card: [],
  live_card: [],
  video_greeting: ["selectedScene"],
  memory_book: ["content", "video", "videoFrame", "hasBackground"],
};
const TEXT_MAX: Record<AssistProduct, number> = { create_card: 4000, live_card: 2000, video_greeting: 0, memory_book: 4000 };
const VIDEO_MAX: Record<string, number> = { recipient: 120, occasion: 120, scene: 4000, greeting: 4000, action: 2000 };
const PAGE_FIELD = /^p(-1|[0-9]{1,3})\.([A-Za-z]{1,20})$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HEX = /^#[0-9a-fA-F]{6}$/;
export const ASSIST_JSON_MAX = 12000;
export const ASSIST_VOLUMES = ["quiet", "medium", "louder"] as const;

const bareKind = (product: AssistProduct, field: string): string | null =>
  (product === "memory_book" ? PAGE_FIELD.exec(field)?.[2] ?? null : field);

/** The part of a field name that says what it is: "p3.text" → "text". Null for a field no operator may change. */
export function assistFieldKind(product: AssistProduct, field: string): string | null {
  const kind = bareKind(product, field);
  if (!kind) return null;
  if (EXTRA_FIELDS[product].includes(kind)) return kind;
  return product !== "video_greeting" && (ASSIST_TEXT_FIELDS as readonly string[]).includes(kind) ? kind : null;
}
/** The same for a field that is only shown ("p3.content" → "content"). */
export function assistInfoKind(product: AssistProduct, field: string): string | null {
  const kind = bareKind(product, field);
  return kind && READ_ONLY_FIELDS[product].includes(kind) ? kind : null;
}
/** The Memory Book page a field belongs to (0 = front cover, -1 = back cover). */
export function assistFieldPage(field: string): number | null {
  const page = PAGE_FIELD.exec(field)?.[1];
  return page === undefined ? null : Number(page);
}

/** A structured value (photo placement, frame, decorations) travels as text and is validated again by the customer's editor. */
export function assistJson(value: unknown): unknown {
  if (typeof value !== "string" || value.length > ASSIST_JSON_MAX) return undefined;
  try { return JSON.parse(value) as unknown; } catch { return undefined; }
}
const between = (value: unknown, min: number, max: number): boolean => typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;

/** Is this a change an operator may propose for this product? The database repeats the check (support_assist_valid). */
export function assistValueOk(product: AssistProduct, field: string, value: unknown): value is AssistValue {
  const kind = assistFieldKind(product, field);
  if (!kind) return false;
  if (kind in VIDEO_MAX && product === "video_greeting") return typeof value === "string" && value.length <= (VIDEO_MAX[kind] ?? 0);
  switch (kind) {
    case "text": return typeof value === "string" && value.length <= TEXT_MAX[product];
    case "fontFamily": return typeof value === "string" && CARD_FONTS.some((font) => font.value === value);
    case "fontSize": case "x": case "y": case "width": return between(value, 0, 100);
    case "backgroundOpacity": case "voiceLevel": case "musicLevel": return between(value, 0, 1);
    case "color": case "outlineColor": case "backgroundColor": return typeof value === "string" && HEX.test(value);
    case "align": return value === "left" || value === "center" || value === "right";
    case "shadow": case "outline": case "background": return typeof value === "boolean";
    case "variant": return typeof value === "string" && UUID.test(value);
    // "" switches the music off; otherwise a track of the shared library.
    case "music": return typeof value === "string" && (value === "" || UUID.test(value));
    case "musicVolume": return (ASSIST_VOLUMES as readonly unknown[]).includes(value);
    case "layout": return typeof value === "string" && /^[a-z_]{1,40}$/.test(value);
    case "slots": case "decorations": return Array.isArray(assistJson(value));
    case "frame": { const parsed = assistJson(value); return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed); }
    default: return false;
  }
}

/** May the customer's editor report this field (changeable or shown only)? */
function assistReportOk(product: AssistProduct, field: string, value: unknown): value is AssistValue {
  if (assistValueOk(product, field, value)) return true;
  const kind = assistFieldKind(product, field);
  // A current value outside the offered choices is still shown: another font, the customer's own or generated music, an empty layout.
  if (kind === "fontFamily") return typeof value === "string" && value.length <= 120;
  if (kind === "music") return value === "generated" || value === "upload";
  if (kind === "layout") return value === "";
  const info = assistInfoKind(product, field);
  if (info === "hasBackground") return typeof value === "boolean";
  if (info === "videoFrame") return assistJson(value) !== undefined;
  if (info) return typeof value === "string" && value.length <= 80;
  return false;
}

/** Only fields the lists above know are ever reported to the operator. */
export function cleanAssistState(product: AssistProduct, state: unknown): AssistState {
  const out: AssistState = {};
  if (!state || typeof state !== "object") return out;
  for (const [field, value] of Object.entries(state as Record<string, unknown>)) {
    if (assistReportOk(product, field, value)) out[field] = value;
  }
  return out;
}

export const sameAssistValue = (a: unknown, b: unknown): boolean =>
  typeof a === "number" && typeof b === "number" ? Math.abs(a - b) < 0.001 : a === b;

export type AssistStatus = "pending" | "active" | "declined" | "ended";
export const ASSIST_REASONS = [
  "declined", "cancelled", "customer_stopped", "operator_stopped", "admin_terminated", "expired", "request_expired",
  "customer_absent", "customer_logout", "permission_revoked", "disabled",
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
/** What the operator's preview needs besides the reported fields: names of things the project already has. Never an address of a file. */
export interface AssistProjectInfo {
  active: boolean;
  /** Create Card: the artwork variants of this card. */
  variants: string[];
  /** Video greeting: the people and the ready starting scenes. */
  people: Array<{ id: string; name: string }>;
  scenes: string[];
  /** Memory Book: the book's own photos and videos, and the shared decoration library. */
  photos: Array<{ id: string; name: string }>;
  videos: Array<{ id: string; name: string }>;
  decorations: Array<{ id: string; name: string; svg: boolean }>;
  /** The shared music library (Live Cards, video greeting). */
  tracks: Array<{ id: string; title: string }>;
}
export const NO_ASSIST_PROJECT: AssistProjectInfo = { active: false, variants: [], people: [], scenes: [], photos: [], videos: [], decorations: [], tracks: [] };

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
