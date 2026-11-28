import { z } from "zod";

export const adminExtensionInput = z.object({
  bookId: z.string().uuid(),
  requestKey: z.string().uuid(),
  period: z.enum(["week", "month", "half_year", "year"]),
  reason: z.string().trim().min(3).max(500),
  confirm: z.boolean(),
  expected: z.string().datetime({ offset: true }).nullable(),
});
export type AdminExtensionInput = z.infer<typeof adminExtensionInput>;
export interface AdminExtensionResult {
  ok: boolean;
  error?: string;
  previous?: string;
  expiresAt?: string;
  repeated?: boolean;
}

/** Customer deadlines are independent of physical provider retention. */
export function customerBookAccess(book: { status: string; expires_at?: unknown; retention_expires_at?: unknown }, now = Date.now()) {
  if (book.status !== "active" && book.status !== "completed") return false;
  const deadline = book.status === "completed" ? book.retention_expires_at : book.expires_at;
  return typeof deadline === "string" && Date.parse(deadline) > now;
}
