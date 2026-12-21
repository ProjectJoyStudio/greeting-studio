import { parseBuffer } from "music-metadata";
import { musicDb, musicRuntime, providerRequest } from "./operations.server";
import type { MusicBrief } from "./operations";
import { MusicProviderError, musicProviderOrder, pollMusic, resolveMusicModel, submitMusic, type MusicProviderResult } from "./providers.server";
import { exactCustomerKey, storeCustomerFileInR2 } from "@/lib/storage/customer-files.server";
import { storageFor } from "@/lib/storage/registry.server";
import { fairMusicBatch } from "./dispatch";
import { musicLimits, pauseMusicProvider } from "./queue.server";
import { backupToReserve, recordPrimary, writePlacement } from "@/lib/storage/backup.server";

type Db = Awaited<ReturnType<typeof musicDb>>;
type Operation = import("@/integrations/supabase/types").Database["public"]["Tables"]["music_generation_operations"]["Row"];
type Attempt = import("@/integrations/supabase/types").Database["public"]["Tables"]["music_provider_attempts"]["Row"];
const WAIT = 60_000;
const AUDIO_BYTES_LIMIT = 64 * 1024 * 1024; // bounded server-memory limit, not a customer tariff

async function checkpoint(db: Db, id: string, token: string, patch: Record<string, unknown>, attempt?: Record<string, unknown>) {
  const { data, error } = await db.rpc("checkpoint_music_operation", { _id: id, _token: token, _patch: patch as never, ...(attempt ? { _attempt: attempt as never } : {}) });
  if (error || data !== true) throw new Error("music_lease_lost");
}
function mediaHostAllowed(raw: string) {
  const url = new URL(raw);
  return url.protocol === "https:" && !url.username && !url.password && (!url.port || url.port === "443") &&
    (url.hostname === "replicate.delivery" || url.hostname.endsWith(".replicate.delivery") || url.hostname === "im.runware.ai" || url.hostname === "storage.googleapis.com");
}
async function fetchAudio(url: string) {
  if (!mediaHostAllowed(url)) throw new Error("music_output_host_not_allowed");
  const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(60_000) });
  if (response.status >= 300 && response.status < 400) throw new Error("music_output_redirect_not_allowed");
  if (!response.ok || !response.body) throw new Error("music_output_download_failed");
  const length = Number(response.headers.get("content-length"));
  if (length > AUDIO_BYTES_LIMIT) throw new Error("music_output_too_large");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > AUDIO_BYTES_LIMIT) throw new Error("music_output_too_large");
      chunks.push(part.value);
    }
  } finally { await reader.cancel().catch(() => undefined); }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.byteLength; }
  if (!size) throw new Error("music_output_empty");
  return bytes;
}
async function persistAudio(op: Operation, result: Extract<MusicProviderResult, { status: "succeeded" }>) {
  const bytes = await fetchAudio(result.audioUrl);
  const metadata = await parseBuffer(bytes, { mimeType: "audio/mpeg", size: bytes.byteLength }, { duration: true });
  const duration = metadata.format.duration;
  if (!duration || !Number.isFinite(duration) || !metadata.format.codec || !metadata.format.numberOfChannels) throw new Error("music_audio_not_verified");
  const sha = "sha256:" + [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map(b => b.toString(16).padStart(2,"0")).join("");
  const suffix = sha.slice(7, 23);
  let stored: { bucket: string; path: string };
  if (op.origin === "customer") {
    const orderId = op.product_order_id ?? op.order_id;
    if (!orderId) throw new Error("music_order_missing");
    if (op.product === "memory_book") {
      const primary = storageFor("primary");
      if (!primary) throw new Error("r2_unavailable");
      const key = `users/${op.owner_user_id}/memory-book/${orderId}/working/music-${op.id}-${suffix}.mp3`;
      if (!await primary.put(key, bytes as unknown as BodyInit, "audio/mpeg") || !await recordPrimary(key)) throw new Error("music_storage_failed");
      const digest = await primary.digest(key);
      if (digest.sizeBytes !== bytes.byteLength || digest.checksum !== sha) throw new Error("music_storage_unverified");
      await writePlacement(key, primary.id, { role: "primary", status: "present", checksum: sha });
      await backupToReserve(key).catch(() => undefined);
      stored = { bucket: "r2", path: key };
    } else {
      const product = op.product === "live_cards" ? "live_card" : "create_card";
      const key = exactCustomerKey(op.owner_user_id, product, orderId, "source", `music-${op.id}-${suffix}.mp3`);
      stored = await storeCustomerFileInR2({ userId: op.owner_user_id, product, projectId: orderId, stage: "source", fileName: "music.mp3", exactKey: key, bytes, contentType: "audio/mpeg" });
    }
  } else {
    const primary = storageFor("primary");
    if (!primary) throw new Error("r2_unavailable");
    const key = `system/music/${op.id}-${suffix}.mp3`;
    if (!await primary.put(key, bytes as unknown as BodyInit, "audio/mpeg") || !await recordPrimary(key)) throw new Error("music_storage_failed");
    const digest = await primary.digest(key);
    if (digest.sizeBytes !== bytes.byteLength || digest.checksum !== sha) throw new Error("music_storage_unverified");
    await writePlacement(key, primary.id, { role: "primary", status: "present", checksum: sha });
    await backupToReserve(key).catch(() => undefined); // existing durable reserve retry owns failures
    stored = { bucket: "r2", path: key };
  }
  return { storage_bucket: stored.bucket, storage_path: stored.path, size_bytes: bytes.byteLength, sha256: sha, duration_seconds: duration };
}
async function completeAdminDraft(db: Db, op: Operation) {
  if (op.origin !== "admin" || !op.storage_path || !op.storage_bucket) return;
  const brief = op.request as unknown as MusicBrief;
  const existingDraft = await db.from("admin_music_drafts").select("id").eq("music_operation_id", op.id).maybeSingle();
  if (existingDraft.error) throw new Error("admin_music_draft_save_failed");
  if (existingDraft.data) return;
  const { error } = await db.from("admin_music_drafts").insert({ music_operation_id: op.id, created_by: op.owner_user_id, title: brief.title || brief.prompt.slice(0, 60), prompt: brief.prompt, category: brief.category, bucket: op.storage_bucket, path: op.storage_path, duration_seconds: op.duration_seconds ?? 0, kind: brief.kind, language: brief.language, lyrics: brief.lyrics });
  if (error) {
    const existing = await db.from("admin_music_drafts").select("id").eq("music_operation_id", op.id).maybeSingle();
    if (!existing.data) throw new Error("admin_music_draft_save_failed");
  }
}

/** One bounded durable step; no submission is retried after an uncertain result. */
export async function processMusicOperation(id: string) {
  const db = await musicDb();
  const runtime = await musicRuntime();
  const token = crypto.randomUUID();
  const claim = await db.rpc("claim_music_operation", { _id: id, _token: token });
  if (claim.error || claim.data !== true) return;
  try {
    const { data: op, error } = await db.from("music_generation_operations").select("*").eq("id", id).single();
    if (error || !op) throw new Error("music_operation_unavailable");
    const { data: attempts, error: attemptsError } = await db.from("music_provider_attempts").select("*").eq("operation_id", id).order("attempt");
    if (attemptsError) throw new Error("music_attempts_unavailable");
    const last = attempts.at(-1);
    if (op.dispatch_count > 240 && last && !["succeeded", "failed"].includes(last.status)) {
      await checkpoint(db, id, token, { status: "needs_review", error_code: "music_reconciliation_exhausted" }); return;
    }
    const brief = op.request as unknown as MusicBrief;
    const request = providerRequest(brief);
    const configured = (Array.isArray(op.provider_order) ? op.provider_order : []).filter((k): k is string => typeof k === "string" && k.length > 0);
    let active: Attempt;
    let result: MusicProviderResult;
    if (!last || last.status === "failed") {
      const next = configured[attempts.length];
      if (!next) {
        await checkpoint(db, id, token, { status: "failed", error_code: "music_generation_failed", completed_at: new Date().toISOString() });
        const refund = await db.rpc("refund_music_operation", { _id: id });
        if (refund.error) throw new Error("music_refund_pending");
        return;
      }
      if (!(await musicProviderOrder(request)).includes(next)) {
        await checkpoint(db, id, token, { status: "needs_review", error_code: "music_generator_configuration_changed" });
        return;
      }
      const model = await resolveMusicModel(next);
      if (!model) throw new Error("music_model_unknown");
      if (!runtime.generation_enabled || !runtime.dispatch_enabled) {
        await checkpoint(db, id, token, { status: "queued", error_code: "music_generation_paused", next_attempt_at: new Date(Date.now() + WAIT).toISOString() });
        return;
      }
      const capacity = await db.rpc("reserve_music_provider", { _id: id, _token: token, _provider: model.provider });
      if (capacity.error) throw new Error("music_capacity_unavailable");
      if (capacity.data !== true) {
        await checkpoint(db, id, token, { status: "queued", error_code: "music_provider_capacity_wait", next_attempt_at: new Date(Date.now() + WAIT).toISOString() });
        return;
      }
      const taskUuid = crypto.randomUUID();
      const row = { operation_id: id, attempt: attempts.length + 1, generator_key: next, provider: model.provider, model: model.model, task_uuid: taskUuid, provider_task_id: model.provider === "Runware" ? taskUuid : null, status: "submitting",
        // The exact validated configuration this attempt is sent with; kept with the attempt for good.
        adapter: (model.profile ? { contract: model.profile.kind, model: model.model, profile: model.profile } : null) as unknown as Attempt["adapter"] };
      await checkpoint(db, id, token, { status: "submitting" }, row);
      active = { ...row, id: "", audio_url: null, cost_usd: null, error_code: null, created_at: new Date().toISOString(), completed_at: null };
      try { result = await submitMusic(model, request, taskUuid); }
      catch (e) {
        const failure = e instanceof MusicProviderError ? e : new MusicProviderError("music_provider_outcome_uncertain", false, null);
        if (failure.message === "music_provider_http_429") await pauseMusicProvider(model.provider, failure.message);
        if (/music_provider_http_(402|403)$/.test(failure.message)) {
          await pauseMusicProvider(model.provider, failure.message);
          await checkpoint(db, id, token, { status: failure.confirmedRejection ? attempts.length + 1 >= configured.length ? "failed" : "queued" : "needs_review", error_code: failure.message, next_attempt_at: new Date(Date.now() + WAIT).toISOString() }, { ...row, status: failure.confirmedRejection ? "failed" : "uncertain", error_code: failure.message });
          if (failure.confirmedRejection && attempts.length + 1 >= configured.length) {
            const refund = await db.rpc("refund_music_operation", { _id: id });
            if (refund.error) throw new Error("music_refund_pending");
          }
          return;
        }
        await checkpoint(db, id, token, { status: failure.confirmedRejection ? attempts.length + 1 >= configured.length ? "failed" : "queued" : failure.taskId || row.provider_task_id ? "processing" : "needs_review", error_code: failure.message, next_attempt_at: new Date(Date.now() + WAIT).toISOString() }, { ...row, status: failure.confirmedRejection ? "failed" : "uncertain", provider_task_id: failure.taskId ?? row.provider_task_id, error_code: failure.message });
        if (failure.confirmedRejection && attempts.length + 1 >= configured.length) {
          const refund = await db.rpc("refund_music_operation", { _id: id });
          if (refund.error) throw new Error("music_refund_pending");
        }
        return;
      }
    } else {
      active = last;
      if (last.status === "succeeded" && last.audio_url) {
        result = { status: "succeeded", taskId: last.provider_task_id ?? last.task_uuid, audioUrl: last.audio_url, costUsd: last.cost_usd, lyrics: null };
      } else if (last.provider_task_id) {
        result = await pollMusic(last.provider, last.provider_task_id);
      } else {
        await checkpoint(db, id, token, { status: "needs_review", error_code: "music_provider_identity_unknown" });
        return;
      }
    }
    const attemptPatch = { ...active, provider_task_id: result.taskId, status: result.status, ...(result.status === "succeeded" ? { audio_url: result.audioUrl, cost_usd: result.costUsd } : {}), ...(result.status === "failed" ? { error_code: "music_provider_confirmed_failure" } : {}), completed_at: result.status !== "processing" ? new Date().toISOString() : null };
    // Persist a successful temporary URL before doing any storage transfer.
    await checkpoint(db, id, token, { status: result.status === "succeeded" ? "saving" : result.status === "failed" ? "queued" : "processing", next_attempt_at: new Date(Date.now() + WAIT).toISOString() }, attemptPatch);
    if (result.status !== "succeeded") {
      if (result.status === "failed" && active.attempt >= configured.length) {
        await checkpoint(db, id, token, { status: "failed", error_code: "music_generation_failed", completed_at: new Date().toISOString() });
        const refund = await db.rpc("refund_music_operation", { _id: id });
        if (refund.error) throw new Error("music_refund_pending");
      }
      return;
    }
    // Successful provider output is checkpointed first; only a separate saving
    // claim may allocate the bounded audio buffer. Submissions never wait for it.
    if (op.status !== "saving") return;
    const stored = op.storage_path && op.storage_bucket && op.sha256 && op.size_bytes && op.duration_seconds
      ? { storage_path: op.storage_path, storage_bucket: op.storage_bucket, sha256: op.sha256, size_bytes: op.size_bytes, duration_seconds: op.duration_seconds }
      : await persistAudio(op, result);
    // Persist the permanent identity before waiting for reserve repair. A
    // temporary provider URL is never needed again after this checkpoint.
    await checkpoint(db, id, token, { ...stored, status: "saving", next_attempt_at: new Date(Date.now() + WAIT).toISOString() });
    // Origin record for AI content marking: this music was made by a generator. A Memory Book
    // also finds it by the file reference the book stores. Never interrupts the operation.
    {
      const marking = await import("@/lib/content-marking/products.server");
      const fact = { media: "audio" as const, kind: "ai_generate" as const, userId: op.owner_user_id, projectId: op.product_order_id ?? op.order_id ?? null, provider: op.submission_provider ?? null };
      await marking.noteContentOperation({ ...marking.contentKeys.music(op.id), ...fact, operationKey: `music:operation:${op.id}` });
      if (op.product === "memory_book") await marking.noteContentOperation({ ...marking.contentKeys.bookFile(stored.storage_path), ...fact, operationKey: `memory_book:music:${op.id}` });
    }
    const copies = await db.from("storage_placements").select("provider,status,checksum,size_bytes").eq("object_key", stored.storage_path);
    if (copies.error || !["r2", "b2"].every(provider => copies.data?.some(c => c.provider === provider && c.status === "present" && c.checksum === stored.sha256 && Number(c.size_bytes) === Number(stored.size_bytes)))) {
      await checkpoint(db, id, token, { status: "saving", error_code: "music_backup_pending", next_attempt_at: new Date(Date.now() + WAIT).toISOString() });
      return;
    }
    if (op.origin === "admin") await completeAdminDraft(db, { ...op, ...stored });
    if (op.origin === "customer" && op.product === "memory_book" && op.product_order_id) {
      const variant = await db.from("memory_book_music_variants").upsert({ id: op.id, music_operation_id: op.id, book_id: op.product_order_id, user_id: op.owner_user_id, prompt: brief.prompt, bucket: stored.storage_bucket, path: stored.storage_path, duration_seconds: stored.duration_seconds }, { onConflict: "id" });
      if (variant.error) throw new Error("music_book_variant_save_failed");
    }
    const allCosts = [...attempts.filter(a => a.attempt !== active.attempt).map(a => a.cost_usd), result.costUsd];
    const totalCost = allCosts.every(c => c !== null) ? allCosts.reduce<number>((sum, c) => sum + (c ?? 0), 0) : null;
    const exceedsLimit = stored.duration_seconds > brief.seconds + 1;
    await checkpoint(db, id, token, { ...stored, status: exceedsLimit ? "needs_review" : "succeeded", error_code: exceedsLimit ? "music_output_duration_exceeds_request" : null, cost_usd: totalCost, completed_at: new Date().toISOString() });
  } catch (e) {
    // Storage/status-read failure is not provider failure; retain successful
    // attempt/output for retry, never generate or refund again here.
    const message = e instanceof MusicProviderError ? e.message : e instanceof Error && /^[a-z_]+$/.test(e.message) ? e.message : "music_processing_interrupted";
    if (/music_provider_http_(429|402|403)$/.test(message)) {
      const attempt = await db.from("music_provider_attempts").select("provider").eq("operation_id", id).order("attempt", { ascending: false }).limit(1).maybeSingle();
      if (attempt.data) await pauseMusicProvider(attempt.data.provider, message);
    }
    await db.from("music_generation_operations").update({ error_code: message, next_attempt_at: new Date(Date.now() + WAIT).toISOString() }).eq("id", id).eq("lease_token", token);
  } finally {
    await db.from("music_generation_operations").update({ lease_token: null, lease_until: null }).eq("id", id).eq("lease_token", token);
  }
}

export async function processMusicQueue() {
  const db = await musicDb();
  const limits = await musicLimits();
  const runtime = await musicRuntime();
  const now = new Date().toISOString();
  const refunds = await db.from("music_generation_operations").select("id,refund_attempts").eq("status", "failed").not("charge_txn_id", "is", null).is("refund_txn_id", null).lt("refund_attempts", 10).lte("refund_next_attempt_at", now).limit(limits.music_batch);
  if (refunds.error) throw new Error("music_queue_unavailable");
  const refundResults = await Promise.allSettled(refunds.data.map(async r => {
    const res = await db.rpc("refund_music_operation", { _id: r.id });
    if (res.error) {
      const count = r.refund_attempts + 1;
      await db.from("music_generation_operations").update({ refund_attempts: count, refund_error: count >= 10 ? "music_refund_needs_review" : "music_refund_pending", refund_next_attempt_at: new Date(Date.now() + Math.min(3600_000, WAIT * 2 ** count)).toISOString() }).eq("id", r.id).is("refund_txn_id", null);
      throw new Error("music_refund_pending");
    }
  }));
  // Read each product independently so a busy product cannot fill the candidate cap.
  const statuses = runtime.generation_enabled && runtime.dispatch_enabled ? ["queued", "submitting", "processing"] : ["submitting", "processing"];
  const candidates = await Promise.all(["create_card", "live_cards", "memory_book"].map(product => db.from("music_generation_operations").select("id,product").eq("product", product).in("status", statuses).lte("next_attempt_at", now).or(`lease_until.is.null,lease_until.lt.${now}`).order("next_attempt_at").limit(limits.music_batch)));
  if (candidates.some(result => result.error)) throw new Error("music_queue_unavailable");
  const cursor = await db.from("music_provider_capacity").select("last_product").order("updated_at", { ascending: false }).limit(1).maybeSingle();
  const batch = fairMusicBatch(candidates.flatMap(result => result.data ?? []), limits.music_batch, cursor.data?.last_product ?? null);
  const saving = await db.from("music_generation_operations").select("id").eq("status", "saving").lte("next_attempt_at", now).or(`lease_until.is.null,lease_until.lt.${now}`).order("next_attempt_at").limit(1);
  if (saving.error) throw new Error("music_queue_unavailable");
  const results = await Promise.allSettled([...batch, ...saving.data].map(op => processMusicOperation(op.id)));
  return { processed: batch.length, rejected: results.filter(result => result.status === "rejected").length, refundsPending: refundResults.filter(result => result.status === "rejected").length, enabled: runtime.generation_enabled };
}
