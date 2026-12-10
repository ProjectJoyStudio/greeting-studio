-- Each logical attempt counts at most once per health scope, for good.
CREATE TABLE public.generator_health_counted (
  signal_key text NOT NULL,
  job_key text NOT NULL,
  kind text NOT NULL,
  counted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (signal_key, job_key)
);
ALTER TABLE public.generator_health_counted ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.generator_health_counted FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.generator_health_counted TO service_role;

-- No restriction ends by time any more.
UPDATE public.generator_restrictions SET expires_at = NULL WHERE lifted_at IS NULL AND expires_at IS NOT NULL;
COMMENT ON COLUMN public.generator_restrictions.expires_at IS
  'DEPRECATED: restrictions no longer expire; a generator stays restricted until restore_generator is called by authorized staff.';

CREATE OR REPLACE FUNCTION public.generator_restricted(p_key text, p_provider text)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.generator_restrictions r
     WHERE r.lifted_at IS NULL
       AND ((r.scope = 'model' AND r.target = p_key) OR (r.scope = 'provider' AND r.target = p_provider)));
$function$;

-- Kept only because earlier functions call it: nothing lapses by time.
CREATE OR REPLACE FUNCTION public.lapse_generator_restrictions()
 RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO 'public'
AS $function$ SELECT NULL::void; $function$;

CREATE OR REPLACE FUNCTION public.note_generator_outcome(p_key text, p_provider text, p_function text, p_job_key text, p_kind text, p_scope text, p_detail text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_target text; v_sig text; v_row public.generator_health_signals%ROWTYPE; v_incident uuid;
        v_enabled boolean; v_job text := coalesce(p_job_key, ''); v_restricted boolean := false;
        v_critical boolean; v_new boolean;
BEGIN
  IF coalesce(p_key, '') = '' OR p_kind IS NULL THEN RETURN jsonb_build_object('restricted', false); END IF;

  IF p_kind = 'success' THEN
    -- A success ends the streak of its model and of its provider connection,
    -- one row at a time in a fixed order. A restricted scope keeps its state:
    -- only a staff restoration starts it afresh.
    UPDATE public.generator_health_signals
       SET failures = 0, job_keys = '[]'::jsonb, last_success_at = now(), updated_at = now()
     WHERE signal_key = 'model:' || p_key AND failures > 0
       AND NOT EXISTS (SELECT 1 FROM public.generator_restrictions r
                        WHERE r.lifted_at IS NULL AND r.scope = 'model' AND r.target = p_key);
    IF coalesce(p_provider, '') <> '' THEN
      UPDATE public.generator_health_signals
         SET failures = 0, job_keys = '[]'::jsonb, last_success_at = now(), updated_at = now()
       WHERE signal_key = 'provider:' || p_provider AND failures > 0
         AND NOT EXISTS (SELECT 1 FROM public.generator_restrictions r
                          WHERE r.lifted_at IS NULL AND r.scope = 'provider' AND r.target = p_provider);
    END IF;
    RETURN jsonb_build_object('restricted', false);
  END IF;

  IF p_scope NOT IN ('model', 'provider') THEN RETURN jsonb_build_object('restricted', false); END IF;
  v_target := CASE WHEN p_scope = 'provider' THEN p_provider ELSE p_key END;
  IF coalesce(v_target, '') = '' THEN RETURN jsonb_build_object('restricted', false); END IF;
  -- Without an attempt number a repeat cannot be told apart, so it is not counted.
  IF v_job = '' THEN RETURN jsonb_build_object('restricted', false); END IF;
  v_sig := p_scope || ':' || v_target;

  -- The scope's row is the lock: every outcome of one scope is applied in turn.
  INSERT INTO public.generator_health_signals (signal_key, generator_key, provider, failures)
  VALUES (v_sig, p_key, p_provider, 0) ON CONFLICT (signal_key) DO NOTHING;
  SELECT * INTO v_row FROM public.generator_health_signals WHERE signal_key = v_sig FOR UPDATE;

  -- Already restricted: the streak is frozen until a staff restoration.
  IF EXISTS (SELECT 1 FROM public.generator_restrictions r
              WHERE r.lifted_at IS NULL AND r.scope = p_scope AND r.target = v_target) THEN
    RETURN jsonb_build_object('restricted', false, 'failures', v_row.failures);
  END IF;

  INSERT INTO public.generator_health_counted (signal_key, job_key, kind)
  VALUES (v_sig, v_job, p_kind) ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_new = ROW_COUNT;
  IF NOT v_new THEN
    -- A repeat, callback or poll of an attempt that was counted before.
    RETURN jsonb_build_object('restricted', false, 'failures', v_row.failures);
  END IF;

  UPDATE public.generator_health_signals SET
    failures = failures + 1,
    job_keys = CASE WHEN failures = 0 THEN jsonb_build_array(v_job) ELSE job_keys || jsonb_build_array(v_job) END,
    first_failure_at = CASE WHEN failures = 0 THEN now() ELSE first_failure_at END,
    last_failure_at = now(), last_kind = p_kind, last_detail = left(p_detail, 300),
    last_function = p_function, generator_key = p_key, provider = p_provider, updated_at = now()
   WHERE signal_key = v_sig
  RETURNING * INTO v_row;

  -- A rejected key or a model the provider no longer has is conclusive at once.
  v_critical := p_kind IN ('credentials_rejected', 'model_unavailable');
  IF v_row.failures < 3 AND NOT v_critical THEN
    RETURN jsonb_build_object('restricted', false, 'failures', v_row.failures);
  END IF;

  v_incident := public.open_generator_incident(
    CASE WHEN p_scope = 'provider' THEN 'provider_failure' ELSE 'model_failure' END,
    CASE WHEN p_scope = 'model' THEN p_key END, p_provider, NULL);
  IF v_incident IS NOT NULL THEN
    UPDATE public.generator_incidents
       SET last_response = left(p_kind || coalesce(': ' || p_detail, ''), 300), last_response_at = now(), updated_at = now()
     WHERE id = v_incident;
  END IF;

  SELECT auto_restriction_enabled INTO v_enabled FROM public.generator_queue_config WHERE id;
  IF coalesce(v_enabled, false) THEN
    INSERT INTO public.generator_restrictions (scope, target, source, reason, incident_id)
    VALUES (p_scope, v_target, 'auto', p_kind, v_incident)
    ON CONFLICT (scope, target) WHERE lifted_at IS NULL DO NOTHING;
    IF FOUND THEN
      v_restricted := true;
      INSERT INTO public.generator_incident_events (incident_id, generator_key, provider, action, reason, data)
      VALUES (v_incident, CASE WHEN p_scope = 'model' THEN p_key END, p_provider, 'restricted', p_kind,
              jsonb_build_object('source', 'auto', 'scope', p_scope, 'failures', v_row.failures,
                                 'rule', CASE WHEN v_critical AND v_row.failures < 3 THEN 'critical' ELSE 'three_in_a_row' END));
    END IF;
  END IF;
  RETURN jsonb_build_object('restricted', v_restricted, 'failures', v_row.failures, 'incident', v_incident);
END $function$;

CREATE OR REPLACE FUNCTION public.restrict_generator(p_scope text, p_target text, p_actor uuid, p_reason text, p_incident uuid)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_id uuid;
BEGIN
  IF p_actor IS NULL OR p_scope NOT IN ('model', 'provider') OR coalesce(p_target, '') = ''
     OR length(btrim(coalesce(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'invalid_restriction';
  END IF;
  INSERT INTO public.generator_restrictions (scope, target, source, reason, incident_id, created_by)
  VALUES (p_scope, p_target, 'staff', left(btrim(p_reason), 500), p_incident, p_actor)
  ON CONFLICT (scope, target) WHERE lifted_at IS NULL
  DO UPDATE SET source = 'staff', expires_at = NULL, reason = excluded.reason, created_by = excluded.created_by,
                incident_id = coalesce(public.generator_restrictions.incident_id, excluded.incident_id)
  RETURNING id INTO v_id;
  INSERT INTO public.generator_incident_events (incident_id, generator_key, provider, actor, action, reason, data)
  VALUES (p_incident, CASE WHEN p_scope = 'model' THEN p_target END, CASE WHEN p_scope = 'provider' THEN p_target END,
          p_actor, 'restricted', left(btrim(p_reason), 500), jsonb_build_object('source', 'staff', 'scope', p_scope));
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, new_data)
  VALUES (p_actor, 'generator.restricted', 'generator_restriction', p_scope || ':' || p_target,
          jsonb_build_object('reason', left(btrim(p_reason), 500), 'incident', p_incident));
  RETURN v_id;
END $function$;

CREATE OR REPLACE FUNCTION public.restore_generator(p_restriction uuid, p_actor uuid, p_reason text)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_row public.generator_restrictions%ROWTYPE; v_before jsonb; v_after jsonb;
BEGIN
  IF p_actor IS NULL OR length(btrim(coalesce(p_reason, ''))) < 3 THEN RAISE EXCEPTION 'invalid_restriction'; END IF;
  UPDATE public.generator_restrictions
     SET lifted_at = now(), lifted_by = p_actor, lift_reason = left(btrim(p_reason), 500)
   WHERE id = p_restriction AND lifted_at IS NULL
  RETURNING * INTO v_row;
  IF NOT FOUND THEN RETURN false; END IF;
  -- Restoring starts the failure count afresh; model settings are not touched.
  UPDATE public.generator_health_signals SET failures = 0, job_keys = '[]'::jsonb, updated_at = now()
   WHERE signal_key = v_row.scope || ':' || v_row.target;
  v_before := jsonb_build_object('status', 'restricted', 'source', v_row.source, 'restricted_at', v_row.restricted_at,
                                 'restriction_reason', v_row.reason, 'scope', v_row.scope, 'target', v_row.target);
  v_after := jsonb_build_object('status', 'available', 'restored_at', v_row.lifted_at, 'reason', v_row.lift_reason,
                                'incident', v_row.incident_id, 'scope', v_row.scope, 'target', v_row.target);
  INSERT INTO public.generator_incident_events (incident_id, generator_key, provider, actor, action, reason, data)
  VALUES (v_row.incident_id, CASE WHEN v_row.scope = 'model' THEN v_row.target END,
          CASE WHEN v_row.scope = 'provider' THEN v_row.target END, p_actor, 'restored', v_row.lift_reason,
          jsonb_build_object('scope', v_row.scope, 'previous', v_before, 'new', v_after));
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'generator.restored', 'generator_restriction', v_row.scope || ':' || v_row.target, v_before, v_after);
  RETURN true;
END $function$;

REVOKE ALL ON FUNCTION public.note_generator_outcome(text, text, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.restrict_generator(text, text, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.restore_generator(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.generator_restricted(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lapse_generator_restrictions() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.note_generator_outcome(text, text, text, text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.restrict_generator(text, text, uuid, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.restore_generator(uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.generator_restricted(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.lapse_generator_restrictions() TO service_role;