-- Owner rules of 13 Dec 2026: only the specific generator (model) is ever
-- restricted automatically; provider accounts and API keys never are.
-- p_scope is kept for the existing callers and no longer selects a target.
CREATE OR REPLACE FUNCTION public.note_generator_outcome(p_key text, p_provider text, p_function text, p_job_key text, p_kind text, p_scope text, p_detail text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_sig text; v_row public.generator_health_signals%ROWTYPE; v_incident uuid;
        v_enabled boolean; v_job text := coalesce(p_job_key, ''); v_restricted boolean := false;
        v_account boolean; v_new boolean;
BEGIN
  IF coalesce(p_key, '') = '' OR p_kind IS NULL THEN RETURN jsonb_build_object('restricted', false); END IF;
  v_sig := 'model:' || p_key;

  IF p_kind = 'success' THEN
    -- A success ends the streak of this generator only. A restricted generator
    -- keeps its state: only a staff restoration starts it afresh.
    UPDATE public.generator_health_signals
       SET failures = 0, job_keys = '[]'::jsonb, last_success_at = now(), updated_at = now()
     WHERE signal_key = v_sig AND failures > 0
       AND NOT EXISTS (SELECT 1 FROM public.generator_restrictions r
                        WHERE r.lifted_at IS NULL AND r.scope = 'model' AND r.target = p_key);
    RETURN jsonb_build_object('restricted', false);
  END IF;

  IF p_kind NOT IN ('credentials_rejected', 'account_limit', 'model_unavailable', 'provider_error') THEN
    RETURN jsonb_build_object('restricted', false);
  END IF;
  -- Without an attempt number a repeat cannot be told apart, so it is not recorded.
  IF v_job = '' THEN RETURN jsonb_build_object('restricted', false); END IF;
  -- A rejected key or an account limit says nothing about the model itself:
  -- it is shown as an incident and never restricts anything.
  v_account := p_kind IN ('credentials_rejected', 'account_limit');

  -- The generator's row is the lock: its outcomes are applied in turn.
  INSERT INTO public.generator_health_signals (signal_key, generator_key, provider, failures)
  VALUES (v_sig, p_key, p_provider, 0) ON CONFLICT (signal_key) DO NOTHING;
  SELECT * INTO v_row FROM public.generator_health_signals WHERE signal_key = v_sig FOR UPDATE;

  -- Already restricted: the streak is frozen until a staff restoration.
  IF NOT v_account AND EXISTS (SELECT 1 FROM public.generator_restrictions r
              WHERE r.lifted_at IS NULL AND r.scope = 'model' AND r.target = p_key) THEN
    RETURN jsonb_build_object('restricted', false, 'failures', v_row.failures);
  END IF;

  INSERT INTO public.generator_health_counted (signal_key, job_key, kind)
  VALUES (v_sig, v_job, p_kind) ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_new = ROW_COUNT;
  IF NOT v_new THEN
    -- A repeat, callback or poll of an attempt that was recorded before.
    RETURN jsonb_build_object('restricted', false, 'failures', v_row.failures);
  END IF;

  IF NOT v_account THEN
    UPDATE public.generator_health_signals SET
      failures = failures + 1,
      job_keys = CASE WHEN failures = 0 THEN jsonb_build_array(v_job) ELSE job_keys || jsonb_build_array(v_job) END,
      first_failure_at = CASE WHEN failures = 0 THEN now() ELSE first_failure_at END,
      last_failure_at = now(), last_kind = p_kind, last_detail = left(p_detail, 300),
      last_function = p_function, generator_key = p_key, provider = p_provider, updated_at = now()
     WHERE signal_key = v_sig
    RETURNING * INTO v_row;
  END IF;

  -- Every confirmed failure is visible at once, whatever the threshold. One
  -- open incident per generator and cause; repeats update it.
  v_incident := public.open_generator_incident(
    CASE WHEN v_account THEN 'provider_failure' ELSE 'model_failure' END, p_key, p_provider, NULL);
  IF v_incident IS NOT NULL THEN
    UPDATE public.generator_incidents
       SET last_response = left(p_kind || coalesce(': ' || p_detail, ''), 300), last_response_at = now(), updated_at = now()
     WHERE id = v_incident;
    INSERT INTO public.generator_incident_events (incident_id, generator_key, provider, action, reason, data)
    VALUES (v_incident, p_key, p_provider, 'failure', left(p_kind || coalesce(': ' || p_detail, ''), 300),
            jsonb_build_object('kind', p_kind, 'function', p_function,
                               'failures_in_a_row', CASE WHEN v_account THEN NULL ELSE v_row.failures END));
  END IF;

  IF v_account THEN
    RETURN jsonb_build_object('restricted', false, 'incident', v_incident);
  END IF;
  -- A model the provider no longer has is conclusive at once; anything else
  -- needs three failures in a row.
  IF v_row.failures < 3 AND p_kind <> 'model_unavailable' THEN
    RETURN jsonb_build_object('restricted', false, 'failures', v_row.failures, 'incident', v_incident);
  END IF;

  SELECT auto_restriction_enabled INTO v_enabled FROM public.generator_queue_config WHERE id;
  IF coalesce(v_enabled, false) THEN
    INSERT INTO public.generator_restrictions (scope, target, source, reason, incident_id)
    VALUES ('model', p_key, 'auto', p_kind, v_incident)
    ON CONFLICT (scope, target) WHERE lifted_at IS NULL DO NOTHING;
    IF FOUND THEN
      v_restricted := true;
      INSERT INTO public.generator_incident_events (incident_id, generator_key, provider, action, reason, data)
      VALUES (v_incident, p_key, p_provider, 'restricted', p_kind,
              jsonb_build_object('source', 'auto', 'scope', 'model', 'failures', v_row.failures,
                                 'rule', CASE WHEN p_kind = 'model_unavailable' AND v_row.failures < 3
                                              THEN 'model_unavailable' ELSE 'three_in_a_row' END));
    END IF;
  END IF;
  RETURN jsonb_build_object('restricted', v_restricted, 'failures', v_row.failures, 'incident', v_incident);
END $function$;