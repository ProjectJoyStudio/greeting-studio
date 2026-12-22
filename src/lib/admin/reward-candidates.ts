export interface RewardCandidate {
  userId: string;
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
  total: number;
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
