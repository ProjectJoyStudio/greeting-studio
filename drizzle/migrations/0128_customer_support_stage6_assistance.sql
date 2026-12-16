-- ===== Order 25, stage 6: joint customer assistance =====

-- 1. The permission. Not implied by an administrative role: only an explicit individual grant counts.
CREATE OR REPLACE FUNCTION public.support_perms() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT ARRAY['view_requests','answer_requests','view_customer_history','view_customer_projects',
    'transfer_requests','change_priority_status','close_reopen','manage_assignments',
    'view_all_customers','internal_chat','internal_notes','joint_assistance']
$$;

CREATE OR REPLACE FUNCTION public.support_can(_user uuid, _perm text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT _user IS NOT NULL AND CASE WHEN _perm = 'joint_assistance' THEN EXISTS (
      SELECT 1 FROM public.support_operators o
      WHERE o.user_id = _user AND o.active AND 'joint_assistance' = ANY(o.permissions)
        AND ('view_requests' = ANY(o.permissions) OR public.is_full_admin(_user)))
    ELSE (public.is_full_admin(_user) OR EXISTS (
      SELECT 1 FROM public.support_operators o
      WHERE o.user_id = _user AND o.active AND 'view_requests' = ANY(o.permissions) AND _perm = ANY(o.permissions)))
    END
$$;

CREATE OR REPLACE FUNCTION public.support_desk_state(_user uuid, _present boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_admin boolean := public.is_full_admin(_user);
  v_super boolean := public.is_super_admin(_user);
  v_set public.support_settings%ROWTYPE;
  v_op public.support_operators%ROWTYPE;
  v_away boolean;
  v_all boolean;
  v_products text[];
  v_counts jsonb;
  v_operator jsonb := NULL;
BEGIN
  SELECT * INTO v_set FROM public.support_settings WHERE id;
  SELECT * INTO v_op FROM public.support_operators WHERE user_id = _user;
  IF v_op.user_id IS NOT NULL AND v_op.active AND coalesce(_present, false)
     AND (v_op.last_seen_at IS NULL OR v_op.last_seen_at < now() - interval '30 seconds') THEN
    v_away := v_op.last_seen_at IS NULL OR v_op.last_seen_at < now() - make_interval(secs => v_set.presence_seconds);
    UPDATE public.support_operators SET last_seen_at = now() WHERE user_id = _user;
    v_op.last_seen_at := now();
    IF v_away AND v_op.availability = 'online' THEN PERFORM public.support_auto_assign_queue(20); END IF;
  END IF;
  IF NOT public.support_staff(_user) THEN
    RETURN jsonb_build_object('staff', false, 'admin', v_admin, 'super', v_super);
  END IF;
  v_all := public.support_sees_all(_user);
  v_products := public.support_products(_user);
  SELECT jsonb_build_object(
    'fresh', count(*) FILTER (WHERE r.assigned_to IS NULL AND (v_all OR v_products IS NULL OR r.section IS NULL OR r.section = ANY(v_products))),
    'mine', count(*) FILTER (WHERE r.assigned_to = _user AND r.status IN ('open','in_progress')),
    'waiting', count(*) FILTER (WHERE r.assigned_to = _user AND r.status = 'waiting_customer'),
    'done', count(*) FILTER (WHERE r.assigned_to = _user AND r.status IN ('resolved','closed')),
    'unread', count(*) FILTER (WHERE r.assigned_to = _user AND r.status NOT IN ('resolved','closed') AND r.customer_message_count > coalesce(s.seen_count, 0))
  ) INTO v_counts
  FROM public.support_requests r
  LEFT JOIN public.support_request_reads s ON s.request_id = r.id AND s.user_id = _user
  WHERE r.assigned_to = _user OR (r.assigned_to IS NULL AND r.status IN ('open','in_progress','waiting_customer'));
  v_counts := v_counts || jsonb_build_object('transferred',
    (SELECT count(*) FROM public.support_assignments a WHERE a.kind = 'transfer' AND (a.from_operator = _user OR a.to_operator = _user)));
  IF v_op.user_id IS NOT NULL THEN
    v_operator := jsonb_build_object(
      'active', v_op.active, 'display_name', v_op.display_name, 'job_title', v_op.job_title, 'availability', v_op.availability,
      'connected', v_op.last_seen_at IS NOT NULL AND v_op.last_seen_at > now() - make_interval(secs => v_set.presence_seconds),
      'load', public.support_operator_load(_user), 'limit', coalesce(v_op.max_active, v_set.default_max_active));
  END IF;
  RETURN jsonb_build_object(
    'staff', true, 'admin', v_admin, 'super', v_super, 'sees_all', v_all,
    -- Joint assistance is never implied by an administrative role.
    'permissions', to_jsonb(CASE WHEN v_admin
      THEN array_remove(public.support_perms(), 'joint_assistance')
        || CASE WHEN public.support_can(_user, 'joint_assistance') THEN ARRAY['joint_assistance'] ELSE '{}'::text[] END
      ELSE v_op.permissions END),
    'operator', v_operator, 'auto_assign', v_set.auto_assign, 'default_max', v_set.default_max_active, 'counts', v_counts);
END $$;

-- 2. Settings: off until the owner authorizes activation.
CREATE TABLE public.support_assist_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled boolean NOT NULL DEFAULT false,
  duration_minutes integer NOT NULL DEFAULT 15 CHECK (duration_minutes BETWEEN 5 AND 120),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
REVOKE ALL ON public.support_assist_settings FROM anon, authenticated;
GRANT ALL ON public.support_assist_settings TO service_role;
ALTER TABLE public.support_assist_settings ENABLE ROW LEVEL SECURITY;
INSERT INTO public.support_assist_settings (id) VALUES (true);

-- 3. Sessions, actions, history, live signal. Closed to browsers.
CREATE TABLE public.support_assist_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.support_requests(id),
  customer_id uuid NOT NULL,
  operator_id uuid NOT NULL,
  operator_name text NOT NULL,
  product text NOT NULL CHECK (product IN ('create_card','live_card','video_greeting','memory_book')),
  project_id uuid NOT NULL,
  purpose text NOT NULL,
  duration_minutes integer NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','declined','ended')),
  end_reason text,
  ended_by uuid,
  client_key uuid NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  request_expires_at timestamptz NOT NULL,
  consent_at timestamptz,
  started_at timestamptz,
  expires_at timestamptz,
  ended_at timestamptz,
  customer_seen_at timestamptz,
  editor_seen_at timestamptz,
  project_state jsonb NOT NULL DEFAULT '{}'::jsonb,
  state_at timestamptz,
  retention_hold boolean NOT NULL DEFAULT false,
  delete_after timestamptz,
  UNIQUE (operator_id, client_key)
);
CREATE UNIQUE INDEX support_assist_one_open_per_project ON public.support_assist_sessions (product, project_id) WHERE status IN ('pending','active');
CREATE INDEX support_assist_sessions_customer_idx ON public.support_assist_sessions (customer_id, status);
CREATE INDEX support_assist_sessions_request_idx ON public.support_assist_sessions (request_id, requested_at DESC);
CREATE INDEX support_assist_sessions_status_idx ON public.support_assist_sessions (status, requested_at DESC);
REVOKE ALL ON public.support_assist_sessions FROM anon, authenticated;
GRANT ALL ON public.support_assist_sessions TO service_role;
ALTER TABLE public.support_assist_sessions ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.support_assist_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.support_assist_sessions(id),
  seq bigint GENERATED ALWAYS AS IDENTITY,
  operator_id uuid NOT NULL,
  field text NOT NULL,
  value jsonb NOT NULL,
  base jsonb,
  status text NOT NULL DEFAULT 'sent' CHECK (status IN ('sent','applied','conflict','rejected')),
  client_key uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  UNIQUE (session_id, client_key)
);
CREATE INDEX support_assist_actions_session_idx ON public.support_assist_actions (session_id, seq);
REVOKE ALL ON public.support_assist_actions FROM anon, authenticated;
GRANT ALL ON public.support_assist_actions TO service_role;
ALTER TABLE public.support_assist_actions ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.support_assist_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  session_id uuid NOT NULL REFERENCES public.support_assist_sessions(id),
  kind text NOT NULL,
  actor_type text NOT NULL CHECK (actor_type IN ('operator','customer','admin','system')),
  actor_id uuid,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_assist_events_session_idx ON public.support_assist_events (session_id, id);
REVOKE ALL ON public.support_assist_events FROM anon, authenticated;
GRANT ALL ON public.support_assist_events TO service_role;
ALTER TABLE public.support_assist_events ENABLE ROW LEVEL SECURITY;

-- History cannot be rewritten; removal is reserved for the retention management of Order №27.
CREATE FUNCTION public.support_assist_history_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('app.support_retention', true) = 'on' THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'support_history_locked';
END $$;
REVOKE EXECUTE ON FUNCTION public.support_assist_history_guard() FROM public, anon, authenticated;
CREATE TRIGGER support_assist_events_locked BEFORE UPDATE OR DELETE ON public.support_assist_events
  FOR EACH ROW EXECUTE FUNCTION public.support_assist_history_guard();
CREATE TRIGGER support_assist_sessions_kept BEFORE DELETE ON public.support_assist_sessions
  FOR EACH ROW EXECUTE FUNCTION public.support_assist_history_guard();
CREATE TRIGGER support_assist_actions_kept BEFORE DELETE ON public.support_assist_actions
  FOR EACH ROW EXECUTE FUNCTION public.support_assist_history_guard();

CREATE TABLE public.support_assist_signals (
  session_id uuid PRIMARY KEY REFERENCES public.support_assist_sessions(id),
  customer_id uuid NOT NULL,
  operator_id uuid NOT NULL,
  rev bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_assist_signals_customer_idx ON public.support_assist_signals (customer_id);
CREATE INDEX support_assist_signals_operator_idx ON public.support_assist_signals (operator_id);
REVOKE ALL ON public.support_assist_signals FROM anon, authenticated;
GRANT SELECT ON public.support_assist_signals TO authenticated;
GRANT ALL ON public.support_assist_signals TO service_role;
ALTER TABLE public.support_assist_signals ENABLE ROW LEVEL SECURITY;
CREATE POLICY "The customer and the operator of a session hear its changes" ON public.support_assist_signals
  FOR SELECT TO authenticated
  USING (customer_id = (select auth.uid()) OR operator_id = (select auth.uid()));
ALTER PUBLICATION supabase_realtime ADD TABLE public.support_assist_signals;

-- 4. Internal helpers.
CREATE FUNCTION public.support_assist_ring(_session uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.support_assist_signals (session_id, customer_id, operator_id, rev)
  SELECT id, customer_id, operator_id, 1 FROM public.support_assist_sessions WHERE id = _session
  ON CONFLICT (session_id) DO UPDATE SET rev = public.support_assist_signals.rev + 1, updated_at = now()
$$;

CREATE FUNCTION public.support_assist_log(_session uuid, _kind text, _actor_type text, _actor uuid, _detail jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.support_assist_events (session_id, kind, actor_type, actor_id, detail)
  VALUES (_session, _kind, _actor_type, _actor, coalesce(_detail, '{}'::jsonb));
  PERFORM public.support_assist_ring(_session);
END $$;

CREATE FUNCTION public.support_assist_close(_session uuid, _reason text, _actor_type text, _actor uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.support_assist_sessions SET
    status = CASE WHEN _reason = 'declined' THEN 'declined' ELSE 'ended' END,
    ended_at = now(), end_reason = _reason, ended_by = _actor
  WHERE id = _session AND status IN ('pending','active');
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE public.support_assist_actions SET status = 'rejected', resolved_at = now() WHERE session_id = _session AND status = 'sent';
  PERFORM public.support_assist_log(_session, 'ended', _actor_type, _actor, jsonb_build_object('reason', _reason));
END $$;

/** Locks the session and ends it when it may not continue. Callers must not raise afterwards when it was ended here. */
CREATE FUNCTION public.support_assist_check(_session uuid) RETURNS public.support_assist_sessions
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  s public.support_assist_sessions%ROWTYPE;
  v_enabled boolean;
  v_reason text;
BEGIN
  SELECT * INTO s FROM public.support_assist_sessions WHERE id = _session FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF s.status NOT IN ('pending','active') THEN RETURN s; END IF;
  SELECT enabled INTO v_enabled FROM public.support_assist_settings WHERE id;
  v_reason := CASE
    WHEN NOT coalesce(v_enabled, false) THEN 'disabled'
    WHEN NOT public.support_can(s.operator_id, 'joint_assistance') THEN 'permission_revoked'
    WHEN s.status = 'pending' AND s.request_expires_at <= now() THEN 'request_expired'
    WHEN s.status = 'active' AND s.expires_at <= now() THEN 'expired'
    WHEN s.status = 'active' AND (s.customer_seen_at IS NULL OR s.customer_seen_at < now() - interval '60 seconds') THEN 'customer_absent'
  END;
  IF v_reason IS NOT NULL THEN
    PERFORM public.support_assist_close(s.id, v_reason, 'system', NULL);
    SELECT * INTO s FROM public.support_assist_sessions WHERE id = _session;
  END IF;
  RETURN s;
END $$;

/** The only changes an operator may propose: greeting or page text and its size, colour, place, width and alignment; for a video greeting four texts. */
CREATE FUNCTION public.support_assist_valid(_product text, _field text, _value jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE
  f text := _field;
  t text := jsonb_typeof(_value);
  v text := _value #>> '{}';
  mx integer;
BEGIN
  IF _field IS NULL OR _value IS NULL THEN RETURN false; END IF;
  IF _product = 'video_greeting' THEN
    mx := CASE f WHEN 'recipient' THEN 120 WHEN 'occasion' THEN 120 WHEN 'scene' THEN 4000 WHEN 'greeting' THEN 2000 END;
    RETURN mx IS NOT NULL AND t = 'string' AND length(v) <= mx;
  ELSIF _product = 'memory_book' THEN
    IF f !~ '^p(-1|[0-9]{1,3})\.[A-Za-z]{1,12}$' THEN RETURN false; END IF;
    f := split_part(f, '.', 2);
    mx := 4000;
  ELSIF _product IN ('create_card','live_card') THEN
    mx := 2000;
  ELSE
    RETURN false;
  END IF;
  IF f = 'text' THEN RETURN t = 'string' AND length(v) <= mx; END IF;
  IF f IN ('fontSize','x','y','width') THEN RETURN t = 'number' AND v::numeric BETWEEN 0 AND 100; END IF;
  IF f = 'color' THEN RETURN t = 'string' AND v ~ '^#[0-9a-fA-F]{6}$'; END IF;
  IF f = 'align' THEN RETURN t = 'string' AND v IN ('left','center','right'); END IF;
  RETURN false;
END $$;

REVOKE EXECUTE ON FUNCTION public.support_assist_ring(uuid) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.support_assist_log(uuid, text, text, uuid, jsonb) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.support_assist_close(uuid, text, text, uuid) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.support_assist_check(uuid) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.support_assist_check(uuid) TO service_role;

-- 5. Operator: ask for assistance from an existing conversation.
CREATE FUNCTION public.support_assist_request(_request uuid, _project uuid, _purpose text, _key uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  r public.support_requests%ROWTYPE;
  v_set public.support_assist_settings%ROWTYPE;
  v_purpose text := left(btrim(regexp_replace(coalesce(_purpose, ''), '\s+', ' ', 'g')), 300);
  v_id uuid;
  v_ok boolean;
  v_name text;
BEGIN
  IF v_uid IS NULL OR NOT public.support_can(v_uid, 'joint_assistance') THEN RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501'; END IF;
  IF _key IS NULL OR _project IS NULL OR length(v_purpose) < 3 THEN RAISE EXCEPTION 'support_invalid'; END IF;
  SELECT id INTO v_id FROM public.support_assist_sessions WHERE operator_id = v_uid AND client_key = _key;
  IF v_id IS NOT NULL THEN RETURN jsonb_build_object('session_id', v_id); END IF;
  SELECT * INTO v_set FROM public.support_assist_settings WHERE id;
  IF NOT coalesce(v_set.enabled, false) THEN RAISE EXCEPTION 'support_disabled'; END IF;
  SELECT * INTO r FROM public.support_requests WHERE id = _request FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'support_not_found'; END IF;
  IF r.status = 'closed' THEN RAISE EXCEPTION 'support_closed'; END IF;
  IF r.assigned_to IS DISTINCT FROM v_uid AND NOT public.is_full_admin(v_uid) THEN RAISE EXCEPTION 'support_not_assigned'; END IF;
  -- Only a live project of this very customer, in the product the request is about.
  v_ok := CASE r.section
    WHEN 'create_card' THEN EXISTS (SELECT 1 FROM public.user_greeting_cards p WHERE p.id = _project AND p.user_id = r.user_id AND p.deleted_at IS NULL AND p.delivered_at IS NULL)
    WHEN 'live_card' THEN EXISTS (SELECT 1 FROM public.live_card_animations p WHERE p.id = _project AND p.user_id = r.user_id AND p.deleted_at IS NULL AND p.delivered_at IS NULL)
    WHEN 'video_greeting' THEN EXISTS (SELECT 1 FROM public.pvg_projects p WHERE p.id = _project AND p.user_id = r.user_id AND p.deleted_at IS NULL AND p.delivered_at IS NULL)
    WHEN 'memory_book' THEN EXISTS (SELECT 1 FROM public.memory_book_projects p WHERE p.id = _project AND p.user_id = r.user_id)
    ELSE false END;
  IF NOT coalesce(v_ok, false) THEN RAISE EXCEPTION 'support_target'; END IF;
  IF EXISTS (SELECT 1 FROM public.support_assist_sessions WHERE product = r.section AND project_id = _project AND status IN ('pending','active')) THEN
    RAISE EXCEPTION 'support_taken';
  END IF;
  SELECT display_name INTO v_name FROM public.support_operators WHERE user_id = v_uid;
  INSERT INTO public.support_assist_sessions (request_id, customer_id, operator_id, operator_name, product, project_id, purpose, duration_minutes, client_key, request_expires_at)
  VALUES (r.id, r.user_id, v_uid, coalesce(v_name, 'Project Joy Support'), r.section, _project, v_purpose, v_set.duration_minutes, _key, now() + interval '15 minutes')
  RETURNING id INTO v_id;
  PERFORM public.support_assist_log(v_id, 'requested', 'operator', v_uid,
    jsonb_build_object('product', r.section, 'project', _project, 'purpose', v_purpose, 'minutes', v_set.duration_minutes));
  -- The customer's open conversation hears a change of its request and then shows the question.
  UPDATE public.support_requests SET updated_at = now() WHERE id = r.id;
  RETURN jsonb_build_object('session_id', v_id);
END $$;

-- 6. Customer: accept or decline. The session exists as a working session only after this.
CREATE FUNCTION public.support_assist_decide(_session uuid, _accept boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  s public.support_assist_sessions%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR _accept IS NULL THEN RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.support_assist_sessions WHERE id = _session AND customer_id = v_uid) THEN
    RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501';
  END IF;
  s := public.support_assist_check(_session);
  IF s.status <> 'pending' THEN RETURN jsonb_build_object('status', s.status, 'reason', s.end_reason); END IF;
  IF _accept THEN
    UPDATE public.support_assist_sessions SET status = 'active', consent_at = now(), started_at = now(),
      expires_at = now() + make_interval(mins => duration_minutes), customer_seen_at = now()
    WHERE id = s.id;
    PERFORM public.support_assist_log(s.id, 'accepted', 'customer', v_uid, jsonb_build_object('minutes', s.duration_minutes));
    RETURN jsonb_build_object('status', 'active');
  END IF;
  PERFORM public.support_assist_close(s.id, 'declined', 'customer', v_uid);
  RETURN jsonb_build_object('status', 'declined');
END $$;

-- 7. Customer: presence, the few fields of the open editor, and the changes waiting to be applied there.
CREATE FUNCTION public.support_assist_presence(_session uuid, _state jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  s public.support_assist_sessions%ROWTYPE;
  v_changed boolean;
BEGIN
  IF v_uid IS NULL OR NOT EXISTS (SELECT 1 FROM public.support_assist_sessions WHERE id = _session AND customer_id = v_uid) THEN
    RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501';
  END IF;
  IF _state IS NOT NULL AND (jsonb_typeof(_state) <> 'object' OR pg_column_size(_state) > 30000) THEN RAISE EXCEPTION 'support_invalid'; END IF;
  s := public.support_assist_check(_session);
  IF s.status <> 'active' THEN RETURN jsonb_build_object('status', s.status, 'reason', s.end_reason); END IF;
  v_changed := _state IS NOT NULL AND (_state IS DISTINCT FROM s.project_state OR s.editor_seen_at IS NULL OR s.editor_seen_at < now() - interval '60 seconds');
  UPDATE public.support_assist_sessions SET
    customer_seen_at = now(),
    editor_seen_at = CASE WHEN _state IS NULL THEN editor_seen_at ELSE now() END,
    project_state = coalesce(_state, project_state),
    state_at = CASE WHEN v_changed THEN now() ELSE state_at END
  WHERE id = s.id;
  IF v_changed THEN PERFORM public.support_assist_ring(s.id); END IF;
  RETURN jsonb_build_object('status', 'active', 'expires_at', s.expires_at, 'actions', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', a.id, 'field', a.field, 'value', a.value, 'base', a.base) ORDER BY a.seq)
    FROM public.support_assist_actions a WHERE a.session_id = s.id AND a.status = 'sent'), '[]'::jsonb));
END $$;

-- 8. Operator: propose one permitted change. Everything is checked again on every call.
CREATE FUNCTION public.support_assist_act(_session uuid, _key uuid, _field text, _value jsonb, _base jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  s public.support_assist_sessions%ROWTYPE;
  v_id uuid;
BEGIN
  IF v_uid IS NULL OR _key IS NULL OR NOT EXISTS (SELECT 1 FROM public.support_assist_sessions WHERE id = _session AND operator_id = v_uid) THEN
    RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501';
  END IF;
  s := public.support_assist_check(_session);
  IF s.status <> 'active' THEN RETURN jsonb_build_object('status', s.status, 'reason', s.end_reason); END IF;
  SELECT id INTO v_id FROM public.support_assist_actions WHERE session_id = s.id AND client_key = _key;
  IF v_id IS NOT NULL THEN RETURN jsonb_build_object('status', 'active', 'action_id', v_id); END IF;
  IF NOT public.support_assist_valid(s.product, _field, _value) OR pg_column_size(coalesce(_base, 'null'::jsonb)) > 20000 THEN RAISE EXCEPTION 'support_invalid'; END IF;
  -- Nothing is applied behind the customer's back: their editor with this project must be open right now.
  IF s.editor_seen_at IS NULL OR s.editor_seen_at < now() - interval '60 seconds' THEN RAISE EXCEPTION 'support_not_open'; END IF;
  IF (SELECT count(*) FROM public.support_assist_actions WHERE session_id = s.id AND status = 'sent') >= 20 THEN RAISE EXCEPTION 'support_limit'; END IF;
  INSERT INTO public.support_assist_actions (session_id, operator_id, field, value, base, client_key)
  VALUES (s.id, v_uid, _field, _value, _base, _key) RETURNING id INTO v_id;
  PERFORM public.support_assist_log(s.id, 'action_sent', 'operator', v_uid, jsonb_build_object('action', v_id, 'field', _field));
  RETURN jsonb_build_object('status', 'active', 'action_id', v_id);
END $$;

-- 9. Customer's editor: the change was applied, or refused because the customer had changed the field meanwhile.
CREATE FUNCTION public.support_assist_ack(_session uuid, _action uuid, _applied boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_field text;
BEGIN
  IF v_uid IS NULL OR _applied IS NULL OR NOT EXISTS (SELECT 1 FROM public.support_assist_sessions WHERE id = _session AND customer_id = v_uid) THEN
    RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501';
  END IF;
  UPDATE public.support_assist_actions SET status = CASE WHEN _applied THEN 'applied' ELSE 'conflict' END, resolved_at = now()
  WHERE id = _action AND session_id = _session AND status = 'sent' RETURNING field INTO v_field;
  IF v_field IS NULL THEN RETURN jsonb_build_object('recorded', false); END IF;
  PERFORM public.support_assist_log(_session, CASE WHEN _applied THEN 'action_applied' ELSE 'action_conflict' END, 'customer', v_uid,
    jsonb_build_object('action', _action, 'field', v_field));
  RETURN jsonb_build_object('recorded', true);
END $$;

-- 10. Either participant stops the session; an administrator can end any session at once.
CREATE FUNCTION public.support_assist_end(_session uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  s public.support_assist_sessions%ROWTYPE;
BEGIN
  SELECT * INTO s FROM public.support_assist_sessions WHERE id = _session FOR UPDATE;
  IF v_uid IS NULL OR NOT FOUND OR v_uid NOT IN (s.customer_id, s.operator_id) THEN RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501'; END IF;
  IF v_uid = s.customer_id THEN
    PERFORM public.support_assist_close(s.id, CASE WHEN s.status = 'pending' THEN 'declined' ELSE 'customer_stopped' END, 'customer', v_uid);
  ELSE
    PERFORM public.support_assist_close(s.id, CASE WHEN s.status = 'pending' THEN 'cancelled' ELSE 'operator_stopped' END, 'operator', v_uid);
  END IF;
  RETURN jsonb_build_object('ended', true);
END $$;

CREATE FUNCTION public.support_assist_terminate(_session uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL OR NOT public.is_full_admin(v_uid) THEN RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501'; END IF;
  PERFORM 1 FROM public.support_assist_sessions WHERE id = _session FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'support_not_found'; END IF;
  PERFORM public.support_assist_close(_session, 'admin_terminated', 'admin', v_uid);
  RETURN jsonb_build_object('ended', true);
END $$;

CREATE FUNCTION public.support_assist_settings_save(_enabled boolean, _minutes integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_before jsonb;
  r record;
BEGIN
  IF v_uid IS NULL OR NOT public.is_full_admin(v_uid) THEN RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501'; END IF;
  IF _enabled IS NULL OR _minutes IS NULL OR _minutes NOT BETWEEN 5 AND 120 THEN RAISE EXCEPTION 'support_invalid'; END IF;
  SELECT jsonb_build_object('enabled', enabled, 'duration_minutes', duration_minutes) INTO v_before FROM public.support_assist_settings WHERE id FOR UPDATE;
  UPDATE public.support_assist_settings SET enabled = _enabled, duration_minutes = _minutes, updated_at = now(), updated_by = v_uid WHERE id;
  IF NOT _enabled THEN
    FOR r IN SELECT id FROM public.support_assist_sessions WHERE status IN ('pending','active') FOR UPDATE LOOP
      PERFORM public.support_assist_close(r.id, 'disabled', 'admin', v_uid);
    END LOOP;
  END IF;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (v_uid, 'support.assist_settings_updated', 'support_assist_settings', 'global', v_before,
    jsonb_build_object('enabled', _enabled, 'duration_minutes', _minutes));
END $$;

-- 11. Customer: own open questions and sessions (checked, so an expired one is never shown as running).
CREATE FUNCTION public.support_assist_mine() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  r record;
BEGIN
  IF v_uid IS NULL THEN RETURN '[]'::jsonb; END IF;
  FOR r IN SELECT id FROM public.support_assist_sessions WHERE customer_id = v_uid AND status IN ('pending','active') LOOP
    PERFORM public.support_assist_check(r.id);
  END LOOP;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', s.id, 'request_id', s.request_id, 'operator_name', s.operator_name, 'product', s.product,
      'project_id', s.project_id, 'purpose', s.purpose, 'minutes', s.duration_minutes, 'status', s.status, 'expires_at', s.expires_at) ORDER BY s.requested_at)
    FROM public.support_assist_sessions s WHERE s.customer_id = v_uid AND s.status IN ('pending','active')), '[]'::jsonb);
END $$;

REVOKE EXECUTE ON FUNCTION public.support_assist_request(uuid, uuid, text, uuid) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.support_assist_decide(uuid, boolean) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.support_assist_presence(uuid, jsonb) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.support_assist_act(uuid, uuid, text, jsonb, jsonb) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.support_assist_ack(uuid, uuid, boolean) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.support_assist_end(uuid) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.support_assist_terminate(uuid) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.support_assist_settings_save(boolean, integer) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.support_assist_mine() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.support_assist_request(uuid, uuid, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.support_assist_decide(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.support_assist_presence(uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.support_assist_act(uuid, uuid, text, jsonb, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.support_assist_ack(uuid, uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.support_assist_end(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.support_assist_terminate(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.support_assist_settings_save(boolean, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.support_assist_mine() TO authenticated;