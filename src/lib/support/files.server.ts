// Server-only: support attachments. Files go to the existing private storage
// (R2 primary with the B2 reserve copy):
//   users/<user>/support/<request>/<message>/<attachment>.<ext>     customer conversations
//   system/other/support-chat/<chat>/<message>/<attachment>.<ext>   internal staff chat
// The record is written first, so a stored file can never exist without one.
import { signedCustomerUrl, R2_BUCKET_MARKER } from "@/lib/storage/customer-files.server";
import { backupToReserve, recordPrimary, writePlacement } from "@/lib/storage/backup.server";
import { systemKey, userKey } from "@/lib/storage/keys";
import { storageFor } from "@/lib/storage/registry.server";
import { detectSupportFile, safeSupportFileName, SUPPORT_FILE_BYTES_MAX, type SupportUploadResult } from "./model";

async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

/**
 * One validated, verified write shared by both kinds of attachment: the type comes from the
 * file's content, the record exists before the file, the stored copy is checked by size and
 * SHA-256. Repeating the call with the same key returns the same attachment.
 */
async function storeAttachment(target: {
  table: "support_attachments" | "support_chat_attachments";
  messageId: string; clientKey: string; file: File;
  /** The other columns of a new record (owner, request or chat). */
  record: Record<string, string>;
  key: (attachmentId: string, ext: string) => string;
}): Promise<SupportUploadResult> {
  const { file, messageId, clientKey } = target;
  if (file.size <= 0 || file.size > SUPPORT_FILE_BYTES_MAX) return { ok: false, code: "size" };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = detectSupportFile(bytes, file.name);
  if (!kind) return { ok: false, code: "type" };
  const name = safeSupportFileName(file.name);
  const db = await admin();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const table = () => (db as any).from(target.table);

  const found = await table().select("id, status, file_name, content_type, size_bytes")
    .eq("message_id", messageId).eq("client_key", clientKey).maybeSingle();
  if (found.error) return { ok: false, code: "failed" };
  if (found.data?.status === "stored") {
    return { ok: true, attachment: { id: found.data.id, name: found.data.file_name, type: found.data.content_type, size: Number(found.data.size_bytes) } };
  }
  const primary = storageFor("primary");
  if (!primary) return { ok: false, code: "storage" };

  let id: string | null = found.data?.id ?? null;
  if (!id) {
    const created = await table().insert({ ...target.record, message_id: messageId, file_name: name, content_type: kind.type, client_key: clientKey })
      .select("id").single();
    if (created.error) return { ok: false, code: String(created.error.message).includes("support_too_many_files") ? "limit" : "failed" };
    id = created.data.id as string;
  }

  const key = target.key(id, kind.ext);
  try {
    if (!(await primary.put(key, bytes as unknown as BodyInit, kind.type))) throw new Error("write_failed");
    const info = await primary.head(key);
    if (!info || info.sizeBytes !== bytes.byteLength) throw new Error("write_unverified");
    if (!(await recordPrimary(key))) throw new Error("record_failed");
    const digest = "sha256:" + Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as unknown as BufferSource)), (b) => b.toString(16).padStart(2, "0")).join("");
    const stored = await primary.digest(key);
    if (stored.checksum !== digest) throw new Error("write_unverified");
    await writePlacement(key, primary.id, { role: "primary", status: "present", checksum: digest });
    // Reserve copy: a failure is recorded with the placement and never reaches the sender.
    try { await backupToReserve(key); } catch { /* retried by the existing backup process */ }
    const saved = await table().update({
      status: "stored", size_bytes: bytes.byteLength, sha256: digest, bucket: R2_BUCKET_MARKER, object_path: key,
      file_name: name, content_type: kind.type, stored_at: new Date().toISOString(),
    }).eq("id", id).select("id");
    if (saved.error || !saved.data?.length) throw new Error("record_failed");
    return { ok: true, attachment: { id, name, type: kind.type, size: bytes.byteLength } };
  } catch (error) {
    console.error("support attachment not stored", error instanceof Error ? error.message : "unknown");
    await table().update({ status: "failed" }).eq("id", id).neq("status", "stored");
    return { ok: false, code: "storage" };
  }
}

/** Stores one file for a message the caller has already proven to be allowed to add files to. */
export async function storeSupportAttachment(args: {
  /** The customer the request belongs to; the file always lives in that customer's folder. */
  ownerId: string; uploadedBy: "customer" | "operator"; requestId: string; messageId: string; clientKey: string; file: File;
}): Promise<SupportUploadResult> {
  return storeAttachment({
    table: "support_attachments", messageId: args.messageId, clientKey: args.clientKey, file: args.file,
    record: { request_id: args.requestId, owner_user_id: args.ownerId, uploaded_by_type: args.uploadedBy },
    key: (id, ext) => userKey(args.ownerId, "support", args.requestId, args.messageId, `${id}.${ext}`),
  });
}

/** Stores one file for an internal chat message written by `uploadedBy`. Never in a customer's folder. */
export async function storeChatAttachment(args: {
  chatId: string; messageId: string; uploadedBy: string; clientKey: string; file: File;
}): Promise<SupportUploadResult> {
  return storeAttachment({
    table: "support_chat_attachments", messageId: args.messageId, clientKey: args.clientKey, file: args.file,
    record: { chat_id: args.chatId, uploaded_by: args.uploadedBy },
    key: (id, ext) => systemKey("other", "support-chat", args.chatId, args.messageId, `${id}.${ext}`),
  });
}

/**
 * A five-minute private link to an attachment. For a customer the owner is always given;
 * null is only for support staff, after their rights were checked.
 */
export async function supportAttachmentUrl(attachmentId: string, ownerId: string | null): Promise<string | null> {
  let query = (await admin()).from("support_attachments").select("bucket, object_path").eq("id", attachmentId).eq("status", "stored");
  if (ownerId) query = query.eq("owner_user_id", ownerId);
  const row = await query.maybeSingle();
  if (!row.data) return null;
  return signedCustomerUrl(row.data.bucket, row.data.object_path, 300);
}

/** A five-minute private link to an internal chat file. Only after the caller was proven to take part in that conversation. */
export async function chatAttachmentUrl(attachmentId: string): Promise<string | null> {
  const row = await (await admin()).from("support_chat_attachments").select("bucket, object_path").eq("id", attachmentId).eq("status", "stored").maybeSingle();
  if (!row.data?.bucket || !row.data.object_path) return null;
  return signedCustomerUrl(row.data.bucket, row.data.object_path, 300);
}
