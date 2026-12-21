-- Project Joy Accounting, Order 35.7.1: the Super Admin's own management of the automatic processes.
-- One table of four processes (on/off, interval, what the last automatic run really did) and one heartbeat
-- of the scheduler. Everything starts switched off and no schedule is created here. Automatic payment
-- recording is locked off by a constraint until a real payment provider is connected and verified.

CREATE TABLE public.accounting_processes (
  key text PRIMARY KEY CHECK (key IN ('control', 'provider_stats', 'credit_stats', 'payment_capture')),
  enabled boolean NOT NULL DEFAULT false,
  interval_minutes integer CHECK (interval_minutes IS NULL OR interval_minutes BETWEEN 15 AND 10080),
  last_attempt_at timestamptz,
  last_finished_at timestamptz,
  last_success_at timestamptz,
  last_result text CHECK (last_result IS NULL OR last_result IN ('ok', 'failed', 'skipped')),
  last_note text,
  last_error text,
  last_error_at timestamptz,
  lease_token uuid,
  lease_until timestamptz,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  CONSTRAINT accounting_processes_interval CHECK (NOT enabled OR interval_minutes IS NOT NULL),
  CONSTRAINT accounting_processes_capture_locked CHECK (key <> 'payment_capture' OR NOT enabled)
);
CREATE TABLE public.accounting_process_scheduler (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  last_call_at timestamptz,
  calls bigint NOT NULL DEFAULT 0
);
ALTER TABLE public.accounting_processes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accounting_process_scheduler ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.accounting_processes, public.accounting_process_scheduler FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.accounting_processes, public.accounting_process_scheduler TO service_role;

-- The intervals are the owner's suggested starting values (Order 35.7.1); every process starts off.
INSERT INTO public.accounting_processes (key, interval_minutes) VALUES
  ('control', 360), ('provider_stats', 1440), ('credit_stats', 1440), ('payment_capture', NULL);
INSERT INTO public.accounting_process_scheduler (id) VALUES (true);

COMMENT ON COLUMN public.accounting_control_settings.interval_minutes IS
  'DEPRECATED: replaced by accounting_processes.interval_minutes of the process "control"';

CREATE FUNCTION public.accounting_process_json(p public.accounting_processes) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT jsonb_build_object(
    'key', p.key, 'enabled', p.enabled, 'intervalMinutes', p.interval_minutes, 'locked', p.key = 'payment_capture',
    'lastAttemptAt', p.last_attempt_at, 'lastFinishedAt', p.last_finished_at, 'lastSuccessAt', p.last_success_at,
    'lastResult', p.last_result, 'lastNote', p.last_note, 'lastError', p.last_error, 'lastErrorAt', p.last_error_at,
    'running', p.lease_token IS NOT NULL AND p.lease_until > now(), 'version', p.version, 'updatedAt', p.updated_at)
$$;

-- What the Super Admin is shown. Nobody else reads it.
CREATE FUNCTION public.accounting_processes_read(p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  s public.accounting_control_settings;
BEGIN
  IF p_actor IS NULL OR NOT public.is_super_admin(p_actor) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  SELECT * INTO s FROM public.accounting_control_settings x WHERE x.id;
  RETURN jsonb_build_object('ok', true, 'now', now(),
    'schedulerLastCallAt', (SELECT h.last_call_at FROM public.accounting_process_scheduler h WHERE h.id),
    'monitoringOn', coalesce(s.enabled, false), 'monitoringStart', s.start_date IS NOT NULL,
    'rows', (SELECT coalesce(jsonb_agg(public.accounting_process_json(p) ORDER BY
        array_position(ARRAY['control', 'provider_stats', 'credit_stats', 'payment_capture'], p.key)), '[]'::jsonb)
      FROM public.accounting_processes p));
END $$;

-- Switching a process on or off and setting its interval: the Super Admin only, recorded with both values.
CREATE FUNCTION public.accounting_process_set(p_actor uuid, p_key text, p_enabled boolean, p_interval integer, p_expected_version integer)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  cur public.accounting_processes;
  nxt public.accounting_processes;
BEGIN
  IF p_actor IS NULL OR NOT public.is_super_admin(p_actor) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  SELECT * INTO cur FROM public.accounting_processes x WHERE x.key = p_key FOR UPDATE;
  IF NOT FOUND OR p_enabled IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  IF cur.key = 'payment_capture' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'process_locked');
  END IF;
  IF cur.version <> coalesce(p_expected_version, -1) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'conflict');
  END IF;
  IF (p_interval IS NOT NULL AND p_interval NOT BETWEEN 15 AND 10080) OR (p_enabled AND p_interval IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_interval');
  END IF;
  UPDATE public.accounting_processes x SET enabled = p_enabled, interval_minutes = p_interval,
    version = x.version + 1, updated_at = now(), updated_by = p_actor
  WHERE x.key = p_key RETURNING * INTO nxt;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'accounting.process_settings_changed', 'accounting_processes', p_key,
    jsonb_build_object('enabled', cur.enabled, 'intervalMinutes', cur.interval_minutes),
    jsonb_build_object('enabled', nxt.enabled, 'intervalMinutes', nxt.interval_minutes));
  RETURN jsonb_build_object('ok', true);
END $$;

-- The scheduler's call is noted, so the page can tell a switched-on process from one that really runs.
CREATE FUNCTION public.accounting_process_tick() RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  UPDATE public.accounting_process_scheduler h SET last_call_at = now(), calls = h.calls + 1 WHERE h.id;
  RETURN jsonb_build_object('ok', true);
END $$;

-- Takes one process for at most ten minutes when it is on and due. However many runs were missed, one
-- starts. A run that failed, was not possible or never reported back is tried again at the next call.
CREATE FUNCTION public.accounting_process_claim(p_key text) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  p public.accounting_processes;
  v_token uuid := gen_random_uuid();
  v_lost boolean := false;
BEGIN
  SELECT * INTO p FROM public.accounting_processes x WHERE x.key = p_key FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  IF NOT p.enabled OR p.interval_minutes IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'disabled');
  END IF;
  IF p.lease_token IS NOT NULL THEN
    IF p.lease_until > now() THEN
      RETURN jsonb_build_object('ok', false, 'error', 'running');
    END IF;
    v_lost := true;
  END IF;
  IF NOT v_lost AND p.last_attempt_at IS NOT NULL AND coalesce(p.last_result, 'failed') = 'ok'
     AND p.last_attempt_at + make_interval(mins => p.interval_minutes) > now() + interval '30 seconds' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_due');
  END IF;
  UPDATE public.accounting_processes x SET lease_token = v_token, lease_until = now() + interval '10 minutes',
    last_result = CASE WHEN v_lost THEN 'failed' ELSE x.last_result END,
    last_error = CASE WHEN v_lost THEN 'interrupted' ELSE x.last_error END,
    last_error_at = CASE WHEN v_lost THEN x.last_attempt_at ELSE x.last_error_at END,
    last_attempt_at = now()
  WHERE x.key = p_key;
  RETURN jsonb_build_object('ok', true, 'token', v_token);
END $$;

-- Records what the run really did. Only the run that holds the process can report.
CREATE FUNCTION public.accounting_process_finish(p_key text, p_token uuid, p_result text, p_code text) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_code text := left(nullif(btrim(coalesce(p_code, '')), ''), 60);
  n integer;
BEGIN
  IF p_result IS NULL OR p_result NOT IN ('ok', 'failed', 'skipped') OR p_token IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  UPDATE public.accounting_processes x SET lease_token = NULL, lease_until = NULL, last_finished_at = now(), last_result = p_result,
    last_note = CASE WHEN p_result = 'skipped' THEN coalesce(v_code, 'unknown') ELSE NULL END,
    last_success_at = CASE WHEN p_result = 'ok' THEN now() ELSE x.last_success_at END,
    last_error = CASE WHEN p_result = 'failed' THEN coalesce(v_code, 'failed') ELSE x.last_error END,
    last_error_at = CASE WHEN p_result = 'failed' THEN now() ELSE x.last_error_at END
  WHERE x.key = p_key AND x.lease_token = p_token;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN jsonb_build_object('ok', n = 1);
END $$;

REVOKE EXECUTE ON FUNCTION public.accounting_process_json(public.accounting_processes), public.accounting_processes_read(uuid),
  public.accounting_process_set(uuid, text, boolean, integer, integer), public.accounting_process_tick(),
  public.accounting_process_claim(text), public.accounting_process_finish(text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accounting_process_json(public.accounting_processes), public.accounting_processes_read(uuid),
  public.accounting_process_set(uuid, text, boolean, integer, integer), public.accounting_process_tick(),
  public.accounting_process_claim(text), public.accounting_process_finish(text, uuid, text, text) TO service_role;

-- Financial Control: the interval now lives with the process, so the scheduled run no longer reads its own.
CREATE OR REPLACE FUNCTION public.accounting_control_claim(p_manual boolean, p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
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
  -- A scheduled run is admitted by accounting_process_claim, which holds the interval (Order 35.7.1).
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
END $function$;

CREATE OR REPLACE FUNCTION public.accounting_control_settings_json(s accounting_control_settings)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'enabled', s.enabled, 'rules', s.rules, 'intervalMinutes', (SELECT CASE WHEN p.enabled THEN p.interval_minutes END FROM public.accounting_processes p WHERE p.key = 'control'), 'startDate', s.start_date,
    'statementYellowDays', s.statement_yellow_days, 'statementRedDays', s.statement_red_days, 'statementReminderDays', s.statement_reminder_days,
    'increaseYellowPercent', s.increase_yellow_percent::text, 'increaseRedPercent', s.increase_red_percent::text, 'increaseMinAmount', s.increase_min_amount::text,
    'freshnessYellowHours', s.freshness_yellow_hours, 'freshnessRedHours', s.freshness_red_hours,
    'reconcileYellowPercent', s.reconcile_yellow_percent::text, 'reconcileRedPercent', s.reconcile_red_percent::text,
    'balanceYellowPercent', s.balance_yellow_percent::text, 'balanceRedPercent', s.balance_red_percent::text, 'balanceMinAmount', s.balance_min_amount::text,
    'version', s.version)
$function$;
