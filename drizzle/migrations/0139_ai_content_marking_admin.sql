-- Centralized AI content marking, order 31: administration. Additive only.
-- Processing, enforcement and scheduling stay locked off by their constraints.

-- 1. One staff permission for viewing the section (an Editor needs it; Admins do not).
ALTER TABLE public.admin_permissions DROP CONSTRAINT admin_permissions_permission_check;
ALTER TABLE public.admin_permissions ADD CONSTRAINT admin_permissions_permission_check
  CHECK (permission = 'card_recovery' OR permission = 'manage_announcement_ticker' OR permission = 'manage_site_design'
         OR permission = 'manage_gift_card_designs' OR permission = 'view_greeting_calendar' OR permission = 'view_ai_marking'
         OR permission ~ '^(generator|incident|live|pvg)_[a-z_]{2,40}$');

-- 2. Saved administrative configuration, one row per section, and its unchangeable history.
--    A missing row means the built-in defaults.
CREATE TABLE public.content_marking_admin_config (
  section text PRIMARY KEY CHECK (section IN ('appearance','rules','engines','finance')),
  value jsonb NOT NULL CHECK (jsonb_typeof(value) = 'object'),
  version integer NOT NULL CHECK (version >= 1),
  rule_version text CHECK (rule_version IS NULL OR length(rule_version) <= 40),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
REVOKE ALL ON public.content_marking_admin_config FROM anon, authenticated;
GRANT ALL ON public.content_marking_admin_config TO service_role;
ALTER TABLE public.content_marking_admin_config ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.content_marking_admin_config_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  section text NOT NULL,
  version integer NOT NULL,
  previous jsonb,
  value jsonb NOT NULL,
  rule_version text,
  changed_by uuid,
  changed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (section, version)
);
CREATE INDEX content_marking_admin_config_history_time_idx ON public.content_marking_admin_config_history (changed_at DESC);
REVOKE ALL ON public.content_marking_admin_config_history FROM anon, authenticated;
GRANT SELECT, INSERT ON public.content_marking_admin_config_history TO service_role;
ALTER TABLE public.content_marking_admin_config_history ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.content_marking_admin_config_history_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION 'content marking configuration history cannot be changed';
END $$;
CREATE TRIGGER content_marking_admin_config_history_immutable
  BEFORE UPDATE OR DELETE ON public.content_marking_admin_config_history
  FOR EACH ROW EXECUTE FUNCTION public.content_marking_admin_config_history_immutable();

-- Saves one section. Full administrators only; values outside the permitted ranges are refused,
-- so an appearance setting can never make the icon unreadable or remove a marking.
CREATE FUNCTION public.content_marking_admin_config_save(
  p_admin uuid, p_section text, p_value jsonb, p_expected_version integer, p_rule_version text
) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  cur public.content_marking_admin_config;
  v integer;
  ok boolean := true;
BEGIN
  IF p_admin IS NULL OR NOT public.is_full_admin(p_admin) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_section IS NULL OR p_section NOT IN ('appearance','rules','engines','finance')
     OR p_value IS NULL OR jsonb_typeof(p_value) <> 'object' OR length(p_value::text) > 20000 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;

  IF p_section = 'appearance' THEN
    ok := coalesce(p_value->>'variant' IN ('transparent','solid'), false)
      AND coalesce(p_value->>'label' IN ('basic','specific'), false)
      AND coalesce(p_value->>'corner' IN ('bottom-right','bottom-left','top-right','top-left'), false)
      AND coalesce(p_value->>'fixedTone' IN ('black','white'), false)
      AND coalesce(jsonb_typeof(p_value->'autoContrast') = 'boolean', false)
      AND coalesce(jsonb_typeof(p_value->'sizePercent') = 'number' AND (p_value->>'sizePercent')::numeric BETWEEN 5 AND 12, false)
      AND coalesce(jsonb_typeof(p_value->'marginPercent') = 'number' AND (p_value->>'marginPercent')::numeric BETWEEN 1.5 AND 6, false);
  ELSIF p_section = 'rules' THEN
    -- product -> media -> standard | review. There is no value that switches a marking off.
    ok := NOT EXISTS (
      SELECT 1 FROM jsonb_each(p_value) pr
       WHERE jsonb_typeof(pr.value) <> 'object' OR length(pr.key) > 40
          OR EXISTS (SELECT 1 FROM jsonb_each(pr.value) m
                      WHERE m.key NOT IN ('image','video','audio') OR jsonb_typeof(m.value) <> 'string'
                         OR (m.value #>> '{}') NOT IN ('standard','review')));
  ELSIF p_section = 'engines' THEN
    ok := NOT EXISTS (
      SELECT 1 FROM jsonb_each(p_value) s
       WHERE s.key NOT IN ('image','video','audio','watermark','credentials') OR jsonb_typeof(s.value) <> 'object'
          OR EXISTS (SELECT 1 FROM jsonb_each(s.value) e
                      WHERE e.key NOT IN ('primary','backup')
                         OR jsonb_typeof(e.value) NOT IN ('string','null')
                         OR length(coalesce(e.value #>> '{}', '')) > 120));
  ELSE
    ok := coalesce(p_value->>'currency' ~ '^[A-Z]{3}$', false)
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_each(p_value) f
         WHERE f.key NOT IN ('currency','dailyWarning','monthlyWarning')
            OR (f.key <> 'currency' AND (jsonb_typeof(f.value) NOT IN ('number','null')
                OR (jsonb_typeof(f.value) = 'number' AND ((f.value #>> '{}')::numeric < 0 OR (f.value #>> '{}')::numeric > 1000000)))));
  END IF;
  IF NOT coalesce(ok, false) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;

  -- One save of a section at a time.
  PERFORM pg_advisory_xact_lock(hashtext('content_marking_admin_config:' || p_section));
  SELECT * INTO cur FROM public.content_marking_admin_config WHERE section = p_section;
  IF coalesce(cur.version, 0) <> coalesce(p_expected_version, 0) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'conflict', 'version', coalesce(cur.version, 0));
  END IF;
  IF cur.section IS NOT NULL AND cur.value = p_value THEN
    RETURN jsonb_build_object('ok', true, 'version', cur.version, 'unchanged', true);
  END IF;
  v := coalesce(cur.version, 0) + 1;
  INSERT INTO public.content_marking_admin_config (section, value, version, rule_version, updated_at, updated_by)
    VALUES (p_section, p_value, v, left(p_rule_version, 40), now(), p_admin)
    ON CONFLICT (section) DO UPDATE SET value = EXCLUDED.value, version = EXCLUDED.version, rule_version = EXCLUDED.rule_version,
      updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by;
  INSERT INTO public.content_marking_admin_config_history (section, version, previous, value, rule_version, changed_by)
    VALUES (p_section, v, cur.value, p_value, left(p_rule_version, 40), p_admin);
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data, request_metadata)
    VALUES (p_admin, 'content_marking.settings_saved', 'content_marking_config', p_section, cur.value,
      jsonb_build_object('version', v, 'rule_version', left(p_rule_version, 40), 'value', p_value), '{}'::jsonb);
  RETURN jsonb_build_object('ok', true, 'version', v);
END $$;

-- 3. Limits for historical batches (the bounds every approval is checked against).
CREATE FUNCTION public.content_marking_admin_backlog_limits(
  p_admin uuid, p_batch_max integer, p_concurrency integer, p_cost_limit numeric
) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE s public.content_marking_settings;
BEGIN
  IF p_admin IS NULL OR NOT public.is_full_admin(p_admin) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_batch_max IS NULL OR p_batch_max < 1 OR p_batch_max > 5000
     OR p_concurrency IS NULL OR p_concurrency < 1 OR p_concurrency > 10
     OR p_cost_limit IS NULL OR p_cost_limit < 0 OR p_cost_limit > 100000 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  SELECT * INTO s FROM public.content_marking_settings WHERE id FOR UPDATE;
  IF s.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'unavailable');
  END IF;
  UPDATE public.content_marking_settings SET backlog_batch_max = p_batch_max, backlog_concurrency = p_concurrency,
    backlog_cost_limit = p_cost_limit, updated_at = now(), updated_by = p_admin WHERE id;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data, request_metadata)
    VALUES (p_admin, 'content_marking.backlog_limits_saved', 'content_marking_settings', 'backlog',
      jsonb_build_object('batch_max', s.backlog_batch_max, 'concurrency', s.backlog_concurrency, 'cost_limit', s.backlog_cost_limit),
      jsonb_build_object('batch_max', p_batch_max, 'concurrency', p_concurrency, 'cost_limit', p_cost_limit, 'currency', s.backlog_cost_currency),
      '{}'::jsonb);
  RETURN jsonb_build_object('ok', true);
END $$;

-- 4. A requested retry of a failed job, through the existing restart rule, with its audit record.
--    The job starts its bounded attempts again; nothing here touches customer credits.
CREATE FUNCTION public.content_marking_admin_job_retry(p_admin uuid, p_job_id uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE j public.content_marking_jobs;
BEGIN
  IF p_admin IS NULL OR NOT public.is_full_admin(p_admin) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  SELECT * INTO j FROM public.content_marking_jobs WHERE id = p_job_id FOR UPDATE;
  IF j.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF j.status <> 'failed' OR NOT public.content_marking_job_requeue(j.id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_failed');
  END IF;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data, request_metadata)
    VALUES (p_admin, 'content_marking.job_retry_requested', 'content_marking_job', j.id::text,
      jsonb_build_object('status', j.status, 'attempts', j.attempts, 'last_error', left(j.last_error, 300)),
      jsonb_build_object('status', 'queued', 'product', j.product), '{}'::jsonb);
  RETURN jsonb_build_object('ok', true);
END $$;

-- 5. Counters for the administration pages. Read-only.
CREATE FUNCTION public.content_marking_admin_marks(p_verification jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE WHEN jsonb_typeof(p_verification) = 'object' THEN p_verification ELSE '{}'::jsonb END;
$$;

CREATE FUNCTION public.content_marking_admin_stats(p_from timestamptz, p_to timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = public AS $$
  WITH r AS (
    SELECT r.product, r.status, r.attempts, p.media, public.content_marking_admin_marks(r.verification) AS v
      FROM public.content_marking_records r
      JOIN public.content_provenance p ON p.id = r.provenance_id
     WHERE r.status <> 'superseded'
       AND (p_from IS NULL OR r.created_at >= p_from) AND (p_to IS NULL OR r.created_at < p_to)
  ), f AS (
    SELECT r.*,
      EXISTS (SELECT 1 FROM jsonb_each(r.v) e WHERE e.value->>'verified' = 'true' AND e.value->>'by' IN ('provider','existing')) AS by_provider,
      EXISTS (SELECT 1 FROM jsonb_each(r.v) e WHERE e.value->>'verified' = 'true' AND e.value->>'by' = 'project_joy') AS by_pj,
      EXISTS (SELECT 1 FROM jsonb_each(r.v) e WHERE e.value->>'verified' = 'true' AND e.value->>'by' = 'marking_service') AS by_service
    FROM r
  )
  SELECT jsonb_build_object(
    'total', count(*),
    'processed', count(*) FILTER (WHERE attempts > 0),
    'by_provider', count(*) FILTER (WHERE by_provider),
    'by_project_joy', count(*) FILTER (WHERE by_pj),
    'by_service', count(*) FILTER (WHERE by_service),
    'visible', count(*) FILTER (WHERE v->'visible'->>'verified' = 'true'),
    'watermark', count(*) FILTER (WHERE v->'watermark'->>'verified' = 'true'),
    'credentials', count(*) FILTER (WHERE v->'credentials'->>'verified' = 'true'),
    'not_required', count(*) FILTER (WHERE status = 'not_required'),
    'pending', count(*) FILTER (WHERE status IN ('pending','processing')),
    'verified', count(*) FILTER (WHERE status = 'verified'),
    'applied', count(*) FILTER (WHERE status = 'applied'),
    'failed', count(*) FILTER (WHERE status = 'failed'),
    'needs_review', count(*) FILTER (WHERE status = 'needs_review'),
    'origin_pending', (SELECT count(*) FROM public.content_provenance_failures x WHERE x.status = 'pending'
        AND (p_from IS NULL OR x.created_at >= p_from) AND (p_to IS NULL OR x.created_at < p_to)),
    'groups', coalesce((SELECT jsonb_agg(g ORDER BY g->>'product', g->>'media') FROM (
        SELECT jsonb_build_object('product', product, 'media', media, 'total', count(*),
          'verified', count(*) FILTER (WHERE status = 'verified'),
          'pending', count(*) FILTER (WHERE status IN ('pending','processing')),
          'failed', count(*) FILTER (WHERE status = 'failed'),
          'not_required', count(*) FILTER (WHERE status = 'not_required'),
          'held', count(*) FILTER (WHERE status IN ('needs_review','applied'))) AS g
        FROM f GROUP BY product, media) q), '[]'::jsonb)
  ) FROM f;
$$;

CREATE FUNCTION public.content_marking_admin_monitor() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT jsonb_build_object(
    'now', now(),
    'settings', (SELECT jsonb_build_object('processing_enabled', s.processing_enabled, 'enforced', s.enforced,
        'scheduling_enabled', s.scheduling_enabled, 'scheduling_since', s.scheduling_since, 'recording_since', s.recording_since)
      FROM public.content_marking_settings s),
    'jobs', (SELECT jsonb_build_object(
        'queued', count(*) FILTER (WHERE j.status = 'queued'),
        'running', count(*) FILTER (WHERE j.status = 'running'),
        'failed', count(*) FILTER (WHERE j.status = 'failed'),
        'done_24h', count(*) FILTER (WHERE j.status = 'done' AND j.finished_at > now() - interval '24 hours'),
        'delayed', count(*) FILTER (WHERE j.status = 'queued' AND j.attempts > 0 AND j.next_attempt_at > now()),
        'stalled', count(*) FILTER (WHERE j.status = 'running' AND j.lease_expires_at < now()),
        'requested', count(*) FILTER (WHERE j.status = 'queued' AND j.requested_at IS NOT NULL),
        'in_batches', count(*) FILTER (WHERE j.status = 'queued' AND j.backlog_batch_id IS NOT NULL),
        'retried', count(*) FILTER (WHERE j.status IN ('queued','running') AND j.attempts > 1),
        'attempts_max', coalesce(max(j.attempts) FILTER (WHERE j.status IN ('queued','running','failed')), 0),
        'oldest_queued', min(j.enqueued_at) FILTER (WHERE j.status = 'queued'),
        'last_taken', max(j.updated_at) FILTER (WHERE j.attempts > 0))
      FROM public.content_marking_jobs j),
    'backlog', (SELECT count(*) FROM public.content_marking_backlog),
    'records', (SELECT jsonb_build_object(
        'pending', count(*) FILTER (WHERE r.status = 'pending'),
        'processing', count(*) FILTER (WHERE r.status = 'processing'),
        'finished_24h', count(*) FILTER (WHERE r.updated_at > now() - interval '24 hours' AND r.status IN ('verified','applied')),
        'failed_24h', count(*) FILTER (WHERE r.updated_at > now() - interval '24 hours' AND r.status = 'failed'),
        'avg_ms_24h', round(avg(r.duration_ms) FILTER (WHERE r.updated_at > now() - interval '24 hours' AND r.duration_ms IS NOT NULL)),
        'max_ms_24h', max(r.duration_ms) FILTER (WHERE r.updated_at > now() - interval '24 hours'),
        'last_processed', max(r.updated_at) FILTER (WHERE r.attempts > 0))
      FROM public.content_marking_records r WHERE r.status <> 'superseded'),
    'batches_running', (SELECT count(*) FROM public.content_marking_backlog_batches b WHERE b.status = 'approved'),
    'batches_paused', (SELECT count(*) FROM public.content_marking_backlog_batches b WHERE b.status = 'paused'),
    'origin_pending', (SELECT count(*) FROM public.content_provenance_failures x WHERE x.status = 'pending')
  );
$$;

-- What the engines recorded about themselves in the processing reports of the last 90 days.
CREATE FUNCTION public.content_marking_admin_engines() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(e), '[]'::jsonb) FROM (
    SELECT jsonb_build_object('engine', s->>'engine',
      'applied', count(*) FILTER (WHERE s->>'result' = 'applied'),
      'failures', count(*) FILTER (WHERE s->>'result' IN ('error','not_verified')),
      'unavailable', count(*) FILTER (WHERE s->>'result' = 'unavailable'),
      'last_failure', max(r.updated_at) FILTER (WHERE s->>'result' IN ('error','not_verified')),
      'last_reason', (array_agg(s->>'reason' ORDER BY r.updated_at DESC) FILTER (WHERE s->>'result' IN ('error','not_verified')))[1]) AS e
    FROM public.content_marking_records r
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(r.processing->'steps') = 'array' THEN r.processing->'steps' ELSE '[]'::jsonb END) s
    WHERE r.updated_at > now() - interval '90 days' AND s->>'engine' IS NOT NULL
    GROUP BY s->>'engine') q;
$$;

-- Expenses from what the engines really reported. A processed file without a reported cost is
-- "unknown", never zero. No estimates are stored anywhere, so none are invented here.
CREATE FUNCTION public.content_marking_admin_expenses(p_from timestamptz, p_to timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = public AS $$
  WITH r AS (
    SELECT r.product, p.media, coalesce(r.provider, '') AS provider, r.cost, coalesce(r.cost_currency, '') AS currency,
      coalesce(r.applied_at, r.verified_at, r.updated_at) AS at,
      coalesce((SELECT string_agg(DISTINCT s->>'engine', ', ' ORDER BY s->>'engine')
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(r.processing->'steps') = 'array' THEN r.processing->'steps' ELSE '[]'::jsonb END) s
        WHERE s->>'result' = 'applied' AND s->>'engine' IS NOT NULL), '') AS engine
    FROM public.content_marking_records r
    JOIN public.content_provenance p ON p.id = r.provenance_id
    WHERE r.attempts > 0
  ), f AS (
    SELECT * FROM r WHERE (p_from IS NULL OR at >= p_from) AND (p_to IS NULL OR at < p_to)
  )
  SELECT jsonb_build_object(
    'files', (SELECT count(*) FROM f),
    'unknown', (SELECT count(*) FROM f WHERE cost IS NULL),
    'reported', coalesce((SELECT jsonb_agg(jsonb_build_object('currency', currency, 'amount', amount, 'files', files)) FROM (
        SELECT currency, sum(cost) AS amount, count(*) AS files FROM f WHERE cost IS NOT NULL GROUP BY currency) q), '[]'::jsonb),
    'by_provider', coalesce((SELECT jsonb_agg(jsonb_build_object('key', provider, 'currency', currency, 'amount', amount, 'files', files, 'unknown', unknown) ORDER BY provider) FROM (
        SELECT provider, max(currency) FILTER (WHERE cost IS NOT NULL) AS currency, sum(cost) AS amount, count(*) AS files, count(*) FILTER (WHERE cost IS NULL) AS unknown
          FROM f GROUP BY provider) q), '[]'::jsonb),
    'by_engine', coalesce((SELECT jsonb_agg(jsonb_build_object('key', engine, 'currency', currency, 'amount', amount, 'files', files, 'unknown', unknown) ORDER BY engine) FROM (
        SELECT engine, max(currency) FILTER (WHERE cost IS NOT NULL) AS currency, sum(cost) AS amount, count(*) AS files, count(*) FILTER (WHERE cost IS NULL) AS unknown
          FROM f GROUP BY engine) q), '[]'::jsonb),
    'by_product', coalesce((SELECT jsonb_agg(jsonb_build_object('key', product, 'media', media, 'currency', currency, 'amount', amount, 'files', files, 'unknown', unknown) ORDER BY product, media) FROM (
        SELECT product, media, max(currency) FILTER (WHERE cost IS NOT NULL) AS currency, sum(cost) AS amount, count(*) AS files, count(*) FILTER (WHERE cost IS NULL) AS unknown
          FROM f GROUP BY product, media) q), '[]'::jsonb),
    'daily', coalesce((SELECT jsonb_agg(jsonb_build_object('day', day, 'currency', currency, 'amount', amount, 'files', files) ORDER BY day DESC) FROM (
        SELECT (at AT TIME ZONE 'UTC')::date AS day, currency, sum(cost) AS amount, count(*) AS files FROM f WHERE cost IS NOT NULL
         GROUP BY 1, 2 ORDER BY 1 DESC LIMIT 62) q), '[]'::jsonb),
    'monthly', coalesce((SELECT jsonb_agg(jsonb_build_object('month', month, 'currency', currency, 'amount', amount, 'files', files) ORDER BY month DESC) FROM (
        SELECT to_char(at AT TIME ZONE 'UTC', 'YYYY-MM') AS month, currency, sum(cost) AS amount, count(*) AS files FROM f WHERE cost IS NOT NULL
         GROUP BY 1, 2 ORDER BY 1 DESC LIMIT 36) q), '[]'::jsonb),
    'today', coalesce((SELECT jsonb_agg(jsonb_build_object('currency', currency, 'amount', amount)) FROM (
        SELECT currency, sum(cost) AS amount FROM r WHERE cost IS NOT NULL AND at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' GROUP BY currency) q), '[]'::jsonb),
    'this_month', coalesce((SELECT jsonb_agg(jsonb_build_object('currency', currency, 'amount', amount)) FROM (
        SELECT currency, sum(cost) AS amount FROM r WHERE cost IS NOT NULL AND at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' GROUP BY currency) q), '[]'::jsonb),
    'batches', coalesce((SELECT jsonb_agg(jsonb_build_object('currency', cost_currency, 'spent', spent, 'limit', lim)) FROM (
        SELECT cost_currency, sum(cost_spent) AS spent, sum(cost_limit) AS lim FROM public.content_marking_backlog_batches GROUP BY cost_currency) q), '[]'::jsonb)
  );
$$;

-- Lists of the history and failure pages.
CREATE INDEX content_marking_records_created_idx ON public.content_marking_records (created_at DESC, id);
CREATE INDEX content_marking_jobs_failed_idx ON public.content_marking_jobs (updated_at DESC) WHERE status = 'failed';

REVOKE EXECUTE ON FUNCTION public.content_marking_admin_config_history_immutable() FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.content_marking_admin_config_save(uuid,text,jsonb,integer,text) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.content_marking_admin_backlog_limits(uuid,integer,integer,numeric) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.content_marking_admin_job_retry(uuid,uuid) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.content_marking_admin_marks(jsonb) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.content_marking_admin_stats(timestamptz,timestamptz) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.content_marking_admin_monitor() FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.content_marking_admin_engines() FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.content_marking_admin_expenses(timestamptz,timestamptz) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.content_marking_admin_config_save(uuid,text,jsonb,integer,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.content_marking_admin_backlog_limits(uuid,integer,integer,numeric) TO service_role;
GRANT EXECUTE ON FUNCTION public.content_marking_admin_job_retry(uuid,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.content_marking_admin_marks(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.content_marking_admin_stats(timestamptz,timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.content_marking_admin_monitor() TO service_role;
GRANT EXECUTE ON FUNCTION public.content_marking_admin_engines() TO service_role;
GRANT EXECUTE ON FUNCTION public.content_marking_admin_expenses(timestamptz,timestamptz) TO service_role;