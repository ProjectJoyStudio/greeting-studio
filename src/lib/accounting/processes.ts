// Project Joy Accounting: the automatic processes the Super Admin manages (Order 35.7.1). Pure part,
// shared by the page and the server. One scheduler call decides which processes are due; a process that is
// switched on proves nothing by itself: only a recorded attempt, success or error says what really ran.
import { z } from "zod";

export const PROCESS_KEYS = ["control", "provider_stats", "credit_stats", "payment_capture"] as const;
export type ProcessKey = (typeof PROCESS_KEYS)[number];
export const isProcessKey = (value: unknown): value is ProcessKey =>
  typeof value === "string" && (PROCESS_KEYS as readonly string[]).includes(value);

/** The shortest interval a process can have, and so how often the one scheduler must call the site. */
export const PROCESS_TICK_MINUTES = 15;
export const PROCESS_MAX_MINUTES = 10080;

export type ProcessResult = "ok" | "failed" | "skipped";
export interface AccountingProcess {
  key: ProcessKey; enabled: boolean; intervalMinutes: number | null; locked: boolean; running: boolean;
  lastAttemptAt: string | null; lastFinishedAt: string | null; lastSuccessAt: string | null;
  lastResult: ProcessResult | null; lastNote: string | null; lastError: string | null; lastErrorAt: string | null;
  version: number;
}
export interface ProcessesData {
  now: string; schedulerLastCallAt: string | null; monitoringOn: boolean; monitoringStart: boolean; rows: AccountingProcess[];
}

export const processSchema = z.object({
  key: z.enum(PROCESS_KEYS),
  enabled: z.boolean(),
  intervalMinutes: z.number().int().min(PROCESS_TICK_MINUTES).max(PROCESS_MAX_MINUTES).nullable(),
  version: z.number().int().min(1),
}).refine((v) => !v.enabled || v.intervalMinutes !== null);
export type ProcessInput = z.infer<typeof processSchema>;

const ms = (iso: string | null): number | null => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
};
const TICK_MS = PROCESS_TICK_MINUTES * 60_000;

export type SchedulerState = "never" | "silent" | "calling";
/** Whether the scheduler is really calling the site: judged only from its last recorded call. */
export function schedulerState(lastCallAt: string | null, now: string): SchedulerState {
  const last = ms(lastCallAt);
  const at = ms(now);
  if (last === null || at === null) return "never";
  // Two missed calls in a row (plus the scheduler's own spread) mean the calls stopped arriving.
  return at - last > TICK_MS * 2 + 120_000 ? "silent" : "calling";
}

export type NextRun =
  | { kind: "off" } | { kind: "locked" } | { kind: "no_scheduler" } | { kind: "scheduler_silent" } | { kind: "running" }
  | { kind: "at"; at: string };
/**
 * When the next automatic run can be expected. Without a scheduler that really calls, no time is named.
 * A run that failed or could not take place is tried again at the next call; otherwise the interval is
 * counted from the last attempt and the run starts at the first call after it.
 */
export function nextRun(p: AccountingProcess, schedulerLastCallAt: string | null, now: string): NextRun {
  if (p.locked) return { kind: "locked" };
  if (!p.enabled || p.intervalMinutes === null) return { kind: "off" };
  const state = schedulerState(schedulerLastCallAt, now);
  if (state === "never") return { kind: "no_scheduler" };
  if (state === "silent") return { kind: "scheduler_silent" };
  if (p.running) return { kind: "running" };
  const call = (ms(schedulerLastCallAt) ?? 0) + TICK_MS;
  const attempt = ms(p.lastAttemptAt);
  const due = attempt === null || p.lastResult !== "ok" ? call : attempt + p.intervalMinutes * 60_000;
  const at = due <= call ? call : call + Math.ceil((due - call) / TICK_MS) * TICK_MS;
  return { kind: "at", at: new Date(at).toISOString() };
}

// ---- Interval as people enter it ----
export const INTERVAL_UNITS = ["minutes", "hours", "days"] as const;
export type IntervalUnit = (typeof INTERVAL_UNITS)[number];
const UNIT_MINUTES: Record<IntervalUnit, number> = { minutes: 1, hours: 60, days: 1440 };
export function splitInterval(minutes: number | null): { value: string; unit: IntervalUnit } {
  if (minutes === null) return { value: "", unit: "hours" };
  if (minutes % 1440 === 0 && minutes > 1440) return { value: String(minutes / 1440), unit: "days" };
  if (minutes % 60 === 0) return { value: String(minutes / 60), unit: "hours" };
  return { value: String(minutes), unit: "minutes" };
}
/** Minutes of an entered interval; null when empty, undefined when it is not a whole number in the allowed range. */
export function joinInterval(value: string, unit: IntervalUnit): number | null | undefined {
  if (value.trim() === "") return null;
  if (!/^\d{1,5}$/.test(value.trim())) return undefined;
  const minutes = Number(value.trim()) * UNIT_MINUTES[unit];
  return minutes >= PROCESS_TICK_MINUTES && minutes <= PROCESS_MAX_MINUTES ? minutes : undefined;
}
