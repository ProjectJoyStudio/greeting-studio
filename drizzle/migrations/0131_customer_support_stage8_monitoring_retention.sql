-- Customer support, stage 8 of 8 (order 27): monitoring, administrative control and retention.
-- Everything that deletes or sends stays switched off: retention is unlimited, automatic cleanup and
-- external email notifications are locked off by constraints until the owner authorizes them.

-- 1. A separate individual permission for statistics, monitoring, performance, satisfaction and alerts.
CREATE OR REPLACE FUNCTION public.support_perms() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT ARRAY['view_requests','answer_requests','view_customer_history','view_customer_projects',
    'transfer_requests','change_priority_status','close_reopen','manage_assignments',
    'view_all_customers','internal_chat','internal_notes','joint_assistance','ai_replies','knowledge_base','view_statistics']
$$;

-- 2. Monitoring, alert and cleanup settings (one row).
CREATE TABLE public.support_monitor_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  overdue_minutes integer NOT NULL DEFAULT 60 CHECK (overdue_minutes BETWEEN 1 AND 100000),
  workload_threshold integer NOT NULL DEFAULT 20 CHECK (workload_threshold BETWEEN 1 AND 100000),
  spend_warn_percent integer NOT NULL DEFAULT 80 CHECK (spend_warn_percent BETWEEN 1 AND 100),
  alert_unanswered boolean NOT NULL DEFAULT true,
  alert_no_operators boolean NOT NULL DEFAULT true,
  alert_workload boolean NOT NULL DEFAULT true,
  alert_failures boolean NOT NULL DEFAULT true,
  alert_spending boolean NOT NULL DEFAULT true,
  alert_errors boolean NOT NULL DEFAULT true,
  -- Prepared only: no email provider is connected. Unlocking is a separate, owner-authorized change.
  email_enabled boolean NOT NULL DEFAULT false CHECK (NOT email_enabled),
  email_to text,
  -- Automatic cleanup is locked off until the owner authorizes it.
  cleanup_enabled boolean NOT NULL DEFAULT false CHECK (NOT cleanup_enabled),
  cleanup_batch integer NOT NULL DEFAULT 50 CHECK (cleanup_batch BETWEEN 1 AND 500),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
INSERT INTO public.support_monitor_settings (id) VALUES (true);
REVOKE ALL ON public.support_monitor_settings FROM anon, authenticated;
GRANT ALL ON public.support_monitor_settings TO service_role;
ALTER TABLE public.support_monitor_settings ENABLE ROW LEVEL SECURITY;

-- 3. Retention: one independent period per category. NULL = unlimited (the default), 0 = at once.
CREATE TABLE public.support_retention_settings (
  category text PRIMARY KEY CHECK (category IN ('customer_operator','customer_ai','internal_chat','internal_notes',
    'attachments','assist_history','operator_actions','ai_records','kb_history')),
  days integer CHECK (days IS NULL OR days >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
INSERT INTO public.support_retention_settings (category) VALUES ('customer_operator'),('customer_ai'),('internal_chat'),
  ('internal_notes'),('attachments'),('assist_history'),('operator_actions'),('ai_records'),('kb_history');
REVOKE ALL ON public.support_retention_settings FROM anon, authenticated;
GRANT ALL ON public.support_retention_settings TO service_role;
ALTER TABLE public.support_retention_settings ENABLE ROW LEVEL SECURITY;

-- 4. Columns for expiry, protection and costs.
ALTER TABLE public.support_messages ADD COLUMN expired_at timestamptz;
GRANT SELECT (expired_at) ON public.support_messages TO authenticated;
ALTER TABLE public.support_chat_messages ADD COLUMN expired_at timestamptz;
ALTER TABLE public.support_requests ADD COLUMN content_expired_at timestamptz, ADD COLUMN retention_hold_by uuid, ADD COLUMN retention_hold_at timestamptz;
ALTER TABLE public.support_attachments DROP CONSTRAINT support_attachments_status_check;
ALTER TABLE public.support_attachments ADD CONSTRAINT support_attachments_status_check CHECK (status IN ('uploading','stored','failed','removed'));
ALTER TABLE public.support_chat_attachments DROP CONSTRAINT support_chat_attachments_status_check;
ALTER TABLE public.support_chat_attachments ADD CONSTRAINT support_chat_attachments_status_check CHECK (status IN ('uploading','stored','failed','removed'));
ALTER TABLE public.support_ai_settings
  ADD COLUMN daily_budget numeric CHECK (daily_budget IS NULL OR daily_budget > 0),
  ADD COLUMN monthly_budget numeric CHECK (monthly_budget IS NULL OR monthly_budget > 0);
-- provider = the provider reported the cost; estimate = characters at the price an administrator entered.
ALTER TABLE public.support_ai_runs ADD COLUMN cost_source text CHECK (cost_source IN ('provider','estimate'));

-- A reopened request has new content to keep.
CREATE FUNCTION public.support_content_reopened() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF OLD.closed_at IS NOT NULL AND NEW.closed_at IS NULL THEN NEW.content_expired_at := NULL; END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.support_content_reopened() FROM public, anon, authenticated;
CREATE TRIGGER support_content_reopened BEFORE UPDATE OF closed_at ON public.support_requests
  FOR EACH ROW EXECUTE FUNCTION public.support_content_reopened();

-- 5. Customer ratings of completed requests. Every rating is kept; the latest one counts.
CREATE TABLE public.support_ratings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.support_requests(id),
  user_id uuid NOT NULL,
  operator_id uuid,
  ai_only boolean NOT NULL DEFAULT false,
  rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment text CHECK (comment IS NULL OR length(comment) <= 500),
  current boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX support_ratings_current_idx ON public.support_ratings (request_id) WHERE current;
CREATE INDEX support_ratings_request_idx ON public.support_ratings (request_id, created_at DESC);
CREATE INDEX support_ratings_recent_idx ON public.support_ratings (created_at DESC, id DESC) WHERE current;
CREATE INDEX support_ratings_operator_idx ON public.support_ratings (operator_id, created_at DESC) WHERE current AND operator_id IS NOT NULL;
REVOKE ALL ON public.support_ratings FROM anon, authenticated;
GRANT SELECT (id, request_id, rating, comment, current, created_at) ON public.support_ratings TO authenticated;
GRANT ALL ON public.support_ratings TO service_role;
ALTER TABLE public.support_ratings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Customers read their own ratings" ON public.support_ratings
  FOR SELECT TO authenticated USING (user_id = (select auth.uid()));

CREATE FUNCTION public.support_rate_request(_request uuid, _rating integer, _comment text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_request public.support_requests%ROWTYPE;
  v_comment text := nullif(left(btrim(coalesce(_comment, '')), 500), '');
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'support_unauthorized'; END IF;
  SELECT * INTO v_request FROM public.support_requests WHERE id = _request AND user_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'support_not_found'; END IF;
  IF v_request.status NOT IN ('resolved','closed') OR _rating IS NULL OR _rating NOT BETWEEN 1 AND 5 THEN RAISE EXCEPTION 'support_invalid'; END IF;
  IF (SELECT count(*) FROM public.support_ratings WHERE request_id = _request) >= 5 THEN RAISE EXCEPTION 'support_limit'; END IF;
  UPDATE public.support_ratings SET current = false WHERE request_id = _request AND current;
  INSERT INTO public.support_ratings (request_id, user_id, operator_id, ai_only, rating, comment)
  VALUES (_request, v_uid, v_request.assigned_to, v_request.ai_state = 'active', _rating, v_comment);
END $$;
REVOKE EXECUTE ON FUNCTION public.support_rate_request(uuid, integer, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.support_rate_request(uuid, integer, text) TO authenticated, service_role;

-- 6. Indexes for range statistics, the action history and bounded cleanup.
CREATE INDEX support_requests_created_idx ON public.support_requests (created_at);
CREATE INDEX support_requests_closed_idx ON public.support_requests (closed_at) WHERE closed_at IS NOT NULL;
CREATE INDEX support_requests_first_response_idx ON public.support_requests (first_response_at) WHERE first_response_at IS NOT NULL;
CREATE INDEX support_requests_handover_idx ON public.support_requests (ai_handover_at) WHERE ai_handover_at IS NOT NULL;
CREATE INDEX support_requests_expiry_idx ON public.support_requests (closed_at) WHERE closed_at IS NOT NULL AND content_expired_at IS NULL;
CREATE INDEX support_requests_ai_wait_idx ON public.support_requests (last_message_at)
  WHERE status = 'open' AND assigned_to IS NULL AND first_response_at IS NULL AND last_author_type = 'customer' AND ai_state <> 'handed_over';
CREATE INDEX support_assignments_recent_idx ON public.support_assignments (created_at DESC, id DESC);
CREATE INDEX support_assignments_receiver_idx ON public.support_assignments (to_operator, created_at) WHERE to_operator IS NOT NULL;
CREATE INDEX support_operator_events_recent_idx ON public.support_operator_events (created_at DESC, id DESC);
CREATE INDEX admin_audit_log_support_idx ON public.admin_audit_log (created_at DESC, id DESC) WHERE action LIKE 'support.%';
CREATE INDEX support_notes_created_idx ON public.support_notes (created_at);
CREATE INDEX support_chat_messages_expiry_idx ON public.support_chat_messages (created_at) WHERE expired_at IS NULL;
CREATE INDEX support_attachments_expiry_idx ON public.support_attachments (created_at) WHERE status = 'stored';
CREATE INDEX support_chat_attachments_expiry_idx ON public.support_chat_attachments (created_at) WHERE status = 'stored';
CREATE INDEX support_assist_sessions_requested_idx ON public.support_assist_sessions (requested_at);
CREATE INDEX support_kb_history_created_idx ON public.support_kb_history (created_at);

-- 7. Statistics (server only; the page's right is checked before these are called).
CREATE FUNCTION public.support_now_counts() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'fresh', count(*) FILTER (WHERE r.status = 'open' AND r.first_response_at IS NULL AND NOT (r.ai_state = 'active' AND r.last_author_type = 'assistant')),
    'active', count(*) FILTER (WHERE r.status IN ('open','in_progress')),
    'waiting', count(*) FILTER (WHERE r.status = 'waiting_customer'),
    'processing', count(*) FILTER (WHERE r.status IN ('open','in_progress') AND r.assigned_to IS NOT NULL),
    'unassigned', count(*) FILTER (WHERE r.assigned_to IS NULL AND NOT (r.ai_state = 'active' AND r.last_author_type = 'assistant')),
    'unanswered', count(*) FILTER (WHERE r.status IN ('open','in_progress') AND r.last_author_type = 'customer'),
    'overdue', count(*) FILTER (WHERE r.status IN ('open','in_progress') AND r.last_author_type = 'customer'
      AND r.last_message_at < now() - make_interval(mins => s.overdue_minutes)),
    'ai_answering', count(*) FILTER (WHERE r.ai_state = 'active'))
  FROM public.support_requests r CROSS JOIN public.support_monitor_settings s
  WHERE r.status IN ('open','in_progress','waiting_customer')
$$;

CREATE FUNCTION public.support_stats(_from timestamptz, _to timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'now', public.support_now_counts(),
    'total', (SELECT count(*) FROM public.support_requests),
    'done_now', (SELECT count(*) FROM public.support_requests WHERE status IN ('resolved','closed')),
    'created', (SELECT count(*) FROM public.support_requests WHERE created_at >= _from AND created_at < _to),
    'completed', (SELECT count(*) FROM public.support_requests WHERE closed_at >= _from AND closed_at < _to AND status IN ('resolved','closed')),
    'first_response', (SELECT jsonb_build_object('n', count(*), 'seconds', round(avg(extract(epoch FROM first_response_at - created_at))))
      FROM public.support_requests WHERE first_response_at >= _from AND first_response_at < _to),
    'resolution', (SELECT jsonb_build_object('n', count(*), 'seconds', round(avg(extract(epoch FROM closed_at - created_at))))
      FROM public.support_requests WHERE closed_at >= _from AND closed_at < _to AND status IN ('resolved','closed')),
    'ai_resolved', (SELECT count(*) FROM public.support_requests WHERE closed_at >= _from AND closed_at < _to AND status IN ('resolved','closed') AND ai_state = 'active'),
    'ai_escalated', (SELECT count(*) FROM public.support_requests WHERE ai_handover_at >= _from AND ai_handover_at < _to),
    'reopened', (SELECT count(DISTINCT request_id) FROM public.support_status_history
      WHERE created_at >= _from AND created_at < _to AND from_status IN ('resolved','closed') AND to_status NOT IN ('resolved','closed')),
    'ai', (SELECT jsonb_build_object('paid', count(*) FILTER (WHERE paid), 'failures', count(*) FILTER (WHERE error_code IS NOT NULL),
        'cost', sum(cost) FILTER (WHERE paid), 'cost_reported', sum(cost) FILTER (WHERE paid AND cost_source = 'provider'))
      FROM public.support_ai_runs WHERE created_at >= _from AND created_at < _to),
    'translation', (SELECT jsonb_build_object('chars', coalesce(sum(chars), 0), 'requests', coalesce(sum(requests), 0), 'failures', coalesce(sum(failures), 0))
      FROM public.support_translation_usage
      WHERE day >= (_from AT TIME ZONE 'utc')::date AND day <= ((_to - interval '1 second') AT TIME ZONE 'utc')::date),
    'assist', (SELECT coalesce(jsonb_object_agg(x.status, x.n), '{}'::jsonb) FROM (
      SELECT status, count(*) AS n FROM public.support_assist_sessions WHERE requested_at >= _from AND requested_at < _to GROUP BY status) x),
    'ratings', (SELECT jsonb_build_object('n', count(*), 'avg', round(avg(rating)::numeric, 2))
      FROM public.support_ratings WHERE current AND created_at >= _from AND created_at < _to),
    'operators', (SELECT jsonb_build_object('active', count(*) FILTER (WHERE o.active),
        'available', count(*) FILTER (WHERE o.active AND o.availability = 'online' AND o.last_seen_at > now() - make_interval(secs => s.presence_seconds)))
      FROM public.support_operators o CROSS JOIN public.support_settings s),
    'by_operator', (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.assigned DESC, x.name), '[]'::jsonb) FROM (
      SELECT o.user_id, o.display_name AS name, o.active, count(r.id) AS assigned
      FROM public.support_operators o
      LEFT JOIN public.support_requests r ON r.assigned_to = o.user_id AND r.status IN ('open','in_progress','waiting_customer')
      GROUP BY o.user_id, o.display_name, o.active HAVING o.active OR count(r.id) > 0) x)
  )
$$;

CREATE FUNCTION public.support_monitor() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'at', now(),
    'now', public.support_now_counts(),
    'overdue_minutes', (SELECT overdue_minutes FROM public.support_monitor_settings WHERE id),
    'operators', (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.connected DESC, x.name), '[]'::jsonb) FROM (
      SELECT o.user_id, o.display_name AS name, o.job_title, o.availability,
        (o.last_seen_at IS NOT NULL AND o.last_seen_at > now() - make_interval(secs => s.presence_seconds)) AS connected,
        public.support_operator_load(o.user_id) AS load, coalesce(o.max_active, s.default_max_active) AS "limit",
        (SELECT count(*) FROM public.support_requests r WHERE r.assigned_to = o.user_id AND r.status IN ('open','in_progress') AND r.last_author_type = 'customer') AS unanswered
      FROM public.support_operators o CROSS JOIN public.support_settings s WHERE o.active) x),
    'waiting', (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.since), '[]'::jsonb) FROM (
      SELECT r.id, r.reference, r.priority, r.section, r.assigned_to, r.last_message_at AS since
      FROM public.support_requests r
      WHERE r.status IN ('open','in_progress') AND r.last_author_type = 'customer'
      ORDER BY r.last_message_at LIMIT 15) x),
    'assist', (SELECT jsonb_build_object('pending', count(*) FILTER (WHERE status = 'pending'), 'active', count(*) FILTER (WHERE status = 'active'))
      FROM public.support_assist_sessions WHERE status IN ('pending','active')),
    'ai', (SELECT jsonb_build_object('on', enabled, 'running', (SELECT count(*) FROM public.support_ai_runs WHERE status = 'running'),
        'paused_until', CASE WHEN paused_until > now() THEN paused_until END, 'last_error_at', last_error_at, 'last_error_code', last_error_code)
      FROM public.support_ai_settings WHERE id),
    'translation', (SELECT jsonb_build_object('on', enabled, 'pending', (SELECT count(*) FROM public.support_translations WHERE status = 'pending'),
        'paused_until', CASE WHEN paused_until > now() THEN paused_until END, 'last_error_at', last_error_at, 'last_error_code', last_error_code)
      FROM public.support_translation_settings WHERE id)
  )
$$;

-- One row per operator (or one operator): work in the period and the present state.
CREATE FUNCTION public.support_operator_stats(_from timestamptz, _to timestamptz, _operator uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH fr AS (
    SELECT (SELECT m.author_id FROM public.support_messages m
            WHERE m.request_id = r.id AND m.author_type = 'operator' AND NOT m.internal ORDER BY m.seq LIMIT 1) AS op,
      extract(epoch FROM r.first_response_at - r.created_at) AS secs
    FROM public.support_requests r WHERE r.first_response_at >= _from AND r.first_response_at < _to
  ), frs AS (
    SELECT op, count(*) AS n, round(avg(secs)) AS seconds FROM fr WHERE op IS NOT NULL GROUP BY op
  )
  SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.name, x.user_id), '[]'::jsonb) FROM (
    SELECT o.user_id, o.display_name AS name, o.employee_name, o.job_title, o.active,
      (SELECT count(*) FROM public.support_assignments a WHERE a.to_operator = o.user_id AND a.created_at >= _from AND a.created_at < _to) AS assigned,
      (SELECT count(*) FROM public.support_assignments a WHERE a.kind = 'transfer' AND a.from_operator = o.user_id AND a.created_at >= _from AND a.created_at < _to) AS transferred,
      d.completed, d.resolution_seconds,
      coalesce(f.n, 0) AS first_n, f.seconds AS first_seconds,
      (SELECT count(*) FROM public.support_requests r WHERE r.assigned_to = o.user_id AND r.status IN ('open','in_progress') AND r.last_author_type = 'customer') AS unanswered,
      (SELECT count(*) FROM public.support_requests r WHERE r.assigned_to = o.user_id AND r.status IN ('open','in_progress','waiting_customer')) AS active_now,
      (SELECT count(DISTINCT h.request_id) FROM public.support_status_history h JOIN public.support_requests r ON r.id = h.request_id
        WHERE r.assigned_to = o.user_id AND h.created_at >= _from AND h.created_at < _to
          AND h.from_status IN ('resolved','closed') AND h.to_status NOT IN ('resolved','closed')) AS reopened,
      q.ratings, q.rating_avg,
      (SELECT count(*) FROM public.support_assist_sessions s WHERE s.operator_id = o.user_id AND s.requested_at >= _from AND s.requested_at < _to) AS assist_requested,
      (SELECT count(*) FROM public.support_assist_sessions s WHERE s.operator_id = o.user_id AND s.requested_at >= _from AND s.requested_at < _to AND s.started_at IS NOT NULL) AS assist_held
    FROM public.support_operators o
    LEFT JOIN frs f ON f.op = o.user_id
    CROSS JOIN LATERAL (
      SELECT count(*) AS completed, round(avg(extract(epoch FROM r.closed_at - r.created_at))) AS resolution_seconds
      FROM public.support_requests r
      WHERE r.assigned_to = o.user_id AND r.status IN ('resolved','closed') AND r.closed_at >= _from AND r.closed_at < _to) d
    CROSS JOIN LATERAL (
      SELECT count(*) AS ratings, round(avg(g.rating)::numeric, 2) AS rating_avg
      FROM public.support_ratings g WHERE g.operator_id = o.user_id AND g.current AND g.created_at >= _from AND g.created_at < _to) q
    WHERE _operator IS NULL OR o.user_id = _operator
  ) x
$$;

-- Customer ratings in a period: summary and one page of the latest feedback.
CREATE FUNCTION public.support_satisfaction(_from timestamptz, _to timestamptz, _operator uuid, _limit integer, _offset integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH cur AS (
    SELECT g.* FROM public.support_ratings g
    WHERE g.current AND g.created_at >= _from AND g.created_at < _to AND (_operator IS NULL OR g.operator_id = _operator)
  )
  SELECT jsonb_build_object(
    'n', (SELECT count(*) FROM cur),
    'avg', (SELECT round(avg(rating)::numeric, 2) FROM cur),
    'dist', (SELECT coalesce(jsonb_object_agg(x.rating, x.n), '{}'::jsonb) FROM (SELECT rating, count(*) AS n FROM cur GROUP BY rating) x),
    'completed', (SELECT count(*) FROM public.support_requests r
      WHERE r.closed_at >= _from AND r.closed_at < _to AND r.status IN ('resolved','closed') AND (_operator IS NULL OR r.assigned_to = _operator)),
    'unrated', (SELECT count(*) FROM public.support_requests r
      WHERE r.closed_at >= _from AND r.closed_at < _to AND r.status IN ('resolved','closed') AND (_operator IS NULL OR r.assigned_to = _operator)
        AND NOT EXISTS (SELECT 1 FROM public.support_ratings g WHERE g.request_id = r.id)),
    'rows', (SELECT coalesce(jsonb_agg(to_jsonb(y) ORDER BY y.created_at DESC, y.id DESC), '[]'::jsonb) FROM (
      SELECT c.id, c.request_id, r.reference, c.rating, c.comment, c.created_at, c.operator_id, c.ai_only,
        (SELECT count(*) FROM public.support_ratings e WHERE e.request_id = c.request_id AND NOT e.current) AS earlier
      FROM cur c JOIN public.support_requests r ON r.id = c.request_id
      ORDER BY c.created_at DESC, c.id DESC
      LIMIT least(greatest(coalesce(_limit, 25), 1), 100) OFFSET greatest(coalesce(_offset, 0), 0)) y)
  )
$$;

-- Cleanup bookkeeping: every run and every file whose removal was decided.
CREATE TABLE public.support_cleanup_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running','completed','partial','failed')),
  counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  files_deleted integer NOT NULL DEFAULT 0,
  files_failed integer NOT NULL DEFAULT 0,
  error text
);
CREATE INDEX support_cleanup_runs_recent_idx ON public.support_cleanup_runs (started_at DESC);
CREATE TABLE public.support_cleanup_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('request','chat')),
  attachment_id uuid NOT NULL UNIQUE,
  object_path text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','deleted','failed')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX support_cleanup_files_due_idx ON public.support_cleanup_files (next_attempt_at) WHERE status = 'pending';
CREATE INDEX support_cleanup_files_failed_idx ON public.support_cleanup_files (created_at) WHERE status = 'failed';
REVOKE ALL ON public.support_cleanup_runs, public.support_cleanup_files FROM anon, authenticated;
GRANT ALL ON public.support_cleanup_runs, public.support_cleanup_files TO service_role;
ALTER TABLE public.support_cleanup_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_cleanup_files ENABLE ROW LEVEL SECURITY;

-- 8. Alerts are computed from the present state on every read; nothing is stored or sent.
CREATE FUNCTION public.support_alerts() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  s public.support_monitor_settings%ROWTYPE;
  ai public.support_ai_settings%ROWTYPE;
  tr public.support_translation_settings%ROWTYPE;
  c jsonb := public.support_now_counts();
  v_unanswered integer := (c->>'unanswered')::integer;
  v_overdue integer := (c->>'overdue')::integer;
  v_out jsonb := '[]'::jsonb;
  v_items jsonb;
  v_available integer;
  v_day timestamptz := date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  v_month timestamptz := date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  v_today date := (now() AT TIME ZONE 'utc')::date;
  v_runs integer;
  v_files integer;
  v_expired integer;
BEGIN
  SELECT * INTO s FROM public.support_monitor_settings WHERE id;
  SELECT * INTO ai FROM public.support_ai_settings WHERE id;
  SELECT * INTO tr FROM public.support_translation_settings WHERE id;

  IF s.alert_unanswered AND v_unanswered > 0 THEN
    SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.since), '[]'::jsonb) INTO v_items FROM (
      SELECT r.id, r.reference, r.assigned_to, r.last_message_at AS since FROM public.support_requests r
      WHERE r.status IN ('open','in_progress') AND r.last_author_type = 'customer' ORDER BY r.last_message_at LIMIT 5) x;
    v_out := v_out || jsonb_build_object('kind', CASE WHEN v_overdue > 0 THEN 'overdue' ELSE 'unanswered' END,
      'level', CASE WHEN v_overdue > 0 THEN 'bad' ELSE 'warn' END,
      'count', CASE WHEN v_overdue > 0 THEN v_overdue ELSE v_unanswered END, 'requests', v_items);
  END IF;

  SELECT count(*) INTO v_available FROM public.support_operators o CROSS JOIN public.support_settings st
  WHERE o.active AND o.availability = 'online' AND o.last_seen_at > now() - make_interval(secs => st.presence_seconds);
  IF s.alert_no_operators AND v_available = 0 AND v_unanswered > 0 THEN
    v_out := v_out || jsonb_build_object('kind', 'no_operators', 'level', 'bad', 'count', v_unanswered);
  END IF;

  IF s.alert_workload AND v_unanswered >= s.workload_threshold THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', x.user_id, 'name', x.name, 'load', x.load, 'limit', x.lim)), '[]'::jsonb) INTO v_items FROM (
      SELECT o.user_id, o.display_name AS name, public.support_operator_load(o.user_id) AS load, coalesce(o.max_active, st.default_max_active) AS lim
      FROM public.support_operators o CROSS JOIN public.support_settings st WHERE o.active) x WHERE x.load >= x.lim;
    v_out := v_out || jsonb_build_object('kind', 'workload', 'level', 'warn', 'count', v_unanswered, 'threshold', s.workload_threshold, 'operators', v_items);
  END IF;

  IF s.alert_failures THEN
    IF ai.enabled AND (ai.paused_until > now()
        OR (ai.last_error_at > now() - interval '24 hours' AND (ai.last_success_at IS NULL OR ai.last_success_at < ai.last_error_at))) THEN
      v_out := v_out || jsonb_build_object('kind', 'ai_failure', 'level', CASE WHEN ai.paused_until > now() THEN 'bad' ELSE 'warn' END,
        'code', coalesce(CASE WHEN ai.paused_until > now() THEN ai.pause_reason END, ai.last_error_code), 'at', ai.last_error_at,
        'paused_until', CASE WHEN ai.paused_until > now() THEN ai.paused_until END);
    END IF;
    IF tr.enabled AND (tr.paused_until > now()
        OR (tr.last_error_at > now() - interval '24 hours' AND (tr.last_success_at IS NULL OR tr.last_success_at < tr.last_error_at))) THEN
      v_out := v_out || jsonb_build_object('kind', 'translation_failure', 'level', CASE WHEN tr.paused_until > now() THEN 'bad' ELSE 'warn' END,
        'code', coalesce(CASE WHEN tr.paused_until > now() THEN tr.pause_reason END, tr.last_error_code), 'at', tr.last_error_at,
        'paused_until', CASE WHEN tr.paused_until > now() THEN tr.paused_until END);
    END IF;
  END IF;

  IF s.alert_spending THEN
    IF ai.enabled AND ai.price_per_million IS NULL AND (ai.daily_budget IS NOT NULL OR ai.monthly_budget IS NOT NULL) THEN
      v_out := v_out || jsonb_build_object('kind', 'no_price', 'level', 'bad');
    END IF;
    SELECT coalesce(jsonb_agg(jsonb_build_object('service', v.service, 'period', v.period, 'unit', v.unit, 'used', v.used, 'limit', v.lim)), '[]'::jsonb)
    INTO v_items FROM (VALUES
      ('ai', 'day', 'money', (SELECT coalesce(sum(cost), 0) FROM public.support_ai_runs WHERE paid AND paid_at >= v_day), ai.daily_budget),
      ('ai', 'month', 'money', (SELECT coalesce(sum(cost), 0) FROM public.support_ai_runs WHERE paid AND paid_at >= v_month), ai.monthly_budget),
      ('ai', 'day', 'requests', (SELECT count(*)::numeric FROM public.support_ai_runs WHERE paid AND paid_at >= v_day), ai.daily_limit::numeric),
      ('ai', 'month', 'requests', (SELECT count(*)::numeric FROM public.support_ai_runs WHERE paid AND paid_at >= v_month), ai.monthly_limit::numeric),
      ('translation', 'day', 'chars', (SELECT coalesce(sum(chars), 0)::numeric FROM public.support_translation_usage WHERE day = v_today), tr.daily_char_limit::numeric),
      ('translation', 'month', 'chars', (SELECT coalesce(sum(chars), 0)::numeric FROM public.support_translation_usage WHERE day >= date_trunc('month', v_today)::date), tr.monthly_char_limit::numeric)
    ) v(service, period, unit, used, lim)
    WHERE v.lim IS NOT NULL AND v.used > 0 AND v.used * 100 >= v.lim * s.spend_warn_percent;
    IF jsonb_array_length(v_items) > 0 THEN
      v_out := v_out || jsonb_build_object('kind', 'spending',
        'level', CASE WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(v_items) e WHERE (e->>'used')::numeric >= (e->>'limit')::numeric) THEN 'bad' ELSE 'warn' END,
        'count', jsonb_array_length(v_items), 'limits', v_items);
    END IF;
  END IF;

  IF s.alert_errors THEN
    SELECT count(*) INTO v_runs FROM public.support_cleanup_runs WHERE status IN ('failed','partial') AND started_at > now() - interval '7 days';
    SELECT count(*) INTO v_files FROM public.support_cleanup_files WHERE status = 'failed';
    SELECT count(*) INTO v_expired FROM public.support_ai_runs WHERE error_code = 'expired' AND created_at > now() - interval '24 hours';
    IF v_runs + v_files + v_expired > 0 THEN
      v_out := v_out || jsonb_build_object('kind', 'errors', 'level', 'bad', 'count', v_runs + v_files + v_expired,
        'cleanup_runs', v_runs, 'cleanup_files', v_files, 'ai_expired', v_expired);
    END IF;
  END IF;
  RETURN v_out;
END $$;

-- 9. Action history: status changes, assignments, operator management, settings changes and joint assistance events, newest first.
CREATE FUNCTION public.support_action_log(_source text, _limit integer, _offset integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH lim AS (SELECT least(greatest(coalesce(_limit, 25), 1), 100) AS n, least(greatest(coalesce(_offset, 0), 0), 100000) AS o),
  u AS (
    (SELECT 'status' AS source, h.id::text AS id, h.created_at AS at, coalesce(h.from_status, '') || '>' || h.to_status AS action,
        h.actor_type, h.actor_id, h.request_id, NULL::jsonb AS detail
      FROM public.support_status_history h WHERE _source IN ('all','status')
      ORDER BY h.created_at DESC, h.id DESC LIMIT (SELECT n + o + 1 FROM lim))
    UNION ALL
    (SELECT 'assignment', a.id::text, a.created_at, a.kind, CASE WHEN a.actor_id IS NULL THEN 'system' ELSE 'operator' END, a.actor_id, a.request_id,
        jsonb_build_object('from', a.from_operator, 'to', a.to_operator)
      FROM public.support_assignments a WHERE _source IN ('all','assignment')
      ORDER BY a.created_at DESC, a.id DESC LIMIT (SELECT n + o + 1 FROM lim))
    UNION ALL
    (SELECT 'operator', e.id::text, e.created_at, e.action, 'operator', e.actor_id, NULL::uuid, jsonb_build_object('operator', e.operator_id)
      FROM public.support_operator_events e WHERE _source IN ('all','operator')
      ORDER BY e.created_at DESC, e.id DESC LIMIT (SELECT n + o + 1 FROM lim))
    UNION ALL
    (SELECT 'settings', l.id::text, l.created_at, l.action, 'operator', l.actor_user_id, NULL::uuid, jsonb_build_object('entity', l.entity_id)
      FROM public.admin_audit_log l WHERE _source IN ('all','settings') AND l.action LIKE 'support.%'
      ORDER BY l.created_at DESC, l.id DESC LIMIT (SELECT n + o + 1 FROM lim))
    UNION ALL
    (SELECT 'assist', e.id::text, e.created_at, e.kind, e.actor_type, e.actor_id, s.request_id, jsonb_build_object('session', e.session_id)
      FROM public.support_assist_events e JOIN public.support_assist_sessions s ON s.id = e.session_id
      WHERE _source IN ('all','assist')
      ORDER BY e.id DESC LIMIT (SELECT n + o + 1 FROM lim))
  )
  SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.at DESC, x.id DESC), '[]'::jsonb) FROM (
    SELECT u.*, (SELECT r.reference FROM public.support_requests r WHERE r.id = u.request_id) AS reference
    FROM u ORDER BY u.at DESC, u.id DESC LIMIT (SELECT n + 1 FROM lim) OFFSET (SELECT o FROM lim)) x
$$;

-- 10. Settings and retention: Admin and Super Admin, recorded in the administrative audit log.
-- A shorter retention period is saved only with an explicit confirmation.
CREATE FUNCTION public.support_stage8_settings_save(_settings jsonb, _retention jsonb, _confirm boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_before jsonb;
  v_after jsonb;
  v_email text;
  v_short boolean := false;
  v_old integer;
  v_new integer;
  k text;
  v jsonb;
BEGIN
  IF v_uid IS NULL OR NOT public.is_full_admin(v_uid) THEN RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501'; END IF;
  SELECT jsonb_build_object('settings', to_jsonb(s) - 'id' - 'updated_at' - 'updated_by',
    'retention', (SELECT jsonb_object_agg(category, days) FROM public.support_retention_settings))
  INTO v_before FROM public.support_monitor_settings s WHERE id FOR UPDATE;
  IF _settings IS NOT NULL THEN
    v_email := nullif(btrim(coalesce(_settings->>'email_to', '')), '');
    IF v_email IS NOT NULL AND (length(v_email) > 200 OR v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$') THEN RAISE EXCEPTION 'support_invalid'; END IF;
    BEGIN
      UPDATE public.support_monitor_settings SET
        overdue_minutes = (_settings->>'overdue_minutes')::integer,
        workload_threshold = (_settings->>'workload_threshold')::integer,
        spend_warn_percent = (_settings->>'spend_warn_percent')::integer,
        alert_unanswered = (_settings->>'alert_unanswered')::boolean,
        alert_no_operators = (_settings->>'alert_no_operators')::boolean,
        alert_workload = (_settings->>'alert_workload')::boolean,
        alert_failures = (_settings->>'alert_failures')::boolean,
        alert_spending = (_settings->>'alert_spending')::boolean,
        alert_errors = (_settings->>'alert_errors')::boolean,
        cleanup_batch = (_settings->>'cleanup_batch')::integer,
        email_to = v_email, updated_at = now(), updated_by = v_uid
      WHERE id;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'support_invalid';
    END;
  END IF;
  FOR k, v IN SELECT key, value FROM jsonb_each(coalesce(_retention, '{}'::jsonb)) LOOP
    SELECT days INTO v_old FROM public.support_retention_settings WHERE category = k FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'support_invalid'; END IF;
    IF jsonb_typeof(v) = 'null' THEN v_new := NULL;
    ELSIF jsonb_typeof(v) = 'number' AND v::text ~ '^[0-9]{1,9}$' THEN v_new := (v::text)::integer;
    ELSE RAISE EXCEPTION 'support_invalid';
    END IF;
    IF v_new IS NOT NULL AND (v_old IS NULL OR v_new < v_old) THEN v_short := true; END IF;
    UPDATE public.support_retention_settings SET days = v_new, updated_at = now(), updated_by = v_uid
    WHERE category = k AND days IS DISTINCT FROM v_new;
  END LOOP;
  IF v_short AND NOT coalesce(_confirm, false) THEN RAISE EXCEPTION 'support_invalid'; END IF;
  SELECT jsonb_build_object('settings', to_jsonb(s) - 'id' - 'updated_at' - 'updated_by',
    'retention', (SELECT jsonb_object_agg(category, days) FROM public.support_retention_settings))
  INTO v_after FROM public.support_monitor_settings s WHERE id;
  IF v_after IS DISTINCT FROM v_before THEN
    INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
    VALUES (v_uid, 'support.settings_updated', 'support_monitor_settings', 'global', v_before, v_after);
  END IF;
END $$;

-- Protection of one request (its conversation, notes, files, history, AI records and assistance sessions) from cleanup.
CREATE FUNCTION public.support_retention_hold(_request uuid, _hold boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_was boolean;
BEGIN
  IF v_uid IS NULL OR NOT public.is_full_admin(v_uid) THEN RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501'; END IF;
  IF _hold IS NULL THEN RAISE EXCEPTION 'support_invalid'; END IF;
  SELECT retention_hold INTO v_was FROM public.support_requests WHERE id = _request FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'support_not_found'; END IF;
  IF v_was = _hold THEN RETURN; END IF;
  UPDATE public.support_requests SET retention_hold = _hold,
    retention_hold_by = CASE WHEN _hold THEN v_uid END, retention_hold_at = CASE WHEN _hold THEN now() END
  WHERE id = _request;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (v_uid, 'support.retention_hold', 'support_requests', _request::text, jsonb_build_object('hold', v_was), jsonb_build_object('hold', _hold));
END $$;

-- 11. Support AI: money limits. The price is per million characters, entered by an administrator.
-- The worst case of a request is reserved before it is sent (under the settings lock, so simultaneous
-- requests cannot pass a limit together) and replaced by the real figure afterwards.
CREATE OR REPLACE FUNCTION public.support_ai_spend(_run uuid, _chars_in integer) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_set public.support_ai_settings%ROWTYPE;
  v_day timestamptz := date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  v_month timestamptz := date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  v_chars integer := greatest(coalesce(_chars_in, 0), 0);
  v_reserve numeric;
BEGIN
  SELECT * INTO v_set FROM public.support_ai_settings WHERE id FOR UPDATE;
  IF NOT v_set.enabled THEN RETURN 'off'; END IF;
  IF v_set.paused_until IS NOT NULL AND v_set.paused_until > now() THEN RETURN 'paused'; END IF;
  IF (SELECT count(*) FROM public.support_ai_runs WHERE paid AND paid_at >= v_day) >= v_set.daily_limit THEN RETURN 'limit'; END IF;
  IF (SELECT count(*) FROM public.support_ai_runs WHERE paid AND paid_at >= v_month) >= v_set.monthly_limit THEN RETURN 'limit'; END IF;
  IF (SELECT count(*) FROM public.support_ai_runs WHERE paid AND status = 'running') >= v_set.max_concurrent THEN RETURN 'busy'; END IF;
  IF v_set.price_per_million IS NOT NULL THEN
    v_reserve := round((v_chars + v_set.max_reply_chars) * v_set.price_per_million / 1000000.0, 6);
  END IF;
  IF v_set.daily_budget IS NOT NULL OR v_set.monthly_budget IS NOT NULL THEN
    -- A money limit without a price cannot be kept: paid requests wait until a price is entered.
    IF v_reserve IS NULL THEN RETURN 'no_price'; END IF;
    IF v_set.daily_budget IS NOT NULL
       AND (SELECT coalesce(sum(cost), 0) FROM public.support_ai_runs WHERE paid AND paid_at >= v_day) + v_reserve > v_set.daily_budget THEN RETURN 'limit'; END IF;
    IF v_set.monthly_budget IS NOT NULL
       AND (SELECT coalesce(sum(cost), 0) FROM public.support_ai_runs WHERE paid AND paid_at >= v_month) + v_reserve > v_set.monthly_budget THEN RETURN 'limit'; END IF;
  END IF;
  UPDATE public.support_ai_runs SET paid = true, paid_at = now(), chars_in = v_chars,
    cost = v_reserve, cost_source = CASE WHEN v_reserve IS NULL THEN NULL ELSE 'estimate' END
  WHERE id = _run AND status = 'running' AND NOT paid;
  IF NOT FOUND THEN RETURN 'gone'; END IF;
  RETURN 'ok';
END $$;

-- After the provider answered (or failed): what it reported, else an estimate from the characters really used.
CREATE FUNCTION public.support_ai_cost(_run uuid, _chars_out integer, _tokens_in integer, _tokens_out integer, _cost numeric) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_price numeric;
BEGIN
  SELECT price_per_million INTO v_price FROM public.support_ai_settings WHERE id;
  UPDATE public.support_ai_runs SET
    tokens_in = _tokens_in, tokens_out = _tokens_out,
    cost = CASE WHEN _cost IS NOT NULL AND _cost >= 0 THEN round(_cost, 6)
                WHEN v_price IS NULL THEN NULL
                ELSE round((chars_in + greatest(coalesce(_chars_out, 0), 0)) * v_price / 1000000.0, 6) END,
    cost_source = CASE WHEN _cost IS NOT NULL AND _cost >= 0 THEN 'provider' WHEN v_price IS NULL THEN NULL ELSE 'estimate' END
  WHERE id = _run AND paid;
END $$;

CREATE FUNCTION public.support_ai_budget_save(_daily numeric, _monthly numeric) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_before jsonb;
BEGIN
  IF v_uid IS NULL OR NOT public.is_full_admin(v_uid) THEN RAISE EXCEPTION 'support_forbidden' USING ERRCODE = '42501'; END IF;
  IF (_daily IS NOT NULL AND (_daily <= 0 OR _daily > 100000000)) OR (_monthly IS NOT NULL AND (_monthly <= 0 OR _monthly > 1000000000)) THEN
    RAISE EXCEPTION 'support_invalid';
  END IF;
  SELECT jsonb_build_object('daily_budget', daily_budget, 'monthly_budget', monthly_budget) INTO v_before FROM public.support_ai_settings WHERE id FOR UPDATE;
  UPDATE public.support_ai_settings SET daily_budget = _daily, monthly_budget = _monthly, updated_at = now(), updated_by = v_uid WHERE id;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (v_uid, 'support.ai_budget_updated', 'support_ai_settings', 'global', v_before, jsonb_build_object('daily_budget', _daily, 'monthly_budget', _monthly));
END $$;

CREATE FUNCTION public.support_ai_spending() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'day', coalesce(sum(r.cost) FILTER (WHERE r.paid_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'), 0),
    'day_reported', coalesce(sum(r.cost) FILTER (WHERE r.cost_source = 'provider' AND r.paid_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'), 0),
    'month', coalesce(sum(r.cost), 0),
    'month_reported', coalesce(sum(r.cost) FILTER (WHERE r.cost_source = 'provider'), 0))
  FROM public.support_ai_runs r
  WHERE r.paid AND r.paid_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
$$;

-- 12. Background continuation: questions nobody's open page is processing. The request row itself is the
-- persistent job; support_ai_claim still allows one run per customer message.
CREATE FUNCTION public.support_ai_pending(_limit integer) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT r.id FROM public.support_requests r
  WHERE public.support_ai_on() AND r.status = 'open' AND r.assigned_to IS NULL AND r.first_response_at IS NULL
    AND r.last_author_type = 'customer' AND r.ai_state <> 'handed_over'
    AND r.last_message_at < now() - interval '45 seconds'
    AND NOT EXISTS (SELECT 1 FROM public.support_ai_runs x WHERE x.request_id = r.id AND x.kind = 'customer' AND x.created_at >= r.last_message_at)
  ORDER BY r.last_message_at
  LIMIT least(greatest(coalesce(_limit, 5), 1), 20)
$$;

-- Closes steps that never finished; their customer questions go to a person.
CREATE FUNCTION public.support_ai_reap() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r record;
  v_count integer := 0;
BEGIN
  PERFORM 1 FROM public.support_ai_settings WHERE id FOR UPDATE;
  FOR r IN SELECT id, request_id, kind FROM public.support_ai_runs WHERE status = 'running' AND created_at < now() - interval '3 minutes' LOOP
    UPDATE public.support_ai_runs SET status = 'failed', reason = 'expired', error_code = 'expired', finished_at = now() WHERE id = r.id;
    IF r.kind = 'customer' THEN PERFORM public.support_ai_handover(r.request_id, 'ai_unavailable', r.id); END IF;
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END $$;

-- 13. The switch is checked again immediately before an automatic reply is published.
CREATE OR REPLACE FUNCTION public.support_ai_finish(_run uuid, _status text, _reason text, _body text, _article uuid,
  _chars_out integer, _error text, _pause_seconds integer) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_run public.support_ai_runs%ROWTYPE;
  v_request public.support_requests%ROWTYPE;
  v_body text := coalesce(btrim(_body), '');
  v_last uuid;
BEGIN
  PERFORM 1 FROM public.support_ai_settings WHERE id FOR UPDATE;
  SELECT * INTO v_run FROM public.support_ai_runs WHERE id = _run FOR UPDATE;
  IF NOT FOUND OR v_run.status <> 'running' THEN RETURN 'gone'; END IF;
  IF v_run.paid THEN
    IF _error IS NULL THEN
      UPDATE public.support_ai_settings SET last_success_at = now() WHERE id;
    ELSE
      UPDATE public.support_ai_settings SET last_error_at = now(), last_error_code = left(_error, 60),
        paused_until = CASE WHEN coalesce(_pause_seconds, 0) > 0 THEN now() + make_interval(secs => least(_pause_seconds, 86400)) ELSE paused_until END,
        pause_reason = CASE WHEN coalesce(_pause_seconds, 0) > 0 THEN left(_error, 60) ELSE pause_reason END
      WHERE id;
    END IF;
  END IF;

  IF v_run.kind <> 'customer' THEN
    UPDATE public.support_ai_runs SET status = CASE WHEN _status = 'done' AND _error IS NULL THEN 'done' ELSE 'failed' END,
      reason = left(_reason, 60), chars_out = greatest(coalesce(_chars_out, 0), 0), error_code = left(_error, 60), finished_at = now()
    WHERE id = v_run.id;
    RETURN CASE WHEN _status = 'done' AND _error IS NULL THEN 'done' ELSE 'failed' END;
  END IF;

  SELECT * INTO v_request FROM public.support_requests WHERE id = v_run.request_id FOR UPDATE;
  SELECT m.id INTO v_last FROM public.support_messages m WHERE m.request_id = v_request.id AND NOT m.internal ORDER BY m.seq DESC LIMIT 1;
  IF v_request.ai_state = 'handed_over' OR v_request.assigned_to IS NOT NULL OR v_request.first_response_at IS NOT NULL
     OR v_request.status <> 'open' OR v_last IS DISTINCT FROM v_run.message_id THEN
    UPDATE public.support_ai_runs SET status = 'discarded', reason = left(_reason, 60), error_code = left(_error, 60),
      chars_out = greatest(coalesce(_chars_out, 0), 0), finished_at = now() WHERE id = v_run.id;
    RETURN 'discarded';
  END IF;

  -- The assistant was switched off while the answer was being prepared: nothing is published, a person takes over.
  IF _status IN ('faq', 'answered') AND NOT public.support_ai_on() THEN
    UPDATE public.support_ai_runs SET status = 'discarded', reason = 'ai_unavailable',
      chars_out = greatest(coalesce(_chars_out, 0), 0), finished_at = now() WHERE id = v_run.id;
    PERFORM public.support_ai_handover(v_request.id, 'ai_unavailable', v_run.id);
    RETURN 'handover';
  END IF;

  IF _status IN ('faq', 'answered') AND v_body <> '' AND length(v_body) <= 4000 THEN
    INSERT INTO public.support_messages (request_id, author_type, body, language, client_key, meta)
    VALUES (v_request.id, 'assistant', v_body, v_run.language, v_run.id, jsonb_build_object('ai', _status, 'article', _article));
    INSERT INTO public.support_status_history (request_id, from_status, to_status, actor_type)
    VALUES (v_request.id, v_request.status, 'waiting_customer', 'assistant');
    UPDATE public.support_requests SET
      status = 'waiting_customer', ai_state = 'active', ai_answers = ai_answers + 1,
      message_count = message_count + 1, customer_unread_count = customer_unread_count + 1,
      last_message_at = now(), last_message_preview = left(v_body, 160), last_author_type = 'assistant', updated_at = now()
    WHERE id = v_request.id;
    UPDATE public.support_ai_runs SET status = _status, article_id = _article, chars_out = length(v_body), finished_at = now() WHERE id = v_run.id;
    RETURN _status;
  END IF;

  UPDATE public.support_ai_runs SET status = CASE WHEN _error IS NULL THEN 'handover' ELSE 'failed' END,
    reason = left(coalesce(_reason, 'uncertain'), 60), error_code = left(_error, 60),
    chars_out = greatest(coalesce(_chars_out, 0), 0), finished_at = now() WHERE id = v_run.id;
  PERFORM public.support_ai_handover(v_request.id, coalesce(_reason, 'uncertain'), v_run.id);
  RETURN 'handover';
END $$;

-- 14. Bounded cleanup (server only). It does nothing while cleanup_enabled is false, which a constraint
-- currently guarantees. One batch touches at most _limit records per category, each found through an
-- index on its date. Never touched: active requests, running sessions, protected requests and chats,
-- the current version of a knowledge article, the administrative audit log and anything financial.
-- Message rows are kept and only emptied, so a conversation keeps its order and its files.
CREATE FUNCTION public.support_cleanup_batch(_limit integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  s public.support_monitor_settings%ROWTYPE;
  v_limit integer;
  v_run uuid;
  v_counts jsonb := '{}'::jsonb;
  v_cut timestamptz;
  v_ids uuid[];
  v_n integer;
  v_m integer;
  d record;
BEGIN
  SELECT * INTO s FROM public.support_monitor_settings WHERE id FOR UPDATE;
  IF NOT s.cleanup_enabled THEN RETURN jsonb_build_object('state', 'off'); END IF;
  IF EXISTS (SELECT 1 FROM public.support_cleanup_runs WHERE status = 'running' AND started_at > now() - interval '10 minutes') THEN
    RETURN jsonb_build_object('state', 'busy');
  END IF;
  UPDATE public.support_cleanup_runs SET status = 'failed', error = 'expired', finished_at = now() WHERE status = 'running';
  v_limit := least(greatest(coalesce(_limit, s.cleanup_batch), 1), 500);
  PERFORM set_config('app.support_retention', 'on', true);
  INSERT INTO public.support_cleanup_runs DEFAULT VALUES RETURNING id INTO v_run;

  FOR d IN SELECT category, days FROM public.support_retention_settings WHERE days IS NOT NULL AND days <= 200000 LOOP
    v_cut := now() - make_interval(days => d.days);
    v_n := 0;

    IF d.category IN ('customer_operator', 'customer_ai') THEN
      -- Conversations of completed requests, counted from closure. AI-only requests are their own category.
      SELECT array_agg(q.id) INTO v_ids FROM (
        SELECT r.id FROM public.support_requests r
        WHERE r.closed_at IS NOT NULL AND r.closed_at < v_cut AND r.content_expired_at IS NULL
          AND r.status IN ('resolved','closed') AND NOT r.retention_hold
          AND (r.ai_state = 'active') = (d.category = 'customer_ai')
          AND NOT EXISTS (SELECT 1 FROM public.support_assist_sessions a WHERE a.request_id = r.id AND a.status IN ('pending','active'))
        ORDER BY r.closed_at LIMIT v_limit FOR UPDATE OF r SKIP LOCKED) q;
      IF v_ids IS NOT NULL THEN
        UPDATE public.support_messages SET body = '', expired_at = now() WHERE request_id = ANY(v_ids) AND expired_at IS NULL;
        DELETE FROM public.support_translations WHERE source_kind = 'message' AND scope_id = ANY(v_ids);
        UPDATE public.support_ratings SET comment = NULL WHERE request_id = ANY(v_ids) AND comment IS NOT NULL;
        UPDATE public.support_ai_unanswered SET question = '' WHERE request_id = ANY(v_ids) AND question <> '';
        UPDATE public.support_requests SET subject = '', last_message_preview = NULL, content_expired_at = now() WHERE id = ANY(v_ids);
        v_n := cardinality(v_ids);
      END IF;

    ELSIF d.category = 'attachments' THEN
      -- Only the decision is recorded here; the server removes the files from both storage areas and reports back.
      INSERT INTO public.support_cleanup_files (kind, attachment_id, object_path)
      SELECT 'request', a.id, a.object_path FROM public.support_attachments a JOIN public.support_requests r ON r.id = a.request_id
      WHERE a.status = 'stored' AND a.object_path IS NOT NULL AND a.created_at < v_cut
        AND r.status IN ('resolved','closed') AND r.closed_at < v_cut AND NOT r.retention_hold
        AND NOT EXISTS (SELECT 1 FROM public.support_cleanup_files f WHERE f.attachment_id = a.id)
      ORDER BY a.created_at LIMIT v_limit
      ON CONFLICT (attachment_id) DO NOTHING;
      GET DIAGNOSTICS v_n = ROW_COUNT;
      INSERT INTO public.support_cleanup_files (kind, attachment_id, object_path)
      SELECT 'chat', a.id, a.object_path FROM public.support_chat_attachments a JOIN public.support_chats c ON c.id = a.chat_id
      WHERE a.status = 'stored' AND a.object_path IS NOT NULL AND a.created_at < v_cut AND NOT c.retention_hold
        AND NOT EXISTS (SELECT 1 FROM public.support_cleanup_files f WHERE f.attachment_id = a.id)
      ORDER BY a.created_at LIMIT v_limit
      ON CONFLICT (attachment_id) DO NOTHING;
      GET DIAGNOSTICS v_m = ROW_COUNT;
      v_n := v_n + v_m;

    ELSIF d.category = 'internal_chat' THEN
      WITH upd AS (
        UPDATE public.support_chat_messages m SET body = '', expired_at = now()
        WHERE m.id IN (
          SELECT m2.id FROM public.support_chat_messages m2 JOIN public.support_chats c ON c.id = m2.chat_id
          WHERE m2.expired_at IS NULL AND m2.created_at < v_cut AND NOT c.retention_hold
          ORDER BY m2.created_at LIMIT v_limit)
        RETURNING m.id
      ), tr AS (
        DELETE FROM public.support_translations t USING upd WHERE t.source_kind = 'chat' AND t.source_id = upd.id
      )
      SELECT count(*) INTO v_n FROM upd;

    ELSIF d.category = 'internal_notes' THEN
      WITH del AS (
        DELETE FROM public.support_notes n
        WHERE n.id IN (
          SELECT n2.id FROM public.support_notes n2 JOIN public.support_requests r ON r.id = n2.request_id
          WHERE n2.created_at < v_cut AND r.status IN ('resolved','closed') AND NOT r.retention_hold
          ORDER BY n2.created_at LIMIT v_limit)
        RETURNING n.id
      ), tr AS (
        DELETE FROM public.support_translations t USING del WHERE t.source_kind = 'note' AND t.source_id = del.id
      )
      SELECT count(*) INTO v_n FROM del;

    ELSIF d.category = 'assist_history' THEN
      SELECT array_agg(q.id) INTO v_ids FROM (
        SELECT a.id FROM public.support_assist_sessions a JOIN public.support_requests r ON r.id = a.request_id
        WHERE a.status NOT IN ('pending','active') AND a.requested_at < v_cut AND coalesce(a.ended_at, a.requested_at) < v_cut
          AND NOT a.retention_hold AND NOT r.retention_hold
        ORDER BY a.requested_at LIMIT v_limit) q;
      IF v_ids IS NOT NULL THEN
        DELETE FROM public.support_assist_signals WHERE session_id = ANY(v_ids);
        DELETE FROM public.support_assist_events WHERE session_id = ANY(v_ids);
        DELETE FROM public.support_assist_actions WHERE session_id = ANY(v_ids);
        DELETE FROM public.support_assist_sessions WHERE id = ANY(v_ids);
        v_n := cardinality(v_ids);
      END IF;

    ELSIF d.category = 'operator_actions' THEN
      DELETE FROM public.support_status_history WHERE id IN (
        SELECT h.id FROM public.support_status_history h JOIN public.support_requests r ON r.id = h.request_id
        WHERE h.created_at < v_cut AND r.status IN ('resolved','closed') AND NOT r.retention_hold
        ORDER BY h.created_at LIMIT v_limit);
      GET DIAGNOSTICS v_n = ROW_COUNT;
      DELETE FROM public.support_assignments WHERE id IN (
        SELECT a.id FROM public.support_assignments a JOIN public.support_requests r ON r.id = a.request_id
        WHERE a.created_at < v_cut AND r.status IN ('resolved','closed') AND NOT r.retention_hold
        ORDER BY a.created_at LIMIT v_limit);
      GET DIAGNOSTICS v_m = ROW_COUNT;
      v_n := v_n + v_m;
      DELETE FROM public.support_operator_events WHERE id IN (
        SELECT e.id FROM public.support_operator_events e WHERE e.created_at < v_cut ORDER BY e.created_at LIMIT v_limit);
      GET DIAGNOSTICS v_m = ROW_COUNT;
      v_n := v_n + v_m;

    ELSIF d.category = 'ai_records' THEN
      -- The current month is kept whatever the period says: the monthly limits are counted from these records.
      v_cut := least(v_cut, date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC');
      DELETE FROM public.support_ai_unanswered WHERE id IN (
        SELECT u.id FROM public.support_ai_unanswered u JOIN public.support_requests r ON r.id = u.request_id
        WHERE u.created_at < v_cut AND r.status IN ('resolved','closed') AND NOT r.retention_hold
        ORDER BY u.created_at LIMIT v_limit);
      GET DIAGNOSTICS v_n = ROW_COUNT;
      DELETE FROM public.support_ai_runs WHERE id IN (
        SELECT x.id FROM public.support_ai_runs x JOIN public.support_requests r ON r.id = x.request_id
        WHERE x.created_at < v_cut AND x.status <> 'running' AND r.status IN ('resolved','closed') AND NOT r.retention_hold
        ORDER BY x.created_at LIMIT v_limit);
      GET DIAGNOSTICS v_m = ROW_COUNT;
      v_n := v_n + v_m;
      DELETE FROM public.support_translation_usage WHERE day < (v_cut AT TIME ZONE 'utc')::date;
      GET DIAGNOSTICS v_m = ROW_COUNT;
      v_n := v_n + v_m;

    ELSIF d.category = 'kb_history' THEN
      -- The record of an article's current version always stays.
      DELETE FROM public.support_kb_history WHERE id IN (
        SELECT h.id FROM public.support_kb_history h JOIN public.support_kb_articles a ON a.id = h.article_id
        WHERE h.created_at < v_cut AND h.version < a.version
        ORDER BY h.created_at LIMIT v_limit);
      GET DIAGNOSTICS v_n = ROW_COUNT;
    END IF;

    v_counts := v_counts || jsonb_build_object(d.category, v_n);
  END LOOP;

  UPDATE public.support_cleanup_runs SET counts = v_counts WHERE id = v_run;
  RETURN jsonb_build_object('state', 'run', 'run', v_run, 'counts', v_counts);
END $$;

-- Files whose removal is due. Each is checked again: a file of a protected, reopened or still referenced record is left alone.
CREATE FUNCTION public.support_cleanup_files_claim(_limit integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  f record;
  v_ok boolean;
  v_out jsonb := '[]'::jsonb;
BEGIN
  IF NOT coalesce((SELECT cleanup_enabled FROM public.support_monitor_settings WHERE id), false) THEN RETURN v_out; END IF;
  FOR f IN
    SELECT * FROM public.support_cleanup_files
    WHERE status = 'pending' AND next_attempt_at <= now() AND (lease_until IS NULL OR lease_until < now())
    ORDER BY next_attempt_at LIMIT least(greatest(coalesce(_limit, 10), 1), 50) FOR UPDATE SKIP LOCKED
  LOOP
    IF f.kind = 'request' THEN
      SELECT EXISTS (SELECT 1 FROM public.support_attachments a JOIN public.support_requests r ON r.id = a.request_id
        WHERE a.id = f.attachment_id AND a.status = 'stored' AND a.object_path = f.object_path
          AND r.status IN ('resolved','closed') AND NOT r.retention_hold) INTO v_ok;
    ELSE
      SELECT EXISTS (SELECT 1 FROM public.support_chat_attachments a JOIN public.support_chats c ON c.id = a.chat_id
        WHERE a.id = f.attachment_id AND a.status = 'stored' AND a.object_path = f.object_path AND NOT c.retention_hold) INTO v_ok;
    END IF;
    IF NOT v_ok THEN
      -- No longer eligible: the decision is withdrawn and made again later if it still applies.
      DELETE FROM public.support_cleanup_files WHERE id = f.id;
      CONTINUE;
    END IF;
    IF EXISTS (SELECT 1 FROM public.support_attachments a WHERE a.object_path = f.object_path AND a.status = 'stored' AND a.id <> f.attachment_id)
       OR EXISTS (SELECT 1 FROM public.support_chat_attachments a WHERE a.object_path = f.object_path AND a.status = 'stored' AND a.id <> f.attachment_id) THEN
      UPDATE public.support_cleanup_files SET status = 'failed', last_error = 'referenced', finished_at = now() WHERE id = f.id;
      CONTINUE;
    END IF;
    UPDATE public.support_cleanup_files SET lease_until = now() + interval '5 minutes', attempts = attempts + 1 WHERE id = f.id;
    v_out := v_out || jsonb_build_object('id', f.id, 'path', f.object_path);
  END LOOP;
  RETURN v_out;
END $$;

-- The result of one file: removed from both areas and verified, or failed (retried later, at most six times).
CREATE FUNCTION public.support_cleanup_file_done(_id uuid, _ok boolean, _error text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  f public.support_cleanup_files%ROWTYPE;
BEGIN
  SELECT * INTO f FROM public.support_cleanup_files WHERE id = _id AND status = 'pending' FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF coalesce(_ok, false) THEN
    IF f.kind = 'request' THEN
      UPDATE public.support_attachments SET status = 'removed', bucket = NULL, object_path = NULL WHERE id = f.attachment_id;
    ELSE
      UPDATE public.support_chat_attachments SET status = 'removed', bucket = NULL, object_path = NULL WHERE id = f.attachment_id;
    END IF;
    UPDATE public.support_cleanup_files SET status = 'deleted', lease_until = NULL, last_error = NULL, finished_at = now() WHERE id = f.id;
  ELSE
    UPDATE public.support_cleanup_files SET
      status = CASE WHEN attempts >= 6 THEN 'failed' ELSE 'pending' END,
      finished_at = CASE WHEN attempts >= 6 THEN now() END,
      lease_until = NULL, last_error = left(coalesce(_error, 'unknown'), 200),
      next_attempt_at = now() + CASE WHEN attempts <= 1 THEN interval '10 minutes' WHEN attempts = 2 THEN interval '1 hour' ELSE interval '1 day' END
    WHERE id = f.id;
  END IF;
END $$;

-- A run is complete only when nothing failed; anything else is recorded as partial or failed.
CREATE FUNCTION public.support_cleanup_finish(_run uuid, _deleted integer, _failed integer, _error text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.support_cleanup_runs SET finished_at = now(),
    files_deleted = greatest(coalesce(_deleted, 0), 0), files_failed = greatest(coalesce(_failed, 0), 0), error = left(_error, 300),
    status = CASE WHEN _error IS NOT NULL THEN 'failed' WHEN coalesce(_failed, 0) > 0 THEN 'partial' ELSE 'completed' END
  WHERE id = _run AND status = 'running'
$$;

-- 15. Who may call what. Reads are for the server after it checked the page's right; changes run as the administrator.
REVOKE EXECUTE ON FUNCTION public.support_now_counts(), public.support_stats(timestamptz, timestamptz), public.support_monitor(),
  public.support_operator_stats(timestamptz, timestamptz, uuid), public.support_satisfaction(timestamptz, timestamptz, uuid, integer, integer),
  public.support_alerts(), public.support_action_log(text, integer, integer),
  public.support_ai_cost(uuid, integer, integer, integer, numeric), public.support_ai_spending(), public.support_ai_pending(integer), public.support_ai_reap(),
  public.support_cleanup_batch(integer), public.support_cleanup_files_claim(integer), public.support_cleanup_file_done(uuid, boolean, text),
  public.support_cleanup_finish(uuid, integer, integer, text)
  FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.support_now_counts(), public.support_stats(timestamptz, timestamptz), public.support_monitor(),
  public.support_operator_stats(timestamptz, timestamptz, uuid), public.support_satisfaction(timestamptz, timestamptz, uuid, integer, integer),
  public.support_alerts(), public.support_action_log(text, integer, integer),
  public.support_ai_cost(uuid, integer, integer, integer, numeric), public.support_ai_spending(), public.support_ai_pending(integer), public.support_ai_reap(),
  public.support_cleanup_batch(integer), public.support_cleanup_files_claim(integer), public.support_cleanup_file_done(uuid, boolean, text),
  public.support_cleanup_finish(uuid, integer, integer, text)
  TO service_role;
REVOKE EXECUTE ON FUNCTION public.support_stage8_settings_save(jsonb, jsonb, boolean), public.support_retention_hold(uuid, boolean),
  public.support_ai_budget_save(numeric, numeric) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.support_stage8_settings_save(jsonb, jsonb, boolean), public.support_retention_hold(uuid, boolean),
  public.support_ai_budget_save(numeric, numeric) TO authenticated, service_role;
