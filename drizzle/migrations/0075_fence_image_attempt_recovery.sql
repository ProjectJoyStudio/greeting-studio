ALTER TABLE public.image_attempt_reservations ADD COLUMN claim_token uuid NOT NULL DEFAULT gen_random_uuid(), ADD COLUMN reserved_until timestamptz NOT NULL DEFAULT (now() + interval '5 minutes'), ADD COLUMN diagnostics jsonb NOT NULL DEFAULT '[]'::jsonb;
CREATE OR REPLACE FUNCTION public.reserve_image_attempt(_user_id uuid, _product text, _session_key text, _request_id uuid, _input_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE _session_id uuid; _used integer; _allowed integer; _closed timestamptz; _op public.image_attempt_reservations%ROWTYPE; _exists boolean;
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
  IF _product='create_card' THEN SELECT EXISTS(SELECT 1 FROM public.user_greeting_cards WHERE id=_op.id AND user_id=_user_id AND attempt_session_key=_session_key AND storage_path IS NOT NULL) INTO _exists;
  ELSE SELECT EXISTS(SELECT 1 FROM public.live_greeting_cards WHERE id=_op.id AND user_id=_user_id AND session_id=_session_key AND storage_path IS NOT NULL) INTO _exists; END IF;
  IF _exists AND _op.state IN ('reserved','submitting','uncertain') THEN
   UPDATE public.image_attempt_reservations SET state='consumed',provider_outcome='stored',updated_at=now() WHERE id=_op.id;
   IF _product='create_card' THEN UPDATE public.user_card_attempt_sessions SET card_id=_op.id,updated_at=now() WHERE id=_session_id AND closed_at IS NULL; END IF;
   _op.state:='consumed';
  END IF;
  -- Stored/released requests are safely reused, never rendered with changed inputs.
  IF _op.state NOT IN ('consumed','released') AND _op.input_hash<>_input_hash THEN RETURN jsonb_build_object('ok',false,'error','request_conflict'); END IF;
  -- Reclaim ONLY pre-submission work; rotate the fence before admitting the replacement.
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
 IF EXISTS(SELECT 1 FROM public.image_attempt_reservations WHERE user_id=_user_id AND product=_product AND session_key=_session_key AND state IN ('reserved','submitting','uncertain')) THEN RETURN jsonb_build_object('ok',false,'error','generation_pending'); END IF;
 IF _used>=_allowed THEN RETURN jsonb_build_object('ok',false,'error','attempt_limit'); END IF;
 INSERT INTO public.image_attempt_reservations(user_id,product,session_key,request_id,input_hash) VALUES(_user_id,_product,_session_key,_request_id,_input_hash) RETURNING * INTO _op;
 IF _product='create_card' THEN UPDATE public.user_card_attempt_sessions SET attempts_used=attempts_used+1,updated_at=now() WHERE id=_session_id;
 ELSE UPDATE public.live_card_attempt_sessions SET attempts_used=attempts_used+1,updated_at=now() WHERE id=_session_id; END IF;
 RETURN jsonb_build_object('ok',true,'fresh',true,'id',_op.id,'state',_op.state,'claimToken',_op.claim_token);
END $$;

-- Retire the unfenced overload before adding the token-fenced implementation.
REVOKE ALL ON FUNCTION public.settle_image_attempt(uuid,uuid,text,text,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION public.settle_image_attempt(uuid,uuid,text,text,text,text,text) IS 'DEPRECATED: replaced by token-fenced eight-argument settle_image_attempt; no API execution grants.';
CREATE FUNCTION public.settle_image_attempt(_user_id uuid, _id uuid, _claim_token uuid, _action text, _provider_key text DEFAULT NULL, _provider_task_id text DEFAULT NULL, _outcome text DEFAULT NULL, _error_code text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE _op public.image_attempt_reservations%ROWTYPE; _session_id uuid; _closed timestamptz; _exists boolean;
BEGIN
 SELECT * INTO _op FROM public.image_attempt_reservations WHERE id=_id AND user_id=_user_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'reservation_not_found'; END IF;
 IF _op.product='create_card' THEN SELECT id,closed_at INTO _session_id,_closed FROM public.user_card_attempt_sessions WHERE user_id=_user_id AND session_key=_op.session_key FOR UPDATE;
 ELSE SELECT id INTO _session_id FROM public.live_card_attempt_sessions WHERE user_id=_user_id AND session_key=_op.session_key FOR UPDATE; END IF;
 IF _session_id IS NULL THEN RAISE EXCEPTION 'session_required'; END IF;
 SELECT * INTO _op FROM public.image_attempt_reservations WHERE id=_id FOR UPDATE;
 IF _claim_token IS NULL OR _op.claim_token<>_claim_token THEN RAISE EXCEPTION 'stale_attempt_claim'; END IF;
 IF _op.state IN ('consumed','released') THEN
  IF _action='submit' THEN RAISE EXCEPTION 'submission_already_started'; END IF;
  RETURN jsonb_build_object('ok',true,'state',_op.state);
 END IF;
 UPDATE public.image_attempt_reservations SET diagnostics=(
  SELECT COALESCE(jsonb_agg(value ORDER BY ordinality),'[]'::jsonb) FROM jsonb_array_elements(_op.diagnostics || jsonb_build_array(jsonb_build_object('at',now(),'action',_action,'provider',COALESCE(_provider_key,_op.provider_key),'task_id',COALESCE(_provider_task_id,_op.provider_task_id),'outcome',_outcome,'error_code',left(_error_code,80)))) WITH ORDINALITY
  WHERE ordinality>greatest(jsonb_array_length(_op.diagnostics)+1-128,0)
 ) WHERE id=_id;
 IF _action='submit' THEN
  IF _op.state<>'reserved' THEN RAISE EXCEPTION 'submission_already_started'; END IF;
  IF _closed IS NOT NULL THEN RAISE EXCEPTION 'order_closed'; END IF;
  UPDATE public.image_attempt_reservations SET state='submitting',provider_key=_provider_key,provider_task_id=_provider_task_id,provider_outcome=NULL,updated_at=now() WHERE id=_id;
 ELSIF _action='checkpoint' THEN
  IF _op.state NOT IN ('submitting','uncertain') THEN RAISE EXCEPTION 'invalid_attempt_state'; END IF;
  UPDATE public.image_attempt_reservations SET provider_task_id=COALESCE(_provider_task_id,provider_task_id),provider_outcome=_outcome,updated_at=now() WHERE id=_id;
 ELSIF _action='retry_rejected' THEN
  IF _op.state<>'submitting' OR _outcome<>'rejected' THEN RAISE EXCEPTION 'unsafe_retry'; END IF;
  UPDATE public.image_attempt_reservations SET state='reserved',reserved_until=now()+interval '5 minutes',provider_outcome='rejected',error_code=left(_error_code,80),updated_at=now() WHERE id=_id;
 ELSIF _action='consume' THEN
  IF _op.product='create_card' THEN SELECT EXISTS(SELECT 1 FROM public.user_greeting_cards WHERE id=_id AND user_id=_user_id AND attempt_session_key=_op.session_key AND storage_path IS NOT NULL) INTO _exists;
  ELSE SELECT EXISTS(SELECT 1 FROM public.live_greeting_cards WHERE id=_id AND user_id=_user_id AND session_id=_op.session_key AND storage_path IS NOT NULL) INTO _exists; END IF;
  IF NOT _exists THEN RAISE EXCEPTION 'stored_result_required'; END IF;
  UPDATE public.image_attempt_reservations SET state='consumed',provider_outcome='stored',updated_at=now() WHERE id=_id;
  IF _op.product='create_card' THEN UPDATE public.user_card_attempt_sessions SET card_id=_id,updated_at=now() WHERE id=_session_id AND closed_at IS NULL; END IF;
 ELSIF _action='release' THEN
  IF _op.state='uncertain' OR (_op.state='submitting' AND (_outcome IS NULL OR _outcome NOT IN ('rejected','failed','result_unusable'))) THEN RAISE EXCEPTION 'unsafe_release'; END IF;
  IF _op.product='create_card' THEN SELECT EXISTS(SELECT 1 FROM public.user_greeting_cards WHERE id=_id AND user_id=_user_id) INTO _exists;
  ELSE SELECT EXISTS(SELECT 1 FROM public.live_greeting_cards WHERE id=_id AND user_id=_user_id) INTO _exists; END IF;
  IF _exists THEN RAISE EXCEPTION 'stored_result_must_be_consumed'; END IF;
  IF _op.product='create_card' THEN UPDATE public.user_card_attempt_sessions SET attempts_used=attempts_used-1,updated_at=now() WHERE id=_session_id AND attempts_used>0;
  ELSE UPDATE public.live_card_attempt_sessions SET attempts_used=attempts_used-1,updated_at=now() WHERE id=_session_id AND attempts_used>0; END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'attempt_count_invalid'; END IF;
  UPDATE public.image_attempt_reservations SET state='released',provider_outcome=_outcome,error_code=left(_error_code,80),updated_at=now() WHERE id=_id;
 ELSIF _action='uncertain' THEN
  UPDATE public.image_attempt_reservations SET state='uncertain',error_code=left(_error_code,80),updated_at=now() WHERE id=_id;
 ELSE RAISE EXCEPTION 'invalid_action'; END IF;
 RETURN jsonb_build_object('ok',true,'state',(SELECT state FROM public.image_attempt_reservations WHERE id=_id));
END $$;
REVOKE ALL ON FUNCTION public.settle_image_attempt(uuid,uuid,uuid,text,text,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.settle_image_attempt(uuid,uuid,uuid,text,text,text,text,text) TO service_role;

CREATE FUNCTION public.release_unused_card_free_attempt(_user_id uuid,_session_key text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE _s public.user_card_attempt_sessions%ROWTYPE; _status public.order_status;
BEGIN
 SELECT * INTO _s FROM public.user_card_attempt_sessions WHERE user_id=_user_id AND session_key=_session_key FOR UPDATE;
 IF NOT FOUND OR NOT _s.free_grant OR _s.attempts_used>0 OR _s.closed_at IS NOT NULL THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM public.image_attempt_reservations WHERE user_id=_user_id AND product='create_card' AND session_key=_session_key AND state IN ('reserved','submitting','uncertain')) OR EXISTS(SELECT 1 FROM public.user_greeting_cards WHERE user_id=_user_id AND attempt_session_key=_session_key) THEN RETURN false; END IF;
 IF _s.free_order_id IS NOT NULL THEN
  SELECT status INTO _status FROM public.orders WHERE id=_s.free_order_id AND user_id=_user_id FOR UPDATE;
  IF NOT FOUND OR _status NOT IN ('queued','draft','failed','cancelled') THEN RETURN false; END IF;
  UPDATE public.orders SET status='failed' WHERE id=_s.free_order_id AND status IN ('queued','draft');
  UPDATE public.user_entitlements SET first_free_greeting_used=false,first_free_greeting_used_at=NULL,first_free_greeting_order_id=NULL,first_free_greeting_product_type=NULL WHERE user_id=_user_id AND first_free_greeting_order_id=_s.free_order_id;
  IF FOUND THEN INSERT INTO public.admin_audit_log(actor_user_id,action,entity_type,entity_id,new_data,request_metadata) VALUES(_user_id,'first_free_greeting.released','user_entitlement',_user_id::text,jsonb_build_object('order_id',_s.free_order_id,'reason','confirmed_image_failure'),'{}'::jsonb); END IF;
 END IF;
 UPDATE public.user_card_attempt_sessions SET free_grant=false,free_order_id=NULL,updated_at=now() WHERE id=_s.id;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.release_unused_card_free_attempt(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.release_unused_card_free_attempt(uuid,text) TO service_role;