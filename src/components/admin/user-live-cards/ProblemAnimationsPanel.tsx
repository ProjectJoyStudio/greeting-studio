import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { AlertTriangle, Loader2, RefreshCw } from "lucide-react";
import {
  listProblemAnimations,
  refreshProblemAnimation,
  resolveProblemAnimation,
  type ProblemAnimation,
} from "@/lib/admin/live-card-recovery.functions";

const fmt = (v: string | null) => (v ? new Date(v).toLocaleString() : "—");

/** Paid Live Card animations whose engine submission could not be confirmed. */
export function ProblemAnimationsPanel() {
  const list = useServerFn(listProblemAnimations);
  const refresh = useServerFn(refreshProblemAnimation);
  const resolve = useServerFn(resolveProblemAnimation);
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: ["admin", "live-card-problems"], queryFn: () => list() });
  const [action, setAction] = useState<{ row: ProblemAnimation; kind: "mark_review" | "note" | "refund_confirmed_not_accepted" } | null>(null);
  const [note, setNote] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const done = (m: string) => { setMessage(m); void qc.invalidateQueries({ queryKey: ["admin", "live-card-problems"] }); };
  const refreshM = useMutation({
    mutationFn: (id: string) => refresh({ data: { id } }),
    onSuccess: (r) => done(`Status check: ${r.outcome}`),
    onError: (e) => setMessage(e instanceof Error ? e.message : "Error"),
  });
  const resolveM = useMutation({
    mutationFn: (v: { id: string; action: "mark_review" | "note" | "refund_confirmed_not_accepted"; note: string }) => resolve({ data: v }),
    onSuccess: () => { setAction(null); setNote(""); done("Saved"); },
    onError: (e) => setMessage(e instanceof Error ? e.message : "Error"),
  });

  return (
    <section className="mb-6 rounded-2xl border border-amber-500/40 bg-card p-4">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
        <AlertTriangle className="h-4 w-4 text-amber-500" /> Problem animation jobs (uncertain / stuck submission)
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        No resend exists here. Status check is read-only. Refund only when you have evidence the engine did not accept the job.
      </p>
      {message && <p className="mt-2 text-xs text-foreground">{message}</p>}
      {isLoading && <Loader2 className="mt-3 h-4 w-4 animate-spin" />}
      {error && <p className="mt-2 text-xs text-destructive">{error instanceof Error ? error.message : "Error"}</p>}
      {data && data.length === 0 && <p className="mt-3 text-xs text-muted-foreground">No problem jobs.</p>}
      <div className="mt-3 space-y-3">
        {data?.map((r) => (
          <div key={r.id} className="rounded-xl border border-border/60 p-3 text-xs text-muted-foreground">
            <div className="grid gap-1 sm:grid-cols-2">
              <span className="break-all">Job: {r.id}</span>
              <span className="break-all">User: {r.user_id}</span>
              <span className="break-all">Order: {r.order_id ?? "—"}</span>
              <span>Status: {r.status} / {r.submission_state ?? "—"}{r.review_required ? " · REVIEW" : ""}</span>
              <span>Provider: {r.generator_key ?? "—"} · {r.generator_model ?? "—"}</span>
              <span className="break-all">Debit: {r.credits_charged ?? r.price_credits ?? "—"} cr · txn {r.charge_txn_id ?? "—"}{r.refunded ? " · refunded" : ""}</span>
              <span>Submitted: {fmt(r.submitted_at)}</span>
              <span className="break-all">Provider task: {r.provider_task_id ?? "—"}</span>
              <span>Last check: {fmt(r.last_reconcile_at)} ({r.recovery_checks})</span>
              <span className="break-all">Last response: {r.last_provider_response ?? "—"}</span>
              <span className="break-all sm:col-span-2">Reason: {r.review_reason ?? "—"} · {r.error_message ?? ""}</span>
              {r.admin_resolution != null && (
                <span className="break-all sm:col-span-2">Resolution: {r.admin_resolution}</span>
              )}
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" disabled={refreshM.isPending} onClick={() => refreshM.mutate(r.id)} className="inline-flex items-center gap-1 rounded-full border border-border/60 px-3 py-1 hover:border-primary/50">
                <RefreshCw className="h-3 w-3" /> Check provider status
              </button>
              <button type="button" onClick={() => setAction({ row: r, kind: "mark_review" })} className="rounded-full border border-border/60 px-3 py-1">Mark for review</button>
              <button type="button" onClick={() => setAction({ row: r, kind: "note" })} className="rounded-full border border-border/60 px-3 py-1">Record resolution</button>
              {r.status === "preparing" && !r.refunded && (
                <button type="button" onClick={() => setAction({ row: r, kind: "refund_confirmed_not_accepted" })} className="rounded-full border border-destructive/60 px-3 py-1 text-destructive">Refund (confirmed not accepted)</button>
              )}
            </div>
          </div>
        ))}
      </div>
      {action && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-background/80 p-5">
          <div className="w-full max-w-md rounded-2xl border border-border/60 bg-card p-5">
            <h3 className="text-sm font-semibold">{action.kind === "refund_confirmed_not_accepted" ? "Refund recorded debit" : action.kind === "mark_review" ? "Mark for review" : "Record resolution"}</h3>
            <label htmlFor="lcp-note" className="mt-3 block text-xs">{action.kind === "refund_confirmed_not_accepted" ? "Evidence that the provider did not accept this job" : "Note"}</label>
            <textarea id="lcp-note" value={note} onChange={(e) => setNote(e.target.value)} className="mt-1 h-24 w-full rounded-lg border border-border/60 bg-background p-2 text-xs" />
            <div className="mt-3 flex justify-end gap-2">
              <button type="button" onClick={() => setAction(null)} className="rounded-full border border-border/60 px-3 py-1 text-xs">Cancel</button>
              <button type="button" disabled={note.trim().length < 3 || resolveM.isPending} onClick={() => resolveM.mutate({ id: action.row.id, action: action.kind, note })} className="rounded-full bg-primary px-3 py-1 text-xs text-primary-foreground disabled:opacity-50">Confirm</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
