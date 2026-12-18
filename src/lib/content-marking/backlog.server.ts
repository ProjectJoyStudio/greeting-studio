// Accumulated marking jobs (order 30.2). Jobs written before background scheduling is switched
// on are the backlog. The database never hands them out by themselves: content_marking_job_claim
// takes a backlog job only inside a batch that a full administrator approved, within that batch's
// concurrency, and the batch pauses itself when the cost it was approved with is reached. Until
// then the files stay exactly as they are and the release check keeps answering for each of them.
// Nothing here cancels a job, charges a customer or starts processing: it identifies, selects
// and records the approval. Service rights only; the administrative page is a later order.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;
async function service(): Promise<Loose> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

export interface BacklogSummary {
  total: number;
  products: Array<{ product: string; jobs: number; oldest: string | null; newest: string | null }>;
}

// How much backlog there is, per product.
export async function readBacklogSummary(): Promise<BacklogSummary> {
  const db = await service();
  const { data, error } = await db.rpc("content_marking_backlog_summary");
  if (error) throw new Error("content_marking_backlog_unavailable");
  const rows = Array.isArray(data?.products) ? (data.products as Array<Record<string, unknown>>) : [];
  return {
    total: Number(data?.total ?? 0),
    products: rows.map((r) => ({
      product: String(r["product"]), jobs: Number(r["jobs"] ?? 0),
      oldest: typeof r["oldest"] === "string" ? r["oldest"] : null, newest: typeof r["newest"] === "string" ? r["newest"] : null,
    })),
  };
}

export interface BacklogLimits {
  // The most jobs one approved batch may hold.
  batchMax: number;
  // The most backlog jobs of one batch that may run at the same time.
  concurrency: number;
  // The highest cost limit a batch may be approved with; 0 = paid processing is not permitted.
  costLimit: number;
  costCurrency: string;
}
export async function readBacklogLimits(): Promise<BacklogLimits> {
  const db = await service();
  const { data, error } = await db.from("content_marking_settings")
    .select("backlog_batch_max, backlog_concurrency, backlog_cost_limit, backlog_cost_currency").maybeSingle();
  if (error || !data) throw new Error("content_marking_backlog_unavailable");
  return {
    batchMax: Number(data.backlog_batch_max), concurrency: Number(data.backlog_concurrency),
    costLimit: Number(data.backlog_cost_limit), costCurrency: String(data.backlog_cost_currency),
  };
}

export interface BacklogSelection {
  // One product only, or every product.
  product?: string | null;
  // Only jobs queued before this moment.
  enqueuedBefore?: string | null;
  // How many jobs the batch takes, oldest first.
  limit: number;
  concurrency: number;
  // The batch pauses itself when its reported cost reaches this amount.
  costLimit: number;
  note?: string | null;
}
export type BacklogApproval =
  | { ok: true; batchId: string; jobs: number }
  | { ok: false; error: "forbidden" | "batch_too_large" | "concurrency_too_high" | "cost_limit_too_high" | "nothing_selected" | "unavailable" };

// The explicit approval of one bounded batch. The database checks that `adminId` is a full
// administrator and that the batch is within the limits; the caller passes the signed-in
// administrator's own ID, never one taken from a request body.
export async function approveBacklogBatch(adminId: string, selection: BacklogSelection): Promise<BacklogApproval> {
  const db = await service();
  const { data, error } = await db.rpc("content_marking_backlog_approve", {
    p_admin: adminId, p_product: selection.product ?? null, p_enqueued_before: selection.enqueuedBefore ?? null,
    p_limit: Math.floor(selection.limit), p_concurrency: Math.floor(selection.concurrency), p_cost_limit: selection.costLimit,
    p_note: selection.note ?? null,
  });
  if (error || !data) return { ok: false, error: "unavailable" };
  if (data.ok === true) return { ok: true, batchId: String(data.batch_id), jobs: Number(data.jobs ?? 0) };
  const code = String(data.error);
  return { ok: false, error: code === "forbidden" || code === "batch_too_large" || code === "concurrency_too_high" || code === "cost_limit_too_high" || code === "nothing_selected" ? code : "unavailable" };
}

// Stops an approved batch, or continues a stopped one. Its jobs stay queued either way. A batch
// that paused at its cost limit is not continued: more processing needs a new approval.
export async function setBacklogBatchPaused(adminId: string, batchId: string, paused: boolean, reason?: string | null): Promise<boolean> {
  const db = await service();
  const { data, error } = await db.rpc("content_marking_backlog_set_paused", { p_admin: adminId, p_batch_id: batchId, p_paused: paused, p_reason: reason ?? null });
  return !error && data?.ok === true;
}
