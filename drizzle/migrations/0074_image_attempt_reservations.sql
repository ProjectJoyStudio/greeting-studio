CREATE TABLE public.image_attempt_reservations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL,
 product text NOT NULL CHECK (product IN ('create_card','live_card')),
 session_key text NOT NULL,
 request_id uuid NOT NULL,
 input_hash text NOT NULL,
 state text NOT NULL DEFAULT 'reserved' CHECK (state IN ('reserved','submitting','uncertain','consumed','released')),
 provider_key text,
 provider_task_id text,
 provider_outcome text,
 error_code text,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(user_id, product, request_id)
);
GRANT ALL ON public.image_attempt_reservations TO service_role;
ALTER TABLE public.image_attempt_reservations ENABLE ROW LEVEL SECURITY;
CREATE UNIQUE INDEX image_attempt_one_active ON public.image_attempt_reservations(user_id,product,session_key) WHERE state IN ('reserved','submitting','uncertain');
CREATE INDEX image_attempt_session_history ON public.image_attempt_reservations(user_id,product,session_key,created_at DESC);

CREATE FUNCTION public.reserve_image_attempt(_user_id uuid, _product text, _session_key text, _request_id uuid, _input_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _session_id uuid; _used integer; _allowed integer; _closed timestamptz; _op public.image_attempt_reservations%ROWTYPE; _exists boolean;
BEGIN
 IF _product = 'create_card' THEN
  SELECT id, attempts_used, paid_attempts + CASE WHEN free_grant THEN 1 ELSE 0 END, closed_at INTO _session_id,_used,_allowed,_closed
  FROM public.user_card_attempt_sessions WHERE user_id=_user_id AND session_key=_session_key FOR UPDATE;
 ELSIF _product = 'live_card' THEN
  SELECT id, attempts_used, paid_attempts INTO _session_id,_used,_allowed
  FROM public.live_card_attempt_sessions WHERE user_id=_user_id AND session_key=_session_key FOR UPDATE;
 ELSE RAISE EXCEPTION 'invalid_product'; END IF;
 IF _session_id IS NULL THEN RETURN jsonb_build_object('ok',false,'error','session_required'); END IF;
 SELECT * INTO _op FROM public.image_attempt_reservations WHERE user_id=_user_id AND product=_product AND request_id=_request_id FOR UPDATE;
 IF FOUND THEN
  IF _op.session_key <> _session_key OR _op.input_hash <> _input_hash THEN RETURN jsonb_build_object('ok',false,'error','request_conflict'); END IF;
  -- A crash after inserting the image must never resubmit it. The durable operation ID is also the image ID.
  IF _product='create_card' THEN
   SELECT EXISTS(SELECT 1 FROM public.user_greeting_cards WHERE id=_op.id AND user_id=_user_id AND attempt_session_key=_session_key AND storage_path IS NOT NULL) INTO _exists;
  ELSE
   SELECT EXISTS(SELECT 1 FROM public.live_greeting_cards WHERE id=_op.id AND user_id=_user_id AND session_id=_session_key AND storage_path IS NOT NULL) INTO _exists;
  END IF;
  IF _exists AND _op.state IN ('reserved','submitting','uncertain') THEN
   UPDATE public.image_attempt_reservations SET state='consumed',provider_outcome='stored',updated_at=now() WHERE id=_op.id;
   IF _product='create_card' THEN UPDATE public.user_card_attempt_sessions SET card_id=_op.id,updated_at=now() WHERE id=_session_id AND closed_at IS NULL; END IF;
   _op.state := 'consumed';
  END IF;
  RETURN jsonb_build_object('ok',true,'fresh',false,'id',_op.id,'state',_op.state,'error',_op.error_code);
 END IF;
 IF _closed IS NOT NULL THEN RETURN jsonb_build_object('ok',false,'error','attempt_limit'); END IF;
 IF EXISTS(SELECT 1 FROM public.image_attempt_reservations WHERE user_id=_user_id AND product=_product AND session_key=_session_key AND state IN ('reserved','submitting','uncertain')) THEN
  RETURN jsonb_build_object('ok',false,'error','generation_pending');
 END IF;
 IF _used >= _allowed THEN RETURN jsonb_build_object('ok',false,'error','attempt_limit'); END IF;
 INSERT INTO public.image_attempt_reservations(user_id,product,session_key,request_id,input_hash) VALUES(_user_id,_product,_session_key,_request_id,_input_hash) RETURNING * INTO _op;
 -- Hold one unit in the existing unavailable/used count. Completion does NOT increment it again.
 IF _product='create_card' THEN UPDATE public.user_card_attempt_sessions SET attempts_used=attempts_used+1,updated_at=now() WHERE id=_session_id;
 ELSE UPDATE public.live_card_attempt_sessions SET attempts_used=attempts_used+1,updated_at=now() WHERE id=_session_id; END IF;
 RETURN jsonb_build_object('ok',true,'fresh',true,'id',_op.id,'state',_op.state);
END $$;
REVOKE ALL ON FUNCTION public.reserve_image_attempt(uuid,text,text,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_image_attempt(uuid,text,text,uuid,text) TO service_role;

CREATE FUNCTION public.settle_image_attempt(_user_id uuid, _id uuid, _action text, _provider_key text DEFAULT NULL, _provider_task_id text DEFAULT NULL, _outcome text DEFAULT NULL, _error_code text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE _op public.image_attempt_reservations%ROWTYPE; _session_id uuid; _exists boolean;
BEGIN
 SELECT * INTO _op FROM public.image_attempt_reservations WHERE id=_id AND user_id=_user_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'reservation_not_found'; END IF;
 -- Always acquire session then operation, matching reservation lock order.
 IF _op.product='create_card' THEN SELECT id INTO _session_id FROM public.user_card_attempt_sessions WHERE user_id=_user_id AND session_key=_op.session_key FOR UPDATE;
 ELSE SELECT id INTO _session_id FROM public.live_card_attempt_sessions WHERE user_id=_user_id AND session_key=_op.session_key FOR UPDATE; END IF;
 IF _session_id IS NULL THEN RAISE EXCEPTION 'session_required'; END IF;
 SELECT * INTO _op FROM public.image_attempt_reservations WHERE id=_id FOR UPDATE;
 IF _op.state IN ('consumed','released') THEN RETURN jsonb_build_object('ok',true,'state',_op.state); END IF;
 IF _action='submit' THEN
  IF _op.state <> 'reserved' THEN RAISE EXCEPTION 'submission_already_started'; END IF;
  UPDATE public.image_attempt_reservations SET state='submitting',provider_key=_provider_key,provider_task_id=_provider_task_id,provider_outcome=NULL,updated_at=now() WHERE id=_id;
 ELSIF _action='checkpoint' THEN
  IF _op.state NOT IN ('submitting','uncertain') THEN RAISE EXCEPTION 'invalid_attempt_state'; END IF;
  UPDATE public.image_attempt_reservations SET provider_task_id=COALESCE(_provider_task_id,provider_task_id),provider_outcome=_outcome,updated_at=now() WHERE id=_id;
 ELSIF _action='retry_rejected' THEN
  IF _op.state <> 'submitting' OR _outcome <> 'rejected' THEN RAISE EXCEPTION 'unsafe_retry'; END IF;
  UPDATE public.image_attempt_reservations SET state='reserved',provider_outcome='rejected',error_code=_error_code,updated_at=now() WHERE id=_id;
 ELSIF _action='consume' THEN
  IF _op.product='create_card' THEN SELECT EXISTS(SELECT 1 FROM public.user_greeting_cards WHERE id=_id AND user_id=_user_id AND attempt_session_key=_op.session_key AND storage_path IS NOT NULL) INTO _exists;
  ELSE SELECT EXISTS(SELECT 1 FROM public.live_greeting_cards WHERE id=_id AND user_id=_user_id AND session_id=_op.session_key AND storage_path IS NOT NULL) INTO _exists; END IF;
  IF NOT _exists THEN RAISE EXCEPTION 'stored_result_required'; END IF;
  UPDATE public.image_attempt_reservations SET state='consumed',provider_outcome='stored',updated_at=now() WHERE id=_id;
  IF _op.product='create_card' THEN UPDATE public.user_card_attempt_sessions SET card_id=_id,updated_at=now() WHERE id=_session_id AND closed_at IS NULL; END IF;
 ELSIF _action='release' THEN
  IF _op.state='uncertain' OR (_op.state='submitting' AND _outcome NOT IN ('rejected','failed','result_unusable')) OR (_op.state='submitting' AND _outcome IS NULL) THEN RAISE EXCEPTION 'unsafe_release'; END IF;
  IF _op.product='create_card' THEN SELECT EXISTS(SELECT 1 FROM public.user_greeting_cards WHERE id=_id AND user_id=_user_id) INTO _exists;
  ELSE SELECT EXISTS(SELECT 1 FROM public.live_greeting_cards WHERE id=_id AND user_id=_user_id) INTO _exists; END IF;
  IF _exists THEN RAISE EXCEPTION 'stored_result_must_be_consumed'; END IF;
  IF _op.product='create_card' THEN UPDATE public.user_card_attempt_sessions SET attempts_used=attempts_used-1,updated_at=now() WHERE id=_session_id AND attempts_used>0;
  ELSE UPDATE public.live_card_attempt_sessions SET attempts_used=attempts_used-1,updated_at=now() WHERE id=_session_id AND attempts_used>0; END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'attempt_count_invalid'; END IF;
  UPDATE public.image_attempt_reservations SET state='released',provider_outcome=_outcome,error_code=_error_code,updated_at=now() WHERE id=_id;
 ELSIF _action='uncertain' THEN
  UPDATE public.image_attempt_reservations SET state='uncertain',error_code=_error_code,updated_at=now() WHERE id=_id;
 ELSE RAISE EXCEPTION 'invalid_action'; END IF;
 RETURN jsonb_build_object('ok',true,'state',(SELECT state FROM public.image_attempt_reservations WHERE id=_id));
END $$;
REVOKE ALL ON FUNCTION public.settle_image_attempt(uuid,uuid,text,text,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.settle_image_attempt(uuid,uuid,text,text,text,text,text) TO service_role;
COMMENT ON TABLE public.image_attempt_reservations IS 'Durable image-only reservations; attempts_used includes active holds. No timeout-based release or paid resubmission of uncertain operations.';