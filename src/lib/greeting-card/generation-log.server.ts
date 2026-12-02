// Persistent Create Card generation log. One row per real provider request
// (request_id + provider_attempt is unique, so retries of the same write never
// double count). Never stores keys or credentials. Logging is best-effort and
// must never break or slow a generation.
import { supabaseAdmin } from "@/integrations/supabase/client.server";

export async function logGenerationRequest(row: {
  requestId: string;
  attempt: number;
  userId: string;
  sessionKey: string | null;
  generatorKey: string;
  provider: string;
}): Promise<void> {
  try {
    await supabaseAdmin.from("create_card_generation_log").upsert(
      {
        request_id: row.requestId,
        provider_attempt: row.attempt,
        user_id: row.userId,
        session_key: row.sessionKey,
        provider: row.provider,
        generator_key: row.generatorKey,
        outcome: "requested",
      },
      { onConflict: "request_id,provider_attempt", ignoreDuplicates: true },
    );
  } catch (e) {
    console.error("[cards.log] request", e);
  }
}

export async function updateGenerationLog(
  requestId: string,
  attempt: number,
  patch: Record<string, unknown>,
): Promise<void> {
  try {
    await supabaseAdmin
      .from("create_card_generation_log")
      .update(patch as never)
      .eq("request_id", requestId)
      .eq("provider_attempt", attempt);
  } catch (e) {
    console.error("[cards.log] update", e);
  }
}

export async function markLoggedCardCompleted(cardId: string, at: string): Promise<void> {
  try {
    await supabaseAdmin
      .from("create_card_generation_log")
      .update({ card_completed_at: at })
      .eq("card_id", cardId)
      .is("card_completed_at", null);
  } catch (e) {
    console.error("[cards.log] completed", e);
  }
}
