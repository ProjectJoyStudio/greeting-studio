ALTER TABLE public.image_attempt_reservations ADD COLUMN duplicate_of uuid;
COMMENT ON COLUMN public.image_attempt_reservations.duplicate_of IS 'Alias of the already admitted same-order image request. Alias rows never hold or consume an attempt.';
CREATE OR REPLACE FUNCTION public.reserve_image_attempt(_user_id uuid, _product text, _session_key text, _request_id uuid, _input_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE _session_id uuid; _used integer; _allowed integer; _closed timestamptz; _op public.image_attempt_reservations%ROWTYPE; _active public.image_attempt_reservations%ROWTYPE; _exists boolean;
BEGIN
 IF _product='create_card' THEN
  SELECT id,attempts_used,paid_attempts+CASE WHEN free_grant THEN 1 ELSE 0 END,closed_at INTO _session_id,_used,_allowed,_closed FROM public.user_card_attempt_sessions WHERE user_id=_user_id AND session_key=_session_key FOR UPDATE;
 ELSIF _product='live_card' THEN
  SELECT id,attempts_used,paid_attempts INTO _session_id,_used,_allowed FROM public.live_card_attempt_sessions WHERE user_id=_user_id AND session_key=_session_key FOR UPDATE;
 ELSE RAISE EXCEPTION 'invalid_product'; END IF;
 IF _session_id IS NULL THEN RETURN jsonb_build_object('ok',false,'error','session_required'); END IF;
 SELECT * INTO _op FROM public.image_attempt_reservations WHERE user_id=_user_id AND product=_product AND request_id=_request_id FOR UPDATE;
 IF FOUND THEN
  IF _op.session_key<>_session_key THEN RETURN jsonb_build_object('ok',false,'error','request_conflict'); END IF;
  IF _op.duplicate_of IS NOT NULL THEN
   SELECT * INTO _op FROM public.image_attempt_reservations WHERE id=_op.duplicate_of AND user_id=_user_id AND product=_product AND session_key=_session_key FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'duplicate_operation_missing'; END IF;
  END IF;
  IF _product='create_card' THEN SELECT EXISTS(SELECT 1 FROM public.user_greeting_cards WHERE id=_op.id AND user_id=_user_id AND attempt_session_key=_session_key AND storage_path IS NOT NULL) INTO _exists;
  ELSE SELECT EXISTS(SELECT 1 FROM public.live_greeting_cards WHERE id=_op.id AND user_id=_user_id AND session_id=_session_key AND storage_path IS NOT NULL) INTO _exists; END IF;
  IF _exists AND _op.state IN ('reserved','submitting','uncertain') THEN
   UPDATE public.image_attempt_reservations SET state='consumed',provider_outcome='stored',updated_at=now() WHERE id=_op.id;
   IF _product='create_card' THEN UPDATE public.user_card_attempt_sessions SET card_id=_op.id,updated_at=now() WHERE id=_session_id AND closed_at IS NULL; END IF;
   _op.state:='consumed';
  END IF;
  IF _op.state NOT IN ('consumed','released') AND _op.input_hash<>_input_hash THEN RETURN jsonb_build_object('ok',false,'error','request_conflict'); END IF;
  IF _op.state='reserved' AND _op.reserved_until<=now() THEN
   IF _closed IS NOT NULL THEN
    UPDATE public.image_attempt_reservations SET state='released',error_code='order_closed',updated_at=now() WHERE id=_op.id;
    IF _product='create_card' THEN UPDATE public.user_card_attempt_sessions SET attempts_used=attempts_used-1,updated_at=now() WHERE id=_session_id AND attempts_used>0; END IF;
    RETURN jsonb_build_object('ok',true,'fresh',false,'id',_op.id,'state','released','error','order_closed');
   END IF;
   UPDATE public.image_attempt_reservations SET claim_token=gen_random_uuid(),reserved_until=now()+interval '5 minutes',updated_at=now() WHERE id=_op.id RETURNING * INTO _op;
   RETURN jsonb_build_object('ok',true,'fresh',true,'id',_op.id,'state',_op.state,'claimToken',_op.claim_token);
  END IF;
  RETURN jsonb_build_object('ok',true,'fresh',false,'id',_op.id,'state',_op.state,'error',_op.error_code);
 END IF;
 IF _closed IS NOT NULL THEN RETURN jsonb_build_object('ok',false,'error','attempt_limit'); END IF;
 SELECT * INTO _active FROM public.image_attempt_reservations WHERE user_id=_user_id AND product=_product AND session_key=_session_key AND state IN ('reserved','submitting','uncertain') FOR UPDATE;
 IF FOUND THEN
  IF _active.input_hash=_input_hash THEN
   INSERT INTO public.image_attempt_reservations(user_id,product,session_key,request_id,input_hash,state,duplicate_of,error_code) VALUES(_user_id,_product,_session_key,_request_id,_input_hash,'released',_active.id,'generation_duplicate');
   RETURN jsonb_build_object('ok',true,'fresh',false,'id',_active.id,'state',_active.state,'error',_active.error_code);
  END IF;
  -- Persist a rejection too: retrying that same ID must never later submit paid work.
  INSERT INTO public.image_attempt_reservations(user_id,product,session_key,request_id,input_hash,state,error_code) VALUES(_user_id,_product,_session_key,_request_id,_input_hash,'released','generation_busy');
  RETURN jsonb_build_object('ok',false,'error','generation_busy');
 END IF;
 IF _used>=_allowed THEN RETURN jsonb_build_object('ok',false,'error','attempt_limit'); END IF;
 INSERT INTO public.image_attempt_reservations(user_id,product,session_key,request_id,input_hash) VALUES(_user_id,_product,_session_key,_request_id,_input_hash) RETURNING * INTO _op;
 IF _product='create_card' THEN UPDATE public.user_card_attempt_sessions SET attempts_used=attempts_used+1,updated_at=now() WHERE id=_session_id;
 ELSE UPDATE public.live_card_attempt_sessions SET attempts_used=attempts_used+1,updated_at=now() WHERE id=_session_id; END IF;
 RETURN jsonb_build_object('ok',true,'fresh',true,'id',_op.id,'state',_op.state,'claimToken',_op.claim_token);
END $$;