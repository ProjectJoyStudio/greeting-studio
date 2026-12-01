ALTER TABLE public.user_card_drafts ADD COLUMN deleted_at timestamptz, ADD COLUMN purge_after timestamptz, ADD COLUMN deleted_by uuid, ADD COLUMN source_session_key text;
ALTER TABLE public.user_card_drafts ADD CONSTRAINT user_card_drafts_retention_check CHECK ((deleted_at IS NULL AND purge_after IS NULL AND deleted_by IS NULL) OR (deleted_at IS NOT NULL AND purge_after = deleted_at + interval '720 hours' AND deleted_by IS NOT NULL));
CREATE INDEX user_card_drafts_cleanup_due ON public.user_card_drafts(purge_after) WHERE deleted_at IS NOT NULL;
ALTER TABLE public.cleanup_operations DROP CONSTRAINT cleanup_operations_entity_type_check;
ALTER TABLE public.cleanup_operations ADD CONSTRAINT cleanup_operations_entity_type_check CHECK (entity_type IN ('card','card_draft','live_card','live_animation','pvg_project'));
CREATE OR REPLACE FUNCTION public.guard_card_draft_retirement() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF coalesce(auth.role(),'') <> 'service_role' THEN RAISE EXCEPTION 'verified_cleanup_required'; END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.deleted_at IS NOT NULL AND (NEW.deleted_at IS DISTINCT FROM OLD.deleted_at OR NEW.purge_after IS DISTINCT FROM OLD.purge_after OR NEW.deleted_by IS DISTINCT FROM OLD.deleted_by OR NEW.storage_bucket IS DISTINCT FROM OLD.storage_bucket OR NEW.storage_path IS DISTINCT FROM OLD.storage_path OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.source_card_id IS DISTINCT FROM OLD.source_card_id OR NEW.source_session_key IS DISTINCT FROM OLD.source_session_key) THEN RAISE EXCEPTION 'retired_draft_immutable'; END IF;
  IF (TG_OP = 'INSERT' AND (NEW.deleted_at IS NOT NULL OR NEW.source_session_key IS NOT NULL)) OR (TG_OP = 'UPDATE' AND (NEW.deleted_at IS DISTINCT FROM OLD.deleted_at OR NEW.purge_after IS DISTINCT FROM OLD.purge_after OR NEW.deleted_by IS DISTINCT FROM OLD.deleted_by OR NEW.source_session_key IS DISTINCT FROM OLD.source_session_key)) THEN
    IF coalesce(auth.role(),'') <> 'service_role' THEN RAISE EXCEPTION 'draft_server_rights_required'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_card_draft_retirement BEFORE INSERT OR UPDATE OR DELETE ON public.user_card_drafts FOR EACH ROW EXECUTE FUNCTION public.guard_card_draft_retirement();
CREATE OR REPLACE FUNCTION public.retire_card_drafts(_ids uuid[], _actor uuid) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer; at timestamptz := clock_timestamp();
BEGIN
  IF NOT public.is_admin(_actor) THEN RAISE EXCEPTION 'forbidden'; END IF;
  UPDATE public.user_card_drafts SET deleted_at=at, purge_after=at + interval '720 hours', deleted_by=_actor WHERE id=ANY(_ids) AND deleted_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.retire_card_drafts(uuid[],uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.retire_card_drafts(uuid[],uuid) TO service_role;
COMMENT ON COLUMN public.user_card_drafts.source_session_key IS 'Source order identity retained before source card removal; missing identity blocks physical cleanup.';
COMMENT ON COLUMN public.user_card_drafts.deleted_at IS 'Explicit Admin retirement only; creation/rejection is never expiration.';