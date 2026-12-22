import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { setResponseHeader } from "@tanstack/react-start/server";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { RewardAwardResult, RewardCandidatesData, RewardHistoryData } from "./reward-candidates";

export const loadRewardCandidatesFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ search: z.string().trim().max(254), view: z.enum(["all", "ranking"]), page: z.number().int().min(1).max(1_000_000) }))
  .handler(async ({ context, data }): Promise<RewardCandidatesData> => {
    setResponseHeader("Cache-Control", "private, no-store");
    const { data: allowed, error } = await context.supabase.rpc("has_role", {
      _user_id: context.userId, _role: "super_admin",
    });
    if (error || allowed !== true) return { allowed: false, unavailable: false, rows: [], total: 0, page: 1 };
    const { readRewardCandidates } = await import("./reward-candidates.server");
    return readRewardCandidates(data.search, data.view, data.page);
  });

export const loadRewardHistoryFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ userId: z.string().trim().max(36) }))
  .handler(async ({ context, data }): Promise<RewardHistoryData> => {
    setResponseHeader("Cache-Control", "private, no-store");
    const { data: allowed, error } = await context.supabase.rpc("has_role", {
      _user_id: context.userId, _role: "super_admin",
    });
    if (error || allowed !== true) return { allowed: false, unavailable: false, rows: [] };
    const { readRewardHistory } = await import("./reward-candidates.server");
    return readRewardHistory(data.userId);
  });

// The awarding Super Admin is always the signed-in session (context.userId); the browser sends no admin ID.
export const awardRewardCreditsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({
    userId: z.string().uuid(),
    amount: z.number().int().positive().max(2147483647),
    reason: z.string().trim().min(1).max(500),
    operationId: z.string().uuid(),
  }))
  .handler(async ({ context, data }): Promise<RewardAwardResult> => {
    setResponseHeader("Cache-Control", "private, no-store");
    const { data: allowed, error } = await context.supabase.rpc("has_role", {
      _user_id: context.userId, _role: "super_admin",
    });
    if (error) return { ok: false, error: "failed" };
    if (allowed !== true) return { ok: false, error: "forbidden" };
    const { awardRewardCredits } = await import("./reward-candidates.server");
    return awardRewardCredits(context.userId, data);
  });
