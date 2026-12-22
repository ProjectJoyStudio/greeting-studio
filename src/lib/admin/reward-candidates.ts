export type RewardView = "all" | "ranking";
export const REWARD_PAGE_SIZE = 25;
export interface RewardCandidate {
  userId: string;
  /** Name from the customer's My Profile; empty when the customer gave none. */
  name: string;
  /** Registered e-mail; empty when the account has none, null when it could not be read. */
  email: string | null;
  /** Account status as recorded (active, suspended, deleted). It says nothing about being online. */
  status: string;
  completedOrders: number | null;
  activeDays: number | null;
  lastActivity: string | null;
  paidCredits: number | null;
  purchaseBonus: number | null;
  giftCredits: number | null;
  promotionalCredits: number | null;
  adjustments: number | null;
  spentCredits: number | null;
}
export interface RewardCandidatesData {
  allowed: boolean;
  unavailable: boolean;
  /** Customer accounts matching the search (staff excluded). */
  total: number;
  page: number;
  rows: RewardCandidate[];
}
export interface RewardHistoryRow {
  id: string;
  operationId: string | null;
  userId: string;
  amount: number;
  reason: string | null;
  adminId: string | null;
  createdAt: string;
}
export interface RewardHistoryData {
  allowed: boolean;
  unavailable: boolean;
  rows: RewardHistoryRow[];
}
export type RewardAwardError = "forbidden" | "invalid" | "not_eligible" | "operation_mismatch" | "failed";
export type RewardAwardResult =
  | { ok: true; reused: boolean }
  | { ok: false; error: RewardAwardError };
