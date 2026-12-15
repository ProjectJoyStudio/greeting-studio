-- ===== Events: one free-text reminder message (legacy fields are kept) =====
ALTER TABLE public.greeting_calendar_events
  ADD COLUMN message text CHECK (message IS NULL OR char_length(btrim(message)) BETWEEN 1 AND 500);
UPDATE public.greeting_calendar_events SET message = left(occasion || ' — ' || recipient_name, 500) WHERE message IS NULL;
GRANT INSERT (message), UPDATE (message) ON public.greeting_calendar_events TO authenticated;
COMMENT ON COLUMN public.greeting_calendar_events.recipient_name IS 'DEPRECATED (order 18): replaced by message; kept filled for history and the admin lists';
COMMENT ON COLUMN public.greeting_calendar_events.occasion IS 'DEPRECATED (order 18): replaced by message; holds the first 120 characters of it';
COMMENT ON COLUMN public.greeting_calendar_events.greeting_kind IS 'DEPRECATED (order 18): greeting links are no longer offered to customers';
COMMENT ON COLUMN public.greeting_calendar_events.greeting_id IS 'DEPRECATED (order 18): greeting links are no longer offered to customers';

ALTER TABLE public.greeting_calendar_occurrences ADD COLUMN message text;
UPDATE public.greeting_calendar_occurrences SET message = left(occasion || ' — ' || recipient_name, 500) WHERE message IS NULL;

CREATE FUNCTION public.greeting_calendar_occurrence_message() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.message IS NULL THEN
    NEW.message := (SELECT e.message FROM greeting_calendar_events e WHERE e.id = NEW.event_id);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER greeting_calendar_occurrence_message BEFORE INSERT ON public.greeting_calendar_occurrences
  FOR EACH ROW EXECUTE FUNCTION public.greeting_calendar_occurrence_message();
REVOKE EXECUTE ON FUNCTION public.greeting_calendar_occurrence_message() FROM public, anon, authenticated;

-- ===== Access terms (one row), customer access and its periods =====
CREATE TABLE public.greeting_calendar_access_terms (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  price_credits integer NOT NULL DEFAULT 0 CHECK (price_credits BETWEEN 0 AND 100000),
  duration_months integer NOT NULL DEFAULT 24 CHECK (duration_months BETWEEN 1 AND 120),
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
INSERT INTO public.greeting_calendar_access_terms DEFAULT VALUES;
GRANT ALL ON public.greeting_calendar_access_terms TO service_role;
ALTER TABLE public.greeting_calendar_access_terms ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.greeting_calendar_access (
  user_id uuid PRIMARY KEY,
  activated_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  -- Terms of the current period, as they were when it was granted.
  price_credits integer NOT NULL,
  duration_months integer NOT NULL,
  terms_version integer NOT NULL,
  renewed_at timestamptz,
  -- Automatic renewal: the exact terms the customer agreed to.
  auto_renew boolean NOT NULL DEFAULT false,
  consent_price integer,
  consent_months integer,
  consent_at timestamptz,
  consent_withdrawn_at timestamptz,
  renewal_attempt_at timestamptz,
  renewal_failures integer NOT NULL DEFAULT 0,
  renewal_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX greeting_calendar_access_expires_idx ON public.greeting_calendar_access (expires_at);
CREATE INDEX greeting_calendar_access_renew_idx ON public.greeting_calendar_access (expires_at) WHERE auto_renew;
GRANT ALL ON public.greeting_calendar_access TO service_role;
ALTER TABLE public.greeting_calendar_access ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.greeting_calendar_access_periods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('activation','renewal')),
  initiated_by text NOT NULL CHECK (initiated_by IN ('customer','automatic')),
  status text NOT NULL CHECK (status IN ('completed','failed')),
  failure_reason text,
  attempts integer NOT NULL DEFAULT 1,
  price_credits integer NOT NULL,
  duration_months integer NOT NULL,
  terms_version integer NOT NULL,
  starts_at timestamptz,
  ends_at timestamptz,
  request_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, request_key)
);
CREATE INDEX greeting_calendar_access_periods_status_idx ON public.greeting_calendar_access_periods (status, updated_at DESC);
CREATE INDEX greeting_calendar_access_periods_user_idx ON public.greeting_calendar_access_periods (user_id, created_at DESC);
GRANT ALL ON public.greeting_calendar_access_periods TO service_role;
ALTER TABLE public.greeting_calendar_access_periods ENABLE ROW LEVEL SECURITY;

-- One deduction per access period and wallet part; the list of calendar transactions by time.
CREATE UNIQUE INDEX credit_transactions_gcal_access_once ON public.credit_transactions (reference_id, bucket) WHERE source = 'greeting_calendar_access';
CREATE INDEX credit_transactions_gcal_access_time_idx ON public.credit_transactions (created_at DESC) WHERE source = 'greeting_calendar_access';

-- ===== Eligibility: reminders run only while access is active =====
CREATE OR REPLACE FUNCTION public.greeting_calendar_reminders_allowed(_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM greeting_calendar_access a WHERE a.user_id = _user_id AND a.expires_at > now());
$$;

CREATE FUNCTION public.greeting_calendar_access_note_failure(
  _user uuid, _kind text, _by text, _reason text, _key text, _price integer, _months integer, _version integer
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO greeting_calendar_access_periods
    (user_id, kind, initiated_by, status, failure_reason, price_credits, duration_months, terms_version, request_key)
  VALUES (_user, _kind, _by, 'failed', _reason, _price, _months, _version, 'fail:' || _key)
  ON CONFLICT (user_id, request_key) DO UPDATE
    SET attempts = greeting_calendar_access_periods.attempts + 1, failure_reason = EXCLUDED.failure_reason, updated_at = now();
  IF _by = 'automatic' THEN
    UPDATE greeting_calendar_access
       SET renewal_attempt_at = now(), renewal_failures = renewal_failures + 1, renewal_error = _reason, updated_at = now()
     WHERE user_id = _user;
  END IF;
END $$;

-- Activation or renewal. Free terms never touch the wallet. A paid period is charged once:
-- the same request key returns the earlier result, and the terms the caller saw must be the current ones.
CREATE FUNCTION public.greeting_calendar_access_grant(_user uuid, _by text, _quoted_price integer, _quoted_months integer, _key text)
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

-- Automatic renewal on or off. Turning it on records consent for the terms the customer was shown.
CREATE FUNCTION public.greeting_calendar_access_set_auto_renew(_user uuid, _enabled boolean, _quoted_price integer, _quoted_months integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t greeting_calendar_access_terms;
  a greeting_calendar_access;
BEGIN
  IF _user IS NULL OR _enabled IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid_request'); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('gcal_access:' || _user::text, 0));
  SELECT * INTO a FROM greeting_calendar_access WHERE user_id = _user FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'no_access'); END IF;
  IF NOT _enabled THEN
    UPDATE greeting_calendar_access SET auto_renew = false, consent_withdrawn_at = now(), updated_at = now() WHERE user_id = _user;
    RETURN jsonb_build_object('ok', true);
  END IF;
  SELECT * INTO t FROM greeting_calendar_access_terms WHERE id;
  IF _quoted_price IS DISTINCT FROM t.price_credits OR _quoted_months IS DISTINCT FROM t.duration_months THEN
    RETURN jsonb_build_object('ok', false, 'error', 'terms_changed');
  END IF;
  UPDATE greeting_calendar_access
     SET auto_renew = true, consent_price = t.price_credits, consent_months = t.duration_months, consent_at = now(),
         consent_withdrawn_at = NULL, renewal_failures = 0, renewal_error = NULL, renewal_attempt_at = NULL, updated_at = now()
   WHERE user_id = _user;
  RETURN jsonb_build_object('ok', true);
END $$;

-- Automatic renewals that are due: from one day before the end, at most one attempt a day and five per period.
CREATE FUNCTION public.greeting_calendar_access_renew_due(_limit integer, _user uuid DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r record;
  v_done integer := 0;
  v_result jsonb;
BEGIN
  FOR r IN
    SELECT a.user_id, a.expires_at FROM greeting_calendar_access a
     WHERE a.auto_renew AND a.expires_at <= now() + interval '1 day' AND a.renewal_failures < 5
       AND (a.renewal_attempt_at IS NULL OR a.renewal_attempt_at < now() - interval '24 hours')
       AND (_user IS NULL OR a.user_id = _user)
     ORDER BY a.expires_at LIMIT GREATEST(1, LEAST(COALESCE(_limit, 50), 200))
  LOOP
    v_result := greeting_calendar_access_grant(r.user_id, 'automatic', NULL, NULL,
      'auto:' || to_char(r.expires_at AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISS'));
    IF (v_result->>'ok')::boolean THEN v_done := v_done + 1; END IF;
  END LOOP;
  RETURN v_done;
END $$;

CREATE FUNCTION public.greeting_calendar_access_state(_user uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'price', t.price_credits, 'months', t.duration_months,
    'activated_at', a.activated_at, 'expires_at', a.expires_at,
    'active', COALESCE(a.expires_at > now(), false),
    'can_renew', a.user_id IS NULL OR a.expires_at <= now() + interval '30 days',
    'auto_renew', COALESCE(a.auto_renew, false),
    'consent_valid', COALESCE(a.auto_renew AND (t.price_credits = 0 OR (a.consent_price = t.price_credits AND a.consent_months = t.duration_months)), false),
    'consent_price', a.consent_price, 'consent_months', a.consent_months,
    'renewal_error', a.renewal_error)
  FROM greeting_calendar_access_terms t LEFT JOIN greeting_calendar_access a ON a.user_id = _user
  WHERE t.id;
$$;

-- Price and duration for new activations and renewals. Existing periods and consents are not touched.
CREATE FUNCTION public.greeting_calendar_access_save_terms(_price integer, _months integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t greeting_calendar_access_terms;
BEGIN
  IF NOT public.is_full_admin(auth.uid()) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF _price IS NULL OR _months IS NULL OR _price < 0 OR _price > 100000 OR _months < 1 OR _months > 120 THEN
    RAISE EXCEPTION 'invalid';
  END IF;
  SELECT * INTO t FROM greeting_calendar_access_terms WHERE id FOR UPDATE;
  IF t.price_credits = _price AND t.duration_months = _months THEN
    RETURN jsonb_build_object('price', t.price_credits, 'months', t.duration_months, 'version', t.version);
  END IF;
  UPDATE greeting_calendar_access_terms
     SET price_credits = _price, duration_months = _months, version = version + 1, updated_at = now(), updated_by = auth.uid()
   WHERE id;
  INSERT INTO admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (auth.uid(), 'greeting_calendar.access_terms_updated', 'greeting_calendar_access_terms', 'global',
          jsonb_build_object('price_credits', t.price_credits, 'duration_months', t.duration_months, 'version', t.version),
          jsonb_build_object('price_credits', _price, 'duration_months', _months, 'version', t.version + 1));
  RETURN jsonb_build_object('price', _price, 'months', _months, 'version', t.version + 1);
END $$;

CREATE FUNCTION public.greeting_calendar_access_admin_stats()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'active', (SELECT count(*) FROM greeting_calendar_access WHERE expires_at > now()),
    'expired', (SELECT count(*) FROM greeting_calendar_access WHERE expires_at <= now()),
    'auto_renew', (SELECT count(*) FROM greeting_calendar_access WHERE auto_renew),
    'consent_outdated', (SELECT count(*) FROM greeting_calendar_access a
       WHERE a.auto_renew AND t.price_credits > 0 AND (a.consent_price IS DISTINCT FROM t.price_credits OR a.consent_months IS DISTINCT FROM t.duration_months)),
    'free_activations', (SELECT count(*) FROM greeting_calendar_access_periods WHERE status = 'completed' AND kind = 'activation' AND price_credits = 0),
    'paid_activations', (SELECT count(*) FROM greeting_calendar_access_periods WHERE status = 'completed' AND kind = 'activation' AND price_credits > 0),
    'free_renewals', (SELECT count(*) FROM greeting_calendar_access_periods WHERE status = 'completed' AND kind = 'renewal' AND price_credits = 0),
    'paid_renewals', (SELECT count(*) FROM greeting_calendar_access_periods WHERE status = 'completed' AND kind = 'renewal' AND price_credits > 0),
    'failed', (SELECT count(*) FROM greeting_calendar_access_periods WHERE status = 'failed'),
    'price', t.price_credits, 'months', t.duration_months, 'version', t.version, 'updated_at', t.updated_at)
  FROM greeting_calendar_access_terms t WHERE t.id;
$$;

REVOKE ALL ON FUNCTION
  public.greeting_calendar_access_note_failure(uuid, text, text, text, text, integer, integer, integer),
  public.greeting_calendar_access_grant(uuid, text, integer, integer, text),
  public.greeting_calendar_access_set_auto_renew(uuid, boolean, integer, integer),
  public.greeting_calendar_access_renew_due(integer, uuid),
  public.greeting_calendar_access_state(uuid),
  public.greeting_calendar_access_admin_stats()
FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.greeting_calendar_access_grant(uuid, text, integer, integer, text),
  public.greeting_calendar_access_set_auto_renew(uuid, boolean, integer, integer),
  public.greeting_calendar_access_renew_due(integer, uuid),
  public.greeting_calendar_access_state(uuid),
  public.greeting_calendar_access_admin_stats()
TO service_role;
REVOKE ALL ON FUNCTION public.greeting_calendar_access_save_terms(integer, integer) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.greeting_calendar_access_save_terms(integer, integer) TO authenticated, service_role;

-- ===== Event guard: message instead of recipient and occasion; changes need active access =====
CREATE OR REPLACE FUNCTION public.greeting_calendar_event_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_tz text;
  v_owned boolean;
  v_schedule boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF (SELECT count(*) FROM greeting_calendar_events WHERE user_id = NEW.user_id) >= 500 THEN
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