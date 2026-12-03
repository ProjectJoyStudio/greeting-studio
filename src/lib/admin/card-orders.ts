import type { FileInventory, Restorable } from "./card-storage";

export type CreateCardOrderSummary = {
  /** Stable internal key used to expand this exact user's order. */
  key: string;
  /** Existing attempt-package key; legacy single-card/draft orders use their record ID. */
  id: string;
  user_id: string;
  created_at: string;
  status: "in_progress" | "completed";
  total_images: number;
  completed_count: number;
  completed_at: string | null;
  purge_after: string | null;
  delivered_card_id: string | null;
  delivery_channel: string | null;
  delivery_identity_reliable: boolean;
};

export type CreateCardVariantStatus =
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

export type CreateCardOrderDetails = CreateCardOrderSummary & { variants: CreateCardOrderVariant[] };
