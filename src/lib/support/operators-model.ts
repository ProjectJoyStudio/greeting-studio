// Customer support, stage 3: operators, individual permissions, availability and
// assignment. Browser-safe types and lists; the database decides every right.
import type { SupportLang } from "./model";

export const SUP_PERMS = [
  "view_requests", "answer_requests", "view_customer_history", "view_customer_projects",
  "transfer_requests", "change_priority_status", "close_reopen", "manage_assignments",
  // Stage 4: history of every customer (not only the operator's own), internal chat, internal request notes.
  "view_all_customers", "internal_chat", "internal_notes",
  // Stage 6: joint customer assistance. Unlike the others it is never implied by an administrative role.
  "joint_assistance",
  // Stage 7: AI-assisted replies (suggestions, summaries, knowledge search) and managing the knowledge base.
  "ai_replies", "knowledge_base",
  // Stage 8: statistics, live monitoring, operator performance, customer satisfaction and alerts.
  "view_statistics",
] as const;
export type SupPerm = (typeof SUP_PERMS)[number];

export const SUP_AVAILABILITY = ["online", "busy", "break", "offline"] as const;
export type SupAvailability = (typeof SUP_AVAILABILITY)[number];

export const SUP_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export type SupPriority = (typeof SUP_PRIORITIES)[number];
export const supPriority = (value: unknown): SupPriority =>
  (SUP_PRIORITIES as readonly unknown[]).includes(value) ? (value as SupPriority) : "normal";

/** Product sections a request can come from (model.ts SECTIONS plus the general "site"). */
export const SUP_SECTIONS = [
  "create_card", "live_card", "video_greeting", "memory_book", "voices", "gift_card", "greeting_calendar",
  "credits", "orders", "account", "sign_in", "catalog", "studio", "site",
] as const;

/** Pages of the operator workspace. */
export const SUP_QUEUES = ["new", "mine", "waiting", "transferred", "done"] as const;
export type SupQueue = (typeof SUP_QUEUES)[number];
export const isSupQueue = (value: unknown): value is SupQueue => (SUP_QUEUES as readonly unknown[]).includes(value);

export const SUP_NAME_MAX = 120;
export const SUP_DISPLAY_MAX = 80;
export const SUP_LIMIT_MAX = 1000;

/** The caller's own support rights, operator record and counters. */
export interface SupDesk {
  staff: boolean;
  admin: boolean;
  superAdmin: boolean;
  seesAll: boolean;
  permissions: SupPerm[];
  operator: {
    active: boolean; displayName: string; jobTitle: string | null; availability: SupAvailability;
    connected: boolean; load: number; limit: number;
  } | null;
  autoAssign: boolean;
  defaultMax: number;
  /** The language this employee reads support messages in (stage 5). */
  language: SupportLang;
  /** chat = unread internal staff messages; ai = questions the AI assistant could not answer, not yet looked at (administrators only). */
  counts: { fresh: number; mine: number; waiting: number; done: number; transferred: number; unread: number; chat: number; ai: number };
}
export const NO_DESK: SupDesk = {
  staff: false, admin: false, superAdmin: false, seesAll: false, permissions: [], operator: null, autoAssign: false, defaultMax: 5, language: "en",
  counts: { fresh: 0, mine: 0, waiting: 0, done: 0, transferred: 0, unread: 0, chat: 0, ai: 0 },
};
export const deskCan = (desk: SupDesk | null | undefined, perm: SupPerm): boolean => Boolean(desk?.staff && desk.permissions.includes(perm));
/** May requests be given to this person: an active operator who may answer. */
export const deskTakes = (desk: SupDesk | null | undefined): boolean =>
  Boolean(desk?.operator?.active && deskCan(desk, "answer_requests"));
/** What the navigation shows: free requests, own requests with unread customer messages and unread internal messages. */
export const deskAttention = (desk: SupDesk | null | undefined): number =>
  desk?.staff ? desk.counts.unread + desk.counts.chat + (desk.admin ? desk.counts.ai : 0) + (deskTakes(desk) || desk.seesAll ? desk.counts.fresh : 0) : 0;

export interface SupOperator {
  userId: string; employeeName: string; displayName: string; jobTitle: string | null; active: boolean;
  permissions: SupPerm[]; products: string[]; maxActive: number | null; limit: number;
  availability: SupAvailability; connected: boolean; lastSeenAt: string | null; createdAt: string; deactivatedAt: string | null;
  assigned: number; activeNow: number;
}
/** What a colleague may see when choosing whom to give a request to. */
export interface SupOperatorChoice {
  userId: string; displayName: string; jobTitle: string | null; availability: SupAvailability; connected: boolean; assigned: number; limit: number;
}
/** One recorded management change with the values that were saved then. */
export interface SupOperatorEvent {
  id: string; action: string; actorId: string | null; at: string;
  displayName: string; jobTitle: string | null; active: boolean; permissions: string[]; products: string[]; maxActive: number | null; released: number;
}
export interface SupOperatorsPage { operators: SupOperator[]; autoAssign: boolean; defaultMax: number }
export interface SupOperatorDetail { operator: SupOperator | null; events: SupOperatorEvent[]; defaultMax: number }

export interface SupAssignment {
  id: string; kind: string; from: string | null; to: string | null; fromName: string | null; toName: string | null;
  detail: string | null; actorId: string | null; actorName: string | null; at: string;
}
export interface SupTransferRow {
  id: string; requestId: string; reference: string | null; subject: string | null; status: string | null;
  incoming: boolean; otherName: string | null; at: string; canOpen: boolean;
}
/** What the viewer may do with one request; the database checks each action again. */
export interface SupRequestRights {
  answer: boolean; accept: boolean; status: boolean; close: boolean; priority: boolean; transfer: boolean; assign: boolean; customer: boolean;
  /** Internal notes on the request; sharing the request in the internal chat. */
  notes: boolean; chat: boolean;
}

export function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((item) => b.includes(item));
}
