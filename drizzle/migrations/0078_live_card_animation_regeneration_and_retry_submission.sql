DROP FUNCTION IF EXISTS public.begin_live_card_animation(uuid, uuid, text, integer, integer, jsonb);

CREATE OR REPLACE FUNCTION public.begin_live_card_animation(
  _user_id uuid, _card_id uuid, _request_key text, _duration integer, _expected_price integer,
  _regeneration boolean, _fields jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _card public.live_greeting_cards%ROWTYPE;
  _row public.live_card_animations%ROWTYPE;
  _charge jsonb;
  _token uuid;
  _id uuid;
BEGIN
  IF _request_key IS NULL OR length(_request_key) < 8 OR length(_request_key) > 80 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'request_id_required');
  END IF;
  -- Serialises every paid start for this card across all app instances.
  SELECT * INTO _card FROM public.live_greeting_cards
   WHERE id = _card_id AND user_id = _user_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'image_missing'); END IF;

  SELECT * INTO _row FROM public.live_card_animations
   WHERE user_id = _user_id AND submission_key = _request_key FOR UPDATE;
  IF NOT FOUND THEN
    SELECT * INTO _row FROM public.live_card_animations
     WHERE user_id = _user_id AND source_card_id = _card_id AND deleted_at IS NULL
       AND status = ANY (CASE WHEN _regeneration THEN ARRAY['preparing','queued','processing','storing']
                              ELSE ARRAY['preparing','queued','processing','storing','ready'] END)
     ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  END IF;
  IF FOUND THEN
    IF _row.status = 'preparing' AND _row.submission_state = 'pending'
       AND _row.submission_claimed_at < now() - interval '5 minutes' THEN
      _token := gen_random_uuid();
      UPDATE public.live_card_animations SET submission_token = _token, submission_claimed_at = now() WHERE id = _row.id;
      RETURN jsonb_build_object('ok', true, 'id', _row.id, 'created', false, 'token', _token);
    END IF;
    RETURN jsonb_build_object('ok', true, 'id', _row.id, 'created', false);
  END IF;

  _charge := public.charge_live_card_animation_priced(_user_id, _duration, _regeneration, _expected_price);
  IF NOT COALESCE((_charge->>'ok')::boolean, false) THEN RETURN _charge; END IF;

  _token := gen_random_uuid();
  INSERT INTO public.live_card_animations (
    user_id, session_id, source_card_id, source_bucket, source_path, prompt, prompt_en, prompt_lang,
    duration_seconds, aspect_ratio, resolution, credits_charged, charge_txn_id, status, metadata,
    submission_key, submission_state, submission_token, submission_claimed_at)
  VALUES (
    _user_id, NULLIF(_fields->>'session_id','')::uuid, _card.id,
    COALESCE(_fields->>'source_bucket', _card.storage_bucket), COALESCE(_fields->>'source_path', _card.storage_path),
    _fields->>'prompt', _fields->>'prompt_en', NULLIF(_fields->>'prompt_lang',''),
    _duration, COALESCE(_fields->>'aspect_ratio', _card.aspect_ratio), _fields->>'resolution',
    (_charge->>'price')::integer, (_charge->>'charge_id')::uuid, 'preparing',
    CASE WHEN _regeneration THEN jsonb_build_object('regeneration', true) ELSE '{}'::jsonb END,
    _request_key, 'pending', _token, now())
  RETURNING id INTO _id;
  RETURN jsonb_build_object('ok', true, 'id', _id, 'created', true, 'token', _token, 'price', (_charge->>'price')::integer);
END $function$;

-- Retry of a failed animation: one new charge at the recorded agreed price, same row.
CREATE OR REPLACE FUNCTION public.retry_live_card_animation_charge(
  _user_id uuid, _animation_id uuid, _request_key text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _row public.live_card_animations%ROWTYPE;
  _agreed integer;
  _charge jsonb;
  _token uuid;
BEGIN
  IF _request_key IS NULL OR length(_request_key) < 8 OR length(_request_key) > 80 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'request_id_required');
  END IF;
  SELECT * INTO _row FROM public.live_card_animations
   WHERE id = _animation_id AND user_id = _user_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF _row.submission_key = _request_key OR _row.status <> 'failed' THEN
    IF _row.status = 'preparing' AND _row.submission_state = 'pending'
       AND _row.submission_claimed_at < now() - interval '5 minutes' THEN
      _token := gen_random_uuid();
      UPDATE public.live_card_animations SET submission_token = _token, submission_claimed_at = now() WHERE id = _row.id;
      RETURN jsonb_build_object('ok', true, 'id', _row.id, 'created', false, 'token', _token);
    END IF;
    RETURN jsonb_build_object('ok', true, 'id', _row.id, 'created', false);
  END IF;
  IF _row.submission_state = 'uncertain' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'needs_review');
  END IF;
  -- The previous charge must have been refunded before a new one is taken.
  IF _row.charge_txn_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.credit_transactions WHERE source = 'live_card_refund' AND reference_id = _row.charge_txn_id::text) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'needs_review');
  END IF;
  SELECT abs(amount) INTO _agreed FROM public.credit_transactions WHERE id = _row.charge_txn_id;
  _charge := public.charge_live_card_animation_priced(_user_id, _row.duration_seconds,
    COALESCE((_row.metadata->>'regeneration')::boolean, false), COALESCE(_agreed, -1));
  IF NOT COALESCE((_charge->>'ok')::boolean, false) THEN RETURN _charge; END IF;
  _token := gen_random_uuid();
  UPDATE public.live_card_animations SET
    status = 'preparing', charge_txn_id = (_charge->>'charge_id')::uuid, credits_charged = (_charge->>'price')::integer,
    metadata = metadata || jsonb_build_object('refunded', false),
    error_code = NULL, error_message = NULL, completed_at = NULL, prediction_id = NULL,
    submission_key = _request_key, submission_state = 'pending', submission_token = _token, submission_claimed_at = now()
  WHERE id = _row.id;
  RETURN jsonb_build_object('ok', true, 'id', _row.id, 'created', true, 'token', _token, 'price', (_charge->>'price')::integer);
END $function$;

REVOKE EXECUTE ON FUNCTION public.begin_live_card_animation(uuid, uuid, text, integer, integer, boolean, jsonb) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.begin_live_card_animation(uuid, uuid, text, integer, integer, boolean, jsonb) TO service_role;
REVOKE EXECUTE ON FUNCTION public.retry_live_card_animation_charge(uuid, uuid, text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.retry_live_card_animation_charge(uuid, uuid, text) TO service_role;