-- Project Joy Accounting, stage 7 (Order 35.6): Financial Control.
-- Adds two individual permissions, the control settings, the state of the checks and the warnings with
-- their history. Nothing here reads a provider, starts a payment, changes a financial record or deletes
-- anything, and no schedule is created: monitoring is off until the owner switches it on.

-- ===== 1. Permissions =====
CREATE OR REPLACE FUNCTION public.accounting_perms() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT ARRAY['view_overview','view_income','view_income_details','view_expenses','view_expense_details','edit_records',
    'correct_records','confirm_reconciliations','view_charity','view_charity_details','view_documents','download_documents',
    'upload_documents','link_documents','correct_documents','export_reports','view_control','manage_control','use_ai_assistant','manage_settings']
$$;

CREATE FUNCTION public.accounting_control_rules() RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT ARRAY['unpaid','statements','documents','provider_warnings','reconciliation','charity','conversions','increase','totals','processing']
$$;

-- ===== 2. Tables =====
CREATE TABLE public.accounting_control_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled boolean NOT NULL DEFAULT false,
  -- Rule key -> false = switched off. A rule that is not listed is on.
  rules jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(rules) = 'object'),
  interval_minutes integer CHECK (interval_minutes IS NULL OR interval_minutes BETWEEN 15 AND 10080),
  start_date date,
  statement_yellow_days integer CHECK (statement_yellow_days IS NULL OR statement_yellow_days BETWEEN 0 AND 366),
  statement_red_days integer CHECK (statement_red_days IS NULL OR statement_red_days BETWEEN 0 AND 366),
  statement_reminder_days integer CHECK (statement_reminder_days IS NULL OR statement_reminder_days BETWEEN 1 AND 366),
  increase_yellow_percent numeric(8,2) CHECK (increase_yellow_percent IS NULL OR (increase_yellow_percent > 0 AND increase_yellow_percent <= 100000)),
  increase_red_percent numeric(8,2) CHECK (increase_red_percent IS NULL OR (increase_red_percent > 0 AND increase_red_percent <= 100000)),
  increase_min_amount numeric(14,2) CHECK (increase_min_amount IS NULL OR increase_min_amount >= 0),
  freshness_yellow_hours integer CHECK (freshness_yellow_hours IS NULL OR freshness_yellow_hours BETWEEN 1 AND 8760),
  freshness_red_hours integer CHECK (freshness_red_hours IS NULL OR freshness_red_hours BETWEEN 1 AND 8760),
  reconcile_yellow_percent numeric(8,2) CHECK (reconcile_yellow_percent IS NULL OR (reconcile_yellow_percent > 0 AND reconcile_yellow_percent <= 100000)),
  reconcile_red_percent numeric(8,2) CHECK (reconcile_red_percent IS NULL OR (reconcile_red_percent > 0 AND reconcile_red_percent <= 100000)),
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  CHECK (statement_red_days IS NULL OR (statement_yellow_days IS NOT NULL AND statement_red_days >= statement_yellow_days)),
  CHECK (increase_red_percent IS NULL OR (increase_yellow_percent IS NOT NULL AND increase_red_percent >= increase_yellow_percent)),
  CHECK (freshness_red_hours IS NULL OR (freshness_yellow_hours IS NOT NULL AND freshness_red_hours >= freshness_yellow_hours)),
  CHECK (reconcile_red_percent IS NULL OR (reconcile_yellow_percent IS NOT NULL AND reconcile_red_percent >= reconcile_yellow_percent))
);
INSERT INTO public.accounting_control_settings (id) VALUES (true);

CREATE TABLE public.accounting_control_state (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  lease_token uuid,
  lease_until timestamptz,
  last_trigger text CHECK (last_trigger IS NULL OR last_trigger IN ('schedule','manual')),
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  last_error text CHECK (last_error IS NULL OR length(last_error) <= 60),
  last_error_at timestamptz,
  runs bigint NOT NULL DEFAULT 0
);
INSERT INTO public.accounting_control_state (id) VALUES (true);

-- The latest result of each rule. `completed_at` = the last time the rule could really be checked.
CREATE TABLE public.accounting_control_checks (
  rule text PRIMARY KEY,
  state text NOT NULL CHECK (state IN ('ok','problems','unknown','not_configured','disabled')),
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  checked_at timestamptz NOT NULL,
  completed_at timestamptz
);

-- One warning per problem. `needs`: every accounting permission a person must hold to see it.
CREATE TABLE public.accounting_control_warnings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fingerprint text NOT NULL CHECK (length(fingerprint) BETWEEN 1 AND 200),
  rule text NOT NULL,
  level text NOT NULL CHECK (level IN ('yellow','red')),
  first_level text NOT NULL CHECK (first_level IN ('yellow','red')),
  needs text[] NOT NULL CHECK (cardinality(needs) > 0),
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  opened_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  reminded_at timestamptz,
  acknowledged_at timestamptz,
  acknowledged_by uuid,
  resolved_at timestamptz,
  resolution text CHECK (resolution IS NULL OR resolution IN ('cleared','rule_off')),
  CHECK ((resolved_at IS NULL) = (resolution IS NULL))
);
-- The same problem can be open only once.
CREATE UNIQUE INDEX accounting_control_warnings_open_idx ON public.accounting_control_warnings (fingerprint) WHERE resolved_at IS NULL;
CREATE INDEX accounting_control_warnings_active_idx ON public.accounting_control_warnings (opened_at DESC, id) WHERE resolved_at IS NULL;
CREATE INDEX accounting_control_warnings_history_idx ON public.accounting_control_warnings (resolved_at DESC, id) WHERE resolved_at IS NOT NULL;

-- What happened to a warning, in order. Never changed, never deleted.
CREATE TABLE public.accounting_control_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  warning_id uuid NOT NULL REFERENCES public.accounting_control_warnings(id),
  event text NOT NULL CHECK (event IN ('opened','level_changed','reminded','acknowledged','resolved','closed')),
  level text NOT NULL CHECK (level IN ('yellow','red')),
  actor uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX accounting_control_events_warning_idx ON public.accounting_control_events (warning_id, id);

ALTER TABLE public.accounting_control_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accounting_control_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accounting_control_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accounting_control_warnings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accounting_control_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.accounting_control_settings, public.accounting_control_state, public.accounting_control_checks,
  public.accounting_control_warnings, public.accounting_control_events FROM public, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.accounting_control_settings, public.accounting_control_state, public.accounting_control_checks,
  public.accounting_control_warnings TO service_role;
GRANT SELECT, INSERT ON public.accounting_control_events TO service_role;

-- ===== 3. Who sees what =====
-- The permissions a person holds: all of them for the Super Admin, the individual grant for anyone else.
CREATE FUNCTION public.accounting_control_perms(p_user uuid) RETURNS text[]
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT CASE
    WHEN p_user IS NULL THEN '{}'::text[]
    WHEN public.is_super_admin(p_user) THEN public.accounting_perms()
    ELSE coalesce((SELECT a.permissions FROM public.accounting_access a WHERE a.user_id = p_user AND a.active), '{}'::text[])
  END
$$;

-- ===== 4. Settings =====
CREATE FUNCTION public.accounting_control_settings_json(s public.accounting_control_settings) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT jsonb_build_object(
    'enabled', s.enabled, 'rules', s.rules, 'intervalMinutes', s.interval_minutes, 'startDate', s.start_date,
    'statementYellowDays', s.statement_yellow_days, 'statementRedDays', s.statement_red_days, 'statementReminderDays', s.statement_reminder_days,
    'increaseYellowPercent', s.increase_yellow_percent::text, 'increaseRedPercent', s.increase_red_percent::text, 'increaseMinAmount', s.increase_min_amount::text,
    'freshnessYellowHours', s.freshness_yellow_hours, 'freshnessRedHours', s.freshness_red_hours,
    'reconcileYellowPercent', s.reconcile_yellow_percent::text, 'reconcileRedPercent', s.reconcile_red_percent::text,
    'version', s.version)
$$;

CREATE FUNCTION public.accounting_control_settings_save(p_actor uuid, p_value jsonb, p_expected_version integer) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  cur public.accounting_control_settings;
  nxt public.accounting_control_settings;
  v_rules jsonb := '{}'::jsonb;
  k text;
  today date;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'manage_control') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' OR length(p_value::text) > 4000
     OR jsonb_typeof(p_value->'enabled') IS DISTINCT FROM 'boolean' OR jsonb_typeof(p_value->'rules') IS DISTINCT FROM 'object' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  SELECT * INTO cur FROM public.accounting_control_settings x WHERE x.id FOR UPDATE;
  IF cur.version IS DISTINCT FROM p_expected_version THEN
    RETURN jsonb_build_object('ok', false, 'error', 'conflict');
  END IF;
  FOREACH k IN ARRAY public.accounting_control_rules() LOOP
    IF jsonb_typeof(p_value->'rules'->k) = 'boolean' AND (p_value->'rules'->>k)::boolean = false THEN
      v_rules := v_rules || jsonb_build_object(k, false);
    END IF;
  END LOOP;
  SELECT (now() AT TIME ZONE s.time_zone)::date INTO today FROM public.accounting_settings s WHERE s.id;
  BEGIN
    UPDATE public.accounting_control_settings x SET
      enabled = (p_value->>'enabled')::boolean,
      rules = v_rules,
      interval_minutes = nullif(p_value->>'intervalMinutes', '')::integer,
      start_date = nullif(p_value->>'startDate', '')::date,
      statement_yellow_days = nullif(p_value->>'statementYellowDays', '')::integer,
      statement_red_days = nullif(p_value->>'statementRedDays', '')::integer,
      statement_reminder_days = nullif(p_value->>'statementReminderDays', '')::integer,
      increase_yellow_percent = nullif(p_value->>'increaseYellowPercent', '')::numeric,
      increase_red_percent = nullif(p_value->>'increaseRedPercent', '')::numeric,
      increase_min_amount = nullif(p_value->>'increaseMinAmount', '')::numeric,
      freshness_yellow_hours = nullif(p_value->>'freshnessYellowHours', '')::integer,
      freshness_red_hours = nullif(p_value->>'freshnessRedHours', '')::integer,
      reconcile_yellow_percent = nullif(p_value->>'reconcileYellowPercent', '')::numeric,
      reconcile_red_percent = nullif(p_value->>'reconcileRedPercent', '')::numeric,
      version = x.version + 1, updated_at = now(), updated_by = p_actor
    WHERE x.id RETURNING * INTO nxt;
  EXCEPTION WHEN check_violation OR invalid_text_representation OR numeric_value_out_of_range OR datetime_field_overflow OR invalid_datetime_format THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END;
  -- The checks read one custom period, which the accounting periods limit to ten years.
  IF nxt.start_date IS NOT NULL AND (nxt.start_date > today OR today - nxt.start_date > 3660) THEN
    RAISE EXCEPTION 'accounting_control_start_date' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'accounting.control_settings_changed', 'accounting_control_settings', 'settings',
    public.accounting_control_settings_json(cur), public.accounting_control_settings_json(nxt));
  RETURN jsonb_build_object('ok', true);
EXCEPTION WHEN SQLSTATE 'P0001' THEN
  RETURN jsonb_build_object('ok', false, 'error', 'invalid_start_date');
END $$;

-- ===== 5. One run of the checks =====
-- Takes the run for at most five minutes. Only one run can hold it; a run that never finishes frees it by time.
CREATE FUNCTION public.accounting_control_claim(p_manual boolean, p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  s public.accounting_control_settings;
  st public.accounting_control_state;
  v_reader uuid;
  v_token uuid := gen_random_uuid();
  today date;
BEGIN
  IF p_manual IS TRUE AND (p_actor IS NULL OR NOT public.accounting_can(p_actor, 'view_control')) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  SELECT * INTO st FROM public.accounting_control_state x WHERE x.id FOR UPDATE;
  SELECT * INTO s FROM public.accounting_control_settings x WHERE x.id;
  IF NOT s.enabled THEN
    RETURN jsonb_build_object('ok', false, 'error', 'off');
  END IF;
  IF s.start_date IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_configured');
  END IF;
  IF st.lease_until IS NOT NULL AND st.lease_until > now() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'busy');
  END IF;
  IF p_manual IS NOT TRUE THEN
    IF s.interval_minutes IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'not_configured');
    END IF;
    IF st.last_attempt_at IS NOT NULL AND st.last_attempt_at + make_interval(mins => s.interval_minutes) > now() + interval '30 seconds' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'not_due');
    END IF;
  END IF;
  -- The checks read with the owner's unrestricted view; what each person is shown is decided when they read.
  SELECT ur.user_id INTO v_reader FROM public.user_roles ur WHERE public.is_super_admin(ur.user_id) ORDER BY ur.user_id LIMIT 1;
  IF v_reader IS NULL THEN
    UPDATE public.accounting_control_state x SET last_attempt_at = now(), last_error = 'no_reader', last_error_at = now(),
      last_trigger = CASE WHEN p_manual IS TRUE THEN 'manual' ELSE 'schedule' END WHERE x.id;
    RETURN jsonb_build_object('ok', false, 'error', 'unavailable');
  END IF;
  UPDATE public.accounting_control_state x SET lease_token = v_token, lease_until = now() + interval '5 minutes', last_attempt_at = now(),
    last_trigger = CASE WHEN p_manual IS TRUE THEN 'manual' ELSE 'schedule' END WHERE x.id;
  SELECT (now() AT TIME ZONE a.time_zone)::date INTO today FROM public.accounting_settings a WHERE a.id;
  RETURN jsonb_build_object('ok', true, 'token', v_token, 'reader', v_reader, 'today', today, 'now', now(),
    'settings', public.accounting_control_settings_json(s));
END $$;

-- Records the result of a run. A rule that could not be checked leaves its warnings exactly as they are;
-- only a rule that was really checked can open, change or resolve a warning.
CREATE FUNCTION public.accounting_control_finish(p_token uuid, p_ok boolean, p_error text, p_results jsonb, p_findings jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  st public.accounting_control_state;
  w public.accounting_control_warnings;
  r jsonb;
  f jsonb;
  v_rule text;
  v_state text;
  v_level text;
  v_fp text;
  v_needs text[];
  v_detail jsonb;
  v_remind integer;
  v_valid boolean;
  v_id uuid;
  v_complete text[] := '{}';
  v_off text[] := '{}';
  v_seen text[] := '{}';
  v_notify uuid[] := '{}';
  n_new integer := 0;
  n_changed integer := 0;
  n_reminded integer := 0;
  n_resolved integer := 0;
BEGIN
  SELECT * INTO st FROM public.accounting_control_state x WHERE x.id FOR UPDATE;
  IF p_token IS NULL OR st.lease_token IS DISTINCT FROM p_token THEN
    RETURN jsonb_build_object('ok', false, 'error', 'stale');
  END IF;
  v_valid := p_ok IS TRUE AND jsonb_typeof(p_results) = 'array' AND jsonb_typeof(p_findings) = 'array' AND jsonb_array_length(p_findings) <= 2000;
  IF NOT v_valid THEN
    UPDATE public.accounting_control_state x SET lease_token = NULL, lease_until = NULL,
      last_error = left(coalesce(nullif(CASE WHEN p_ok IS TRUE THEN 'invalid_result' ELSE p_error END, ''), 'failed'), 60), last_error_at = now() WHERE x.id;
    RETURN jsonb_build_object('ok', true, 'failed', true);
  END IF;

  FOR r IN SELECT * FROM jsonb_array_elements(p_results) LOOP
    v_rule := r->>'rule';
    v_state := r->>'state';
    IF v_rule IS NULL OR v_state IS NULL OR NOT (v_rule = ANY(public.accounting_control_rules()))
       OR NOT (v_state = ANY(ARRAY['ok','problems','unknown','not_configured','disabled'])) THEN
      CONTINUE;
    END IF;
    v_detail := r->'detail';
    IF v_detail IS NULL OR jsonb_typeof(v_detail) <> 'object' THEN v_detail := '{}'::jsonb; END IF;
    INSERT INTO public.accounting_control_checks (rule, state, detail, checked_at, completed_at)
    VALUES (v_rule, v_state, v_detail, now(), CASE WHEN v_state IN ('ok','problems') THEN now() END)
    ON CONFLICT (rule) DO UPDATE SET state = EXCLUDED.state, detail = EXCLUDED.detail, checked_at = EXCLUDED.checked_at,
      completed_at = coalesce(EXCLUDED.completed_at, public.accounting_control_checks.completed_at);
    IF v_state IN ('ok','problems') THEN
      v_complete := v_complete || v_rule;
    ELSIF v_state = 'disabled' THEN
      v_off := v_off || v_rule;
    END IF;
  END LOOP;

  FOR f IN SELECT * FROM jsonb_array_elements(p_findings) LOOP
    v_fp := f->>'fingerprint';
    v_rule := f->>'rule';
    v_level := f->>'level';
    IF v_fp IS NULL OR length(v_fp) = 0 OR length(v_fp) > 200 OR v_rule IS NULL OR NOT (v_rule = ANY(v_complete)) THEN
      CONTINUE;
    END IF;
    -- Named by a checked rule: it is not resolved below, whatever else is wrong with it.
    v_seen := v_seen || v_fp;
    IF v_level IS NULL OR v_level NOT IN ('yellow','red') OR jsonb_typeof(f->'needs') IS DISTINCT FROM 'array' THEN
      CONTINUE;
    END IF;
    v_needs := ARRAY(SELECT jsonb_array_elements_text(f->'needs'));
    IF cardinality(v_needs) = 0 OR NOT (v_needs <@ public.accounting_perms()) THEN
      CONTINUE;
    END IF;
    v_detail := f->'detail';
    IF v_detail IS NULL OR jsonb_typeof(v_detail) <> 'object' THEN v_detail := '{}'::jsonb; END IF;
    v_remind := NULL;
    IF jsonb_typeof(f->'remindDays') = 'number' THEN v_remind := (f->>'remindDays')::numeric::integer; END IF;

    SELECT * INTO w FROM public.accounting_control_warnings x WHERE x.fingerprint = v_fp AND x.resolved_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN
      INSERT INTO public.accounting_control_warnings (fingerprint, rule, level, first_level, needs, detail)
      VALUES (v_fp, v_rule, v_level, v_level, v_needs, v_detail) RETURNING id INTO v_id;
      INSERT INTO public.accounting_control_events (warning_id, event, level) VALUES (v_id, 'opened', v_level);
      v_notify := v_notify || v_id;
      n_new := n_new + 1;
    ELSE
      IF w.level <> v_level THEN
        INSERT INTO public.accounting_control_events (warning_id, event, level) VALUES (w.id, 'level_changed', v_level);
        v_notify := v_notify || w.id;
        n_changed := n_changed + 1;
      ELSIF v_remind IS NOT NULL AND v_remind >= 1 AND coalesce(w.reminded_at, w.opened_at) + make_interval(days => v_remind) <= now() THEN
        INSERT INTO public.accounting_control_events (warning_id, event, level) VALUES (w.id, 'reminded', v_level);
        UPDATE public.accounting_control_warnings x SET reminded_at = now() WHERE x.id = w.id;
        v_notify := v_notify || w.id;
        n_reminded := n_reminded + 1;
      END IF;
      UPDATE public.accounting_control_warnings x SET level = v_level, needs = v_needs, detail = v_detail, last_seen_at = now(),
        updated_at = CASE WHEN w.level <> v_level OR w.detail IS DISTINCT FROM v_detail THEN now() ELSE x.updated_at END
      WHERE x.id = w.id;
    END IF;
  END LOOP;

  -- A checked rule no longer shows the problem: the warning is resolved by the data, never by a person.
  FOR w IN UPDATE public.accounting_control_warnings x SET resolved_at = now(), resolution = 'cleared', updated_at = now()
            WHERE x.resolved_at IS NULL AND x.rule = ANY(v_complete) AND NOT (x.fingerprint = ANY(v_seen)) RETURNING * LOOP
    INSERT INTO public.accounting_control_events (warning_id, event, level) VALUES (w.id, 'resolved', w.level);
    n_resolved := n_resolved + 1;
  END LOOP;
  -- A rule that was switched off no longer watches its warnings: they are closed, and said to be closed, not resolved.
  FOR w IN UPDATE public.accounting_control_warnings x SET resolved_at = now(), resolution = 'rule_off', updated_at = now()
            WHERE x.resolved_at IS NULL AND x.rule = ANY(v_off) RETURNING * LOOP
    INSERT INTO public.accounting_control_events (warning_id, event, level) VALUES (w.id, 'closed', w.level);
  END LOOP;

  -- One in-app notification per person and run, only for a person who may see at least one of the new,
  -- changed or reminded warnings. It carries no figure, no name and no count.
  IF cardinality(v_notify) > 0 THEN
    INSERT INTO public.notification_jobs (user_id, notification_type, channel, payload, status, scheduled_for, sent_at, dedupe_key)
    SELECT u.user_id, 'accounting.control', 'in_app'::public.notification_channel, jsonb_build_object('run', p_token),
           'delivered'::public.notification_status, now(), now(), 'accounting.control:' || p_token::text || ':' || u.user_id::text
      FROM (SELECT a.user_id FROM public.accounting_access a WHERE a.active
            UNION SELECT ur.user_id FROM public.user_roles ur WHERE public.is_super_admin(ur.user_id)) u
     WHERE public.accounting_can(u.user_id, 'view_control')
       AND EXISTS (SELECT 1 FROM public.accounting_control_warnings x
                    WHERE x.id = ANY(v_notify) AND x.needs <@ public.accounting_control_perms(u.user_id))
    ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
  END IF;

  UPDATE public.accounting_control_state x SET lease_token = NULL, lease_until = NULL, last_success_at = now(), runs = x.runs + 1 WHERE x.id;
  RETURN jsonb_build_object('ok', true, 'opened', n_new, 'changed', n_changed, 'reminded', n_reminded, 'resolved', n_resolved);
END $$;

-- ===== 6. Reading =====
-- Everything the Financial Control page and the indicator show, for one person: only warnings whose
-- every needed permission the person holds. p_filter: view (summary | active | history), level, rule, limit, offset.
CREATE FUNCTION public.accounting_control_read(p_actor uuid, p_filter jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  perms text[];
  s public.accounting_control_settings;
  st public.accounting_control_state;
  v_view text := coalesce(p_filter->>'view', 'summary');
  v_level text := nullif(p_filter->>'level', '');
  v_rule text := nullif(p_filter->>'rule', '');
  v_limit integer := 20;
  v_offset integer := 0;
  v_red integer;
  v_yellow integer;
  v_total integer := 0;
  v_rows jsonb := '[]'::jsonb;
  v_checks jsonb;
  v_provider jsonb := NULL;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'view_control') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF (p_filter->>'limit') ~ '^\d{1,3}$' THEN v_limit := least(greatest((p_filter->>'limit')::integer, 1), 50); END IF;
  IF (p_filter->>'offset') ~ '^\d{1,7}$' THEN v_offset := (p_filter->>'offset')::integer; END IF;
  IF v_level IS NOT NULL AND v_level NOT IN ('yellow','red') THEN v_level := NULL; END IF;
  perms := public.accounting_control_perms(p_actor);
  SELECT * INTO s FROM public.accounting_control_settings x WHERE x.id;
  SELECT * INTO st FROM public.accounting_control_state x WHERE x.id;

  SELECT count(*) FILTER (WHERE x.level = 'red'), count(*) FILTER (WHERE x.level = 'yellow') INTO v_red, v_yellow
    FROM public.accounting_control_warnings x WHERE x.resolved_at IS NULL AND x.needs <@ perms;
  SELECT coalesce(jsonb_agg(jsonb_build_object('rule', c.rule, 'state', c.state, 'detail', c.detail, 'checkedAt', c.checked_at,
           'completedAt', c.completed_at) ORDER BY c.rule), '[]'::jsonb) INTO v_checks
    FROM public.accounting_control_checks c;

  IF v_view IN ('active', 'history') THEN
    SELECT count(*) INTO v_total FROM public.accounting_control_warnings x
     WHERE (x.resolved_at IS NULL) = (v_view = 'active') AND x.needs <@ perms
       AND (v_level IS NULL OR x.level = v_level) AND (v_rule IS NULL OR x.rule = v_rule);
    SELECT coalesce(jsonb_agg(p.j ORDER BY p.ord), '[]'::jsonb) INTO v_rows FROM (
      SELECT row_number() OVER (ORDER BY (CASE WHEN v_view = 'active' AND x.level = 'red' THEN 0 ELSE 1 END),
                                        (CASE WHEN v_view = 'active' THEN x.opened_at ELSE x.resolved_at END) DESC, x.id) AS ord,
             jsonb_build_object('id', x.id, 'rule', x.rule, 'level', x.level, 'firstLevel', x.first_level, 'needs', to_jsonb(x.needs),
               'detail', x.detail, 'openedAt', x.opened_at, 'updatedAt', x.updated_at, 'lastSeenAt', x.last_seen_at,
               'acknowledgedAt', x.acknowledged_at, 'resolvedAt', x.resolved_at, 'resolution', x.resolution,
               'events', (SELECT coalesce(jsonb_agg(jsonb_build_object('event', e.event, 'level', e.level, 'at', e.created_at) ORDER BY e.id), '[]'::jsonb)
                            FROM (SELECT * FROM public.accounting_control_events e0 WHERE e0.warning_id = x.id ORDER BY e0.id DESC LIMIT 20) e)) AS j
        FROM public.accounting_control_warnings x
       WHERE (x.resolved_at IS NULL) = (v_view = 'active') AND x.needs <@ perms
         AND (v_level IS NULL OR x.level = v_level) AND (v_rule IS NULL OR x.rule = v_rule)
       ORDER BY 1 LIMIT v_limit OFFSET v_offset) p;
  END IF;

  -- Provider balance and quota warnings stay where they are recorded, in Provider Finance; they are read, never copied.
  IF 'view_expenses' = ANY(perms) AND coalesce((s.rules->>'provider_warnings')::boolean, true) THEN
    SELECT jsonb_build_object(
      'red', count(*) FILTER (WHERE pw.level IN ('urgent','critical')),
      'yellow', count(*) FILTER (WHERE pw.level NOT IN ('urgent','critical')),
      'rows', coalesce((SELECT jsonb_agg(q.j ORDER BY q.ord) FROM (
          SELECT row_number() OVER (ORDER BY array_position(ARRAY['critical','urgent','warning','attention'], p2.level), p2.opened_at DESC, p2.id) AS ord,
                 jsonb_build_object('id', p2.id, 'accountId', p2.account_id, 'provider', a.provider_name, 'service', a.service_name,
                   'kind', p2.kind, 'level', p2.level, 'openedAt', p2.opened_at) AS j
            FROM public.provider_finance_warnings p2 JOIN public.provider_finance_accounts a ON a.id = p2.account_id
           WHERE p2.resolved_at IS NULL ORDER BY 1 LIMIT 20) q), '[]'::jsonb))
      INTO v_provider
      FROM public.provider_finance_warnings pw WHERE pw.resolved_at IS NULL;
  END IF;

  RETURN jsonb_build_object('ok', true, 'now', now(), 'canManage', 'manage_control' = ANY(perms), 'permissions', to_jsonb(perms),
    'settings', public.accounting_control_settings_json(s),
    'state', jsonb_build_object('running', st.lease_until IS NOT NULL AND st.lease_until > now(), 'lastAttemptAt', st.last_attempt_at,
      'lastSuccessAt', st.last_success_at, 'lastErrorAt', st.last_error_at, 'lastError', st.last_error, 'lastTrigger', st.last_trigger),
    'red', v_red, 'yellow', v_yellow, 'checks', v_checks, 'provider', v_provider,
    'view', v_view, 'rows', v_rows, 'total', v_total, 'limit', v_limit, 'offset', v_offset);
END $$;

-- "Seen" is a note of a person. It never resolves the warning and never changes its level.
CREATE FUNCTION public.accounting_control_acknowledge(p_actor uuid, p_warning uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  w public.accounting_control_warnings;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'view_control') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  SELECT * INTO w FROM public.accounting_control_warnings x WHERE x.id = p_warning FOR UPDATE;
  IF NOT FOUND OR NOT (w.needs <@ public.accounting_control_perms(p_actor)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF w.resolved_at IS NOT NULL OR w.acknowledged_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true);
  END IF;
  UPDATE public.accounting_control_warnings x SET acknowledged_at = now(), acknowledged_by = p_actor WHERE x.id = w.id;
  INSERT INTO public.accounting_control_events (warning_id, event, level, actor) VALUES (w.id, 'acknowledged', w.level, p_actor);
  RETURN jsonb_build_object('ok', true);
END $$;

REVOKE EXECUTE ON FUNCTION public.accounting_control_rules(), public.accounting_control_perms(uuid),
  public.accounting_control_settings_json(public.accounting_control_settings),
  public.accounting_control_settings_save(uuid, jsonb, integer), public.accounting_control_claim(boolean, uuid),
  public.accounting_control_finish(uuid, boolean, text, jsonb, jsonb), public.accounting_control_read(uuid, jsonb),
  public.accounting_control_acknowledge(uuid, uuid) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accounting_control_rules(), public.accounting_control_perms(uuid),
  public.accounting_control_settings_json(public.accounting_control_settings),
  public.accounting_control_settings_save(uuid, jsonb, integer), public.accounting_control_claim(boolean, uuid),
  public.accounting_control_finish(uuid, boolean, text, jsonb, jsonb), public.accounting_control_read(uuid, jsonb),
  public.accounting_control_acknowledge(uuid, uuid) TO service_role;
