-- ===== Structures =====
CREATE TABLE public.support_operators (
  user_id uuid PRIMARY KEY,
  employee_name text NOT NULL,
  display_name text NOT NULL,
  job_title text,
  active boolean NOT NULL DEFAULT true,
  permissions text[] NOT NULL DEFAULT '{}',
  products text[] NOT NULL DEFAULT '{}',
  max_active integer CHECK (max_active IS NULL OR max_active BETWEEN 1 AND 1000),
  availability text NOT NULL DEFAULT 'offline' CHECK (availability IN ('online','busy','break','offline')),
  last_seen_at timestamptz,
  last_assigned_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  deactivated_at timestamptz
);
COMMENT ON COLUMN public.support_operators.products IS 'Product sections the operator works with; empty = every product.';
COMMENT ON COLUMN public.support_operators.max_active IS 'Personal limit of simultaneous requests; NULL = support_settings.default_max_active.';

CREATE TABLE public.support_operator_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id uuid,
  actor_id uuid,
  action text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_operator_events_operator_idx ON public.support_operator_events (operator_id, created_at DESC);

CREATE TABLE public.support_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  auto_assign boolean NOT NULL DEFAULT false,
  default_max_active integer NOT NULL DEFAULT 5 CHECK (default_max_active BETWEEN 1 AND 1000),
  presence_seconds integer NOT NULL DEFAULT 180 CHECK (presence_seconds BETWEEN 60 AND 3600),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
INSERT INTO public.support_settings (id) VALUES (true);

CREATE TABLE public.support_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.support_requests(id),
  from_operator uuid,
  to_operator uuid,
  kind text NOT NULL CHECK (kind IN ('accepted','manual','auto','transfer','unassigned','released','priority')),
  detail text,
  actor_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_assignments_request_idx ON public.support_assignments (request_id, created_at DESC);
CREATE INDEX support_assignments_from_idx ON public.support_assignments (from_operator, created_at DESC) WHERE kind = 'transfer';
CREATE INDEX support_assignments_to_idx ON public.support_assignments (to_operator, created_at DESC) WHERE kind = 'transfer';

CREATE TABLE public.support_request_reads (
  request_id uuid NOT NULL REFERENCES public.support_requests(id),
  user_id uuid NOT NULL,
  seen_count integer NOT NULL DEFAULT 0,
  read_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (request_id, user_id)
);

ALTER TABLE public.support_operators ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_operator_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_request_reads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.support_operators, public.support_operator_events, public.support_settings, public.support_assignments, public.support_request_reads FROM anon, authenticated;
GRANT ALL ON public.support_operators, public.support_operator_events, public.support_settings, public.support_assignments, public.support_request_reads TO service_role;

ALTER TABLE public.support_requests ADD COLUMN customer_message_count integer NOT NULL DEFAULT 0;
UPDATE public.support_requests r SET customer_message_count =
  (SELECT count(*) FROM public.support_messages m WHERE m.request_id = r.id AND m.author_type = 'customer' AND NOT m.internal)
WHERE r.id IS NOT NULL;
ALTER TABLE public.support_requests ADD CONSTRAINT support_requests_priority_check CHECK (priority IN ('low','normal','high','urgent'));
COMMENT ON COLUMN public.support_requests.staff_unread_count IS 'DEPRECATED: replaced by customer_message_count with support_request_reads (individual unread tracking).';
CREATE INDEX support_requests_unassigned_idx ON public.support_requests (created_at) WHERE assigned_to IS NULL AND status IN ('open','in_progress','waiting_customer');
CREATE INDEX support_requests_assignee_status_idx ON public.support_requests (assigned_to, status) WHERE assigned_to IS NOT NULL;

-- ===== Rights =====
-- The list of individual permissions. A later support feature adds its key here.
CREATE FUNCTION public.support_perms() RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT ARRAY['view_requests','answer_requests','view_customer_history','view_customer_projects',
    'transfer_requests','change_priority_status','close_reopen','manage_assignments']
$$;

-- Admin and Super Admin hold every support permission; an active operator holds what was granted, and nothing without "view_requests".
CREATE FUNCTION public.support_can(_user uuid, _perm text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT _user IS NOT NULL AND (public.is_full_admin(_user) OR EXISTS (
    SELECT 1 FROM public.support_operators o
    WHERE o.user_id = _user AND o.active AND 'view_requests' = ANY(o.permissions) AND _perm = ANY(o.permissions)))
$$;

CREATE OR REPLACE FUNCTION public.support_staff(_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.support_can(_user, 'view_requests')
$$;

CREATE FUNCTION public.support_sees_all(_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT _user IS NOT NULL AND (public.is_full_admin(_user) OR public.support_can(_user, 'manage_assignments'))
$$;

-- NULL = every product.
CREATE FUNCTION public.support_products(_user uuid) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN public.is_full_admin(_user) THEN NULL
    ELSE (SELECT CASE WHEN cardinality(o.products) = 0 THEN NULL ELSE o.products END FROM public.support_operators o WHERE o.user_id = _user AND o.active) END
$$;

CREATE FUNCTION public.support_in_scope(_user uuid, _section text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_full_admin(_user) OR EXISTS (
    SELECT 1 FROM public.support_operators o
    WHERE o.user_id = _user AND o.active AND (cardinality(o.products) = 0 OR _section IS NULL OR _section = ANY(o.products)))
$$;

CREATE FUNCTION public.support_can_open(_user uuid, _request uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.support_staff(_user) AND EXISTS (
    SELECT 1 FROM public.support_requests r WHERE r.id = _request AND (
      public.support_sees_all(_user)
      OR r.assigned_to = _user
      OR (r.assigned_to IS NULL AND public.support_in_scope(_user, r.section))
      OR public.support_can(_user, 'view_customer_history')))
$$;

REVOKE EXECUTE ON FUNCTION public.support_perms() FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.support_can(uuid, text) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.support_sees_all(uuid) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.support_products(uuid) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.support_in_scope(uuid, text) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.support_can_open(uuid, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.support_perms() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.support_can(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.support_sees_all(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.support_products(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.support_in_scope(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.support_can_open(uuid, uuid) TO authenticated, service_role;

-- Live updates follow the same rule: a customer hears about own requests, staff about requests they may open.
DROP POLICY "Customers read own requests, support staff read all" ON public.support_requests;
CREATE POLICY "Customers read own requests, support staff read permitted" ON public.support_requests
  FOR SELECT TO authenticated
  USING (user_id = (select auth.uid())
    OR ((select public.support_staff((select auth.uid()))) AND public.support_can_open((select auth.uid()), id)));

-- ===== Internal helpers (server only) =====
CREATE FUNCTION public.support_message_counted() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.author_type = 'customer' AND NOT NEW.internal THEN
    UPDATE public.support_requests SET customer_message_count = customer_message_count + 1 WHERE id = NEW.request_id;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER support_message_counted AFTER INSERT ON public.support_messages
  FOR EACH ROW EXECUTE FUNCTION public.support_message_counted();

CREATE FUNCTION public.support_operator_load(_user uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT count(*)::integer FROM public.support_requests WHERE assigned_to = _user AND status IN ('open','in_progress','waiting_customer')
$$;
CREATE FUNCTION public.support_operator_limit(_user uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT max_active FROM public.support_operators WHERE user_id = _user), (SELECT default_max_active FROM public.support_settings WHERE id))
$$;
-- May requests be given to this account at all?
CREATE FUNCTION public.support_operator_eligible(_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.support_operators o
    WHERE o.user_id = _user AND o.active AND o.permissions @> ARRAY['view_requests','answer_requests'])
$$;

CREATE FUNCTION public.support_set_assignee(_request uuid, _from uuid, _to uuid, _kind text, _actor uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.support_requests SET assigned_to = _to, assigned_at = CASE WHEN _to IS NULL THEN NULL ELSE now() END, updated_at = now()
  WHERE id = _request;
  INSERT INTO public.support_assignments (request_id, from_operator, to_operator, kind, actor_id)
  VALUES (_request, _from, _to, _kind, _actor);
  IF _to IS NOT NULL THEN
    UPDATE public.support_operators SET last_assigned_at = now() WHERE user_id = _to;
  END IF;
END $$;

-- Gives one unassigned request to the least loaded available operator; leaves it in the queue when nobody is eligible.
CREATE FUNCTION public.support_auto_assign(_request uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_set public.support_settings%ROWTYPE;
  v_request public.support_requests%ROWTYPE;
  v_operator uuid;
BEGIN
  SELECT * INTO v_set FROM public.support_settings WHERE id;
  IF NOT coalesce(v_set.auto_assign, false) THEN RETURN NULL; END IF;
  SELECT * INTO v_request FROM public.support_requests WHERE id = _request FOR UPDATE;
  IF NOT FOUND OR v_request.assigned_to IS NOT NULL OR v_request.status IN ('resolved','closed') THEN RETURN NULL; END IF;
  SELECT o.user_id INTO v_operator
  FROM public.support_operators o
  WHERE o.active AND o.availability = 'online'
    AND o.last_seen_at > now() - make_interval(secs => v_set.presence_seconds)
    AND o.permissions @> ARRAY['view_requests','answer_requests']
    AND (cardinality(o.products) = 0 OR v_request.section IS NULL OR v_request.section = ANY(o.products))
    AND public.support_operator_load(o.user_id) < coalesce(o.max_active, v_set.default_max_active)
  ORDER BY public.support_operator_load(o.user_id), o.last_assigned_at NULLS FIRST
  LIMIT 1
  FOR UPDATE OF o SKIP LOCKED;
  IF v_operator IS NULL THEN RETURN NULL; END IF;
  PERFORM public.support_set_assignee(v_request.id, NULL, v_operator, 'auto', NULL);
  RETURN v_operator;
END $$;

CREATE FUNCTION public.support_auto_assign_queue(_limit integer DEFAULT 20) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r record;
  v_done integer := 0;
BEGIN
  IF NOT coalesce((SELECT auto_assign FROM public.support_settings WHERE id), false) THEN RETURN 0; END IF;
  FOR r IN
    SELECT id FROM public.support_requests
    WHERE assigned_to IS NULL AND status IN ('open','in_progress','waiting_customer')
    ORDER BY CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, created_at
    LIMIT least(greatest(coalesce(_limit, 20), 1), 100)
    FOR UPDATE SKIP LOCKED
  LOOP
    IF public.support_auto_assign(r.id) IS NOT NULL THEN v_done := v_done + 1; END IF;
  END LOOP;
  RETURN v_done;
END $$;

-- A new request is offered to automatic assignment; a failure there never blocks the customer.
CREATE FUNCTION public.support_request_created() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  BEGIN
    PERFORM public.support_auto_assign(NEW.id);
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;
  RETURN NULL;
END $$;
CREATE TRIGGER support_request_created AFTER INSERT ON public.support_requests
  FOR EACH ROW EXECUTE FUNCTION public.support_request_created();

-- Rights, own operator record and counters of one staff member; also the presence heartbeat.
CREATE FUNCTION public.support_desk_state(_user uuid, _present boolean) RETURNS jsonb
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
    'permissions', to_jsonb(CASE WHEN v_admin THEN public.support_perms() ELSE v_op.permissions END),
    'operator', v_operator, 'auto_assign', v_set.auto_assign, 'default_max', v_set.default_max_active, 'counts', v_counts);
END $$;

-- Every operator with workload, for management and for choosing whom to give a request to.
CREATE FUNCTION public.support_operators_overview() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'user_id', o.user_id, 'employee_name', o.employee_name, 'display_name', o.display_name, 'job_title', o.job_title,
    'active', o.active, 'permissions', to_jsonb(o.permissions), 'products', to_jsonb(o.products), 'max_active', o.max_active,
    'limit', coalesce(o.max_active, s.default_max_active), 'availability', o.availability,
    'connected', o.last_seen_at IS NOT NULL AND o.last_seen_at > now() - make_interval(secs => s.presence_seconds),
    'last_seen_at', o.last_seen_at, 'created_at', o.created_at, 'deactivated_at', o.deactivated_at,
    'assigned', (SELECT count(*) FROM public.support_requests r WHERE r.assigned_to = o.user_id AND r.status IN ('open','in_progress','waiting_customer')),
    'active_now', (SELECT count(*) FROM public.support_requests r WHERE r.assigned_to = o.user_id AND r.status IN ('open','in_progress'))
  ) ORDER BY o.active DESC, o.display_name, o.user_id), '[]'::jsonb)
  FROM public.support_operators o CROSS JOIN public.support_settings s
$$;

-- Landing-page counters and the customer list with the viewer's own unread marks.
CREATE FUNCTION public.support_staff_overview(_viewer uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'fresh', count(*) FILTER (WHERE r.status = 'open' AND r.first_response_at IS NULL),
    'active', count(*) FILTER (WHERE r.status IN ('open', 'in_progress')),
    'waiting', count(*) FILTER (WHERE r.status = 'waiting_customer'),
    'done', count(*) FILTER (WHERE r.status IN ('resolved', 'closed')),
    'unassigned', count(*) FILTER (WHERE r.assigned_to IS NULL AND r.status IN ('open','in_progress','waiting_customer')),
    'unread', count(*) FILTER (WHERE r.status NOT IN ('resolved','closed') AND r.customer_message_count > coalesce(s.seen_count, 0))
  ) FROM public.support_requests r
  LEFT JOIN public.support_request_reads s ON s.request_id = r.id AND s.user_id = _viewer
$$;

CREATE FUNCTION public.support_staff_customers(_viewer uuid, _user uuid, _reference text, _limit integer, _offset integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH grouped AS (
    SELECT r.user_id,
      count(*) AS requests,
      count(*) FILTER (WHERE r.status IN ('open', 'in_progress', 'waiting_customer')) AS active,
      count(*) FILTER (WHERE r.status NOT IN ('resolved','closed') AND r.customer_message_count > coalesce(s.seen_count, 0)) AS unread,
      max(r.last_message_at) AS last_at,
      (array_agg(r.language ORDER BY r.created_at DESC))[1] AS language
    FROM public.support_requests r
    LEFT JOIN public.support_request_reads s ON s.request_id = r.id AND s.user_id = _viewer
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
COMMENT ON FUNCTION public.support_admin_overview() IS 'DEPRECATED: replaced by support_staff_overview(viewer).';
COMMENT ON FUNCTION public.support_admin_customers(uuid, text, integer, integer) IS 'DEPRECATED: replaced by support_staff_customers(viewer, ...).';

REVOKE EXECUTE ON FUNCTION public.support_message_counted() FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.support_request_created() FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.support_operator_load(uuid) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.support_operator_limit(uuid) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.support_operator_eligible(uuid) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.support_set_assignee(uuid, uuid, uuid, text, uuid) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.support_auto_assign(uuid) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.support_auto_assign_queue(integer) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.support_desk_state(uuid, boolean) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.support_operators_overview() FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.support_staff_overview(uuid) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.support_staff_customers(uuid, uuid, text, integer, integer) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.support_operator_load(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.support_operator_limit(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.support_operator_eligible(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.support_set_assignee(uuid, uuid, uuid, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.support_auto_assign(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.support_auto_assign_queue(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.support_desk_state(uuid, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.support_operators_overview() TO service_role;
GRANT EXECUTE ON FUNCTION public.support_staff_overview(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.support_staff_customers(uuid, uuid, text, integer, integer) TO service_role;

-- ===== Operations run as the signed-in staff member =====
-- Whether the caller may act on this request as its handler: sees everything, or it is assigned to the caller.
CREATE FUNCTION public.support_handles(_user uuid, _assigned uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.support_sees_all(_user) OR (_assigned IS NOT NULL AND _assigned = _user)
$$;
REVOKE EXECUTE ON FUNCTION public.support_handles(uuid, uuid) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.support_handles(uuid, uuid) TO service_role;

CREATE FUNCTION public.support_accept_request(_request uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_request public.support_requests%ROWTYPE;
BEGIN
  IF NOT public.support_can(v_uid, 'answer_requests') THEN RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501'; END IF;
  IF NOT public.support_operator_eligible(v_uid) THEN RAISE EXCEPTION 'support_not_operator'; END IF;
  SELECT * INTO v_request FROM public.support_requests WHERE id = _request FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'support_not_found'; END IF;
  IF v_request.assigned_to = v_uid THEN RETURN 'accepted'; END IF;
  IF v_request.assigned_to IS NOT NULL THEN RAISE EXCEPTION 'support_taken'; END IF;
  IF v_request.status IN ('resolved','closed') THEN RAISE EXCEPTION 'support_closed'; END IF;
  IF NOT (public.support_sees_all(v_uid) OR public.support_in_scope(v_uid, v_request.section)) THEN
    RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.support_operators WHERE user_id = v_uid FOR UPDATE;
  IF public.support_operator_load(v_uid) >= public.support_operator_limit(v_uid) THEN RAISE EXCEPTION 'support_limit'; END IF;
  PERFORM public.support_set_assignee(v_request.id, NULL, v_uid, 'accepted', v_uid);
  RETURN 'accepted';
END $$;

CREATE FUNCTION public.support_transfer_request(_request uuid, _to uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_request public.support_requests%ROWTYPE;
BEGIN
  IF NOT public.support_can(v_uid, 'transfer_requests') THEN RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_request FROM public.support_requests WHERE id = _request FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'support_not_found'; END IF;
  IF v_request.assigned_to IS NULL OR NOT public.support_handles(v_uid, v_request.assigned_to) THEN RAISE EXCEPTION 'support_not_assigned'; END IF;
  IF v_request.status IN ('resolved','closed') THEN RAISE EXCEPTION 'support_closed'; END IF;
  IF _to IS NULL OR _to = v_request.assigned_to OR NOT public.support_operator_eligible(_to) THEN RAISE EXCEPTION 'support_target'; END IF;
  PERFORM 1 FROM public.support_operators WHERE user_id = _to FOR UPDATE;
  IF public.support_operator_load(_to) >= public.support_operator_limit(_to) THEN RAISE EXCEPTION 'support_limit'; END IF;
  PERFORM public.support_set_assignee(v_request.id, v_request.assigned_to, _to, 'transfer', v_uid);
  RETURN 'transferred';
END $$;

-- Manual assignment by an administrator or an operator who manages assignments; NULL returns the request to the queue.
CREATE FUNCTION public.support_assign_request(_request uuid, _to uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_request public.support_requests%ROWTYPE;
BEGIN
  IF NOT public.support_sees_all(v_uid) THEN RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_request FROM public.support_requests WHERE id = _request FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'support_not_found'; END IF;
  IF v_request.assigned_to IS NOT DISTINCT FROM _to THEN RETURN 'unchanged'; END IF;
  IF _to IS NOT NULL AND NOT public.support_operator_eligible(_to) THEN RAISE EXCEPTION 'support_target'; END IF;
  PERFORM public.support_set_assignee(v_request.id, v_request.assigned_to, _to, CASE WHEN _to IS NULL THEN 'unassigned' ELSE 'manual' END, v_uid);
  RETURN 'assigned';
END $$;

CREATE FUNCTION public.support_admin_set_priority(_request uuid, _priority text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_request public.support_requests%ROWTYPE;
BEGIN
  IF NOT public.support_can(v_uid, 'change_priority_status') THEN RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501'; END IF;
  IF _priority IS NULL OR _priority NOT IN ('low','normal','high','urgent') THEN RAISE EXCEPTION 'support_invalid'; END IF;
  SELECT * INTO v_request FROM public.support_requests WHERE id = _request FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'support_not_found'; END IF;
  IF NOT public.support_handles(v_uid, v_request.assigned_to) THEN RAISE EXCEPTION 'support_not_assigned'; END IF;
  IF v_request.priority = _priority THEN RETURN _priority; END IF;
  UPDATE public.support_requests SET priority = _priority, updated_at = now() WHERE id = v_request.id;
  INSERT INTO public.support_assignments (request_id, from_operator, to_operator, kind, detail, actor_id)
  VALUES (v_request.id, v_request.assigned_to, v_request.assigned_to, 'priority', v_request.priority || '>' || _priority, v_uid);
  RETURN _priority;
END $$;

CREATE OR REPLACE FUNCTION public.support_admin_set_status(_request uuid, _status text)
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
  -- Closing and reopening is its own permission; other status changes go with priority.
  IF NOT public.support_can(v_uid, CASE WHEN v_done OR v_request.status IN ('resolved','closed') THEN 'close_reopen' ELSE 'change_priority_status' END) THEN
    RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501';
  END IF;
  IF NOT public.support_handles(v_uid, v_request.assigned_to) THEN RAISE EXCEPTION 'support_not_assigned'; END IF;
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

CREATE OR REPLACE FUNCTION public.support_admin_send_message(_request uuid, _key uuid, _body text, _with_files boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_body text := coalesce(btrim(_body), '');
  v_request public.support_requests%ROWTYPE;
  v_message uuid;
  v_status text;
BEGIN
  IF NOT public.support_can(v_uid, 'answer_requests') THEN RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501'; END IF;
  IF _key IS NULL THEN RAISE EXCEPTION 'support_invalid'; END IF;
  SELECT * INTO v_request FROM public.support_requests WHERE id = _request FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'support_not_found'; END IF;

  SELECT id INTO v_message FROM public.support_messages WHERE request_id = v_request.id AND client_key = _key AND author_id = v_uid;
  IF v_message IS NOT NULL THEN
    RETURN jsonb_build_object('message_id', v_message, 'status', v_request.status);
  END IF;
  IF v_request.status = 'closed' THEN RAISE EXCEPTION 'support_closed'; END IF;
  IF length(v_body) > 4000 OR (v_body = '' AND NOT coalesce(_with_files, false)) THEN RAISE EXCEPTION 'support_invalid'; END IF;

  -- An operator answers own requests; answering a free request accepts it. Administrators may answer any request.
  IF NOT public.support_handles(v_uid, v_request.assigned_to) THEN
    IF v_request.assigned_to IS NOT NULL THEN RAISE EXCEPTION 'support_not_assigned'; END IF;
    IF NOT public.support_operator_eligible(v_uid) OR NOT public.support_in_scope(v_uid, v_request.section) THEN
      RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501';
    END IF;
    PERFORM 1 FROM public.support_operators WHERE user_id = v_uid FOR UPDATE;
    IF public.support_operator_load(v_uid) >= public.support_operator_limit(v_uid) THEN RAISE EXCEPTION 'support_limit'; END IF;
    PERFORM public.support_set_assignee(v_request.id, NULL, v_uid, 'accepted', v_uid);
  END IF;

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
  INSERT INTO public.support_request_reads (request_id, user_id, seen_count)
  VALUES (v_request.id, v_uid, v_request.customer_message_count)
  ON CONFLICT (request_id, user_id) DO UPDATE SET seen_count = excluded.seen_count, read_at = now();
  RETURN jsonb_build_object('message_id', v_message, 'status', v_status);
END $$;

-- The reader's own mark; other staff keep theirs.
CREATE OR REPLACE FUNCTION public.support_admin_mark_read(_request uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF NOT public.support_can_open(v_uid, _request) THEN RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501'; END IF;
  INSERT INTO public.support_request_reads (request_id, user_id, seen_count)
  SELECT r.id, v_uid, r.customer_message_count FROM public.support_requests r WHERE r.id = _request
  ON CONFLICT (request_id, user_id) DO UPDATE SET seen_count = excluded.seen_count, read_at = now()
  WHERE public.support_request_reads.seen_count <> excluded.seen_count;
END $$;

CREATE FUNCTION public.support_set_availability(_status text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF _status IS NULL OR _status NOT IN ('online','busy','break','offline') THEN RAISE EXCEPTION 'support_invalid'; END IF;
  UPDATE public.support_operators SET availability = _status, last_seen_at = now() WHERE user_id = v_uid AND active;
  IF NOT FOUND THEN RAISE EXCEPTION 'support_not_operator'; END IF;
  IF _status = 'online' THEN PERFORM public.support_auto_assign_queue(20); END IF;
  RETURN _status;
END $$;

-- Appoints, changes, deactivates or reactivates an operator. Super Admin only. Grants no administrative role.
CREATE FUNCTION public.support_operator_save(_user uuid, _employee_name text, _display_name text, _job_title text,
  _permissions text[], _products text[], _max_active integer, _active boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_old public.support_operators%ROWTYPE;
  v_employee text := public.support_clean(_employee_name, 120);
  v_display text := public.support_clean(_display_name, 80);
  v_title text := public.support_clean(_job_title, 120);
  v_active boolean := coalesce(_active, true);
  v_perms text[];
  v_products text[];
  v_action text;
  v_released integer := 0;
  r record;
BEGIN
  IF v_uid IS NULL OR NOT public.is_super_admin(v_uid) THEN RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501'; END IF;
  IF _user IS NULL OR v_employee IS NULL OR v_display IS NULL OR (_max_active IS NOT NULL AND _max_active NOT BETWEEN 1 AND 1000) THEN
    RAISE EXCEPTION 'support_invalid';
  END IF;
  SELECT coalesce(array_agg(DISTINCT p ORDER BY p), '{}') INTO v_perms FROM unnest(coalesce(_permissions, '{}'::text[])) p WHERE p = ANY(public.support_perms());
  SELECT coalesce(array_agg(DISTINCT s ORDER BY s), '{}') INTO v_products FROM unnest(coalesce(_products, '{}'::text[])) s WHERE s ~ '^[a-z_]{1,40}$';

  SELECT * INTO v_old FROM public.support_operators WHERE user_id = _user FOR UPDATE;
  IF NOT FOUND THEN
    IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = _user) THEN RAISE EXCEPTION 'support_no_account'; END IF;
    INSERT INTO public.support_operators (user_id, employee_name, display_name, job_title, active, permissions, products, max_active, created_by, updated_by, deactivated_at)
    VALUES (_user, v_employee, v_display, v_title, v_active, v_perms, v_products, _max_active, v_uid, v_uid, CASE WHEN v_active THEN NULL ELSE now() END);
    v_action := 'appointed';
  ELSE
    UPDATE public.support_operators SET
      employee_name = v_employee, display_name = v_display, job_title = v_title, active = v_active,
      permissions = v_perms, products = v_products, max_active = _max_active,
      availability = CASE WHEN v_active THEN availability ELSE 'offline' END,
      deactivated_at = CASE WHEN v_active THEN NULL ELSE coalesce(deactivated_at, now()) END,
      updated_at = now(), updated_by = v_uid
    WHERE user_id = _user;
    v_action := CASE WHEN v_old.active AND NOT v_active THEN 'deactivated' WHEN NOT v_old.active AND v_active THEN 'reactivated' ELSE 'updated' END;
  END IF;

  -- Someone who can no longer answer keeps no open requests: they return to the queue.
  IF NOT v_active OR NOT (v_perms @> ARRAY['view_requests','answer_requests']) THEN
    FOR r IN SELECT id FROM public.support_requests WHERE assigned_to = _user AND status IN ('open','in_progress','waiting_customer') FOR UPDATE LOOP
      PERFORM public.support_set_assignee(r.id, _user, NULL, 'released', v_uid);
      PERFORM public.support_auto_assign(r.id);
      v_released := v_released + 1;
    END LOOP;
  END IF;

  INSERT INTO public.support_operator_events (operator_id, actor_id, action, details)
  VALUES (_user, v_uid, v_action, jsonb_build_object(
    'employee_name', v_employee, 'display_name', v_display, 'job_title', v_title, 'active', v_active,
    'permissions', to_jsonb(v_perms), 'products', to_jsonb(v_products), 'max_active', _max_active, 'released', v_released));
  RETURN jsonb_build_object('action', v_action, 'released', v_released);
END $$;

CREATE FUNCTION public.support_settings_save(_auto_assign boolean, _default_max integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL OR NOT public.is_super_admin(v_uid) THEN RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501'; END IF;
  IF _auto_assign IS NULL OR _default_max IS NULL OR _default_max NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'support_invalid'; END IF;
  UPDATE public.support_settings SET auto_assign = _auto_assign, default_max_active = _default_max, updated_at = now(), updated_by = v_uid WHERE id;
  INSERT INTO public.support_operator_events (operator_id, actor_id, action, details)
  VALUES (NULL, v_uid, 'settings', jsonb_build_object('auto_assign', _auto_assign, 'default_max_active', _default_max));
  IF _auto_assign THEN PERFORM public.support_auto_assign_queue(50); END IF;
END $$;

REVOKE EXECUTE ON FUNCTION public.support_accept_request(uuid) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.support_transfer_request(uuid, uuid) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.support_assign_request(uuid, uuid) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.support_admin_set_priority(uuid, text) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.support_set_availability(text) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.support_operator_save(uuid, text, text, text, text[], text[], integer, boolean) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.support_settings_save(boolean, integer) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.support_accept_request(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.support_transfer_request(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.support_assign_request(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.support_admin_set_priority(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.support_set_availability(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.support_operator_save(uuid, text, text, text, text[], text[], integer, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.support_settings_save(boolean, integer) TO authenticated, service_role;