-- ===== Stage 5: editable calendar settings (one row, server only) =====
ALTER TABLE public.greeting_calendar_reminder_config
  ADD COLUMN max_events integer NOT NULL DEFAULT 500 CHECK (max_events BETWEEN 1 AND 5000),
  ADD COLUMN message_max integer NOT NULL DEFAULT 500 CHECK (message_max BETWEEN 20 AND 500),
  ADD COLUMN activations_enabled boolean NOT NULL DEFAULT true,
  -- NULL = notification history is kept without a time limit.
  ADD COLUMN history_retention_months integer CHECK (history_retention_months BETWEEN 6 AND 240),
  ADD COLUMN critical_delay_minutes integer NOT NULL DEFAULT 10 CHECK (critical_delay_minutes BETWEEN 1 AND 1440),
  ADD COLUMN alert_idle_minutes integer NOT NULL DEFAULT 10 CHECK (alert_idle_minutes BETWEEN 2 AND 1440),
  ADD COLUMN alert_delay_minutes integer NOT NULL DEFAULT 5 CHECK (alert_delay_minutes BETWEEN 1 AND 1440),
  ADD COLUMN alert_queue_size integer NOT NULL DEFAULT 500 CHECK (alert_queue_size BETWEEN 1 AND 1000000),
  ADD COLUMN alert_failures integer NOT NULL DEFAULT 5 CHECK (alert_failures BETWEEN 1 AND 100000),
  ADD COLUMN scheduler_enabled_at timestamptz,
  ADD COLUMN version integer NOT NULL DEFAULT 1,
  ADD COLUMN updated_by uuid;
COMMENT ON COLUMN public.greeting_calendar_reminder_config.paid_access_required IS 'DEPRECATED (order 18): eligibility comes from greeting_calendar_access';

ALTER TABLE public.greeting_calendar_reminder_state
  ADD COLUMN last_cleanup_at timestamptz,
  ADD COLUMN last_cleanup_removed integer NOT NULL DEFAULT 0;

-- ===== History of schedule changes (written only by triggers, never edited) =====
CREATE TABLE public.greeting_calendar_schedule_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL,
  user_id uuid NOT NULL,
  change text NOT NULL CHECK (change IN ('edited','timezone','deleted')),
  old_date date, old_time time, old_annual boolean, old_timezone text,
  new_date date, new_time time, new_annual boolean, new_timezone text,
  changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX greeting_calendar_schedule_changes_event_idx ON public.greeting_calendar_schedule_changes (event_id, changed_at DESC);
CREATE INDEX greeting_calendar_schedule_changes_user_idx ON public.greeting_calendar_schedule_changes (user_id, changed_at DESC);
GRANT SELECT ON public.greeting_calendar_schedule_changes TO service_role;
ALTER TABLE public.greeting_calendar_schedule_changes ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.greeting_calendar_schedule_logged() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_tz text;
BEGIN
  -- The scheduler's own bookkeeping updates change no schedule field and are not recorded.
  IF TG_OP = 'UPDATE' AND NEW.reminder_date IS NOT DISTINCT FROM OLD.reminder_date AND NEW.reminder_time IS NOT DISTINCT FROM OLD.reminder_time
     AND NEW.repeats_annually IS NOT DISTINCT FROM OLD.repeats_annually THEN
    RETURN NEW;
  END IF;
  SELECT timezone INTO v_tz FROM greeting_calendar_preferences WHERE user_id = OLD.user_id;
  IF TG_OP = 'DELETE' THEN
    INSERT INTO greeting_calendar_schedule_changes (event_id, user_id, change, old_date, old_time, old_annual, old_timezone)
    VALUES (OLD.id, OLD.user_id, 'deleted', OLD.reminder_date, OLD.reminder_time, OLD.repeats_annually, v_tz);
    RETURN OLD;
  END IF;
  INSERT INTO greeting_calendar_schedule_changes
    (event_id, user_id, change, old_date, old_time, old_annual, old_timezone, new_date, new_time, new_annual, new_timezone)
  VALUES (NEW.id, NEW.user_id, 'edited', OLD.reminder_date, OLD.reminder_time, OLD.repeats_annually, v_tz,
          NEW.reminder_date, NEW.reminder_time, NEW.repeats_annually, v_tz);
  RETURN NEW;
END $$;
CREATE TRIGGER greeting_calendar_schedule_logged AFTER UPDATE OR DELETE ON public.greeting_calendar_events
  FOR EACH ROW EXECUTE FUNCTION public.greeting_calendar_schedule_logged();

-- A changed customer timezone moves every event that still has a reminder ahead.
CREATE FUNCTION public.greeting_calendar_timezone_logged() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO greeting_calendar_schedule_changes
    (event_id, user_id, change, old_date, old_time, old_annual, old_timezone, new_date, new_time, new_annual, new_timezone)
  SELECT e.id, e.user_id, 'timezone', e.reminder_date, e.reminder_time, e.repeats_annually, OLD.timezone,
         e.reminder_date, e.reminder_time, e.repeats_annually, NEW.timezone
    FROM greeting_calendar_events e
   WHERE e.user_id = NEW.user_id AND e.next_reminder_at IS NOT NULL;
  RETURN NULL;
END $$;
CREATE TRIGGER greeting_calendar_timezone_logged AFTER UPDATE OF timezone ON public.greeting_calendar_preferences
  FOR EACH ROW WHEN (OLD.timezone IS DISTINCT FROM NEW.timezone) EXECUTE FUNCTION public.greeting_calendar_timezone_logged();

-- ===== Retention: old, closed history in bounded batches =====
CREATE INDEX greeting_calendar_occurrences_closed_idx ON public.greeting_calendar_occurrences (closed_at) WHERE status <> 'active';

CREATE FUNCTION public.greeting_calendar_history_cleanup(_limit integer DEFAULT 200)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_months integer;
  v_last timestamptz;
  v_ids uuid[];
  v_removed integer := 0;
BEGIN
  SELECT history_retention_months INTO v_months FROM greeting_calendar_reminder_config WHERE id;
  IF v_months IS NULL THEN RETURN 0; END IF;
  SELECT last_cleanup_at INTO v_last FROM greeting_calendar_reminder_state WHERE id;
  IF v_last IS NOT NULL AND v_last > now() - interval '1 hour' THEN RETURN 0; END IF;
  -- Only finished days older than the period; never a running day, a day an event still points to,
  -- or a day with a reminder that is still waiting or being sent.
  SELECT array_agg(x.id) INTO v_ids FROM (
    SELECT o.id FROM greeting_calendar_occurrences o
     WHERE o.status <> 'active' AND o.closed_at IS NOT NULL
       AND o.closed_at < now() - make_interval(months => v_months)
       AND NOT EXISTS (SELECT 1 FROM greeting_calendar_events e WHERE e.current_occurrence_id = o.id)
       AND NOT EXISTS (SELECT 1 FROM greeting_calendar_notifications n
                        WHERE n.occurrence_id = o.id AND n.status IN ('queued','processing','retry'))
     ORDER BY o.closed_at
     LIMIT GREATEST(1, LEAST(COALESCE(_limit, 200), 1000))
     FOR UPDATE OF o SKIP LOCKED) x;
  IF v_ids IS NOT NULL THEN
    DELETE FROM greeting_calendar_notification_attempts
     WHERE notification_id IN (SELECT n.id FROM greeting_calendar_notifications n WHERE n.occurrence_id = ANY (v_ids));
    DELETE FROM greeting_calendar_notifications WHERE occurrence_id = ANY (v_ids);
    DELETE FROM greeting_calendar_occurrences WHERE id = ANY (v_ids);
    GET DIAGNOSTICS v_removed = ROW_COUNT;
  END IF;
  UPDATE greeting_calendar_reminder_state SET last_cleanup_at = now(), last_cleanup_removed = v_removed, updated_at = now() WHERE id;
  RETURN v_removed;
END $$;

-- ===== Saving the settings: Admin and Super Admin only, validated, audited =====
CREATE FUNCTION public.greeting_calendar_save_settings(_settings jsonb, _version integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  c greeting_calendar_reminder_config;
  n greeting_calendar_reminder_config;
  v_field text;
  v_conflict text;
  v_old jsonb;
  v_new jsonb;
  v_prev jsonb := '{}'::jsonb;
  v_next jsonb := '{}'::jsonb;
  k text;
BEGIN
  IF NOT public.is_full_admin(auth.uid()) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF _settings IS NULL OR jsonb_typeof(_settings) <> 'object' THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid'); END IF;
  SELECT * INTO c FROM greeting_calendar_reminder_config WHERE id FOR UPDATE;
  -- Somebody else saved in the meantime: the form must be reloaded first.
  IF _version IS DISTINCT FROM c.version THEN RETURN jsonb_build_object('ok', false, 'error', 'stale'); END IF;
  -- Only the editable settings are taken from the request; the provider, the site address and bookkeeping are not.
  n := jsonb_populate_record(c, _settings - ARRAY['id','email_provider','site_url','paid_access_required','scheduler_enabled_at','version','updated_at','updated_by']);

  v_field := CASE
    WHEN n.scheduler_enabled IS NULL THEN 'scheduler_enabled'
    WHEN n.delivery_enabled IS NULL THEN 'delivery_enabled'
    WHEN n.activations_enabled IS NULL THEN 'activations_enabled'
    WHEN n.max_events IS NULL OR n.max_events NOT BETWEEN 1 AND 5000 THEN 'max_events'
    WHEN n.message_max IS NULL OR n.message_max NOT BETWEEN 20 AND 500 THEN 'message_max'
    WHEN n.history_retention_months IS NOT NULL AND n.history_retention_months NOT BETWEEN 6 AND 240 THEN 'history_retention_months'
    WHEN n.schedule_batch IS NULL OR n.schedule_batch NOT BETWEEN 1 AND 5000 THEN 'schedule_batch'
    WHEN n.claim_batch IS NULL OR n.claim_batch NOT BETWEEN 1 AND 200 THEN 'claim_batch'
    WHEN n.send_concurrency IS NULL OR n.send_concurrency NOT BETWEEN 1 AND 50 THEN 'send_concurrency'
    -- The scheduler stops waiting for a run after five seconds.
    WHEN n.run_budget_ms IS NULL OR n.run_budget_ms NOT BETWEEN 500 AND 4500 THEN 'run_budget_ms'
    WHEN n.rate_per_minute IS NULL OR n.rate_per_minute NOT BETWEEN 1 AND 10000 THEN 'rate_per_minute'
    WHEN n.max_attempts IS NULL OR n.max_attempts NOT BETWEEN 1 AND 10 THEN 'max_attempts'
    WHEN n.retry_base_seconds IS NULL OR n.retry_base_seconds NOT BETWEEN 5 AND 3600 THEN 'retry_base_seconds'
    WHEN n.lease_seconds IS NULL OR n.lease_seconds NOT BETWEEN 30 AND 3600 THEN 'lease_seconds'
    WHEN n.critical_delay_minutes IS NULL OR n.critical_delay_minutes NOT BETWEEN 1 AND 1440 THEN 'critical_delay_minutes'
    WHEN n.alert_idle_minutes IS NULL OR n.alert_idle_minutes NOT BETWEEN 2 AND 1440 THEN 'alert_idle_minutes'
    WHEN n.alert_delay_minutes IS NULL OR n.alert_delay_minutes NOT BETWEEN 1 AND 1440 THEN 'alert_delay_minutes'
    WHEN n.alert_queue_size IS NULL OR n.alert_queue_size NOT BETWEEN 1 AND 1000000 THEN 'alert_queue_size'
    WHEN n.alert_failures IS NULL OR n.alert_failures NOT BETWEEN 1 AND 100000 THEN 'alert_failures'
  END;
  IF v_field IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid', 'field', v_field); END IF;

  v_conflict := CASE
    WHEN n.delivery_enabled AND c.email_provider = 'none' THEN 'provider_missing'
    WHEN n.delivery_enabled AND NOT n.scheduler_enabled THEN 'delivery_needs_scheduler'
    WHEN n.send_concurrency > n.claim_batch THEN 'concurrency_over_batch'
    -- A job must stay reserved for longer than one run can last, or it would be taken twice.
    WHEN n.lease_seconds * 1000 < n.run_budget_ms + 30000 THEN 'lease_too_short'
    WHEN n.alert_delay_minutes > n.critical_delay_minutes THEN 'delay_order'
  END;
  IF v_conflict IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', v_conflict); END IF;

  v_old := to_jsonb(c);
  v_new := to_jsonb(n);
  FOR k IN SELECT jsonb_object_keys(v_new) LOOP
    IF v_old -> k IS DISTINCT FROM v_new -> k THEN
      v_prev := v_prev || jsonb_build_object(k, v_old -> k);
      v_next := v_next || jsonb_build_object(k, v_new -> k);
    END IF;
  END LOOP;
  IF v_next = '{}'::jsonb THEN RETURN jsonb_build_object('ok', true, 'version', c.version, 'changed', 0); END IF;

  UPDATE greeting_calendar_reminder_config SET
    scheduler_enabled = n.scheduler_enabled, delivery_enabled = n.delivery_enabled, activations_enabled = n.activations_enabled,
    max_events = n.max_events, message_max = n.message_max, history_retention_months = n.history_retention_months,
    schedule_batch = n.schedule_batch, claim_batch = n.claim_batch, send_concurrency = n.send_concurrency,
    run_budget_ms = n.run_budget_ms, rate_per_minute = n.rate_per_minute, max_attempts = n.max_attempts,
    retry_base_seconds = n.retry_base_seconds, lease_seconds = n.lease_seconds, critical_delay_minutes = n.critical_delay_minutes,
    alert_idle_minutes = n.alert_idle_minutes, alert_delay_minutes = n.alert_delay_minutes,
    alert_queue_size = n.alert_queue_size, alert_failures = n.alert_failures,
    scheduler_enabled_at = CASE WHEN n.scheduler_enabled AND NOT c.scheduler_enabled THEN now() ELSE scheduler_enabled_at END,
    version = c.version + 1, updated_at = now(), updated_by = auth.uid()
  WHERE id;
  INSERT INTO admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (auth.uid(), 'greeting_calendar.settings_updated', 'greeting_calendar_reminder_config', 'global', v_prev, v_next);
  RETURN jsonb_build_object('ok', true, 'version', c.version + 1, 'changed', (SELECT count(*) FROM jsonb_object_keys(v_next)));
END $$;

-- ===== Existing functions, now reading the settings =====
CREATE OR REPLACE FUNCTION public.greeting_calendar_event_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_tz text;
  v_owned boolean;
  v_schedule boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF (SELECT count(*) FROM greeting_calendar_events WHERE user_id = NEW.user_id)
       >= COALESCE((SELECT max_events FROM greeting_calendar_reminder_config WHERE id), 500) THEN
      RAISE EXCEPTION 'calendar_event_limit';
    END IF;
  ELSIF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'calendar_owner_fixed';
  END IF;
  v_schedule := TG_OP = 'INSERT' OR NEW.reminder_date IS DISTINCT FROM OLD.reminder_date OR NEW.reminder_time IS DISTINCT FROM OLD.reminder_time
     OR NEW.repeats_annually IS DISTINCT FROM OLD.repeats_annually;

  NEW.message := NULLIF(btrim(COALESCE(NEW.message, '')), '');
  IF NEW.message IS NULL THEN
    IF NULLIF(btrim(COALESCE(NEW.occasion, '')), '') IS NULL THEN RAISE EXCEPTION 'calendar_message_required'; END IF;
    NEW.message := left(btrim(NEW.occasion) || COALESCE(' — ' || NULLIF(btrim(COALESCE(NEW.recipient_name, '')), ''), ''), 500);
  END IF;
  -- The length limit applies to new and changed texts only; longer texts saved earlier stay.
  IF (TG_OP = 'INSERT' OR NEW.message IS DISTINCT FROM OLD.message)
     AND char_length(NEW.message) > COALESCE((SELECT message_max FROM greeting_calendar_reminder_config WHERE id), 500) THEN
    RAISE EXCEPTION 'calendar_message_too_long';
  END IF;
  -- The customer's own changes need active calendar access; the scheduler's bookkeeping does not.
  IF (v_schedule OR TG_OP = 'INSERT' OR NEW.message IS DISTINCT FROM OLD.message) AND NOT greeting_calendar_reminders_allowed(NEW.user_id) THEN
    RAISE EXCEPTION 'calendar_access_required';
  END IF;
  -- The earlier fields stay filled for history and the admin lists.
  IF TG_OP = 'INSERT' THEN
    NEW.occasion := COALESCE(NULLIF(btrim(COALESCE(NEW.occasion, '')), ''), btrim(left(regexp_replace(NEW.message, '\s+', ' ', 'g'), 120)));
    NEW.recipient_name := COALESCE(NULLIF(btrim(COALESCE(NEW.recipient_name, '')), ''), '—');
  ELSIF NEW.message IS DISTINCT FROM OLD.message AND NEW.occasion IS NOT DISTINCT FROM OLD.occasion
        AND NEW.recipient_name IS NOT DISTINCT FROM OLD.recipient_name THEN
    NEW.occasion := btrim(left(regexp_replace(NEW.message, '\s+', ' ', 'g'), 120));
    NEW.recipient_name := '—';
  ELSE
    NEW.recipient_name := btrim(NEW.recipient_name);
    NEW.occasion := btrim(NEW.occasion);
  END IF;

  IF NEW.greeting_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.greeting_id IS DISTINCT FROM OLD.greeting_id OR NEW.greeting_kind IS DISTINCT FROM OLD.greeting_kind) THEN
    IF NEW.greeting_kind = 'card' THEN
      SELECT EXISTS (SELECT 1 FROM user_greeting_cards WHERE id = NEW.greeting_id AND user_id = NEW.user_id) INTO v_owned;
    ELSIF NEW.greeting_kind = 'live_card' THEN
      SELECT EXISTS (SELECT 1 FROM live_greeting_cards WHERE id = NEW.greeting_id AND user_id = NEW.user_id) INTO v_owned;
    ELSE
      SELECT EXISTS (SELECT 1 FROM pvg_projects WHERE id = NEW.greeting_id AND user_id = NEW.user_id) INTO v_owned;
    END IF;
    IF NOT v_owned THEN RAISE EXCEPTION 'calendar_greeting_not_owned'; END IF;
  END IF;
  SELECT timezone INTO v_tz FROM greeting_calendar_preferences WHERE user_id = NEW.user_id;
  IF v_tz IS NULL THEN RAISE EXCEPTION 'calendar_timezone_missing'; END IF;
  IF v_schedule THEN
    -- A changed schedule invalidates the day in progress and its unsent reminders; history stays.
    IF TG_OP = 'UPDATE' AND OLD.current_occurrence_id IS NOT NULL THEN
      PERFORM greeting_calendar_close_occurrence(OLD.current_occurrence_id, 'cancelled', 'event_edited');
    END IF;
    NEW.current_occurrence_id := NULL;
    NEW.handled_through := NULL;
    NEW.schedule_set_at := now();
    NEW.next_reminder_at := greeting_calendar_occurrence_after(NEW.reminder_date, NEW.reminder_time, NEW.repeats_annually, v_tz, NULL);
    NEW.acknowledged_at := NULL;
    NEW.reminder_count := 0;
    NEW.last_reminder_at := NULL;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.greeting_calendar_access_grant(_user uuid, _by text, _quoted_price integer, _quoted_months integer, _key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t greeting_calendar_access_terms;
  a greeting_calendar_access;
  p greeting_calendar_access_periods;
  w credit_wallets;
  v_id uuid := gen_random_uuid();
  v_kind text;
  v_start timestamptz;
  v_end timestamptz;
  v_total integer;
  v_pp integer := 0;
  v_pb integer := 0;
  v_meta jsonb;
BEGIN
  IF _user IS NULL OR _by IS NULL OR _by NOT IN ('customer','automatic') OR _key IS NULL OR char_length(_key) NOT BETWEEN 8 AND 100 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_request');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('gcal_access:' || _user::text, 0));
  SELECT * INTO p FROM greeting_calendar_access_periods WHERE user_id = _user AND request_key = _key AND status = 'completed';
  IF FOUND THEN
    RETURN jsonb_build_object('ok', true, 'reused', true, 'charged', 0, 'expires_at', p.ends_at);
  END IF;
  SELECT * INTO t FROM greeting_calendar_access_terms WHERE id;
  SELECT * INTO a FROM greeting_calendar_access WHERE user_id = _user FOR UPDATE;
  v_kind := CASE WHEN a.user_id IS NULL THEN 'activation' ELSE 'renewal' END;
  -- New activations can be closed in the calendar settings; renewals of existing access are not affected.
  IF v_kind = 'activation' AND NOT COALESCE((SELECT activations_enabled FROM greeting_calendar_reminder_config WHERE id), true) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'activations_closed');
  END IF;

  IF _by = 'customer' THEN
    IF _quoted_price IS DISTINCT FROM t.price_credits OR _quoted_months IS DISTINCT FROM t.duration_months THEN
      RETURN jsonb_build_object('ok', false, 'error', 'terms_changed');
    END IF;
    IF a.user_id IS NOT NULL AND a.expires_at > now() + interval '30 days' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'too_early');
    END IF;
  ELSE
    IF a.user_id IS NULL OR NOT a.auto_renew THEN
      RETURN jsonb_build_object('ok', false, 'error', 'no_consent');
    END IF;
    -- A paid automatic renewal needs consent for exactly the current price and duration.
    IF t.price_credits > 0 AND (a.consent_price IS DISTINCT FROM t.price_credits OR a.consent_months IS DISTINCT FROM t.duration_months) THEN
      PERFORM greeting_calendar_access_note_failure(_user, v_kind, _by, 'terms_changed', _key, t.price_credits, t.duration_months, t.version);
      RETURN jsonb_build_object('ok', false, 'error', 'terms_changed');
    END IF;
  END IF;

  IF t.price_credits > 0 THEN
    SELECT * INTO w FROM credit_wallets WHERE user_id = _user FOR UPDATE;
    v_total := COALESCE(w.balance, 0) + COALESCE(w.purchased_balance, 0);
    IF w.id IS NULL OR v_total < t.price_credits THEN
      PERFORM greeting_calendar_access_note_failure(_user, v_kind, _by, 'insufficient_credits', _key, t.price_credits, t.duration_months, t.version);
      RETURN jsonb_build_object('ok', false, 'error', 'insufficient_credits', 'balance', v_total);
    END IF;
    v_pp := LEAST(COALESCE(w.purchased_balance, 0), t.price_credits);
    v_pb := t.price_credits - v_pp;
    UPDATE credit_wallets
       SET purchased_balance = COALESCE(purchased_balance, 0) - v_pp, balance = balance - v_pb,
           lifetime_spent = lifetime_spent + t.price_credits
     WHERE id = w.id;
    v_meta := jsonb_build_object('kind', 'greeting_calendar_access', 'period_id', v_id, 'period_kind', v_kind,
                                 'initiated_by', _by, 'months', t.duration_months, 'price', t.price_credits);
    IF v_pp > 0 THEN
      INSERT INTO credit_transactions
        (wallet_id, user_id, txn_type, amount, balance_before, balance_after, description, metadata, bucket, source, reference_id)
      VALUES (w.id, _user, 'order_charge', -v_pp, COALESCE(w.purchased_balance, 0), COALESCE(w.purchased_balance, 0) - v_pp,
              'Greeting Calendar access', v_meta, 'purchased', 'greeting_calendar_access', v_id::text);
    END IF;
    IF v_pb > 0 THEN
      INSERT INTO credit_transactions
        (wallet_id, user_id, txn_type, amount, balance_before, balance_after, description, metadata, bucket, source, reference_id)
      VALUES (w.id, _user, 'order_charge', -v_pb, w.balance, w.balance - v_pb,
              'Greeting Calendar access', v_meta, 'bonus', 'greeting_calendar_access', v_id::text);
    END IF;
  END IF;

  -- An early renewal continues from the current end; an expired access starts now.
  v_start := CASE WHEN a.user_id IS NOT NULL AND a.expires_at > now() THEN a.expires_at ELSE now() END;
  v_end := v_start + make_interval(months => t.duration_months);
  INSERT INTO greeting_calendar_access_periods
    (id, user_id, kind, initiated_by, status, price_credits, duration_months, terms_version, starts_at, ends_at, request_key)
  VALUES (v_id, _user, v_kind, _by, 'completed', t.price_credits, t.duration_months, t.version, v_start, v_end, _key);
  IF a.user_id IS NULL THEN
    INSERT INTO greeting_calendar_access (user_id, activated_at, expires_at, price_credits, duration_months, terms_version)
    VALUES (_user, now(), v_end, t.price_credits, t.duration_months, t.version);
  ELSE
    UPDATE greeting_calendar_access
       SET expires_at = v_end, price_credits = t.price_credits, duration_months = t.duration_months, terms_version = t.version,
           renewed_at = now(), renewal_failures = 0, renewal_error = NULL,
           renewal_attempt_at = CASE WHEN _by = 'automatic' THEN now() ELSE renewal_attempt_at END, updated_at = now()
     WHERE user_id = _user;
  END IF;
  RETURN jsonb_build_object('ok', true, 'reused', false, 'charged', t.price_credits, 'expires_at', v_end);
END $$;

CREATE OR REPLACE FUNCTION public.greeting_calendar_access_state(_user uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'price', t.price_credits, 'months', t.duration_months,
    'activated_at', a.activated_at, 'expires_at', a.expires_at,
    'active', COALESCE(a.expires_at > now(), false),
    'can_renew', a.user_id IS NULL OR a.expires_at <= now() + interval '30 days',
    'auto_renew', COALESCE(a.auto_renew, false),
    'consent_valid', COALESCE(a.auto_renew AND (t.price_credits = 0 OR (a.consent_price = t.price_credits AND a.consent_months = t.duration_months)), false),
    'consent_price', a.consent_price, 'consent_months', a.consent_months,
    'renewal_error', a.renewal_error,
    'activations_enabled', COALESCE(c.activations_enabled, true),
    'message_max', COALESCE(c.message_max, 500),
    'max_events', COALESCE(c.max_events, 500))
  FROM greeting_calendar_access_terms t LEFT JOIN greeting_calendar_access a ON a.user_id = _user
  LEFT JOIN greeting_calendar_reminder_config c ON c.id
  WHERE t.id;
$$;

CREATE OR REPLACE FUNCTION public.greeting_calendar_admin_stats(_from timestamptz, _to timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'customers', (SELECT count(*) FROM greeting_calendar_preferences),
    'access_paid', (SELECT count(*) FROM greeting_calendar_access WHERE expires_at > now() AND price_credits > 0),
    'access_free', (SELECT count(*) FROM greeting_calendar_access WHERE expires_at > now() AND price_credits = 0),
    'access_expired', (SELECT count(*) FROM greeting_calendar_access WHERE expires_at <= now()),
    'opened_only', (SELECT count(*) FROM greeting_calendar_preferences p
                     WHERE NOT EXISTS (SELECT 1 FROM greeting_calendar_access a WHERE a.user_id = p.user_id)),
    'events_total', (SELECT count(*) FROM greeting_calendar_events),
    'events_new', (SELECT count(*) FROM greeting_calendar_events
                    WHERE (_from IS NULL OR created_at >= _from) AND (_to IS NULL OR created_at < _to)),
    'events_upcoming', (SELECT count(*) FROM greeting_calendar_events WHERE next_reminder_at > now() AND current_occurrence_id IS NULL),
    'occurrences_active', (SELECT count(*) FROM greeting_calendar_occurrences WHERE status = 'active'),
    'occurrences', (
      SELECT jsonb_build_object(
        'total', count(*),
        'acknowledged', count(*) FILTER (WHERE status = 'acknowledged'),
        'unacknowledged', count(*) FILTER (WHERE status = 'completed_unacknowledged' AND failed_count = 0 AND missed_count = 0),
        'unacknowledged_affected', count(*) FILTER (WHERE status = 'completed_unacknowledged' AND (failed_count > 0 OR missed_count > 0)),
        'affected', count(*) FILTER (WHERE failed_count > 0 OR missed_count > 0 OR status = 'missed'),
        'affected_customers', count(DISTINCT user_id) FILTER (WHERE failed_count > 0 OR missed_count > 0 OR status = 'missed'),
        'cancelled', count(*) FILTER (WHERE status = 'cancelled'),
        'not_eligible', count(*) FILTER (WHERE status = 'not_eligible'))
      FROM greeting_calendar_occurrences
      WHERE (_from IS NULL OR first_reminder_at >= _from) AND (_to IS NULL OR first_reminder_at < _to)),
    'notifications', (
      SELECT jsonb_build_object(
        'total', count(*),
        'submitted', count(*) FILTER (WHERE status IN ('submitted','delivered')),
        'delivered', count(*) FILTER (WHERE status = 'delivered'),
        'delivery_reported', count(*) FILTER (WHERE delivery_status IS NOT NULL),
        'failed', count(*) FILTER (WHERE status = 'failed'),
        'unknown', count(*) FILTER (WHERE status = 'unknown'),
        'missed', count(*) FILTER (WHERE status = 'missed'),
        'expired', count(*) FILTER (WHERE status = 'expired'),
        'cancelled', count(*) FILTER (WHERE status = 'cancelled'),
        'pending', count(*) FILTER (WHERE status IN ('queued','processing','retry')))
      FROM greeting_calendar_notifications
      WHERE (_from IS NULL OR scheduled_for >= _from) AND (_to IS NULL OR scheduled_for < _to)));
$$;

CREATE OR REPLACE FUNCTION public.greeting_calendar_tick(_worker text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  c greeting_calendar_reminder_config;
  e greeting_calendar_events;
  o greeting_calendar_occurrences;
  j record;
  v_cfg jsonb;
  v_tz text;
  v_date date;
  v_ends timestamptz;
  v_slot integer;
  v_first_valid integer;
  v_missed integer;
  v_expired integer;
  v_sched timestamptz;
  v_next timestamptz;
  v_status text;
  v_scheduled integer := 0;
  v_recovered integer := 0;
  v_oldest timestamptz;
  v_last timestamptz;
  v_n integer;
BEGIN
  SELECT * INTO c FROM greeting_calendar_reminder_config WHERE id;
  v_cfg := jsonb_build_object(
    'enabled', c.scheduler_enabled, 'delivery_enabled', c.delivery_enabled, 'provider', c.email_provider,
    'site_url', c.site_url, 'claim_batch', c.claim_batch, 'send_concurrency', c.send_concurrency, 'run_budget_ms', c.run_budget_ms);
  IF NOT c.scheduler_enabled THEN RETURN v_cfg; END IF;
  -- Only one scheduling pass at a time; a second caller may still deliver queued reminders.
  IF NOT pg_try_advisory_xact_lock(hashtext('greeting_calendar_tick')) THEN
    RETURN v_cfg || jsonb_build_object('skipped', true);
  END IF;

  -- A long pause since the previous run (or since the scheduler was switched on) is recorded once it runs again.
  SELECT GREATEST(s.last_run_at, c.scheduler_enabled_at) INTO v_last FROM greeting_calendar_reminder_state s WHERE s.id;
  IF v_last IS NOT NULL AND v_last < now() - make_interval(mins => c.alert_idle_minutes) THEN
    PERFORM greeting_calendar_note_incident('scheduler_inactive', 'critical',
      jsonb_build_object('previous_run_at', v_last, 'threshold_minutes', c.alert_idle_minutes));
  END IF;

  -- Recover reminders whose worker disappeared. One that may already have reached the
  -- provider is never sent again.
  FOR j IN
    SELECT n.id, n.attempts, n.submit_started_at, n.expires_at, n.occurrence_id
      FROM greeting_calendar_notifications n
     WHERE n.status = 'processing' AND n.lease_until < now()
     ORDER BY n.lease_until LIMIT 500 FOR UPDATE SKIP LOCKED
  LOOP
    v_status := CASE
      WHEN j.submit_started_at IS NOT NULL THEN 'unknown'
      WHEN now() >= j.expires_at THEN 'expired'
      WHEN j.attempts >= c.max_attempts THEN 'failed'
      ELSE 'retry' END;
    UPDATE greeting_calendar_notifications
       SET status = v_status, lease_token = NULL, lease_until = NULL, next_attempt_at = now(),
           last_error_kind = 'abandoned', last_error = 'worker stopped before reporting a result',
           stop_reason = CASE WHEN v_status = 'expired' THEN 'window_passed' ELSE stop_reason END, updated_at = now()
     WHERE id = j.id;
    UPDATE greeting_calendar_notification_attempts
       SET finished_at = now(), outcome = 'abandoned', error_kind = 'abandoned'
     WHERE notification_id = j.id AND finished_at IS NULL;
    IF v_status IN ('failed','unknown') THEN
      UPDATE greeting_calendar_occurrences SET failed_count = failed_count + 1, updated_at = now() WHERE id = j.occurrence_id;
    ELSIF v_status = 'expired' THEN
      UPDATE greeting_calendar_occurrences SET missed_count = missed_count + 1, updated_at = now() WHERE id = j.occurrence_id;
    END IF;
    v_recovered := v_recovered + 1;
  END LOOP;
  IF v_recovered > 0 THEN
    PERFORM greeting_calendar_note_incident('abandoned_jobs', 'warning', jsonb_build_object('recovered', v_recovered));
  END IF;

  -- Unsent reminders whose hour has passed are never sent late.
  WITH x AS (
    UPDATE greeting_calendar_notifications
       SET status = 'expired', stop_reason = 'window_passed', updated_at = now()
     WHERE status IN ('queued','retry') AND expires_at <= now()
    RETURNING occurrence_id
  ), g AS (SELECT occurrence_id, count(*)::integer AS n FROM x GROUP BY occurrence_id)
  UPDATE greeting_calendar_occurrences oc SET missed_count = oc.missed_count + g.n, updated_at = now()
    FROM g WHERE oc.id = g.occurrence_id;

  FOR e IN
    SELECT * FROM greeting_calendar_events
     WHERE next_reminder_at IS NOT NULL AND next_reminder_at <= now()
     ORDER BY next_reminder_at LIMIT c.schedule_batch FOR UPDATE SKIP LOCKED
  LOOP
    SELECT timezone INTO v_tz FROM greeting_calendar_preferences WHERE user_id = e.user_id;
    IF v_tz IS NULL THEN
      UPDATE greeting_calendar_events SET next_reminder_at = NULL WHERE id = e.id;
      CONTINUE;
    END IF;
    o := NULL;
    IF e.current_occurrence_id IS NOT NULL THEN
      SELECT * INTO o FROM greeting_calendar_occurrences WHERE id = e.current_occurrence_id AND status = 'active' FOR UPDATE;
    END IF;

    IF o.id IS NULL THEN
      v_date := (e.next_reminder_at AT TIME ZONE v_tz)::date;
      v_ends := (v_date + 1)::timestamp AT TIME ZONE v_tz;
      UPDATE greeting_calendar_occurrences SET status = 'cancelled', stop_reason = 'superseded', closed_at = now(), updated_at = now()
       WHERE event_id = e.id AND status = 'active';
      v_status := CASE
        WHEN NOT greeting_calendar_reminders_allowed(e.user_id) THEN 'not_eligible'
        WHEN now() >= v_ends THEN 'missed'
        ELSE 'active' END;
      INSERT INTO greeting_calendar_occurrences
        (event_id, user_id, occurrence_date, timezone, first_reminder_at, ends_at, recipient_name, occasion, status, stop_reason, closed_at, missed_count)
      VALUES
        (e.id, e.user_id, v_date, v_tz, e.next_reminder_at, v_ends, e.recipient_name, e.occasion, v_status,
         CASE v_status WHEN 'missed' THEN 'window_passed' WHEN 'not_eligible' THEN 'not_eligible' ELSE NULL END,
         CASE WHEN v_status = 'active' THEN NULL ELSE now() END,
         CASE WHEN v_status = 'missed' THEN 1 ELSE 0 END)
      RETURNING * INTO o;
      IF o.status <> 'active' THEN
        UPDATE greeting_calendar_events
           SET current_occurrence_id = NULL, handled_through = v_date,
               next_reminder_at = greeting_calendar_occurrence_after(reminder_date, reminder_time, repeats_annually, v_tz, v_date)
         WHERE id = e.id;
        CONTINUE;
      END IF;
    END IF;

    IF now() >= o.ends_at THEN
      -- The selected day is over: nothing more is sent; an annual event moves to next year.
      PERFORM greeting_calendar_close_occurrence(o.id, CASE WHEN o.submitted_count > 0 THEN 'completed_unacknowledged' ELSE 'missed' END, 'day_ended');
      UPDATE greeting_calendar_events
         SET current_occurrence_id = NULL, handled_through = o.occurrence_date,
             next_reminder_at = greeting_calendar_occurrence_after(reminder_date, reminder_time, repeats_annually, v_tz, o.occurrence_date)
       WHERE id = e.id;
      CONTINUE;
    END IF;

    -- Hourly slots counted from the first reminder. After a delay only the current slot is queued.
    v_slot := GREATEST(0, floor(extract(epoch FROM (now() - o.first_reminder_at)) / 3600)::integer);
    v_sched := o.first_reminder_at + make_interval(hours => v_slot);
    v_next := LEAST(v_sched + interval '1 hour', o.ends_at);
    IF v_slot > o.last_slot THEN
      UPDATE greeting_calendar_notifications
         SET status = 'expired', stop_reason = 'superseded', updated_at = now()
       WHERE occurrence_id = o.id AND status IN ('queued','retry');
      GET DIAGNOSTICS v_expired = ROW_COUNT;
      -- Slots that passed while the schedule already existed count as missed; earlier ones never existed.
      v_first_valid := GREATEST(0, ceil(extract(epoch FROM (e.schedule_set_at - o.first_reminder_at)) / 3600)::integer);
      v_missed := GREATEST(0, v_slot - GREATEST(o.last_slot + 1, v_first_valid));
      IF v_missed > 0 THEN
        INSERT INTO greeting_calendar_notifications
          (occurrence_id, event_id, user_id, slot, scheduled_for, expires_at, status, stop_reason, last_error_kind, last_error)
        VALUES
          (o.id, e.id, e.user_id, v_slot - 1, v_sched - interval '1 hour', v_sched, 'missed', 'scheduler_delay', 'missed',
           v_missed || ' hourly reminder(s) were not scheduled in time')
        ON CONFLICT (occurrence_id, slot) DO NOTHING;
      END IF;
      INSERT INTO greeting_calendar_notifications (occurrence_id, event_id, user_id, slot, scheduled_for, expires_at)
      VALUES (o.id, e.id, e.user_id, v_slot, v_sched, v_next)
      ON CONFLICT (occurrence_id, slot) DO NOTHING;
      UPDATE greeting_calendar_occurrences
         SET last_slot = v_slot, missed_count = missed_count + v_missed + v_expired, updated_at = now()
       WHERE id = o.id;
      v_scheduled := v_scheduled + 1;
    END IF;
    UPDATE greeting_calendar_events SET current_occurrence_id = o.id, next_reminder_at = v_next WHERE id = e.id;
  END LOOP;

  IF c.delivery_enabled THEN
    SELECT min(next_attempt_at), count(*)::integer INTO v_oldest, v_n FROM greeting_calendar_notifications
     WHERE status IN ('queued','retry') AND next_attempt_at <= now();
    IF v_oldest < now() - make_interval(mins => c.critical_delay_minutes) THEN
      PERFORM greeting_calendar_note_incident('queue_delay', 'critical',
        jsonb_build_object('oldest_ready_at', v_oldest, 'threshold_minutes', c.critical_delay_minutes));
    ELSIF v_oldest < now() - make_interval(mins => c.alert_delay_minutes) THEN
      PERFORM greeting_calendar_note_incident('queue_delay', 'warning',
        jsonb_build_object('oldest_ready_at', v_oldest, 'threshold_minutes', c.alert_delay_minutes));
    END IF;
    IF v_n >= c.alert_queue_size THEN
      PERFORM greeting_calendar_note_incident('queue_growing', 'warning', jsonb_build_object('waiting', v_n, 'threshold', c.alert_queue_size));
    END IF;
    SELECT count(*)::integer INTO v_n FROM greeting_calendar_notifications
     WHERE status IN ('failed','unknown') AND scheduled_for >= now() - interval '1 hour';
    IF v_n >= c.alert_failures THEN
      PERFORM greeting_calendar_note_incident('delivery_failures', 'critical', jsonb_build_object('failed_last_hour', v_n, 'threshold', c.alert_failures));
    END IF;
  END IF;

  -- Old history, when a retention period is set: one bounded batch, at most once an hour.
  PERFORM greeting_calendar_history_cleanup(200);

  UPDATE greeting_calendar_reminder_state
     SET last_run_at = now(), last_success_at = now(), consecutive_failures = 0,
         last_scheduled = v_scheduled, last_recovered = v_recovered, updated_at = now()
   WHERE id;
  UPDATE greeting_calendar_reminder_incidents SET status = 'resolved', resolved_at = now()
   WHERE kind = 'scheduler_failure' AND status = 'open';

  RETURN v_cfg || jsonb_build_object('scheduled', v_scheduled, 'recovered', v_recovered);
END $$;

-- ===== Who may call what =====
REVOKE ALL ON FUNCTION
  public.greeting_calendar_schedule_logged(),
  public.greeting_calendar_timezone_logged(),
  public.greeting_calendar_history_cleanup(integer)
FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.greeting_calendar_history_cleanup(integer) TO service_role;
REVOKE ALL ON FUNCTION public.greeting_calendar_save_settings(jsonb, integer) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.greeting_calendar_save_settings(jsonb, integer) TO authenticated, service_role;
