-- ===== Stage 2: columns on existing tables =====
ALTER TABLE public.greeting_calendar_preferences
  ADD COLUMN language text NOT NULL DEFAULT 'en' CHECK (language IN ('en','ru','uk','pl','de','fr'));
GRANT INSERT (language), UPDATE (language) ON public.greeting_calendar_preferences TO authenticated;

ALTER TABLE public.greeting_calendar_events
  ADD COLUMN current_occurrence_id uuid,
  ADD COLUMN handled_through date,
  ADD COLUMN schedule_set_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX greeting_calendar_events_schedule_idx ON public.greeting_calendar_events (next_reminder_at) WHERE next_reminder_at IS NOT NULL;

-- ===== Settings, state, incidents (server only) =====
CREATE TABLE public.greeting_calendar_reminder_config (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  scheduler_enabled boolean NOT NULL DEFAULT false,
  delivery_enabled boolean NOT NULL DEFAULT false,
  email_provider text NOT NULL DEFAULT 'none',
  site_url text NOT NULL DEFAULT 'https://joyfully-sent.lovable.app',
  schedule_batch integer NOT NULL DEFAULT 500 CHECK (schedule_batch BETWEEN 1 AND 5000),
  claim_batch integer NOT NULL DEFAULT 20 CHECK (claim_batch BETWEEN 1 AND 200),
  send_concurrency integer NOT NULL DEFAULT 5 CHECK (send_concurrency BETWEEN 1 AND 50),
  run_budget_ms integer NOT NULL DEFAULT 4000 CHECK (run_budget_ms BETWEEN 500 AND 25000),
  rate_per_minute integer NOT NULL DEFAULT 60 CHECK (rate_per_minute >= 1),
  max_attempts integer NOT NULL DEFAULT 4 CHECK (max_attempts BETWEEN 1 AND 10),
  retry_base_seconds integer NOT NULL DEFAULT 60 CHECK (retry_base_seconds BETWEEN 5 AND 3600),
  lease_seconds integer NOT NULL DEFAULT 120 CHECK (lease_seconds BETWEEN 30 AND 3600),
  paid_access_required boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.greeting_calendar_reminder_config DEFAULT VALUES;
GRANT ALL ON public.greeting_calendar_reminder_config TO service_role;
ALTER TABLE public.greeting_calendar_reminder_config ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.greeting_calendar_reminder_state (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  last_run_at timestamptz,
  last_success_at timestamptz,
  last_error text,
  last_error_at timestamptz,
  consecutive_failures integer NOT NULL DEFAULT 0,
  last_scheduled integer NOT NULL DEFAULT 0,
  last_recovered integer NOT NULL DEFAULT 0,
  last_delivery_stats jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_delivery_at timestamptz,
  rate_window_start timestamptz,
  rate_window_used integer NOT NULL DEFAULT 0,
  rate_blocked_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.greeting_calendar_reminder_state DEFAULT VALUES;
GRANT ALL ON public.greeting_calendar_reminder_state TO service_role;
ALTER TABLE public.greeting_calendar_reminder_state ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.greeting_calendar_reminder_incidents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL,
  severity text NOT NULL DEFAULT 'warning' CHECK (severity IN ('warning','critical')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  hits integer NOT NULL DEFAULT 1,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  alert_sent_at timestamptz,
  resolved_at timestamptz,
  resolved_by uuid
);
CREATE UNIQUE INDEX greeting_calendar_reminder_incidents_open_idx ON public.greeting_calendar_reminder_incidents (kind) WHERE status = 'open';
CREATE INDEX greeting_calendar_reminder_incidents_seen_idx ON public.greeting_calendar_reminder_incidents (last_seen_at DESC);
GRANT ALL ON public.greeting_calendar_reminder_incidents TO service_role;
ALTER TABLE public.greeting_calendar_reminder_incidents ENABLE ROW LEVEL SECURITY;

-- ===== One record per event per day (kept when the event is edited or deleted) =====
CREATE TABLE public.greeting_calendar_occurrences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL,
  user_id uuid NOT NULL,
  occurrence_date date NOT NULL,
  timezone text NOT NULL,
  first_reminder_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  recipient_name text NOT NULL,
  occasion text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','acknowledged','completed_unacknowledged','missed','cancelled','not_eligible')),
  stop_reason text,
  acknowledged_at timestamptz,
  acknowledged_via text CHECK (acknowledged_via IN ('email','calendar')),
  last_slot integer NOT NULL DEFAULT -1,
  submitted_count integer NOT NULL DEFAULT 0,
  failed_count integer NOT NULL DEFAULT 0,
  missed_count integer NOT NULL DEFAULT 0,
  last_submitted_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX greeting_calendar_occurrences_active_idx ON public.greeting_calendar_occurrences (event_id, occurrence_date) WHERE status = 'active';
CREATE INDEX greeting_calendar_occurrences_event_idx ON public.greeting_calendar_occurrences (event_id);
CREATE INDEX greeting_calendar_occurrences_user_idx ON public.greeting_calendar_occurrences (user_id, occurrence_date DESC);
GRANT ALL ON public.greeting_calendar_occurrences TO service_role;
ALTER TABLE public.greeting_calendar_occurrences ENABLE ROW LEVEL SECURITY;

-- ===== Queue and history of single reminders =====
CREATE TABLE public.greeting_calendar_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  occurrence_id uuid NOT NULL REFERENCES public.greeting_calendar_occurrences(id),
  event_id uuid NOT NULL,
  user_id uuid NOT NULL,
  slot integer NOT NULL,
  scheduled_for timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','processing','retry','submitted','delivered','failed','unknown','missed','expired','cancelled')),
  stop_reason text,
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_token uuid,
  lease_until timestamptz,
  worker text,
  processed_at timestamptz,
  submit_started_at timestamptz,
  submitted_at timestamptz,
  provider text,
  provider_message_id text,
  delivery_status text,
  delivery_updated_at timestamptz,
  last_error_kind text,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (occurrence_id, slot)
);
CREATE INDEX greeting_calendar_notifications_ready_idx ON public.greeting_calendar_notifications (next_attempt_at) WHERE status IN ('queued','retry');
CREATE INDEX greeting_calendar_notifications_lease_idx ON public.greeting_calendar_notifications (lease_until) WHERE status = 'processing';
CREATE INDEX greeting_calendar_notifications_user_idx ON public.greeting_calendar_notifications (user_id, created_at DESC);
CREATE INDEX greeting_calendar_notifications_event_idx ON public.greeting_calendar_notifications (event_id);
CREATE INDEX greeting_calendar_notifications_created_idx ON public.greeting_calendar_notifications (created_at);
CREATE INDEX greeting_calendar_notifications_message_idx ON public.greeting_calendar_notifications (provider_message_id) WHERE provider_message_id IS NOT NULL;
GRANT ALL ON public.greeting_calendar_notifications TO service_role;
ALTER TABLE public.greeting_calendar_notifications ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.greeting_calendar_notification_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  notification_id uuid NOT NULL REFERENCES public.greeting_calendar_notifications(id),
  attempt integer NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  outcome text,
  provider text,
  provider_message_id text,
  error_kind text,
  error text,
  UNIQUE (notification_id, attempt)
);
GRANT ALL ON public.greeting_calendar_notification_attempts TO service_role;
ALTER TABLE public.greeting_calendar_notification_attempts ENABLE ROW LEVEL SECURITY;

-- ===== Schedule arithmetic (the only place that turns local date and time into a moment) =====
-- First reminder moment of the first occurrence whose day has not ended yet in the
-- calendar timezone and that lies after _after; NULL when there is none.
CREATE FUNCTION public.greeting_calendar_occurrence_after(_date date, _time time, _annual boolean, _tz text, _after date)
RETURNS timestamptz LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  v_d date;
  v_n integer := 0;
BEGIN
  LOOP
    v_d := (_date + make_interval(years => v_n))::date;
    IF ((v_d + 1)::timestamp AT TIME ZONE _tz) > now() AND (_after IS NULL OR v_d > _after) THEN
      RETURN (v_d + _time) AT TIME ZONE _tz;
    END IF;
    EXIT WHEN NOT _annual OR v_n >= 200;
    v_n := v_n + 1;
  END LOOP;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.greeting_calendar_next_reminder(_date date, _time time, _annual boolean, _tz text)
RETURNS timestamptz LANGUAGE plpgsql STABLE SET search_path = public AS $$
BEGIN
  RETURN greeting_calendar_occurrence_after(_date, _time, _annual, _tz, NULL);
END $$;

-- Future paid calendar access: no payments exist yet, so everyone is eligible until the switch is turned on.
CREATE FUNCTION public.greeting_calendar_reminders_allowed(_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT NOT COALESCE((SELECT paid_access_required FROM greeting_calendar_reminder_config WHERE id), false);
$$;

CREATE FUNCTION public.greeting_calendar_note_incident(_kind text, _severity text, _detail jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO greeting_calendar_reminder_incidents (kind, severity, detail)
  VALUES (_kind, _severity, COALESCE(_detail, '{}'::jsonb))
  ON CONFLICT (kind) WHERE status = 'open' DO UPDATE
    SET last_seen_at = now(),
        hits = greeting_calendar_reminder_incidents.hits + 1,
        detail = EXCLUDED.detail,
        severity = CASE WHEN EXCLUDED.severity = 'critical' THEN 'critical' ELSE greeting_calendar_reminder_incidents.severity END;
END $$;

-- Ends one running day and invalidates its unsent reminders.
CREATE FUNCTION public.greeting_calendar_close_occurrence(_occ uuid, _status text, _reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_n integer;
BEGIN
  UPDATE greeting_calendar_occurrences
     SET status = _status, stop_reason = _reason, closed_at = now(), updated_at = now()
   WHERE id = _occ AND status = 'active';
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE greeting_calendar_notifications
     SET status = CASE WHEN _reason = 'day_ended' THEN 'expired' ELSE 'cancelled' END,
         stop_reason = _reason, updated_at = now()
   WHERE occurrence_id = _occ AND status IN ('queued','retry');
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF _reason = 'day_ended' AND v_n > 0 THEN
    UPDATE greeting_calendar_occurrences SET missed_count = missed_count + v_n WHERE id = _occ;
  END IF;
END $$;

-- ===== Event and timezone triggers (replace stage 1 versions) =====
CREATE OR REPLACE FUNCTION public.greeting_calendar_event_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_tz text;
  v_owned boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF (SELECT count(*) FROM greeting_calendar_events WHERE user_id = NEW.user_id) >= 500 THEN
      RAISE EXCEPTION 'calendar_event_limit';
    END IF;
  ELSIF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'calendar_owner_fixed';
  END IF;
  NEW.recipient_name := btrim(NEW.recipient_name);
  NEW.occasion := btrim(NEW.occasion);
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
  IF TG_OP = 'INSERT' OR NEW.reminder_date IS DISTINCT FROM OLD.reminder_date OR NEW.reminder_time IS DISTINCT FROM OLD.reminder_time
     OR NEW.repeats_annually IS DISTINCT FROM OLD.repeats_annually THEN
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

CREATE FUNCTION public.greeting_calendar_event_deleted() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF OLD.current_occurrence_id IS NOT NULL THEN
    PERFORM greeting_calendar_close_occurrence(OLD.current_occurrence_id, 'cancelled', 'event_deleted');
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER greeting_calendar_event_deleted BEFORE DELETE ON public.greeting_calendar_events
  FOR EACH ROW EXECUTE FUNCTION public.greeting_calendar_event_deleted();

CREATE OR REPLACE FUNCTION public.greeting_calendar_timezone_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM greeting_calendar_close_occurrence(e.current_occurrence_id, 'cancelled', 'timezone_changed')
     FROM greeting_calendar_events e
    WHERE e.user_id = NEW.user_id AND e.current_occurrence_id IS NOT NULL;
  UPDATE greeting_calendar_events e
     SET next_reminder_at = greeting_calendar_occurrence_after(e.reminder_date, e.reminder_time, e.repeats_annually, NEW.timezone, e.handled_through),
         current_occurrence_id = NULL,
         schedule_set_at = now()
   WHERE e.user_id = NEW.user_id;
  RETURN NULL;
END $$;

-- ===== Scheduler: one bounded pass over due events =====
CREATE FUNCTION public.greeting_calendar_tick(_worker text DEFAULT NULL)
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
    SELECT min(next_attempt_at) INTO v_oldest FROM greeting_calendar_notifications WHERE status IN ('queued','retry');
    IF v_oldest < now() - interval '10 minutes' THEN
      PERFORM greeting_calendar_note_incident('queue_delay', 'critical', jsonb_build_object('oldest_ready_at', v_oldest));
    END IF;
  END IF;

  UPDATE greeting_calendar_reminder_state
     SET last_run_at = now(), last_success_at = now(), consecutive_failures = 0,
         last_scheduled = v_scheduled, last_recovered = v_recovered, updated_at = now()
   WHERE id;
  UPDATE greeting_calendar_reminder_incidents SET status = 'resolved', resolved_at = now()
   WHERE kind = 'scheduler_failure' AND status = 'open';

  RETURN v_cfg || jsonb_build_object('scheduled', v_scheduled, 'recovered', v_recovered);
END $$;

-- ===== Workers: atomic claim under the provider's rate limit =====
CREATE FUNCTION public.greeting_calendar_claim(_limit integer, _worker text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  c greeting_calendar_reminder_config;
  s greeting_calendar_reminder_state;
  n greeting_calendar_notifications;
  o greeting_calendar_occurrences;
  ev greeting_calendar_events;
  v_used integer;
  v_allowed integer;
  v_taken integer := 0;
  v_lease uuid;
  v_email text;
  v_lang text;
  v_out jsonb := '[]'::jsonb;
BEGIN
  SELECT * INTO c FROM greeting_calendar_reminder_config WHERE id;
  IF NOT (c.scheduler_enabled AND c.delivery_enabled) THEN RETURN v_out; END IF;
  SELECT * INTO s FROM greeting_calendar_reminder_state WHERE id FOR UPDATE;
  IF s.rate_blocked_until IS NOT NULL AND s.rate_blocked_until > now() THEN RETURN v_out; END IF;
  v_used := CASE WHEN s.rate_window_start = date_trunc('minute', now()) THEN s.rate_window_used ELSE 0 END;
  v_allowed := LEAST(GREATEST(COALESCE(_limit, 0), 0), c.claim_batch, c.rate_per_minute - v_used);
  IF v_allowed <= 0 THEN RETURN v_out; END IF;

  FOR n IN
    SELECT * FROM greeting_calendar_notifications q
     WHERE q.status IN ('queued','retry') AND q.next_attempt_at <= now()
     ORDER BY q.next_attempt_at LIMIT v_allowed FOR UPDATE SKIP LOCKED
  LOOP
    SELECT * INTO o FROM greeting_calendar_occurrences WHERE id = n.occurrence_id;
    SELECT * INTO ev FROM greeting_calendar_events WHERE id = n.event_id AND current_occurrence_id = n.occurrence_id;
    IF o.status <> 'active' OR ev.id IS NULL THEN
      UPDATE greeting_calendar_notifications SET status = 'cancelled', stop_reason = COALESCE(o.stop_reason, 'event_removed'), updated_at = now() WHERE id = n.id;
      CONTINUE;
    END IF;
    IF now() >= LEAST(n.expires_at, o.ends_at) THEN
      UPDATE greeting_calendar_notifications SET status = 'expired', stop_reason = 'window_passed', updated_at = now() WHERE id = n.id;
      UPDATE greeting_calendar_occurrences SET missed_count = missed_count + 1, updated_at = now() WHERE id = o.id;
      CONTINUE;
    END IF;
    SELECT u.email INTO v_email FROM auth.users u WHERE u.id = n.user_id;
    IF v_email IS NULL OR v_email = '' THEN
      UPDATE greeting_calendar_notifications
         SET status = 'failed', last_error_kind = 'no_address', last_error = 'the customer account has no email address', updated_at = now()
       WHERE id = n.id;
      UPDATE greeting_calendar_occurrences SET failed_count = failed_count + 1, updated_at = now() WHERE id = o.id;
      CONTINUE;
    END IF;
    SELECT language INTO v_lang FROM greeting_calendar_preferences WHERE user_id = n.user_id;
    v_lease := gen_random_uuid();
    UPDATE greeting_calendar_notifications
       SET status = 'processing', attempts = attempts + 1, lease_token = v_lease,
           lease_until = now() + make_interval(secs => c.lease_seconds), worker = _worker,
           processed_at = now(), submit_started_at = NULL, updated_at = now()
     WHERE id = n.id;
    v_taken := v_taken + 1;
    v_out := v_out || jsonb_build_object(
      'id', n.id, 'lease', v_lease, 'occurrence_id', o.id, 'email', v_email, 'language', COALESCE(v_lang, 'en'),
      'recipient_name', ev.recipient_name, 'occasion', ev.occasion, 'occurrence_date', o.occurrence_date,
      'timezone', o.timezone, 'first_reminder_at', o.first_reminder_at, 'scheduled_for', n.scheduled_for,
      'slot', n.slot, 'attempt', n.attempts + 1);
  END LOOP;

  UPDATE greeting_calendar_reminder_state
     SET rate_window_start = date_trunc('minute', now()), rate_window_used = v_used + v_taken, updated_at = now()
   WHERE id;
  RETURN v_out;
END $$;

-- Last check immediately before the email is handed to the provider.
CREATE FUNCTION public.greeting_calendar_confirm_send(_id uuid, _lease uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  n greeting_calendar_notifications;
  o greeting_calendar_occurrences;
BEGIN
  SELECT * INTO n FROM greeting_calendar_notifications
   WHERE id = _id AND lease_token = _lease AND status = 'processing' FOR UPDATE;
  IF n.id IS NULL OR n.lease_until <= now() THEN RETURN false; END IF;
  SELECT * INTO o FROM greeting_calendar_occurrences WHERE id = n.occurrence_id FOR SHARE;
  IF o.status <> 'active'
     OR NOT EXISTS (SELECT 1 FROM greeting_calendar_events WHERE id = n.event_id AND current_occurrence_id = n.occurrence_id) THEN
    UPDATE greeting_calendar_notifications
       SET status = 'cancelled', stop_reason = COALESCE(o.stop_reason, 'event_removed'), lease_token = NULL, lease_until = NULL, updated_at = now()
     WHERE id = n.id;
    RETURN false;
  END IF;
  IF now() >= LEAST(n.expires_at, o.ends_at) THEN
    UPDATE greeting_calendar_notifications
       SET status = 'expired', stop_reason = 'window_passed', lease_token = NULL, lease_until = NULL, updated_at = now()
     WHERE id = n.id;
    UPDATE greeting_calendar_occurrences SET missed_count = missed_count + 1, updated_at = now() WHERE id = o.id;
    RETURN false;
  END IF;
  UPDATE greeting_calendar_notifications SET submit_started_at = now(), updated_at = now() WHERE id = n.id;
  INSERT INTO greeting_calendar_notification_attempts (notification_id, attempt) VALUES (n.id, n.attempts)
  ON CONFLICT (notification_id, attempt) DO NOTHING;
  RETURN true;
END $$;

-- Records the provider's answer. Fenced by the lease, so a late worker cannot overwrite a newer result.
CREATE FUNCTION public.greeting_calendar_complete(_id uuid, _lease uuid, _outcome text, _provider text, _message_id text, _error_kind text, _error text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  c greeting_calendar_reminder_config;
  n greeting_calendar_notifications;
  v_wait interval;
  v_status text;
BEGIN
  IF _outcome NOT IN ('submitted','temporary','rate_limited','permanent','unknown') THEN RAISE EXCEPTION 'calendar_outcome_invalid'; END IF;
  SELECT * INTO c FROM greeting_calendar_reminder_config WHERE id;
  SELECT * INTO n FROM greeting_calendar_notifications
   WHERE id = _id AND lease_token = _lease AND status = 'processing' FOR UPDATE;
  IF n.id IS NULL THEN RETURN 'stale'; END IF;

  UPDATE greeting_calendar_notification_attempts
     SET finished_at = now(), outcome = _outcome, provider = _provider, provider_message_id = _message_id,
         error_kind = _error_kind, error = left(_error, 500)
   WHERE notification_id = n.id AND attempt = n.attempts;

  IF _outcome = 'submitted' THEN
    v_status := 'submitted';
    UPDATE greeting_calendar_notifications
       SET status = 'submitted', submitted_at = now(), provider = _provider, provider_message_id = _message_id,
           lease_token = NULL, lease_until = NULL, last_error_kind = NULL, last_error = NULL, updated_at = now()
     WHERE id = n.id;
    UPDATE greeting_calendar_events SET last_reminder_at = now(), reminder_count = reminder_count + 1
     WHERE id = n.event_id AND current_occurrence_id = n.occurrence_id;
    UPDATE greeting_calendar_occurrences SET submitted_count = submitted_count + 1, last_submitted_at = now(), updated_at = now()
     WHERE id = n.occurrence_id;
    RETURN v_status;
  END IF;

  v_wait := make_interval(secs => c.retry_base_seconds * power(2, GREATEST(n.attempts - 1, 0))::integer);
  v_status := CASE
    WHEN _outcome = 'unknown' THEN 'unknown'
    WHEN _outcome = 'permanent' THEN 'failed'
    WHEN n.attempts >= c.max_attempts OR now() + v_wait >= n.expires_at THEN 'failed'
    ELSE 'retry' END;
  UPDATE greeting_calendar_notifications
     SET status = v_status, provider = _provider, next_attempt_at = now() + v_wait,
         lease_token = NULL, lease_until = NULL, last_error_kind = COALESCE(_error_kind, _outcome), last_error = left(_error, 500), updated_at = now()
   WHERE id = n.id;
  IF v_status <> 'retry' THEN
    UPDATE greeting_calendar_occurrences SET failed_count = failed_count + 1, updated_at = now() WHERE id = n.occurrence_id;
  END IF;
  IF _outcome = 'rate_limited' THEN
    UPDATE greeting_calendar_reminder_state SET rate_blocked_until = now() + interval '60 seconds', updated_at = now() WHERE id;
    PERFORM greeting_calendar_note_incident('provider_rate_limit', 'warning', jsonb_build_object('provider', _provider, 'error', left(_error, 300)));
  ELSIF v_status IN ('failed','unknown') THEN
    PERFORM greeting_calendar_note_incident('delivery_failure', 'warning', jsonb_build_object('provider', _provider, 'kind', COALESCE(_error_kind, _outcome), 'error', left(_error, 300)));
  END IF;
  RETURN v_status;
END $$;

-- Result of one worker run (called only when something was delivered or the run failed).
CREATE FUNCTION public.greeting_calendar_run_result(_ok boolean, _error text, _stats jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF _ok THEN
    UPDATE greeting_calendar_reminder_state
       SET last_delivery_stats = COALESCE(_stats, '{}'::jsonb), last_delivery_at = now(), updated_at = now() WHERE id;
  ELSE
    UPDATE greeting_calendar_reminder_state
       SET last_run_at = now(), last_error = left(_error, 500), last_error_at = now(),
           consecutive_failures = consecutive_failures + 1, updated_at = now() WHERE id;
    PERFORM greeting_calendar_note_incident('scheduler_failure', 'critical', jsonb_build_object('error', left(_error, 300)));
  END IF;
END $$;

-- Delivery confirmation from a provider, when it reports one.
CREATE FUNCTION public.greeting_calendar_record_delivery(_provider text, _message_id text, _status text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE greeting_calendar_notifications
     SET delivery_status = _status, delivery_updated_at = now(),
         status = CASE WHEN _status = 'delivered' AND status = 'submitted' THEN 'delivered' ELSE status END, updated_at = now()
   WHERE provider = _provider AND provider_message_id = _message_id;
  RETURN FOUND;
END $$;

-- ===== Acknowledgement =====
CREATE FUNCTION public.greeting_calendar_ack_occurrence(_occ uuid, _via text, _user uuid DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  o greeting_calendar_occurrences;
  v_event uuid;
  v_owner uuid;
  v_tz text;
BEGIN
  SELECT event_id, user_id INTO v_event, v_owner FROM greeting_calendar_occurrences WHERE id = _occ;
  IF v_event IS NULL OR (_user IS NOT NULL AND v_owner <> _user) THEN RETURN 'not_found'; END IF;
  PERFORM 1 FROM greeting_calendar_events WHERE id = v_event FOR UPDATE;
  SELECT * INTO o FROM greeting_calendar_occurrences WHERE id = _occ FOR UPDATE;
  IF o.status = 'acknowledged' THEN RETURN 'already'; END IF;
  IF o.status <> 'active' THEN RETURN 'closed'; END IF;
  UPDATE greeting_calendar_occurrences
     SET status = 'acknowledged', stop_reason = 'acknowledged', acknowledged_at = now(), acknowledged_via = _via,
         closed_at = now(), updated_at = now()
   WHERE id = _occ;
  UPDATE greeting_calendar_notifications
     SET status = 'cancelled', stop_reason = 'acknowledged', updated_at = now()
   WHERE occurrence_id = _occ AND status IN ('queued','retry');
  SELECT timezone INTO v_tz FROM greeting_calendar_preferences WHERE user_id = o.user_id;
  UPDATE greeting_calendar_events e
     SET acknowledged_at = now(), current_occurrence_id = NULL, handled_through = o.occurrence_date,
         next_reminder_at = greeting_calendar_occurrence_after(e.reminder_date, e.reminder_time, e.repeats_annually, COALESCE(v_tz, o.timezone), o.occurrence_date)
   WHERE e.id = o.event_id AND e.current_occurrence_id = _occ;
  RETURN 'acknowledged';
END $$;

-- The signed-in customer stops today's reminders of their own event.
CREATE FUNCTION public.greeting_calendar_acknowledge_event(_event_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_occ uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'calendar_sign_in_required'; END IF;
  SELECT current_occurrence_id INTO v_occ FROM greeting_calendar_events WHERE id = _event_id AND user_id = v_uid;
  IF v_occ IS NULL THEN RETURN 'none'; END IF;
  RETURN greeting_calendar_ack_occurrence(v_occ, 'calendar', v_uid);
END $$;

-- ===== Monitoring data for the future administration page =====
CREATE FUNCTION public.greeting_calendar_reminder_monitor()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'config', (SELECT to_jsonb(c) FROM greeting_calendar_reminder_config c WHERE c.id),
    'state', (SELECT to_jsonb(s) FROM greeting_calendar_reminder_state s WHERE s.id),
    'pending', (SELECT count(*) FROM greeting_calendar_notifications WHERE status IN ('queued','retry')),
    'oldest_ready_at', (SELECT min(next_attempt_at) FROM greeting_calendar_notifications WHERE status IN ('queued','retry')),
    'processing', (SELECT count(*) FROM greeting_calendar_notifications WHERE status = 'processing'),
    'last_24h', (
      SELECT jsonb_build_object(
        'submitted', count(*) FILTER (WHERE status IN ('submitted','delivered')),
        'delivered', count(*) FILTER (WHERE status = 'delivered'),
        'failed', count(*) FILTER (WHERE status = 'failed'),
        'unknown', count(*) FILTER (WHERE status = 'unknown'),
        'missed_or_expired', count(*) FILTER (WHERE status IN ('missed','expired')),
        'cancelled', count(*) FILTER (WHERE status = 'cancelled'),
        'retries', COALESCE(sum(GREATEST(attempts - 1, 0)), 0),
        'rate_limit_errors', count(*) FILTER (WHERE last_error_kind = 'rate_limited'))
      FROM greeting_calendar_notifications WHERE created_at >= now() - interval '24 hours'),
    'open_incidents', (
      SELECT COALESCE(jsonb_agg(to_jsonb(i) ORDER BY i.last_seen_at DESC), '[]'::jsonb)
      FROM greeting_calendar_reminder_incidents i WHERE i.status = 'open'));
$$;

REVOKE EXECUTE ON FUNCTION
  public.greeting_calendar_occurrence_after(date, time, boolean, text, date),
  public.greeting_calendar_reminders_allowed(uuid),
  public.greeting_calendar_note_incident(text, text, jsonb),
  public.greeting_calendar_close_occurrence(uuid, text, text),
  public.greeting_calendar_event_deleted(),
  public.greeting_calendar_tick(text),
  public.greeting_calendar_claim(integer, text),
  public.greeting_calendar_confirm_send(uuid, uuid),
  public.greeting_calendar_complete(uuid, uuid, text, text, text, text, text),
  public.greeting_calendar_run_result(boolean, text, jsonb),
  public.greeting_calendar_record_delivery(text, text, text),
  public.greeting_calendar_ack_occurrence(uuid, text, uuid),
  public.greeting_calendar_acknowledge_event(uuid),
  public.greeting_calendar_reminder_monitor()
FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.greeting_calendar_reminders_allowed(uuid),
  public.greeting_calendar_note_incident(text, text, jsonb),
  public.greeting_calendar_tick(text),
  public.greeting_calendar_claim(integer, text),
  public.greeting_calendar_confirm_send(uuid, uuid),
  public.greeting_calendar_complete(uuid, uuid, text, text, text, text, text),
  public.greeting_calendar_run_result(boolean, text, jsonb),
  public.greeting_calendar_record_delivery(text, text, text),
  public.greeting_calendar_ack_occurrence(uuid, text, uuid),
  public.greeting_calendar_reminder_monitor()
TO service_role;
GRANT EXECUTE ON FUNCTION public.greeting_calendar_acknowledge_event(uuid) TO authenticated;