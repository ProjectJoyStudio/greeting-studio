ALTER TABLE public.user_card_attempt_sessions
  ADD COLUMN IF NOT EXISTS completed_at timestamptz,
  ADD COLUMN IF NOT EXISTS delivered_card_id uuid,
  ADD COLUMN IF NOT EXISTS delivery_channel text,
  ADD COLUMN IF NOT EXISTS retention_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS purge_after timestamptz;

ALTER TABLE public.user_greeting_cards
  ADD COLUMN IF NOT EXISTS delivered_final_storage_bucket text,
  ADD COLUMN IF NOT EXISTS delivered_final_storage_path text,
  ADD COLUMN IF NOT EXISTS permanently_deleted_at timestamptz;

ALTER TABLE public.user_card_drafts
  ADD COLUMN IF NOT EXISTS order_retention_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS order_purge_after timestamptz,
  ADD COLUMN IF NOT EXISTS permanently_deleted_at timestamptz;

CREATE INDEX IF NOT EXISTS user_card_drafts_order_cleanup_due
  ON public.user_card_drafts(order_purge_after)
  WHERE order_purge_after IS NOT NULL AND permanently_deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS user_greeting_cards_order_variants
  ON public.user_greeting_cards(user_id, attempt_session_key, created_at);

COMMENT ON COLUMN public.user_card_attempt_sessions.completed_at IS 'Original first Download/Share completion of the whole Create Card order; never restarted by recovery or repeat download.';
COMMENT ON COLUMN public.user_card_attempt_sessions.delivered_card_id IS 'The one exact variant delivered by this order; all other variants remain inspection-only after completion.';
COMMENT ON COLUMN public.user_card_attempt_sessions.purge_after IS 'Order-wide completed retention deadline from the original completion timestamp and the current global Create Card setting.';
COMMENT ON COLUMN public.user_greeting_cards.delivered_final_storage_path IS 'Exact composed final file recorded at first delivery; immutable identity for completed-order recovery.';
COMMENT ON COLUMN public.user_greeting_cards.permanently_deleted_at IS 'Verified cleanup tombstone; files are gone, row remains for authorized Admin order history.';
COMMENT ON COLUMN public.user_card_drafts.order_purge_after IS 'Completed-order retention only; separate from explicit Admin draft retirement purge_after.';

CREATE OR REPLACE FUNCTION public.guard_card_attempt_session_write()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NOT public.is_client_write() THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'protected_field' USING ERRCODE = '42501'; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.attempts_used := 0; NEW.extra_packs := 0; NEW.free_grant := false;
    NEW.free_order_id := NULL; NEW.card_id := NULL; NEW.closed_at := NULL;
    NEW.paid_attempts := 0; NEW.paid_credits := 0;
    NEW.completed_at := NULL; NEW.delivered_card_id := NULL; NEW.delivery_channel := NULL;
    NEW.retention_started_at := NULL; NEW.purge_after := NULL;
    RETURN NEW;
  END IF;
  IF (NEW.user_id, NEW.session_key, NEW.attempts_used, NEW.extra_packs, NEW.free_grant, NEW.free_order_id, NEW.card_id, NEW.paid_attempts, NEW.paid_credits,
      NEW.completed_at, NEW.delivered_card_id, NEW.delivery_channel, NEW.retention_started_at, NEW.purge_after)
     IS DISTINCT FROM (OLD.user_id, OLD.session_key, OLD.attempts_used, OLD.extra_packs, OLD.free_grant, OLD.free_order_id, OLD.card_id, OLD.paid_attempts, OLD.paid_credits,
      OLD.completed_at, OLD.delivered_card_id, OLD.delivery_channel, OLD.retention_started_at, OLD.purge_after)
     OR (OLD.closed_at IS NOT NULL AND NEW.closed_at IS DISTINCT FROM OLD.closed_at) THEN
    RAISE EXCEPTION 'protected_field' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.guard_greeting_card_storage_write()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  IF NOT public.is_client_write() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.storage_routing IS NOT NULL OR NEW.storage_bucket = 'r2' OR NEW.final_storage_bucket = 'r2'
       OR NEW.retention_started_at IS NOT NULL OR NEW.recovered_at IS NOT NULL OR NEW.recovered_by IS NOT NULL
       OR NEW.purge_after IS NOT NULL OR NEW.deleted_at IS NOT NULL OR NEW.delivered_at IS NOT NULL
       OR NEW.delivered_final_storage_bucket IS NOT NULL OR NEW.delivered_final_storage_path IS NOT NULL
       OR NEW.permanently_deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'protected_field' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.storage_routing, NEW.storage_bucket, NEW.storage_path, NEW.final_storage_bucket, NEW.final_storage_path,
      NEW.retention_started_at, NEW.recovered_at, NEW.recovered_by, NEW.purge_after, NEW.deleted_at, NEW.delivered_at,
      NEW.delivered_final_storage_bucket, NEW.delivered_final_storage_path, NEW.permanently_deleted_at)
     IS DISTINCT FROM (OLD.storage_routing, OLD.storage_bucket, OLD.storage_path, OLD.final_storage_bucket, OLD.final_storage_path,
      OLD.retention_started_at, OLD.recovered_at, OLD.recovered_by, OLD.purge_after, OLD.deleted_at, OLD.delivered_at,
      OLD.delivered_final_storage_bucket, OLD.delivered_final_storage_path, OLD.permanently_deleted_at) THEN
    RAISE EXCEPTION 'protected_field' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.guard_card_draft_retirement() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF coalesce(auth.role(),'') <> 'service_role' THEN RAISE EXCEPTION 'verified_cleanup_required'; END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.deleted_at IS NOT NULL AND (NEW.deleted_at IS DISTINCT FROM OLD.deleted_at OR NEW.purge_after IS DISTINCT FROM OLD.purge_after OR NEW.deleted_by IS DISTINCT FROM OLD.deleted_by OR NEW.storage_bucket IS DISTINCT FROM OLD.storage_bucket OR NEW.storage_path IS DISTINCT FROM OLD.storage_path OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.source_card_id IS DISTINCT FROM OLD.source_card_id OR NEW.source_session_key IS DISTINCT FROM OLD.source_session_key) THEN RAISE EXCEPTION 'retired_draft_immutable'; END IF;
  IF (TG_OP = 'INSERT' AND (NEW.deleted_at IS NOT NULL OR NEW.source_session_key IS NOT NULL OR NEW.order_retention_started_at IS NOT NULL OR NEW.order_purge_after IS NOT NULL OR NEW.permanently_deleted_at IS NOT NULL)) OR (TG_OP = 'UPDATE' AND (NEW.deleted_at IS DISTINCT FROM OLD.deleted_at OR NEW.purge_after IS DISTINCT FROM OLD.purge_after OR NEW.deleted_by IS DISTINCT FROM OLD.deleted_by OR NEW.source_session_key IS DISTINCT FROM OLD.source_session_key OR NEW.order_retention_started_at IS DISTINCT FROM OLD.order_retention_started_at OR NEW.order_purge_after IS DISTINCT FROM OLD.order_purge_after OR NEW.permanently_deleted_at IS DISTINCT FROM OLD.permanently_deleted_at)) THEN
    IF coalesce(auth.role(),'') <> 'service_role' THEN RAISE EXCEPTION 'draft_server_rights_required'; END IF;
  END IF;
  RETURN NEW;
END $$;