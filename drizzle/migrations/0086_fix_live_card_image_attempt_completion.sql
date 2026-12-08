DO $mig$
DECLARE
  d text;
  n text;
  heal text := $heal$IF FOUND AND _product='live_card' AND EXISTS(SELECT 1 FROM public.live_greeting_cards WHERE id=_active.id AND user_id=_user_id AND session_id::text=_session_key AND storage_path IS NOT NULL) THEN
  -- The earlier request already has its stored picture: it is finished (and was counted once), not active.
  UPDATE public.image_attempt_reservations SET state='consumed',provider_outcome='stored',updated_at=now() WHERE id=_active.id;
  PERFORM 1 WHERE false;
 END IF;
 $heal$;
BEGIN
  -- reserve_image_attempt: uuid/text comparison + finish an already stored earlier attempt
  SELECT pg_get_functiondef('public.reserve_image_attempt(uuid,text,text,uuid,text)'::regprocedure) INTO d;
  n := replace(d, 'session_id=_session_key', 'session_id::text=_session_key');
  IF n = d THEN RAISE EXCEPTION 'reserve_image_attempt: comparison not found'; END IF;
  d := n;
  n := regexp_replace(d, '(FOR UPDATE;\s+)(IF FOUND THEN\s+IF _active\.input_hash=_input_hash THEN)', '\1' || heal || '\2');
  IF n = d THEN RAISE EXCEPTION 'reserve_image_attempt: active-attempt anchor not found'; END IF;
  EXECUTE n;

  -- settle_image_attempt (claim-token version, used by the app)
  SELECT pg_get_functiondef('public.settle_image_attempt(uuid,uuid,uuid,text,text,text,text,text)'::regprocedure) INTO d;
  n := replace(d, 'session_id=_op.session_key', 'session_id::text=_op.session_key');
  IF n = d THEN RAISE EXCEPTION 'settle_image_attempt: comparison not found'; END IF;
  EXECUTE n;

  -- settle_image_attempt (earlier version, kept consistent)
  SELECT pg_get_functiondef('public.settle_image_attempt(uuid,uuid,text,text,text,text,text)'::regprocedure) INTO d;
  n := replace(d, 'session_id=_op.session_key', 'session_id::text=_op.session_key');
  IF n = d THEN RAISE EXCEPTION 'settle_image_attempt (old): comparison not found'; END IF;
  EXECUTE n;
END
$mig$;