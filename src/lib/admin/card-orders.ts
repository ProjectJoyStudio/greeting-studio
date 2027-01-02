import type { FileInventory, Restorable } from "./card-storage";

export type CreateCardOrderSummary = {
  /** Stable internal key used to expand this exact user's order. */
  key: string;
  /** Existing attempt-package key; legacy single-card/draft orders use their record ID. */
  id: string;
  user_id: string;
  created_at: string;
  status: "in_progress" | "completed" | "expired" | "deleted" | "historical_closed" | "unknown";
  package_id: string | null;
  session_key: string | null;
  purchase_at: string | null;
  paid_credits: number | null;
  purchased_generations: number | null;
  pending_count: number;
  remaining_generations: number;
  unfinished_count: number;
  historical_unknown: boolean;
  total_images: number;
  completed_count: number;
  completed_at: string | null;
  purge_after: string | null;
  delivered_card_id: string | null;
  delivery_channel: string | null;
  delivery_identity_reliable: boolean;
};

export type CreateCardVariantStatus =
  | "unfinished"
  | "expired"
  | "historical"
  | "selected"
  | "unselected"
  | "draft"
  | "downloaded"
  | "shared"
  | "restored"
  | "deleted"
  | "completed_unselected"
  | "unavailable";

export type CreateCardOrderVariant = {
  id: string;
  kind: "card" | "draft";
  source_card_id: string | null;
  title: string | null;
  session_key: string | null;
  recovery_mode: "edit" | "redownload" | null;
  created_at: string;
  status: CreateCardVariantStatus;
  selected: boolean;
  deleted_at: string | null;
  delivered_at: string | null;
  recovered_at: string | null;
  purge_after: string | null;
  permanently_deleted_at: string | null;
  has_final: boolean;
  storage: { original: FileInventory | null; final: FileInventory | null; verdict: Restorable };
  can_recover: boolean;
  recovery_reason: string | null;
  can_purge: boolean;
  in_use: boolean;
};

export type CreateCardOrderDetails = CreateCardOrderSummary & { variants: CreateCardOrderVariant[]; item_total: number };
export type CreateCardSearchResult = { rows: CreateCardOrderSummary[]; total: number; stats: { purchased: number | null; generated: number; completedCards: number; completedPackages: number; pending: number; remaining: number } };
