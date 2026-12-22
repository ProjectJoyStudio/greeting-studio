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
