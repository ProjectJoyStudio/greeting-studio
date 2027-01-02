import { musicDb, musicRuntime } from "./operations.server";
import { adoptUploadedCustomerFile, isOwnedCustomerKey, signedCustomerUpload, signedCustomerUrl, readCustomerFile } from "@/lib/storage/customer-files.server";
import { musicLimits } from "./queue.server";
import { storageFor } from "@/lib/storage/registry.server";

type Snapshot = { imageBucket: string; imagePath: string; audioBucket: string; audioPath: string; generationId: string | null; libraryTrackId: string | null; audioDuration: number | null };
type Receipt = { contract: string; size_bytes: number; sha256: string; duration_seconds: number; audio_duration_seconds: number; video_codec: string; audio_codec: string; width: number; height: number };

function config() {
  const endpoint = process.env["CREATE_CARD_MP4_ENDPOINT_ID"];
  const token = process.env["RUNPOD_API_KEY"];
  if (!endpoint || !/^[a-zA-Z0-9_-]{1,100}$/.test(endpoint) || !token) throw new Error("card_mp4_service_not_configured");
  return { endpoint, token };
}
/** Prepares one immutable render snapshot; caller must already authenticate the owner. */
export async function prepareCardMp4(userId: string, orderId: string, cardId: string) {
  config(); // Fail before creating a job when the separately approved service is absent.
  const { data, error } = await (await musicDb()).rpc("prepare_create_card_mp4", { _user_id: userId, _order_id: orderId, _card_id: cardId });
  if (error || !data) throw new Error(error?.message ?? "card_mp4_prepare_failed");
  return data;
}
function validateReceipt(raw: unknown): Receipt {
  const receipt = raw as Partial<Receipt> | null;
  if (!receipt || receipt.contract !== "create-card-static-mp4-v1" || receipt.video_codec !== "h264" || receipt.audio_codec !== "aac" || typeof receipt.size_bytes !== "number" || !Number.isSafeInteger(receipt.size_bytes) || receipt.size_bytes <= 0 || typeof receipt.sha256 !== "string" || !/^sha256:[a-f0-9]{64}$/.test(receipt.sha256) || typeof receipt.duration_seconds !== "number" || !Number.isFinite(receipt.duration_seconds) || receipt.duration_seconds <= 0 || typeof receipt.audio_duration_seconds !== "number" || !Number.isFinite(receipt.audio_duration_seconds) || Math.abs(receipt.audio_duration_seconds - receipt.duration_seconds) > 0.15 || typeof receipt.width !== "number" || typeof receipt.height !== "number" || receipt.width <= 0 || receipt.height <= 0) throw new Error("card_mp4_receipt_invalid");
  return receipt as Receipt;
}
async function runpod(path: string, token: string, body?: unknown) {
  const response = await fetch(`https://api.runpod.ai/v2/${path}`, { method: body ? "POST" : "GET", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(25_000) });
  if (!response.ok) throw new Error("card_mp4_provider_outcome_uncertain");
  return await response.json() as { id?: string; status?: string; output?: unknown; executionTime?: number; delayTime?: number };
}
async function processCardMp4(id: string) {
  const { endpoint, token: providerToken } = config();
  const db = await musicDb();
  const token = crypto.randomUUID();
  const claim = await db.rpc("claim_create_card_mp4", { _id: id, _token: token });
  if (claim.error || claim.data !== true) return;
  async function update(patch: Record<string, unknown>) {
    const result = await db.from("create_card_mp4_jobs").update({ ...patch, next_attempt_at: new Date(Date.now() + 60_000).toISOString(), updated_at: new Date().toISOString() }).eq("id", id).eq("lease_token", token).gt("lease_until", new Date().toISOString()).select("id");
    if (result.error || !result.data?.length) throw new Error("card_mp4_lease_lost");
  }
  try {
    const { data: job, error } = await db.from("create_card_mp4_jobs").select("*").eq("id", id).single();
    if (error || !job) throw new Error("card_mp4_job_unavailable");
    const snapshot = job.input_snapshot as unknown as Snapshot;
    if (["processing", "submitting"].includes(job.status) && Date.now() - Date.parse(job.recheck_at ?? job.created_at) > 24 * 3600_000) {
      await update({ status: "needs_review", error_code: "card_mp4_reconciliation_exhausted" }); return;
    }
    if (!isOwnedCustomerKey(job.output_key, job.owner_user_id, "create_card", job.order_id)) throw new Error("card_mp4_owner_mismatch");
    if (job.status === "submitting" && !job.provider_job_id) {
      // RunPod has no documented caller-issued idempotency key here.
      await update({ status: "needs_review", error_code: "card_mp4_submission_identity_unknown" });
      return;
    }
    let result: Awaited<ReturnType<typeof runpod>>;
    if (job.status === "verifying" && job.output_receipt) {
      result = { status: "COMPLETED", output: job.output_receipt };
    } else if (job.status === "queued") {
      const runtime = await musicRuntime();
      if (!runtime.mp4_enabled || !runtime.dispatch_enabled) return;
      const [imageUrl, audioUrl, outputUrl] = await Promise.all([
        signedCustomerUrl(snapshot.imageBucket, snapshot.imagePath, 7200),
        signedCustomerUrl(snapshot.audioBucket, snapshot.audioPath, 7200),
        signedCustomerUpload(job.output_key, "video/mp4", 7200),
      ]);
      if (!imageUrl || !audioUrl) throw new Error("card_mp4_inputs_unavailable");
      await update({ status: "submitting" });
      try { result = await runpod(`${endpoint}/run`, providerToken, { input: { contract: "create-card-static-mp4-v1", image_url: imageUrl, audio_url: audioUrl, output_put_url: outputUrl } }); }
      catch { await update({ status: "needs_review", error_code: "card_mp4_submission_uncertain" }); return; }
      if (!result.id || !/^[a-zA-Z0-9_-]{1,150}$/.test(result.id)) { await update({ status: "needs_review", error_code: "card_mp4_submission_uncertain" }); return; }
      await update({ provider_job_id: result.id, status: "processing", submitted_at: new Date().toISOString() });
    } else if (job.provider_job_id) {
      result = await runpod(`${endpoint}/status/${encodeURIComponent(job.provider_job_id)}`, providerToken);
    } else { throw new Error("card_mp4_provider_identity_missing"); }
    // RunPod reports run/queue time but not a per-job price; cost_usd stays unknown (null).
    const timing = { ...(Number.isSafeInteger(result.executionTime) ? { provider_execution_ms: result.executionTime } : {}), ...(Number.isSafeInteger(result.delayTime) ? { provider_delay_ms: result.delayTime } : {}) };
    // Provider finance: once the job has ended, its recorded rendering time is priced with the price
    // per second of the RunPod account as it is at this moment and kept as an estimate; without that
    // price, or without a reported time, the cost stays unknown. Recorded once per job; a later
    // price change never alters it. The finished film's length is never used. Never interrupts the job.
    if (Number.isSafeInteger(result.executionTime) && ["FAILED", "CANCELLED", "TIMED_OUT", "COMPLETED"].includes(result.status ?? "")) {
      const { noteOperationExpense } = await import("@/lib/provider-finance/operations.server");
      await noteOperationExpense({
        source: "create_card_mp4", key: job.retry_count ? `${job.id}:${job.retry_count}` : job.id, product: "create_card", provider: "RunPod", service: "Create Card MP4",
        operationId: job.provider_job_id ?? result.id ?? null, quantity: (result.executionTime ?? 0) / 1000, unit: "second", priceFrom: "account_second",
      });
    }
    if (result.status === "FAILED" || result.status === "CANCELLED" || result.status === "TIMED_OUT") {
      await update({ ...timing, status: "failed", error_code: "card_mp4_processing_failed", completed_at: new Date().toISOString() }); return;
    }
    if (result.status !== "COMPLETED") return;
    if (result.output && typeof result.output === "object" && "error" in result.output) {
      await update({ status: "failed", error_code: "card_mp4_processing_failed" });
      return;
    }
    const receipt = validateReceipt(result.output);
    if (snapshot.audioDuration && Math.abs(receipt.audio_duration_seconds - snapshot.audioDuration) > 0.25) throw new Error("card_mp4_audio_duration_mismatch");
    await update({ ...timing, status: "verifying", output_receipt: receipt });
    const primary = storageFor("primary");
    if (!primary) throw new Error("r2_unavailable");
    const image = snapshot.imageBucket === "r2" ? await primary.readRange(snapshot.imagePath, 0, 23) : await readCustomerFile(snapshot.imageBucket, snapshot.imagePath);
    if (!image || image.byteLength < 24) throw new Error("card_mp4_inputs_unavailable");
    const header = new DataView(image.buffer, image.byteOffset, image.byteLength);
    const width = header.getUint32(16), height = header.getUint32(20);
    if (receipt.width !== width + width % 2 || receipt.height !== height + height % 2) throw new Error("card_mp4_aspect_ratio_mismatch");
    // Independent, bounded digest of the actual R2 file before adopting it.
    const digest = await primary.digest(job.output_key);
    if (digest.sizeBytes !== receipt.size_bytes || digest.checksum !== receipt.sha256) throw new Error("card_mp4_storage_checksum_mismatch");
    await adoptUploadedCustomerFile(job.output_key);
    // Origin record: this film combines the card's picture with its music. Never interrupts the job.
    {
      const marking = await import("@/lib/content-marking/products.server");
      await marking.noteContentOperation({
        ...marking.contentKeys.cardFilm(job.output_key), media: "video", kind: "compose", operationKey: `create_card:mp4:${job.id}`,
        userId: job.owner_user_id, projectId: job.card_id, orderId: job.order_id,
        sources: [marking.contentKeys.card(job.card_id), ...(snapshot.generationId ? [marking.contentKeys.music(snapshot.generationId)] : [marking.contentKeys.libraryTrack(snapshot.libraryTrackId ?? "unknown")])],
        final: { bucket: "r2", path: job.output_key },
      });
    }
    const { data: copies, error: copyError } = await db.from("storage_placements").select("provider,status,checksum,size_bytes").eq("object_key", job.output_key);
    if (copyError) throw new Error("card_mp4_copy_status_unknown");
    const copiesVerified = ["r2", "b2"].every(provider => copies.some(c => c.provider === provider && c.status === "present" && c.checksum === receipt.sha256 && Number(c.size_bytes) === receipt.size_bytes));
    await update({ status: copiesVerified ? "ready" : "verifying", size_bytes: receipt.size_bytes, sha256: receipt.sha256, duration_seconds: receipt.duration_seconds, error_code: copiesVerified ? null : "card_mp4_backup_pending", ...(copiesVerified ? { completed_at: new Date().toISOString() } : {}) });
  } catch (e) {
    const message = e instanceof Error && /^[a-z_]+$/.test(e.message) ? e.message : "card_mp4_processing_interrupted";
    const invalid = /receipt_invalid|duration_mismatch|aspect_ratio_mismatch|checksum_mismatch/.test(message);
    await db.from("create_card_mp4_jobs").update({ error_code: message, ...(invalid ? { status: "needs_review" } : {}), next_attempt_at: new Date(Date.now() + 60_000).toISOString() }).eq("id", id).eq("lease_token", token);
  } finally { await db.from("create_card_mp4_jobs").update({ lease_token: null, lease_until: null }).eq("id", id).eq("lease_token", token); }
}
export async function processCardMp4Queue() {
  const runtime = await musicRuntime();
  const limits = await musicLimits();
  // Existing accepted jobs still reconcile when paid submissions are disabled.
  const statuses = runtime.mp4_enabled && runtime.dispatch_enabled ? ["queued", "submitting", "processing", "verifying"] : ["submitting", "processing", "verifying"];
  const { data, error } = await (await musicDb()).from("create_card_mp4_jobs").select("id").in("status", statuses).lte("next_attempt_at", new Date().toISOString()).order("next_attempt_at").limit(limits.mp4_concurrency * 2);
  if (error) throw new Error("card_mp4_queue_unavailable");
  if (!data.length) return { processed: 0, enabled: runtime.mp4_enabled };
  config();
  const results = await Promise.allSettled(data.map(row => processCardMp4(row.id)));
  return { processed: data.length, rejected: results.filter(result => result.status === "rejected").length, enabled: runtime.mp4_enabled };
}
