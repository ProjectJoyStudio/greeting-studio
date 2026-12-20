// Project Joy Accounting, Charity Accounting (Order 35.3): the browser-safe model. Donated credits, their
// historical EUR equivalents, collections, confirmations and corrections are READ from the JOY Charity
// Donation Box; Accounting adds only the actual bank transfers, entered by hand. The rules kept here:
// a credit equivalent is a commitment, never money that moved; a confirmation or a report is never proof
// of a bank payment; a transfer counts once however many collections it covers; currencies stay apart.
import { z } from "zod";
import { subAmounts } from "./expenses";
import { DATE_TEXT, INCOME_PERIODS, addAmounts, isDateText, isIncomePeriod, toUnits, type IncomePeriod } from "./income";
import type { AccountingRights } from "./model";

/** The currency of every recorded donation equivalent (fixed by the Charity Donation Box). */
export const EQUIVALENT_CURRENCY = "EUR";
export const COLLECTIONS_PAGE_SIZE = 20;

// ---- What the server returns ----
/** The state today, from the collections' own consolidated figures. Credits are whole numbers, equivalents decimal text. */
export interface CharityState {
  totalCredits: number; totalEquivalent: string;
  currentCredits: number; currentEquivalent: string;
  completedCredits: number; completedEquivalent: string; completedCount: number;
  awaitingCredits: number; confirmedCredits: number;
}
export interface CharityDonated { credits: number; equivalent: string; count: number; rateMin: string | null; rateMax: string | null }
export interface CreditCount { credits: number; count: number }
/** `reporting` / `converted`: the part with a documented conversion into the reporting currency. */
export interface TransferTotal { currency: string; amount: string | null; count: number; unknown: number; reporting: string | null; converted: number }
export interface CharityAttention { affected: number; confirmedWithoutTransfer: number; transferWithoutConfirmation: number }
export interface CharityFoundation { id: string; name: string; active: boolean }
export interface CharityData {
  rights: AccountingRights;
  period: IncomePeriod; from: string; to: string; today: string; timeZone: string; reportingCurrency: string; ready: boolean;
  state: CharityState;
  /** Donations made in the period, and the credits confirmed or un-confirmed (corrected) in Charity Management in the period. */
  donated: CharityDonated; confirmed: CreditCount; corrected: CreditCount;
  /** Actual bank transfers recorded by Accounting: in the period, and in all. */
  transfers: TransferTotal[]; lifetime: TransferTotal[];
  allocated: { currency: string; amount: string }[];
  attention: CharityAttention;
  foundations: CharityFoundation[];
}
export interface CollectionConfirmation {
  id: string; credits: number; confirmedAt: string; reportId: string; reportPublished: boolean; foundation: string | null;
  /** Set when Charity Management corrected (withdrew) this confirmation. */
  correctedAt: string | null;
  /** Bank transfers in force that point at this confirmation. */
  linked: number;
}
export interface CollectionRow {
  id: string; number: number; status: string; collectedCredits: number; equivalent: string; transferredCredits: number;
  closedAt: string | null; confirmations: CollectionConfirmation[];
  /** Parts of bank transfers in force that belong to this collection, per currency. */
  money: { currency: string; amount: string; count: number }[];
}
export interface CollectionsPage { rows: CollectionRow[]; total: number; limit: number; offset: number }
export interface TransferDetails {
  country: string | null; purpose: string; documentRef: string | null;
  allocations: { collectionId: string; number: number; amount: string }[];
  confirmations: { id: string; collectionId: string; number: number; credits: number; confirmedAt: string; reportId: string; correctedAt: string | null }[];
}
export interface TransferRecord {
  id: string; amount: string | null; currency: string | null; occurredAt: string; sourceId: string | null; sourceRef: string | null;
  note: string | null; reason: string | null; isVoid: boolean; correctsId: string | null; correctedBy: string | null;
  createdAt: string; createdBy: string | null;
  /** Null for a cancellation: it carries nothing of its own. */
  details: TransferDetails | null;
}
export interface TransfersPage { rows: TransferRecord[]; more: boolean; timeZone: string }

// ---- Commitments against actual transfers ----
export interface CharityDifference {
  /** Historical EUR equivalent of the credits in completed collections. */
  equivalent: string;
  /** Actual transfers recorded in EUR; null when none is recorded. */
  transferred: string | null;
  /** Equivalent − transferred. Null when a recorded EUR transfer has no known amount. */
  difference: string | null;
  /** Transfers in other currencies: shown, never converted and never part of the difference. */
  otherCurrencies: TransferTotal[];
}
/** Compares what completed collections stand for with the money actually transferred. EUR only; nothing is converted. */
export function charityDifference(state: Pick<CharityState, "completedEquivalent">, lifetime: TransferTotal[]): CharityDifference {
  const own = lifetime.find((t) => t.currency === EQUIVALENT_CURRENCY);
  const transferred = own ? own.amount : null;
  const complete = !own || (own.unknown === 0 && own.amount !== null);
  return {
    equivalent: state.completedEquivalent, transferred,
    difference: complete ? subAmounts(state.completedEquivalent, transferred ?? "0") : null,
    otherCurrencies: lifetime.filter((t) => t.currency !== EQUIVALENT_CURRENCY),
  };
}
const isZero = (text: string | null): boolean => toUnits(text) === 0n;

export type CollectionIssue = "confirmed_without_transfer" | "transfer_without_confirmation" | "corrected_link" | "other_currency";
export interface CollectionView {
  /** Credits of confirmations in force and of corrected ones, as Charity Management holds them now. */
  confirmedCredits: number; correctedCredits: number;
  /** EUR recorded for the collection; null when none. */
  transferred: string | null;
  /** Equivalent − EUR recorded for the collection. */
  remaining: string;
  issues: CollectionIssue[];
  /** Fully confirmed in Charity Management, fully matched by recorded EUR money, nothing to review. */
  settled: boolean;
  /** The recorded EUR equivalent of the credits confirmed in Charity Management. */
  confirmedEquivalent: ConfirmedEquivalent;
}
/**
 * The saved equivalents belong to single donations, and a confirmation names credits, not donations. So the
 * money value of confirmed credits is known only when the whole collection is confirmed (its full
 * equivalent) or nothing is; for a part it cannot be told from the records and is never worked out from a rate.
 */
export type ConfirmedEquivalent = { state: "none" } | { state: "known"; amount: string } | { state: "unavailable" };
export function confirmedEquivalent(c: Pick<CollectionRow, "collectedCredits" | "transferredCredits" | "equivalent">): ConfirmedEquivalent {
  if (c.transferredCredits <= 0) return { state: "none" };
  if (c.transferredCredits === c.collectedCredits) return { state: "known", amount: c.equivalent };
  return { state: "unavailable" };
}
/**
 * One completed collection: what Charity Management confirmed against what Accounting recorded as
 * actually transferred. A confirmation is never taken as a payment and a payment never as a confirmation.
 */
export function collectionView(c: CollectionRow): CollectionView {
  const issues: CollectionIssue[] = [];
  const own = c.money.find((m) => m.currency === EQUIVALENT_CURRENCY);
  const other = c.money.some((m) => m.currency !== EQUIVALENT_CURRENCY);
  if (c.transferredCredits > 0 && c.money.length === 0) issues.push("confirmed_without_transfer");
  if (c.transferredCredits === 0 && c.money.length > 0) issues.push("transfer_without_confirmation");
  if (c.confirmations.some((k) => k.correctedAt !== null && k.linked > 0)) issues.push("corrected_link");
  if (other) issues.push("other_currency");
  const remaining = subAmounts(c.equivalent, own?.amount ?? "0");
  return {
    confirmedCredits: c.confirmations.reduce((sum, k) => (k.correctedAt === null ? sum + k.credits : sum), 0),
    correctedCredits: c.confirmations.reduce((sum, k) => (k.correctedAt !== null ? sum + k.credits : sum), 0),
    transferred: own?.amount ?? null, remaining, issues,
    settled: issues.length === 0 && c.status === "transferred" && isZero(remaining),
    confirmedEquivalent: confirmedEquivalent(c),
  };
}

// ---- What may be done with a transfer record ----
export const transferInForce = (r: Pick<TransferRecord, "isVoid" | "correctedBy">): boolean => !r.isVoid && r.correctedBy === null;
/** Only a record in force can be corrected; the correction is a new linked record. */
export const transferCorrectable = transferInForce;
/** A transfer in force that points at a confirmation Charity Management has since corrected: to review, never changed by itself. */
export const transferAffected = (r: TransferRecord): boolean =>
  transferInForce(r) && (r.details?.confirmations.some((k) => k.correctedAt !== null) ?? false);

// ---- The entry form ----
export interface AllocationDraft { collectionId: string; amount: string }
/** The parts given to collections, added exactly; null when one of them is not an amount. */
export function allocationsTotal(parts: AllocationDraft[]): string | null {
  let total: string | null = "0";
  for (const p of parts) {
    if (toUnits(p.amount) === null) return null;
    total = addAmounts(total, p.amount);
  }
  return total;
}
/** The parts may leave some of the transfer unassigned, but can never exceed it: a transfer counts once. */
export function allocationsFit(amount: string, parts: AllocationDraft[]): boolean {
  const total = toUnits(allocationsTotal(parts));
  const whole = toUnits(amount);
  if (total === null || whole === null) return false;
  return parts.every((p) => (toUnits(p.amount) ?? 0n) > 0n) && total <= whole && new Set(parts.map((p) => p.collectionId)).size === parts.length;
}

// ---- Input ----
const uuid = z.string().uuid();
const dateText = z.string().regex(DATE_TEXT);
const optionalText = (max: number) => z.string().trim().max(max).nullable();
const amountText = z.string().regex(/^\d{1,12}(\.\d{1,4})?$/);
const transferFields = {
  sourceId: uuid, country: z.string().regex(/^[A-Z]{2}$/).nullable(), date: dateText, amount: amountText,
  currency: z.string().regex(/^[A-Z]{3}$/), reference: z.string().trim().min(1).max(200), purpose: z.string().trim().min(1).max(500),
  note: optionalText(1000), documentRef: optionalText(200),
  allocations: z.array(z.object({ collectionId: uuid, amount: amountText })).max(50),
  confirmations: z.array(uuid).max(100),
  /** The person has seen that a transfer with the same foundation, day and amount exists and says this is another one. */
  confirmSimilar: z.boolean(),
};
export const charityQuerySchema = z.object({ period: z.enum(INCOME_PERIODS), from: dateText.nullable(), to: dateText.nullable() });
/** `search`: a collection number; the search runs in the database, so any completed collection can be found. */
export const charityCollectionsSchema = z.object({ page: z.number().int().min(1).max(100_000), search: z.string().trim().max(12).nullable().default(null) });
export const charityTransferSchema = z.object({ ...transferFields, clientKey: uuid });
export const charityCorrectionSchema = z.object({
  recordId: uuid, action: z.enum(["replace", "cancel"]), reason: z.string().trim().min(3).max(500),
  entry: z.object(transferFields).nullable(),
});
export const charityTransfersSchema = z.object({
  from: dateText, to: dateText, sourceId: uuid.nullable(), collectionId: uuid.nullable(),
  before: z.object({ at: z.string().min(10).max(40), id: uuid }).nullable(),
});
export type CharityQuery = z.infer<typeof charityQuerySchema>;
export type CharityTransferEntry = z.infer<typeof charityTransferSchema>;
export type CharityTransferFields = Omit<CharityTransferEntry, "clientKey">;
export type CharityCorrection = z.infer<typeof charityCorrectionSchema>;
export type CharityTransfersQuery = z.infer<typeof charityTransfersSchema>;

// ---- Page address ----
export interface CharitySearch { period?: IncomePeriod; from?: string; to?: string; page?: number }
export type CharityPatch = { period?: IncomePeriod | null; from?: string | null; to?: string | null; page?: number | null };
export function charitySearch(raw: Record<string, unknown>): CharitySearch {
  const out: CharitySearch = {};
  const period = raw["period"];
  if (isIncomePeriod(period) && period !== "month") out.period = period;
  if (out.period === "custom") {
    if (isDateText(raw["from"])) out.from = raw["from"];
    if (isDateText(raw["to"])) out.to = raw["to"];
  }
  const page = Number(raw["page"]);
  if (Number.isInteger(page) && page > 1 && page <= 100_000) out.page = page;
  return out;
}
export const mergeCharitySearch = (prev: CharitySearch, patch: CharityPatch): CharitySearch =>
  charitySearch({ ...prev, ...patch } as Record<string, unknown>);
