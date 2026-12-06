ALTER TABLE public.live_card_animations
  ADD COLUMN IF NOT EXISTS review_required boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS review_reason text,
  ADD COLUMN IF NOT EXISTS last_reconcile_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_provider_response text,
  ADD COLUMN IF NOT EXISTS recovery_checks integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS admin_resolution jsonb;

CREATE INDEX IF NOT EXISTS live_card_animations_recovery_idx
  ON public.live_card_animations (submission_claimed_at)
  WHERE status = 'preparing' AND submission_state IN ('submitting','uncertain');

CREATE OR REPLACE FUNCTION public.guard_live_card_animation_write()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.is_client_write() THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP <> 'UPDATE' THEN RAISE EXCEPTION 'live_card_animation_server_only' USING ERRCODE = '42501'; END IF;
  IF (NEW.user_id, NEW.source_card_id, NEW.source_bucket, NEW.source_path, NEW.duration_seconds, NEW.generator_key,
      NEW.generator_model, NEW.prediction_id, NEW.storage_bucket, NEW.storage_path, NEW.error_code, NEW.error_message,
      NEW.price_credits, NEW.credits_charged, NEW.charge_txn_id, NEW.metadata, NEW.completed_at, NEW.resolution, NEW.aspect_ratio,
      NEW.submission_key, NEW.submission_state, NEW.submission_token, NEW.submission_claimed_at, NEW.submission_attempts,
      NEW.review_required, NEW.review_reason, NEW.last_reconcile_at, NEW.last_provider_response, NEW.recovery_checks, NEW.admin_resolution)
     IS DISTINCT FROM
     (OLD.user_id, OLD.source_card_id, OLD.source_bucket, OLD.source_path, OLD.duration_seconds, OLD.generator_key,
      OLD.generator_model, OLD.prediction_id, OLD.storage_bucket, OLD.storage_path, OLD.error_code, OLD.error_message,
      OLD.price_credits, OLD.credits_charged, OLD.charge_txn_id, OLD.metadata, OLD.completed_at, OLD.resolution, OLD.aspect_ratio,
      OLD.submission_key, OLD.submission_state, OLD.submission_token, OLD.submission_claimed_at, OLD.submission_attempts,
      OLD.review_required, OLD.review_reason, OLD.last_reconcile_at, OLD.last_provider_response, OLD.recovery_checks, OLD.admin_resolution)
     OR (NEW.status IS DISTINCT FROM OLD.status AND NEW.status <> 'discarded') THEN
    RAISE EXCEPTION 'protected_field' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $function$;