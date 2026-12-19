-- Order 33.2: per-account synchronization switch, unlocked global switch, financial warnings.

ALTER TABLE public.provider_finance_accounts ADD COLUMN sync_enabled boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.provider_finance_accounts.sync_enabled IS
  'Whether the website may ask this account''s provider for financial data (manual refresh and schedule). Off for new accounts.';

-- The owner authorized read-only financial API requests (order 33.2): the lock is removed.
ALTER TABLE public.provider_finance_sync_config DROP CONSTRAINT provider_finance_sync_config_enabled_check;
UPDATE public.provider_finance_sync_config SET enabled = true, updated_at = now() WHERE id;

CREATE OR REPLACE FUNCTION public.provider_finance_sync_claim(p_account uuid, p_trigger text) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  cfg public.provider_finance_sync_config;
  acc public.provider_finance_accounts;
  st public.provider_finance_sync;
  token uuid := gen_random_uuid();
BEGIN
  SELECT * INTO cfg FROM public.provider_finance_sync_config WHERE id;
  IF NOT FOUND OR cfg.enabled IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', false, 'error', 'disabled');
  END IF;
  IF p_account IS NULL OR p_trigger IS NULL OR p_trigger NOT IN ('manual','schedule') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  SELECT * INTO acc FROM public.provider_finance_accounts WHERE id = p_account;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF acc.data_source <> 'api' THEN RETURN jsonb_build_object('ok', false, 'error', 'not_automatic'); END IF;
  IF NOT acc.monitoring THEN RETURN jsonb_build_object('ok', false, 'error', 'not_monitored'); END IF;
  IF NOT acc.sync_enabled THEN RETURN jsonb_build_object('ok', false, 'error', 'sync_off'); END IF;
  INSERT INTO public.provider_finance_sync (account_id) VALUES (p_account) ON CONFLICT (account_id) DO NOTHING;
  SELECT * INTO st FROM public.provider_finance_sync WHERE account_id = p_account FOR UPDATE;
  -- One request at a time per account, and never two within a minute.
  IF (st.lease_until IS NOT NULL AND st.lease_until > now())
     OR (st.last_attempt_at IS NOT NULL AND st.last_attempt_at > now() - interval '1 minute') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'busy');
  END IF;
  IF p_trigger = 'schedule' AND NOT (
       (st.next_retry_at IS NOT NULL AND st.next_retry_at <= now())
       OR (st.next_retry_at IS NULL AND (st.last_attempt_at IS NULL
            OR st.last_attempt_at + make_interval(mins => acc.refresh_minutes) <= now()))) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_due');
  END IF;
  UPDATE public.provider_finance_sync SET status = 'running', last_trigger = p_trigger, last_attempt_at = now(),
         lease_token = token, lease_until = now() + interval '2 minutes'
   WHERE account_id = p_account;
  RETURN jsonb_build_object('ok', true, 'token', token);
END $$;

-- Switches the provider updates of one account on or off. Audited.
CREATE FUNCTION public.provider_finance_sync_set(p_actor uuid, p_id uuid, p_enabled boolean, p_expected_version integer) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  cur public.provider_finance_accounts;
  nxt public.provider_finance_accounts;
BEGIN
  IF NOT public.provider_finance_can(p_actor, 'manage') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_id IS NULL OR p_enabled IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid'); END IF;
  SELECT * INTO cur FROM public.provider_finance_accounts WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF cur.version IS DISTINCT FROM p_expected_version THEN
    RETURN jsonb_build_object('ok', false, 'error', 'conflict');
  END IF;
  UPDATE public.provider_finance_accounts SET sync_enabled = p_enabled, version = cur.version + 1, updated_at = now(), updated_by = p_actor
   WHERE id = p_id RETURNING * INTO nxt;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'provider_finance.sync_settings_updated', 'provider_finance_account', nxt.id::text,
          jsonb_build_object('sync_enabled', cur.sync_enabled), jsonb_build_object('sync_enabled', nxt.sync_enabled));
  RETURN jsonb_build_object('ok', true, 'id', nxt.id, 'version', nxt.version);
END $$;

-- ---- Financial warnings ----
CREATE TABLE public.provider_finance_warnings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.provider_finance_accounts(id),
  kind text NOT NULL CHECK (kind IN ('balance','quota','unknown','outdated','incomplete_expenses','sync_failed')),
  level text NOT NULL CHECK (level IN ('attention','warning','urgent','critical')),
  first_level text NOT NULL CHECK (first_level IN ('attention','warning','urgent','critical')),
  -- What was recorded when the warning was last updated: value, reference, threshold, reliability.
  snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- The moment of the data that last showed the condition. Only newer reliable data can lower or resolve it.
  evidence_at timestamptz,
  opened_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);
-- One unresolved warning per account and condition.
CREATE UNIQUE INDEX provider_finance_warnings_open ON public.provider_finance_warnings (account_id, kind) WHERE resolved_at IS NULL;
CREATE INDEX provider_finance_warnings_time ON public.provider_finance_warnings (opened_at DESC, id DESC);
CREATE INDEX provider_finance_warnings_account ON public.provider_finance_warnings (account_id);

CREATE TABLE public.provider_finance_warning_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  warning_id uuid NOT NULL REFERENCES public.provider_finance_warnings(id),
  event text NOT NULL CHECK (event IN ('opened','escalated','lowered','resolved')),
  level text NOT NULL,
  snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX provider_finance_warning_events_warning ON public.provider_finance_warning_events (warning_id, created_at);
CREATE TRIGGER provider_finance_warning_events_immutable BEFORE UPDATE OR DELETE ON public.provider_finance_warning_events
  FOR EACH ROW EXECUTE FUNCTION public.provider_finance_readings_immutable();

ALTER TABLE public.provider_finance_warnings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_finance_warning_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.provider_finance_warnings, public.provider_finance_warning_events FROM public, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.provider_finance_warnings TO service_role;
GRANT SELECT, INSERT ON public.provider_finance_warning_events TO service_role;

-- One in-app notification per authorized financial administrator, once per warning and level.
CREATE FUNCTION public.provider_finance_warning_notify(p_warning uuid, p_level text) RETURNS void
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  INSERT INTO public.notification_jobs (user_id, notification_type, channel, payload, status, scheduled_for, sent_at, dedupe_key)
  SELECT DISTINCT u.user_id, 'provider_finance.warning', 'in_app'::public.notification_channel,
         jsonb_build_object('warning_id', w.id, 'account_id', w.account_id, 'provider', a.provider_name, 'service', a.service_name,
                            'kind', w.kind, 'level', p_level),
         'delivered'::public.notification_status, now(), now(),
         'provider_finance.warning:' || w.id::text || ':' || p_level || ':' || u.user_id::text
    FROM public.provider_finance_warnings w
    JOIN public.provider_finance_accounts a ON a.id = w.account_id
    CROSS JOIN (SELECT DISTINCT user_id FROM public.user_roles) u
   WHERE w.id = p_warning AND public.provider_finance_can(u.user_id, 'view')
  ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
END $$;

-- Opens, updates, lowers or resolves the warning of one account and condition.
-- p_level NULL = the condition is not shown by the current data. Lowering a level and resolving a
-- warning both need p_reliable: fresh reliable data newer than the data that showed the condition.
CREATE FUNCTION public.provider_finance_warning_apply(
  p_account uuid, p_kind text, p_level text, p_snapshot jsonb, p_evidence_at timestamptz, p_reliable boolean
) RETURNS void
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  w public.provider_finance_warnings;
  has boolean;
  ranks constant text[] := ARRAY['attention','warning','urgent','critical'];
  higher boolean;
BEGIN
  SELECT * INTO w FROM public.provider_finance_warnings
   WHERE account_id = p_account AND kind = p_kind AND resolved_at IS NULL FOR UPDATE;
  has := FOUND;
  IF p_level IS NOT NULL THEN
    IF NOT has THEN
      INSERT INTO public.provider_finance_warnings (account_id, kind, level, first_level, snapshot, evidence_at)
      VALUES (p_account, p_kind, p_level, p_level, coalesce(p_snapshot, '{}'::jsonb), p_evidence_at)
      RETURNING * INTO w;
      INSERT INTO public.provider_finance_warning_events (warning_id, event, level, snapshot)
      VALUES (w.id, 'opened', p_level, coalesce(p_snapshot, '{}'::jsonb));
      PERFORM public.provider_finance_warning_notify(w.id, p_level);
      RETURN;
    END IF;
    IF w.level <> p_level THEN
      higher := array_position(ranks, p_level) > array_position(ranks, w.level);
      -- A lower level is accepted only from fresh reliable data.
      IF NOT higher AND p_reliable IS NOT TRUE THEN RETURN; END IF;
      INSERT INTO public.provider_finance_warning_events (warning_id, event, level, snapshot)
      VALUES (w.id, CASE WHEN higher THEN 'escalated' ELSE 'lowered' END, p_level, coalesce(p_snapshot, '{}'::jsonb));
      UPDATE public.provider_finance_warnings SET level = p_level, snapshot = coalesce(p_snapshot, '{}'::jsonb),
             evidence_at = coalesce(p_evidence_at, evidence_at), updated_at = now()
       WHERE id = w.id;
      IF higher THEN PERFORM public.provider_finance_warning_notify(w.id, p_level); END IF;
    ELSIF w.snapshot IS DISTINCT FROM coalesce(p_snapshot, '{}'::jsonb) THEN
      UPDATE public.provider_finance_warnings SET snapshot = coalesce(p_snapshot, '{}'::jsonb),
             evidence_at = coalesce(p_evidence_at, evidence_at), updated_at = now()
       WHERE id = w.id;
    END IF;
  ELSIF has AND p_reliable IS TRUE THEN
    UPDATE public.provider_finance_warnings SET resolved_at = now(), updated_at = now() WHERE id = w.id;
    INSERT INTO public.provider_finance_warning_events (warning_id, event, level, snapshot)
    VALUES (w.id, 'resolved', w.level, coalesce(p_snapshot, '{}'::jsonb));
  END IF;
END $$;

-- Evaluates every monitored account on its own: its currency, its reference amount, its thresholds,
-- its billing method and data source. No provider is named here. Missing data is never zero.
CREATE FUNCTION public.provider_finance_warnings_evaluate(p_engines jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  acc public.provider_finance_accounts;
  calc jsonb := public.provider_finance_calculated(coalesce(p_engines, '{}'::jsonb));
  c jsonb;
  rd public.provider_finance_readings;
  cf public.provider_finance_readings;
  st public.provider_finance_sync;
  w_ev timestamptz;
  horizon timestamptz;
  val numeric; val_at timestamptz; rel text; outdated boolean; has_value boolean;
  total numeric; used numeric;
  lvl text; pct numeric; thr numeric;
  conf_fresh boolean; conf_ok boolean;
  doubts boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('provider-finance-warnings'));
  FOR acc IN SELECT * FROM public.provider_finance_accounts WHERE monitoring ORDER BY id LOOP
    horizon := now() - make_interval(mins => acc.refresh_minutes * 2);
    val := NULL; val_at := NULL; rel := NULL; outdated := false; has_value := false;
    lvl := NULL; pct := NULL; thr := NULL; total := NULL; used := NULL; c := NULL;
    conf_fresh := false; conf_ok := false; doubts := false;

    IF acc.billing_method = 'prepaid' THEN
      SELECT x INTO c FROM jsonb_array_elements(calc) x WHERE x->>'account_id' = acc.id::text LIMIT 1;
      -- The newest balance an administrator confirmed or the provider reported.
      SELECT * INTO cf FROM public.provider_finance_readings r
       WHERE r.account_id = acc.id AND r.kind IN ('manual','reported') AND r.amount IS NOT NULL AND r.currency = acc.currency
       ORDER BY r.observed_at DESC, r.created_at DESC LIMIT 1;
      IF acc.data_source = 'calculated' THEN
        IF c IS NOT NULL THEN
          val := (c->>'amount')::numeric; val_at := (c->>'base_at')::timestamptz; rel := 'calculated';
          doubts := coalesce((c->>'unknown_count')::numeric, 0) > 0 OR coalesce((c->>'other_count')::numeric, 0) > 0
                 OR coalesce((c->>'topups_other')::numeric, 0) > 0 OR coalesce((c->>'summaries_other')::numeric, 0) > 0;
        END IF;
      ELSE
        SELECT * INTO rd FROM public.provider_finance_readings r
         WHERE r.account_id = acc.id AND r.kind = CASE WHEN acc.data_source = 'api' THEN 'reported' ELSE 'manual' END
           AND r.amount IS NOT NULL AND r.currency = acc.currency
         ORDER BY r.observed_at DESC, r.created_at DESC LIMIT 1;
        IF rd.id IS NOT NULL THEN
          val := rd.amount; val_at := rd.observed_at; rel := rd.kind; outdated := rd.observed_at < horizon;
        END IF;
      END IF;
      has_value := val IS NOT NULL;
      IF has_value THEN
        IF acc.reference_amount IS NOT NULL THEN pct := round(val / acc.reference_amount * 100, 1); END IF;
        IF val <= 0 THEN lvl := 'critical'; thr := 0;
        ELSIF pct IS NOT NULL AND pct <= acc.urgent_percent THEN lvl := 'urgent'; thr := acc.urgent_percent;
        ELSIF pct IS NOT NULL AND pct <= acc.warning_percent THEN lvl := 'warning'; thr := acc.warning_percent;
        END IF;
      END IF;
      SELECT w.evidence_at INTO w_ev FROM public.provider_finance_warnings w
       WHERE w.account_id = acc.id AND w.kind = 'balance' AND w.resolved_at IS NULL;
      conf_fresh := cf.id IS NOT NULL AND cf.observed_at >= horizon AND (w_ev IS NULL OR cf.observed_at > w_ev);
      -- Sufficient funds are confirmed only by a fresh confirmed or reported balance above the warning threshold.
      conf_ok := conf_fresh AND acc.reference_amount IS NOT NULL AND cf.amount > 0
                 AND cf.amount / acc.reference_amount * 100 > acc.warning_percent;
      PERFORM public.provider_finance_warning_apply(acc.id, 'balance', lvl,
        jsonb_build_object('amount', val, 'currency', acc.currency, 'reference', acc.reference_amount, 'threshold_percent', thr,
                           'remaining_percent', pct, 'reliability', rel, 'outdated', outdated, 'value_at', val_at),
        val_at, CASE WHEN lvl IS NULL THEN conf_ok ELSE conf_fresh END);
    ELSIF acc.billing_method = 'quota' THEN
      SELECT * INTO rd FROM public.provider_finance_readings r
       WHERE r.account_id = acc.id AND r.kind = 'quota'
       ORDER BY r.observed_at DESC, r.created_at DESC LIMIT 1;
      IF rd.id IS NOT NULL AND jsonb_typeof(rd.details->'quotaTotal') = 'number' AND jsonb_typeof(rd.details->'quotaUsed') = 'number'
         AND (rd.details->>'quotaTotal')::numeric > 0 THEN
        total := (rd.details->>'quotaTotal')::numeric; used := (rd.details->>'quotaUsed')::numeric;
        val := total - used; val_at := rd.observed_at; rel := 'quota'; outdated := rd.observed_at < horizon; has_value := true;
        pct := round(val / total * 100, 1);
        IF val <= 0 THEN lvl := 'critical'; thr := 0;
        ELSIF pct <= acc.urgent_percent THEN lvl := 'urgent'; thr := acc.urgent_percent;
        ELSIF pct <= acc.warning_percent THEN lvl := 'warning'; thr := acc.warning_percent;
        END IF;
      END IF;
      SELECT w.evidence_at INTO w_ev FROM public.provider_finance_warnings w
       WHERE w.account_id = acc.id AND w.kind = 'quota' AND w.resolved_at IS NULL;
      conf_fresh := has_value AND NOT outdated AND (w_ev IS NULL OR val_at > w_ev);
      PERFORM public.provider_finance_warning_apply(acc.id, 'quota', lvl,
        jsonb_build_object('amount', val, 'unit', rd.unit, 'reference', total, 'used', used, 'threshold_percent', thr,
                           'remaining_percent', pct, 'reliability', rel, 'outdated', outdated, 'value_at', val_at),
        val_at, conf_fresh);
    END IF;

    IF acc.billing_method IN ('prepaid','quota') THEN
      PERFORM public.provider_finance_warning_apply(acc.id, 'unknown', CASE WHEN NOT has_value THEN 'attention' END,
        jsonb_build_object('data_source', acc.data_source, 'billing_method', acc.billing_method), NULL, true);
      PERFORM public.provider_finance_warning_apply(acc.id, 'outdated', CASE WHEN has_value AND outdated THEN 'attention' END,
        jsonb_build_object('value_at', val_at, 'refresh_minutes', acc.refresh_minutes, 'reliability', rel), val_at, true);
    END IF;

    PERFORM public.provider_finance_warning_apply(acc.id, 'incomplete_expenses', CASE WHEN doubts THEN 'attention' END,
      CASE WHEN doubts THEN jsonb_build_object('unknown', (c->>'unknown_count')::numeric, 'other_currency',
        coalesce((c->>'other_count')::numeric, 0) + coalesce((c->>'topups_other')::numeric, 0) + coalesce((c->>'summaries_other')::numeric, 0))
      ELSE '{}'::jsonb END, NULL, true);

    SELECT * INTO st FROM public.provider_finance_sync s WHERE s.account_id = acc.id;
    PERFORM public.provider_finance_warning_apply(acc.id, 'sync_failed',
      CASE WHEN acc.data_source = 'api' AND acc.sync_enabled AND st.status = 'failed' THEN 'attention' END,
      jsonb_build_object('error', st.last_error_code, 'value_at', st.last_error_at), st.last_error_at, true);
  END LOOP;
  RETURN jsonb_build_object(
    'funds', (SELECT count(*) FROM public.provider_finance_warnings WHERE resolved_at IS NULL AND kind IN ('balance','quota')),
    'other', (SELECT count(*) FROM public.provider_finance_warnings WHERE resolved_at IS NULL AND kind NOT IN ('balance','quota')));
END $$;

REVOKE EXECUTE ON FUNCTION public.provider_finance_sync_set(uuid,uuid,boolean,integer) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.provider_finance_warning_notify(uuid,text) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.provider_finance_warning_apply(uuid,text,text,jsonb,timestamptz,boolean) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.provider_finance_warnings_evaluate(jsonb) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.provider_finance_sync_set(uuid,uuid,boolean,integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.provider_finance_warning_notify(uuid,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.provider_finance_warning_apply(uuid,text,text,jsonb,timestamptz,boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.provider_finance_warnings_evaluate(jsonb) TO service_role;