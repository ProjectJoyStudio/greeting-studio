ALTER TABLE public.user_card_drafts
  ADD COLUMN IF NOT EXISTS source_storage_bucket text,
  ADD COLUMN IF NOT EXISTS source_storage_path text,
  ADD COLUMN IF NOT EXISTS restored_to_card_id uuid,
  ADD COLUMN IF NOT EXISTS restored_at timestamptz,
  ADD COLUMN IF NOT EXISTS restored_by uuid;

UPDATE public.user_card_drafts AS d
SET source_storage_bucket = src.storage_bucket, source_storage_path = src.storage_path
FROM (
  SELECT DISTINCT ON (card_id) card_id, storage_bucket, storage_path
  FROM public.create_card_generation_log
  WHERE card_id IS NOT NULL AND storage_path IS NOT NULL
  ORDER BY card_id, saved_at DESC NULLS LAST, requested_at DESC
) AS src
WHERE d.source_card_id = src.card_id AND d.source_storage_path IS NULL;

COMMENT ON COLUMN public.user_card_drafts.source_storage_path IS 'Original generated file of the same image; distinct from the draft working copy, not a second generation.';
COMMENT ON COLUMN public.user_card_drafts.restored_to_card_id IS 'Set when the draft was restored into its original order; parent-card cleanup also covers this draft copy.';

CREATE OR REPLACE FUNCTION public.guard_card_draft_retirement() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF coalesce(auth.role(),'') <> 'service_role' THEN RAISE EXCEPTION 'verified_cleanup_required'; END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.deleted_at IS NOT NULL AND (NEW.deleted_at IS DISTINCT FROM OLD.deleted_at OR NEW.purge_after IS DISTINCT FROM OLD.purge_after OR NEW.deleted_by IS DISTINCT FROM OLD.deleted_by OR NEW.storage_bucket IS DISTINCT FROM OLD.storage_bucket OR NEW.storage_path IS DISTINCT FROM OLD.storage_path OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.source_card_id IS DISTINCT FROM OLD.source_card_id OR NEW.source_session_key IS DISTINCT FROM OLD.source_session_key OR NEW.source_storage_bucket IS DISTINCT FROM OLD.source_storage_bucket OR NEW.source_storage_path IS DISTINCT FROM OLD.source_storage_path OR NEW.restored_to_card_id IS DISTINCT FROM OLD.restored_to_card_id) THEN RAISE EXCEPTION 'retired_draft_immutable'; END IF;
  IF (TG_OP = 'INSERT' AND (NEW.deleted_at IS NOT NULL OR NEW.source_session_key IS NOT NULL OR NEW.order_retention_started_at IS NOT NULL OR NEW.order_purge_after IS NOT NULL OR NEW.permanently_deleted_at IS NOT NULL OR NEW.source_storage_bucket IS NOT NULL OR NEW.source_storage_path IS NOT NULL OR NEW.restored_to_card_id IS NOT NULL OR NEW.restored_at IS NOT NULL OR NEW.restored_by IS NOT NULL)) OR (TG_OP = 'UPDATE' AND (NEW.deleted_at IS DISTINCT FROM OLD.deleted_at OR NEW.purge_after IS DISTINCT FROM OLD.purge_after OR NEW.deleted_by IS DISTINCT FROM OLD.deleted_by OR NEW.source_session_key IS DISTINCT FROM OLD.source_session_key OR NEW.order_retention_started_at IS DISTINCT FROM OLD.order_retention_started_at OR NEW.order_purge_after IS DISTINCT FROM OLD.order_purge_after OR NEW.permanently_deleted_at IS DISTINCT FROM OLD.permanently_deleted_at OR NEW.source_storage_bucket IS DISTINCT FROM OLD.source_storage_bucket OR NEW.source_storage_path IS DISTINCT FROM OLD.source_storage_path OR NEW.restored_to_card_id IS DISTINCT FROM OLD.restored_to_card_id OR NEW.restored_at IS DISTINCT FROM OLD.restored_at OR NEW.restored_by IS DISTINCT FROM OLD.restored_by)) THEN
    IF coalesce(auth.role(),'') <> 'service_role' THEN RAISE EXCEPTION 'draft_server_rights_required'; END IF;
  END IF;
  RETURN NEW;
END $$;