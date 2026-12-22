import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { setResponseHeader } from "@tanstack/react-start/server";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { RewardCandidatesData } from "./reward-candidates";

export const loadRewardCandidatesFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ userId: z.string().trim().max(36) }))
  .handler(async ({ context, data }): Promise<RewardCandidatesData> => {
    setResponseHeader("Cache-Control", "private, no-store");
    const { data: allowed, error } = await context.supabase.rpc("has_role", {
      _user_id: context.userId, _role: "super_admin",
    });
    if (error || allowed !== true) return { allowed: false, unavailable: false, rows: [], total: 0 };
    const { readRewardCandidates } = await import("./reward-candidates.server");
    return readRewardCandidates(data.userId);
  });
