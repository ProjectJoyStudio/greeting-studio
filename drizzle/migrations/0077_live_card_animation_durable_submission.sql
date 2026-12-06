ALTER TABLE public.live_card_animations
  ADD COLUMN IF NOT EXISTS submission_key text,
  ADD COLUMN IF NOT EXISTS submission_state text,
  ADD COLUMN IF NOT EXISTS submission_token uuid,
  ADD COLUMN IF NOT EXISTS submission_claimed_at timestamptz,
  ADD COLUMN IF NOT EXISTS submission_attempts jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.live_card_animations
  ADD CONSTRAINT live_card_animations_submission_state_chk
  CHECK (submission_state IS NULL OR submission_state IN ('pending','submitting','accepted','rejected','uncertain'));

CREATE UNIQUE INDEX IF NOT EXISTS live_card_animations_submission_key_uq
  ON public.live_card_animations (user_id, submission_key) WHERE submission_key IS NOT NULL;

CREATE OR REPLACE FUNCTION public.guard_live_card_animation_write()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.is_client_write() THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP <> 'UPDATE' THEN RAISE EXCEPTION 'live_card_animation_server_only' USING ERRCODE = '42501'; END IF;
  IF (NEW.user_id, NEW.source_card_id, NEW.source_bucket, NEW.source_path, NEW.duration_seconds, NEW.generator_key,
      NEW.generator_model, NEW.prediction_id, NEW.storage_bucket, NEW.storage_path, NEW.error_code, NEW.error_message,
      NEW.price_credits, NEW.credits_charged, NEW.charge_txn_id, NEW.metadata, NEW.completed_at, NEW.resolution, NEW.aspect_ratio,
      NEW.submission_key, NEW.submission_state, NEW.submission_token, NEW.submission_claimed_at, NEW.submission_attempts)
     IS DISTINCT FROM
     (OLD.user_id, OLD.source_card_id, OLD.source_bucket, OLD.source_path, OLD.duration_seconds, OLD.generator_key,
      OLD.generator_model, OLD.prediction_id, OLD.storage_bucket, OLD.storage_path, OLD.error_code, OLD.error_message,
      OLD.price_credits, OLD.credits_charged, OLD.charge_txn_id, OLD.metadata, OLD.completed_at, OLD.resolution, OLD.aspect_ratio,
      OLD.submission_key, OLD.submission_state, OLD.submission_token, OLD.submission_claimed_at, OLD.submission_attempts)
     OR (NEW.status IS DISTINCT FROM OLD.status AND NEW.status <> 'discarded') THEN
    RAISE EXCEPTION 'protected_field' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $function$;

-- One transaction: lock the source card, reuse an existing operation, or
-- charge (saved price, existing function) and create the durable job.
CREATE OR REPLACE FUNCTION public.begin_live_card_animation(
  _user_id uuid, _card_id uuid, _request_key text, _duration integer, _expected_price integer, _fields jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _card public.live_greeting_cards%ROWTYPE;
  _row public.live_card_animations%ROWTYPE;
  _charge jsonb;
  _token uuid;
BEGIN
  IF _request_key IS NULL OR length(_request_key) < 8 OR length(_request_key) > 80 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'request_id_required');
  END IF;
  SELECT * INTO _card FROM public.live_greeting_cards
   WHERE id = _card_id AND user_id = _user_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'image_missing'); END IF;

  SELECT * INTO _row FROM public.live_card_animations
   WHERE user_id = _user_id AND submission_key = _request_key FOR UPDATE;
  IF NOT FOUND THEN
    SELECT * INTO _row FROM public.live_card_animations
     WHERE user_id = _user_id AND source_card_id = _card_id AND deleted_at IS NULL
       AND status IN ('preparing','queued','processing','storing','ready')
     ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  END IF;
  IF FOUND THEN
    -- Takeover only when nothing was ever sent (still pending) and the owner went silent.
    IF _row.status = 'preparing' AND _row.submission_state = 'pending'
       AND _row.submission_claimed_at < now() - interval '5 minutes' THEN
      _token := gen_random_uuid();
      UPDATE public.live_card_animations SET submission_token = _token, submission_claimed_at = now()
       WHERE id = _row.id;
      RETURN jsonb_build_object('ok', true, 'id', _row.id, 'created', false, 'token', _token);
    END IF;
    RETURN jsonb_build_object('ok', true, 'id', _row.id, 'created', false);
  END IF;

  _charge := public.charge_live_card_animation_priced(_user_id, _duration, false, _expected_price);
  IF NOT COALESCE((_charge->>'ok')::boolean, false) THEN RETURN _charge; END IF;

  _token := gen_random_uuid();
  INSERT INTO public.live_card_animations (
    user_id, session_id, source_card_id, source_bucket, source_path, prompt, prompt_en, prompt_lang,
    duration_seconds, aspect_ratio, resolution, credits_charged, charge_txn_id, status,
    submission_key, submission_state, submission_token, submission_claimed_at)
  VALUES (
    _user_id, NULLIF(_fields->>'session_id','')::uuid, _card.id, _card.storage_bucket, _card.storage_path,
    _fields->>'prompt', _fields->>'prompt_en', NULLIF(_fields->>'prompt_lang',''),
    _duration, _card.aspect_ratio, _fields->>'resolution', (_charge->>'price')::integer,
    (_charge->>'charge_id')::uuid, 'preparing',
    _request_key, 'pending', _token, now())
  RETURNING id INTO _row.id;
  RETURN jsonb_build_object('ok', true, 'id', _row.id, 'created', true, 'token', _token,
    'price', (_charge->>'price')::integer, 'charge_id', _charge->>'charge_id');
END $function$;

REVOKE EXECUTE ON FUNCTION public.begin_live_card_animation(uuid, uuid, text, integer, integer, jsonb) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.begin_live_card_animation(uuid, uuid, text, integer, integer, jsonb) TO service_role;