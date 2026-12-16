// Customer support, stage 4: the internal staff chat. Browser-safe types and limits.
// Who may read or write is decided by the database for every call.
import type { SupportAttachment, SupportTranslation } from "./model";
import type { SupAvailability } from "./operators-model";

export const CHAT_KINDS = ["text", "request", "assist"] as const;
/** text = a message; request = a shared reference to a support request; assist = a request for help with one. */
export type ChatKind = (typeof CHAT_KINDS)[number];
export const CHAT_SEARCH_MAX = 60;

/** A colleague as shown in the internal chat: public display name and job title only. */
export interface ChatPerson {
  userId: string; name: string | null; jobTitle: string | null; availability: SupAvailability; connected: boolean;
  /** Still holds the internal chat permission (an active employee). */
  reachable: boolean;
  /** An Admin or Super Admin account (holds every support permission, with or without an operator record). */
  admin: boolean;
}
export interface ChatSummary { id: string; kind: "team" | "direct"; lastAt: string | null; unread: number; other: ChatPerson | null }

/**
 * A support request a message points to. The subject and the link are present only when the
 * reader may open that request with their own rights; the reference gives no access by itself.
 */
export interface ChatRequestRef {
  id: string; reference: string; subject: string | null; status: string | null; canOpen: boolean;
  /** The reader handles this request and may transfer it. */
  canTransfer: boolean;
}
export interface ChatMessage {
  id: string; seq: number; mine: boolean; authorName: string | null; body: string; kind: ChatKind; createdAt: string;
  attachments: SupportAttachment[]; request: ChatRequestRef | null;
  translation?: SupportTranslation;
  /** The text was removed after its retention period. */
  expired?: boolean;
}
export interface ChatDetail { chat: ChatSummary; messages: ChatMessage[]; hasEarlier: boolean }
export interface ChatHome { chats: ChatSummary[] }

/** A request reference as typed by an employee: "SUP-100001" or "100001". */
export function parseChatReference(text: string): string | null {
  const number = /^(?:SUP-)?(\d{1,12})$/i.exec(text.trim())?.[1];
  return number ? `SUP-${number}` : null;
}
