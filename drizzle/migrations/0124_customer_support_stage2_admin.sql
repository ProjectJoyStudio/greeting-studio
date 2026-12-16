ALTER TABLE public.support_requests ADD COLUMN first_response_at timestamptz;
GRANT SELECT (first_response_at) ON public.support_requests TO authenticated;

-- Customers do not need the staff member's ID on a message.
REVOKE SELECT (author_id) ON public.support_messages FROM authenticated;

-- The one rule for "may work with customer support". Order 22 extends it with operator permissions.
CREATE FUNCTION public.support_staff(_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT _user IS NOT NULL AND public.is_full_admin(_user)
$$;
REVOKE EXECUTE ON FUNCTION public.support_staff(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.support_staff(uuid) TO authenticated, service_role;

-- Live updates are delivered under this rule: a customer hears about own requests, staff about all.
DROP POLICY "Customers read their own support requests" ON public.support_requests;
CREATE POLICY "Customers read own requests, support staff read all" ON public.support_requests
  FOR SELECT TO authenticated
  USING (user_id = (select auth.uid()) OR (select public.support_staff((select auth.uid()))));

ALTER PUBLICATION supabase_realtime ADD TABLE public.support_requests;

-- A staff reply. The same key never creates a second message.
CREATE FUNCTION public.support_admin_send_message(_request uuid, _key uuid, _body text, _with_files boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_body text := coalesce(btrim(_body), '');
  v_request public.support_requests%ROWTYPE;
  v_message uuid;
  v_status text;
BEGIN
  IF NOT public.support_staff(v_uid) THEN RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501'; END IF;
  IF _key IS NULL THEN RAISE EXCEPTION 'support_invalid'; END IF;
  SELECT * INTO v_request FROM public.support_requests WHERE id = _request FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'support_not_found'; END IF;

  SELECT id INTO v_message FROM public.support_messages WHERE request_id = v_request.id AND client_key = _key;
  IF v_message IS NOT NULL THEN
    RETURN jsonb_build_object('message_id', v_message, 'status', v_request.status);
  END IF;
  IF v_request.status = 'closed' THEN RAISE EXCEPTION 'support_closed'; END IF;
  IF length(v_body) > 4000 OR (v_body = '' AND NOT coalesce(_with_files, false)) THEN RAISE EXCEPTION 'support_invalid'; END IF;

  INSERT INTO public.support_messages (request_id, author_type, author_id, body, client_key)
  VALUES (v_request.id, 'operator', v_uid, v_body, _key)
  RETURNING id INTO v_message;

  v_status := 'waiting_customer';
  IF v_request.status <> v_status THEN
    INSERT INTO public.support_status_history (request_id, from_status, to_status, actor_type, actor_id)
    VALUES (v_request.id, v_request.status, v_status, 'operator', v_uid);
  END IF;
  UPDATE public.support_requests SET
    status = v_status, closed_at = NULL, closed_by_type = NULL,
    first_response_at = coalesce(first_response_at, now()),
    message_count = message_count + 1, customer_unread_count = customer_unread_count + 1, staff_unread_count = 0,
    last_message_at = now(), last_message_preview = left(v_body, 160), last_author_type = 'operator', updated_at = now()
  WHERE id = v_request.id;
  RETURN jsonb_build_object('message_id', v_message, 'status', v_status);
END $$;

-- Status change, closing and reopening by staff, with history.
CREATE FUNCTION public.support_admin_set_status(_request uuid, _status text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_request public.support_requests%ROWTYPE;
  v_done boolean := _status IN ('resolved', 'closed');
BEGIN
  IF NOT public.support_staff(v_uid) THEN RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501'; END IF;
  IF _status IS NULL OR _status NOT IN ('open','in_progress','waiting_customer','resolved','closed') THEN RAISE EXCEPTION 'support_invalid'; END IF;
  SELECT * INTO v_request FROM public.support_requests WHERE id = _request FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'support_not_found'; END IF;
  IF v_request.status = _status THEN RETURN _status; END IF;
  UPDATE public.support_requests SET
    status = _status,
    closed_at = CASE WHEN v_done THEN now() ELSE NULL END,
    closed_by_type = CASE WHEN v_done THEN 'operator' ELSE NULL END,
    updated_at = now()
  WHERE id = v_request.id;
  INSERT INTO public.support_status_history (request_id, from_status, to_status, actor_type, actor_id)
  VALUES (v_request.id, v_request.status, _status, 'operator', v_uid);
  RETURN _status;
END $$;

CREATE FUNCTION public.support_admin_mark_read(_request uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.support_staff(auth.uid()) THEN RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501'; END IF;
  UPDATE public.support_requests SET staff_unread_count = 0 WHERE id = _request AND staff_unread_count > 0;
END $$;

REVOKE EXECUTE ON FUNCTION public.support_admin_send_message(uuid, uuid, text, boolean) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.support_admin_set_status(uuid, text) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.support_admin_mark_read(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.support_admin_send_message(uuid, uuid, text, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.support_admin_set_status(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.support_admin_mark_read(uuid) TO authenticated, service_role;

-- Counters for the landing page. Server-only.
CREATE FUNCTION public.support_admin_overview() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'fresh', count(*) FILTER (WHERE status = 'open' AND first_response_at IS NULL),
    'active', count(*) FILTER (WHERE status IN ('open', 'in_progress')),
    'waiting', count(*) FILTER (WHERE status = 'waiting_customer'),
    'done', count(*) FILTER (WHERE status IN ('resolved', 'closed')),
    'unread', count(*) FILTER (WHERE staff_unread_count > 0)
  ) FROM public.support_requests
$$;

-- Customers that have support requests, found by User ID or by a request reference. Server-only.
CREATE FUNCTION public.support_admin_customers(_user uuid, _reference text, _limit integer, _offset integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH grouped AS (
    SELECT r.user_id,
      count(*) AS requests,
      count(*) FILTER (WHERE r.status IN ('open', 'in_progress', 'waiting_customer')) AS active,
      coalesce(sum(r.staff_unread_count), 0) AS unread,
      max(r.last_message_at) AS last_at,
      (array_agg(r.language ORDER BY r.created_at DESC))[1] AS language
    FROM public.support_requests r
    WHERE (_user IS NULL OR r.user_id = _user)
      AND (_reference IS NULL OR r.user_id IN (SELECT user_id FROM public.support_requests WHERE reference = _reference))
    GROUP BY r.user_id
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM grouped),
    'rows', coalesce((SELECT jsonb_agg(to_jsonb(page)) FROM (
      SELECT * FROM grouped ORDER BY last_at DESC, user_id
      LIMIT least(greatest(coalesce(_limit, 25), 1), 100) OFFSET greatest(coalesce(_offset, 0), 0)
    ) page), '[]'::jsonb)
  )
$$;

REVOKE EXECUTE ON FUNCTION public.support_admin_overview() FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.support_admin_customers(uuid, text, integer, integer) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.support_admin_overview() TO service_role;
GRANT EXECUTE ON FUNCTION public.support_admin_customers(uuid, text, integer, integer) TO service_role;

CREATE INDEX support_status_history_recent_idx ON public.support_status_history (created_at DESC, id DESC);