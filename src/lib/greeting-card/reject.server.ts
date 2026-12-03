// Server-only helper: moves one user card out of the account and into the
// administrator-only "User Drafts" area. Shared by the explicit "create
// another" action and by the automatic replacement of a superseded card.
import { USER_CARD_BUCKET, USER_DRAFT_BUCKET } from "./buckets";

export async function moveCardToDrafts(
  cardId: string,
  userId: string,
  userEmail: string | null,
): Promise<void> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: card } = await supabaseAdmin
    .from("user_greeting_cards")
    .select("id, user_id, prompt, keywords, greeting_text, storage_bucket, storage_path, storage_routing, attempt_session_key")
    .eq("id", cardId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!card) return;

  const cf = await import("@/lib/storage/customer-files.server");
  const { archiveCardPictureForDrafts, routingOfCard } = await import("./storage-routing.server");
  const isR2 = routingOfCard(card) === "r2" || card.storage_bucket === cf.R2_BUCKET_MARKER;
  let archived: { bucket: string; path: string } | null = null;
  try {
    archived = await archiveCardPictureForDrafts(card, USER_DRAFT_BUCKET, USER_CARD_BUCKET);
  } catch {
    archived = null;
  }
  // An R2 card whose draft copy could not be stored stays in the account.
  if (isR2 && !archived) throw new Error("draft_archive_failed");
  const draft = archived ?? { bucket: USER_DRAFT_BUCKET, path: `${userId}/${card.storage_path.split("/").pop() ?? `${card.id}.webp`}` };

  const { error: draftError } = await supabaseAdmin.from("user_card_drafts").insert({
    user_id: card.user_id,
    user_email: userEmail,
    prompt: card.prompt,
    keywords: card.keywords ?? [],
    greeting_text: card.greeting_text ?? "",
    storage_bucket: draft.bucket,
    storage_path: draft.path,
    source_card_id: card.id,
    source_session_key: card.attempt_session_key,
    source_storage_bucket: card.storage_bucket,
    source_storage_path: card.storage_path,
  });
  if (isR2 && draftError) throw new Error("draft_record_failed");

  // R2 files are never deleted here; legacy behaviour is unchanged.
  if (card.storage_bucket !== cf.R2_BUCKET_MARKER) await supabaseAdmin.storage.from(USER_CARD_BUCKET).remove([card.storage_path]);
  await supabaseAdmin.from("user_greeting_cards").delete().eq("id", card.id);
}
