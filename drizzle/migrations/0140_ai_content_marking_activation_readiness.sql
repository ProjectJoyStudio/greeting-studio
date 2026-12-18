-- AI content marking, order 32: activation readiness. Nothing here enables processing,
-- enforcement or scheduling; their CHECK constraints stay as they are.

-- 1. Expense warnings: one row per period in which a configured warning threshold was reached.
CREATE TABLE public.content_marking_expense_warnings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL CHECK (scope IN ('daily','monthly')),
  period text NOT NULL CHECK (length(period) BETWEEN 7 AND 10),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  threshold numeric NOT NULL CHECK (threshold >= 0),
  -- Costs the engines reported, in `currency`, when the warning was last looked at.
  reported numeric NOT NULL DEFAULT 0,
  -- Marked files of the period whose cost no engine reported: unknown, never counted as zero cost.
  unknown_files integer NOT NULL DEFAULT 0,
  -- No engine has a stored price yet, so nothing is estimated; kept apart from `reported`.
  estimated numeric,
  first_reached_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  acknowledged_at timestamptz,
  acknowledged_by uuid,
  UNIQUE (scope, period)
);
GRANT ALL ON public.content_marking_expense_warnings TO service_role;
ALTER TABLE public.content_marking_expense_warnings ENABLE ROW LEVEL SECURITY;
CREATE INDEX content_marking_expense_warnings_open_idx ON public.content_marking_expense_warnings (first_reached_at DESC) WHERE acknowledged_at IS NULL;

-- Looks at today's and this month's reported marking costs against the saved warning thresholds.
-- A threshold reached for the first time in its period creates the warning and one in-app
-- notification per full administrator (unique key: never twice). It only informs: nothing is
-- stopped, cancelled or charged, and batch cost limits are not involved.
CREATE FUNCTION public.content_marking_expense_warnings_refresh() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  cfg jsonb;
  cur text;
  lim numeric;
  spent numeric;
  unknown integer;
  since timestamptz;
  per text;
  sc text;
  wid uuid;
  created integer := 0;
  fresh boolean;
BEGIN
  SELECT value INTO cfg FROM public.content_marking_admin_config WHERE section = 'finance';
  IF cfg IS NOT NULL THEN
    cur := coalesce(cfg->>'currency', 'USD');
    FOREACH sc IN ARRAY ARRAY['daily','monthly'] LOOP
      lim := CASE WHEN jsonb_typeof(cfg->(CASE sc WHEN 'daily' THEN 'dailyWarning' ELSE 'monthlyWarning' END)) = 'number'
                  THEN (cfg->>(CASE sc WHEN 'daily' THEN 'dailyWarning' ELSE 'monthlyWarning' END))::numeric END;
      CONTINUE WHEN lim IS NULL;
      since := date_trunc(CASE sc WHEN 'daily' THEN 'day' ELSE 'month' END, now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
      per := to_char(now() AT TIME ZONE 'UTC', CASE sc WHEN 'daily' THEN 'YYYY-MM-DD' ELSE 'YYYY-MM' END);
      SELECT coalesce(sum(r.cost) FILTER (WHERE r.cost IS NOT NULL AND r.cost_currency = cur), 0),
             count(*) FILTER (WHERE r.cost IS NULL)
        INTO spent, unknown
        FROM public.content_marking_records r
       WHERE r.attempts > 0 AND coalesce(r.applied_at, r.verified_at, r.updated_at) >= since;
      CONTINUE WHEN spent < lim OR spent = 0;
      INSERT INTO public.content_marking_expense_warnings (scope, period, currency, threshold, reported, unknown_files)
        VALUES (sc, per, cur, lim, spent, unknown)
        ON CONFLICT (scope, period) DO UPDATE
          SET reported = excluded.reported, unknown_files = excluded.unknown_files, threshold = excluded.threshold,
              currency = excluded.currency, last_seen_at = now()
        RETURNING id, (xmax = 0) INTO wid, fresh;
      IF fresh THEN
        created := created + 1;
        INSERT INTO public.notification_jobs (user_id, notification_type, channel, payload, status, scheduled_for, sent_at, dedupe_key)
          SELECT DISTINCT u.user_id, 'content_marking.expense_warning', 'in_app'::public.notification_channel,
                 jsonb_build_object('warning_id', wid, 'scope', sc, 'period', per, 'currency', cur, 'threshold', lim,
                                    'reported', spent, 'unknown_files', unknown, 'estimated', NULL),
                 'delivered'::public.notification_status, now(), now(),
                 'content_marking.expense:' || sc || ':' || per || ':' || u.user_id::text
            FROM public.user_roles u
           WHERE public.is_full_admin(u.user_id)
          ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
      END IF;
    END LOOP;
  END IF;
  RETURN jsonb_build_object('created', created, 'warnings', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', x.id, 'scope', x.scope, 'period', x.period, 'currency', x.currency, 'threshold', x.threshold,
        'reported', x.reported, 'unknown_files', x.unknown_files, 'estimated', x.estimated,
        'first_reached_at', x.first_reached_at, 'last_seen_at', x.last_seen_at, 'acknowledged_at', x.acknowledged_at)
        ORDER BY x.first_reached_at DESC)
      FROM (SELECT * FROM public.content_marking_expense_warnings
             WHERE acknowledged_at IS NULL OR first_reached_at > now() - interval '62 days'
             ORDER BY first_reached_at DESC LIMIT 60) x), '[]'::jsonb));
END $$;

CREATE FUNCTION public.content_marking_admin_warning_ack(p_admin uuid, p_warning_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE w public.content_marking_expense_warnings;
BEGIN
  IF p_admin IS NULL OR NOT public.is_full_admin(p_admin) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  SELECT * INTO w FROM public.content_marking_expense_warnings WHERE id = p_warning_id FOR UPDATE;
  IF w.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF w.acknowledged_at IS NULL THEN
    UPDATE public.content_marking_expense_warnings SET acknowledged_at = now(), acknowledged_by = p_admin WHERE id = w.id;
    INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data, request_metadata)
      VALUES (p_admin, 'content_marking.expense_warning_acknowledged', 'content_marking_expense_warning', w.id::text,
        jsonb_build_object('scope', w.scope, 'period', w.period, 'threshold', w.threshold, 'reported', w.reported, 'currency', w.currency),
        jsonb_build_object('acknowledged', true), '{}'::jsonb);
  END IF;
  -- The administrator's own notification of this warning is read; other administrators keep theirs.
  UPDATE public.notification_jobs SET read_at = coalesce(read_at, now()), updated_at = now()
   WHERE user_id = p_admin AND notification_type = 'content_marking.expense_warning' AND payload->>'warning_id' = w.id::text;
  RETURN jsonb_build_object('ok', true);
END $$;

-- 2. A file an administrator's stricter rule sent to review is confirmed: its review decision is
-- closed and the file is then decided and marked by the central rules. Nothing is released here.
CREATE FUNCTION public.content_marking_admin_review_clear(p_admin uuid, p_record_id uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE m public.content_marking_records;
BEGIN
  IF p_admin IS NULL OR NOT public.is_full_admin(p_admin) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  SELECT * INTO m FROM public.content_marking_records WHERE id = p_record_id FOR UPDATE;
  IF m.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF m.status <> 'needs_review' OR NOT ('administrator_rule_review' = ANY (m.reasons)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_in_review');
  END IF;
  UPDATE public.content_marking_records SET status = 'superseded', failure_reason = 'review_cleared', updated_at = now() WHERE id = m.id;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data, request_metadata)
    VALUES (p_admin, 'content_marking.review_confirmed', 'content_marking_record', m.id::text,
      jsonb_build_object('status', m.status, 'rule_version', m.rule_version, 'product', m.product),
      jsonb_build_object('status', 'superseded', 'next', 'central_rules'), '{}'::jsonb);
  RETURN jsonb_build_object('ok', true);
END $$;

-- 3. Safe retry: besides queueing the failed job again, an administrator's retry re-opens the
-- item's failed markings, including one whose outside operation ended without a clear answer
-- (those are never repeated automatically).
CREATE OR REPLACE FUNCTION public.content_marking_admin_job_retry(p_admin uuid, p_job_id uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE j public.content_marking_jobs; reopened integer := 0;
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
  UPDATE public.content_marking_records m
     SET failure_reason = 'retry_approved', attempts = 0, updated_at = now()
    FROM public.content_provenance p
   WHERE p.id = m.provenance_id AND p.product = j.product AND p.content_ref = j.content_ref
     AND m.provenance_version = p.version AND m.status = 'failed';
  GET DIAGNOSTICS reopened = ROW_COUNT;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data, request_metadata)
    VALUES (p_admin, 'content_marking.job_retry_requested', 'content_marking_job', j.id::text,
      jsonb_build_object('status', j.status, 'attempts', j.attempts, 'last_error', left(j.last_error, 300)),
      jsonb_build_object('status', 'queued', 'product', j.product, 'markings_reopened', reopened), '{}'::jsonb);
  RETURN jsonb_build_object('ok', true);
END $$;

-- 4. Infrastructure: the last signed answer of the marking worker about itself. The certificate
-- and its key never come here; only whether they are present and until when the certificate is valid.
CREATE TABLE public.content_marking_infrastructure (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  worker_result text CHECK (worker_result IN ('ok','failed')),
  worker_error text,
  worker_report jsonb NOT NULL DEFAULT '{}'::jsonb,
  worker_checked_at timestamptz,
  worker_checked_by uuid
);
GRANT ALL ON public.content_marking_infrastructure TO service_role;
ALTER TABLE public.content_marking_infrastructure ENABLE ROW LEVEL SECURITY;
INSERT INTO public.content_marking_infrastructure (id) VALUES (true);

CREATE FUNCTION public.content_marking_admin_infra_save(p_admin uuid, p_result text, p_error text, p_report jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF p_admin IS NULL OR NOT public.is_full_admin(p_admin) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_result IS NULL OR p_result NOT IN ('ok','failed') OR length(coalesce(p_report, '{}'::jsonb)::text) > 20000 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  UPDATE public.content_marking_infrastructure
     SET worker_result = p_result, worker_error = left(p_error, 200),
         worker_report = CASE WHEN p_result = 'ok' THEN coalesce(p_report, '{}'::jsonb) ELSE worker_report END,
         worker_checked_at = now(), worker_checked_by = p_admin
   WHERE id;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data, request_metadata)
    VALUES (p_admin, 'content_marking.worker_checked', 'content_marking_infrastructure', 'worker', '{}'::jsonb,
      jsonb_build_object('result', p_result, 'error', left(p_error, 200)), '{}'::jsonb);
  RETURN jsonb_build_object('ok', true);
END $$;

REVOKE EXECUTE ON FUNCTION public.content_marking_expense_warnings_refresh() FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.content_marking_admin_warning_ack(uuid,uuid) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.content_marking_admin_review_clear(uuid,uuid) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.content_marking_admin_job_retry(uuid,uuid) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.content_marking_admin_infra_save(uuid,text,text,jsonb) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.content_marking_expense_warnings_refresh() TO service_role;
GRANT EXECUTE ON FUNCTION public.content_marking_admin_warning_ack(uuid,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.content_marking_admin_review_clear(uuid,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.content_marking_admin_job_retry(uuid,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.content_marking_admin_infra_save(uuid,text,text,jsonb) TO service_role;