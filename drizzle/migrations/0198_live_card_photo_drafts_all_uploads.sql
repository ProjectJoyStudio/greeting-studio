DO $mig$
DECLARE d text; n text;
BEGIN
  SELECT pg_get_functiondef('public.admin_live_order_details(uuid,uuid)'::regprocedure) INTO d;
  n := replace(d, $a$ WHERE ph.user_id = _user AND ph.status = 'ready'$a$, $b$ WHERE ph.user_id = _user$b$);
  IF n = d THEN RAISE EXCEPTION 'details_not_patched'; END IF;
  EXECUTE n;
  SELECT pg_get_functiondef('public.admin_live_orders(uuid,text,uuid,text,integer,integer)'::regprocedure) INTO d;
  n := replace(d, $a$WHERE ph.status = 'ready' AND s.session_key ~*$a$, $b$WHERE s.session_key ~*$b$);
  IF n = d THEN RAISE EXCEPTION 'list_not_patched'; END IF;
  EXECUTE n;
END $mig$;