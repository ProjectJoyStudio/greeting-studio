-- Project Joy Accounting, stage 2 (Order 35.1): Income. Period totals kept up to date record by record,
-- manual income and its corrections, and the connections to the site's own payment records. Nothing is
-- imported or recorded by this migration; automatic capture and the historical import stay locked off.

-- ===== Record kinds and permissions =====
-- A payment processing fee is money that really left (recorded once, read later by Expenses). A payout
-- by a payment processor only moves money already recorded as income, so it is never income itself.
CREATE OR REPLACE FUNCTION public.accounting_nature_class(p_nature text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE p_nature
    WHEN 'monetary_income' THEN 'money_in'
    WHEN 'monetary_payment' THEN 'money_out'
    WHEN 'customer_refund' THEN 'money_out'
    WHEN 'provider_topup' THEN 'money_out'
    WHEN 'charity_bank_transfer' THEN 'money_out'
    WHEN 'payment_fee' THEN 'money_out'
    WHEN 'provider_reported_expense' THEN 'cost'
    WHEN 'document_confirmed_expense' THEN 'cost'
    WHEN 'estimated_cost' THEN 'cost'
    WHEN 'internal_credits' THEN 'internal'
    WHEN 'charity_credit_equivalent' THEN 'internal'
    WHEN 'payment_settlement' THEN 'internal'
  END
$$;

CREATE OR REPLACE FUNCTION public.accounting_perms() RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT ARRAY['view_overview','view_income','view_income_details','view_expenses','edit_records','correct_records',
    'confirm_reconciliations','view_charity','view_documents','upload_documents','export_reports','use_ai_assistant','manage_settings']
$$;

-- ===== Records: what Income needs =====
ALTER TABLE public.accounting_records
  ADD COLUMN tax_amount numeric CHECK (tax_amount IS NULL OR tax_amount >= 0),
  ADD COLUMN is_void boolean NOT NULL DEFAULT false,
  ADD COLUMN reason text CHECK (reason IS NULL OR length(reason) BETWEEN 1 AND 500),
  ADD COLUMN relates_to uuid REFERENCES public.accounting_records(id),
  ADD COLUMN customer_id uuid,
  ADD CONSTRAINT accounting_records_amount_sign CHECK (amount IS NULL OR amount >= 0),
  ADD CONSTRAINT accounting_records_correction_reason CHECK (corrects_id IS NULL OR reason IS NOT NULL),
  ADD CONSTRAINT accounting_records_void_is_correction CHECK (NOT is_void OR corrects_id IS NOT NULL);
COMMENT ON COLUMN public.accounting_records.tax_amount IS 'Tax inside the amount, only when the authoritative source recorded it; NULL = not recorded, never 0.';
COMMENT ON COLUMN public.accounting_records.is_void IS 'A correction that cancels the record it corrects; a cancelled record counts in no total.';
COMMENT ON COLUMN public.accounting_records.reason IS 'Why a correction was made.';
COMMENT ON COLUMN public.accounting_records.relates_to IS 'The payment a refund or a fee belongs to. The payment record itself is never changed.';
COMMENT ON COLUMN public.accounting_records.customer_id IS 'The customer account of an automatically recorded payment, as a reference only.';
-- One correction per record: the next correction corrects the correction.
CREATE UNIQUE INDEX accounting_records_one_correction ON public.accounting_records (corrects_id) WHERE corrects_id IS NOT NULL;
CREATE INDEX accounting_records_relates ON public.accounting_records (relates_to) WHERE relates_to IS NOT NULL;
CREATE INDEX accounting_records_source_ref ON public.accounting_records (source_ref) WHERE source_ref IS NOT NULL;

-- ===== Period totals =====
ALTER TABLE public.accounting_period_totals
  ADD COLUMN confirmed boolean NOT NULL DEFAULT true,
  ADD COLUMN tax_amount numeric,
  ADD COLUMN tax_count bigint NOT NULL DEFAULT 0;
COMMENT ON COLUMN public.accounting_period_totals.confirmed IS 'Confirmed amounts and amounts that are not confirmed are kept in separate rows and never added.';
DROP INDEX public.accounting_period_totals_key;
CREATE UNIQUE INDEX accounting_period_totals_key ON public.accounting_period_totals (
  granularity, period_start, time_zone, nature,
  coalesce(source_id, '00000000-0000-0000-0000-000000000000'::uuid),
  coalesce(category_id, '00000000-0000-0000-0000-000000000000'::uuid),
  coalesce(currency, ''), confirmed);
CREATE INDEX accounting_period_totals_read ON public.accounting_period_totals (time_zone, granularity, period_start);
GRANT DELETE ON public.accounting_period_totals TO service_role;

-- Which accounting time zone the totals are prepared for. Totals exist for one time zone at a time.
CREATE TABLE public.accounting_totals_state (
  time_zone text PRIMARY KEY,
  phase text NOT NULL DEFAULT 'clearing' CHECK (phase IN ('clearing','building','complete')),
  cursor_created_at timestamptz,
  cursor_id uuid,
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
ALTER TABLE public.accounting_totals_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.accounting_totals_state FROM public, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.accounting_totals_state TO service_role;
-- No record exists yet, so the totals of the current time zone are complete as they are: empty.
INSERT INTO public.accounting_totals_state (time_zone, phase, completed_at)
  SELECT s.time_zone, 'complete', now() FROM public.accounting_settings s WHERE s.id;

-- Adds one record to (p_sign = 1) or takes it out of (p_sign = -1) its day and its month.
CREATE FUNCTION public.accounting_totals_add(p_rec public.accounting_records, p_sign integer, p_zone text) RETURNS void
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  g text;
  d date;
  local_day date := (p_rec.occurred_at AT TIME ZONE p_zone)::date;
  amt numeric := p_rec.amount * p_sign;
  cr numeric := p_rec.credits * p_sign;
  tx numeric := p_rec.tax_amount * p_sign;
  unk integer := 0;
  txc integer := 0;
  conf boolean := (p_rec.confirmation = 'confirmed');
  done boolean;
BEGIN
  IF p_rec.amount IS NULL THEN unk := p_sign; END IF;
  IF p_rec.tax_amount IS NOT NULL THEN txc := p_sign; END IF;
  FOREACH g IN ARRAY ARRAY['day','month'] LOOP
    IF g = 'day' THEN d := local_day; ELSE d := date_trunc('month', local_day)::date; END IF;
    done := false;
    FOR attempt IN 1..3 LOOP
      UPDATE public.accounting_period_totals t SET
        amount = CASE WHEN amt IS NULL THEN t.amount ELSE coalesce(t.amount, 0) + amt END,
        credits = CASE WHEN cr IS NULL THEN t.credits ELSE coalesce(t.credits, 0) + cr END,
        tax_amount = CASE WHEN tx IS NULL THEN t.tax_amount ELSE coalesce(t.tax_amount, 0) + tx END,
        tax_count = t.tax_count + txc,
        records_count = t.records_count + p_sign,
        unknown_count = t.unknown_count + unk,
        updated_at = now()
      WHERE t.granularity = g AND t.period_start = d AND t.time_zone = p_zone AND t.nature = p_rec.nature
        AND t.source_id IS NOT DISTINCT FROM p_rec.source_id AND t.category_id IS NOT DISTINCT FROM p_rec.category_id
        AND t.currency IS NOT DISTINCT FROM p_rec.currency AND t.confirmed = conf;
      IF FOUND THEN done := true; EXIT; END IF;
      BEGIN
        INSERT INTO public.accounting_period_totals (granularity, period_start, time_zone, nature, source_id, category_id, currency,
          confirmed, amount, credits, tax_amount, tax_count, records_count, unknown_count)
        VALUES (g, d, p_zone, p_rec.nature, p_rec.source_id, p_rec.category_id, p_rec.currency,
          conf, amt, cr, tx, txc, p_sign, unk);
        done := true;
        EXIT;
      EXCEPTION WHEN unique_violation THEN
        NULL; -- someone else created the row at the same moment: update it on the next turn
      END;
    END LOOP;
    IF NOT done THEN RAISE EXCEPTION 'accounting totals could not be updated'; END IF;
  END LOOP;
END $$;

-- What one new record means for the totals: a correction takes the corrected record out, and the new
-- record is added unless it is a cancellation. So a wrong amount and its correction are never both counted.
CREATE FUNCTION public.accounting_totals_apply(p_rec public.accounting_records, p_zone text) RETURNS void
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  orig public.accounting_records;
BEGIN
  IF p_rec.corrects_id IS NOT NULL THEN
    SELECT * INTO orig FROM public.accounting_records r WHERE r.id = p_rec.corrects_id;
    IF FOUND AND NOT orig.is_void THEN
      PERFORM public.accounting_totals_add(orig, -1, p_zone);
    END IF;
  END IF;
  IF NOT p_rec.is_void THEN
    PERFORM public.accounting_totals_add(p_rec, 1, p_zone);
  END IF;
END $$;

-- Every new record updates the totals in its own transaction, whichever way it arrived.
CREATE FUNCTION public.accounting_records_totals() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  zone text;
  ready boolean;
BEGIN
  PERFORM pg_advisory_xact_lock_shared(hashtextextended('accounting:totals', 0));
  SELECT s.time_zone INTO zone FROM public.accounting_settings s WHERE s.id;
  SELECT (st.phase = 'complete') INTO ready FROM public.accounting_totals_state st WHERE st.time_zone = zone;
  IF coalesce(ready, false) THEN
    PERFORM public.accounting_totals_apply(NEW, zone);
  ELSE
    -- The totals of the current time zone are not prepared; totals of any other time zone are now out of date.
    DELETE FROM public.accounting_totals_state st WHERE st.time_zone <> zone;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER accounting_records_totals AFTER INSERT ON public.accounting_records
  FOR EACH ROW EXECUTE FUNCTION public.accounting_records_totals();

-- Prepares the totals for the current accounting time zone in bounded steps (needed after the time zone
-- was changed). Call it again until it answers done.
CREATE FUNCTION public.accounting_totals_prepare(p_actor uuid, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  zone text;
  st public.accounting_totals_state;
  lim integer := least(greatest(coalesce(p_limit, 500), 1), 2000);
  n integer := 0;
  r public.accounting_records;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'manage_settings') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('accounting:totals', 0));
  SELECT s.time_zone INTO zone FROM public.accounting_settings s WHERE s.id;
  DELETE FROM public.accounting_totals_state x WHERE x.time_zone <> zone;
  SELECT * INTO st FROM public.accounting_totals_state x WHERE x.time_zone = zone;
  IF NOT FOUND THEN
    INSERT INTO public.accounting_totals_state (time_zone, phase) VALUES (zone, 'clearing') RETURNING * INTO st;
    INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
    VALUES (p_actor, 'accounting.totals_prepare_started', 'accounting_totals', zone, NULL, jsonb_build_object('time_zone', zone));
  END IF;
  IF st.phase = 'complete' THEN
    RETURN jsonb_build_object('ok', true, 'done', true, 'processed', 0);
  END IF;
  IF st.phase = 'clearing' THEN
    DELETE FROM public.accounting_period_totals t WHERE t.id IN (SELECT t2.id FROM public.accounting_period_totals t2 LIMIT lim * 5);
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n = 0 THEN
      UPDATE public.accounting_totals_state SET phase = 'building', cursor_created_at = NULL, cursor_id = NULL WHERE time_zone = zone;
    END IF;
    RETURN jsonb_build_object('ok', true, 'done', false, 'processed', n);
  END IF;
  FOR r IN
    SELECT * FROM public.accounting_records x
     WHERE st.cursor_created_at IS NULL OR (x.created_at, x.id) > (st.cursor_created_at, st.cursor_id)
     ORDER BY x.created_at, x.id LIMIT lim
  LOOP
    PERFORM public.accounting_totals_apply(r, zone);
    st.cursor_created_at := r.created_at;
    st.cursor_id := r.id;
    n := n + 1;
  END LOOP;
  IF n < lim THEN
    UPDATE public.accounting_totals_state SET phase = 'complete', completed_at = now(),
      cursor_created_at = st.cursor_created_at, cursor_id = st.cursor_id WHERE time_zone = zone;
    RETURN jsonb_build_object('ok', true, 'done', true, 'processed', n);
  END IF;
  UPDATE public.accounting_totals_state SET cursor_created_at = st.cursor_created_at, cursor_id = st.cursor_id WHERE time_zone = zone;
  RETURN jsonb_build_object('ok', true, 'done', false, 'processed', n);
END $$;

-- The totals of a date range: whole months from the month rows, the days at the edges from the day
-- rows. A range of up to 62 days is read by day. Nothing here reads single records.
CREATE FUNCTION public.accounting_period_cells(p_zone text, p_from date, p_to date, p_natures text[])
RETURNS TABLE (bucket date, nature text, source_id uuid, category_id uuid, currency text, confirmed boolean,
  amount numeric, records_count bigint, unknown_count bigint, tax_amount numeric, tax_count bigint)
LANGUAGE sql STABLE SET search_path = public AS $$
  WITH b AS (
    SELECT (p_to - p_from) <= 62 AS by_day,
      CASE WHEN date_trunc('month', p_from)::date < p_from THEN (date_trunc('month', p_from) + interval '1 month')::date
           ELSE date_trunc('month', p_from)::date END AS full_from,
      date_trunc('month', p_to + 1)::date AS full_to
  )
  SELECT CASE WHEN b.by_day THEN t.period_start ELSE date_trunc('month', t.period_start)::date END,
    t.nature, t.source_id, t.category_id, t.currency, t.confirmed,
    t.amount, t.records_count, t.unknown_count, t.tax_amount, t.tax_count
  FROM public.accounting_period_totals t, b
  WHERE t.time_zone = p_zone AND t.nature = ANY(p_natures) AND (
    (t.granularity = 'day' AND t.period_start BETWEEN p_from AND p_to
       AND (b.by_day OR t.period_start < b.full_from OR t.period_start >= b.full_to))
    OR (t.granularity = 'month' AND NOT b.by_day AND t.period_start >= b.full_from AND t.period_start < b.full_to))
$$;

-- ===== Connections to the site's own payment records =====
-- One row per existing internal payment record system. A new payment provider or product adds a row here
-- and passes its events to accounting_capture_event; nothing else changes. Both modes are locked off:
-- starting automatic capture or a historical import needs the owner's separate authorization.
CREATE TABLE public.accounting_connections (
  key text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_]{1,39}$'),
  source_id uuid UNIQUE REFERENCES public.accounting_sources(id),
  capture_mode text NOT NULL DEFAULT 'off' CHECK (capture_mode = 'off'),
  history_mode text NOT NULL DEFAULT 'off' CHECK (history_mode = 'off'),
  history_cursor jsonb,
  history_done_at timestamptz,
  last_recorded_at timestamptz,
  last_error text,
  last_error_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON COLUMN public.accounting_connections.capture_mode IS 'off or live. Constrained off: automatic recording of new payment events needs the owner''s authorization.';
COMMENT ON COLUMN public.accounting_connections.history_mode IS 'off or on. Constrained off: importing earlier payment records needs the owner''s authorization.';
INSERT INTO public.accounting_connections (key) VALUES ('credit_purchases'), ('payment_records');

-- Payment events waiting to be recorded. The payment itself only leaves a note here; recording happens
-- later and apart from it, so an accounting failure can never touch a payment.
CREATE TABLE public.accounting_capture_queue (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  connection_key text NOT NULL REFERENCES public.accounting_connections(key),
  row_id uuid NOT NULL,
  enqueued_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  last_attempt_at timestamptz,
  UNIQUE (connection_key, row_id)
);
ALTER TABLE public.accounting_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accounting_capture_queue ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.accounting_connections, public.accounting_capture_queue FROM public, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.accounting_connections TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.accounting_capture_queue TO service_role;

-- A confirmed payment leaves a note in the queue. Whatever goes wrong here is swallowed: the payment,
-- the credits and the order are never affected, and the bounded import finds the payment later.
CREATE FUNCTION public.accounting_enqueue_credit_purchase() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  BEGIN
    IF NEW.status = 'paid' AND EXISTS (SELECT 1 FROM public.accounting_connections c
         WHERE c.key = 'credit_purchases' AND c.capture_mode = 'live') THEN
      INSERT INTO public.accounting_capture_queue (connection_key, row_id) VALUES ('credit_purchases', NEW.id)
      ON CONFLICT (connection_key, row_id) DO NOTHING;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;
  RETURN NULL;
END $$;
CREATE TRIGGER accounting_capture AFTER INSERT OR UPDATE OF status ON public.credit_purchase_orders
  FOR EACH ROW EXECUTE FUNCTION public.accounting_enqueue_credit_purchase();

CREATE FUNCTION public.accounting_enqueue_payment_record() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  BEGIN
    IF NEW.status IN ('paid','succeeded') AND EXISTS (SELECT 1 FROM public.accounting_connections c
         WHERE c.key = 'payment_records' AND c.capture_mode = 'live') THEN
      INSERT INTO public.accounting_capture_queue (connection_key, row_id) VALUES ('payment_records', NEW.id)
      ON CONFLICT (connection_key, row_id) DO NOTHING;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;
  RETURN NULL;
END $$;
CREATE TRIGGER accounting_capture AFTER INSERT OR UPDATE OF status ON public.payment_records
  FOR EACH ROW EXECUTE FUNCTION public.accounting_enqueue_payment_record();

-- ===== The one entry for financial records, with the fields Income adds =====
CREATE OR REPLACE FUNCTION public.accounting_record_add(p_actor uuid, p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  rec public.accounting_records;
  found_id uuid;
  allowed boolean;
BEGIN
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' OR length(p_value::text) > 8000 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  -- No actor = the site's own recording (this function is closed to browsers). A person needs the right
  -- to create records, or, for a correction, the right to correct.
  allowed := p_actor IS NULL OR public.accounting_can(p_actor, 'edit_records')
    OR (nullif(p_value->>'correctsId', '') IS NOT NULL AND public.accounting_can(p_actor, 'correct_records'));
  IF NOT allowed THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF coalesce(p_value->>'origin', '') = 'imported' AND NOT (SELECT s.imports_enabled FROM public.accounting_settings s WHERE s.id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'imports_off');
  END IF;
  BEGIN
    rec.nature := p_value->>'nature';
    rec.category_id := nullif(p_value->>'categoryId', '')::uuid;
    rec.source_id := nullif(p_value->>'sourceId', '')::uuid;
    rec.source_ref := nullif(p_value->>'sourceRef', '');
    rec.import_key := nullif(p_value->>'importKey', '');
    rec.amount := nullif(p_value->>'amount', '')::numeric;
    rec.currency := nullif(p_value->>'currency', '');
    rec.credits := nullif(p_value->>'credits', '')::numeric;
    rec.occurred_at := (p_value->>'occurredAt')::timestamptz;
    rec.origin := p_value->>'origin';
    rec.confirmation := p_value->>'confirmation';
    rec.reporting_amount := nullif(p_value->>'reportingAmount', '')::numeric;
    rec.reporting_currency := nullif(p_value->>'reportingCurrency', '');
    rec.exchange_rate := nullif(p_value->>'exchangeRate', '')::numeric;
    rec.exchange_rate_date := nullif(p_value->>'exchangeRateDate', '')::date;
    rec.exchange_rate_source := nullif(p_value->>'exchangeRateSource', '');
    rec.corrects_id := nullif(p_value->>'correctsId', '')::uuid;
    rec.note := nullif(p_value->>'note', '');
    rec.tax_amount := nullif(p_value->>'taxAmount', '')::numeric;
    rec.is_void := coalesce(nullif(p_value->>'isVoid', '')::boolean, false);
    rec.reason := nullif(p_value->>'reason', '');
    rec.relates_to := nullif(p_value->>'relatesTo', '')::uuid;
    rec.customer_id := nullif(p_value->>'customerId', '')::uuid;
  EXCEPTION WHEN others THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END;
  IF rec.import_key IS NOT NULL AND rec.source_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('accounting_record:' || rec.source_id::text || ':' || rec.import_key, 0));
    SELECT r.id INTO found_id FROM public.accounting_records r WHERE r.source_id = rec.source_id AND r.import_key = rec.import_key;
    IF found_id IS NOT NULL THEN
      RETURN jsonb_build_object('ok', true, 'id', found_id, 'duplicate', true);
    END IF;
  END IF;
  BEGIN
    INSERT INTO public.accounting_records (nature, category_id, source_id, source_ref, import_key, amount, currency, credits,
      occurred_at, origin, confirmation, reporting_amount, reporting_currency, exchange_rate, exchange_rate_date,
      exchange_rate_source, corrects_id, note, tax_amount, is_void, reason, relates_to, customer_id, created_by)
    VALUES (rec.nature, rec.category_id, rec.source_id, rec.source_ref, rec.import_key, rec.amount, rec.currency, rec.credits,
      rec.occurred_at, rec.origin, rec.confirmation, rec.reporting_amount, rec.reporting_currency, rec.exchange_rate,
      rec.exchange_rate_date, rec.exchange_rate_source, rec.corrects_id, rec.note, rec.tax_amount, rec.is_void, rec.reason,
      rec.relates_to, rec.customer_id, p_actor)
    RETURNING id INTO found_id;
  EXCEPTION
    WHEN check_violation OR not_null_violation OR foreign_key_violation THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid');
    WHEN unique_violation THEN
      RETURN jsonb_build_object('ok', false, 'error', 'conflict');
  END;
  RETURN jsonb_build_object('ok', true, 'id', found_id, 'duplicate', false);
END $$;

-- ===== Automatic recording =====
-- The financial source of a connection, created the first time the connection records something.
CREATE FUNCTION public.accounting_connection_source(p_key text) RETURNS uuid
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  sid uuid;
  nm text := 'Site records: ' || replace(p_key, '_', ' ');
BEGIN
  SELECT c.source_id INTO sid FROM public.accounting_connections c WHERE c.key = p_key FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown accounting connection %', p_key; END IF;
  IF sid IS NOT NULL THEN RETURN sid; END IF;
  IF EXISTS (SELECT 1 FROM public.accounting_sources s WHERE s.source_type = 'payment_system' AND lower(btrim(s.name)) = lower(nm)) THEN
    nm := left(nm, 60) || ' ' || left(gen_random_uuid()::text, 8);
  END IF;
  INSERT INTO public.accounting_sources (source_type, name, external_ref) VALUES ('payment_system', nm, 'internal:' || p_key)
  RETURNING id INTO sid;
  UPDATE public.accounting_connections SET source_id = sid, updated_at = now() WHERE key = p_key;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (NULL, 'accounting.source_created', 'accounting_source', sid::text, NULL,
    jsonb_build_object('source_type', 'payment_system', 'name', nm, 'external_ref', 'internal:' || p_key, 'active', true, 'connection', p_key));
  RETURN sid;
END $$;

-- Records one financial event of a connection. Each event has its own stable identity (its kind and its
-- reference), so a repeated delivery gives the record that already exists, while two refunds or a refund
-- and a fee of the same payment stay separate records. The payment reference ties them to their payment
-- and makes sure one payment is income only once, whichever connection reported it first.
CREATE FUNCTION public.accounting_capture_event(p_connection text, p_event jsonb, p_history boolean) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  conn public.accounting_connections;
  kind text;
  nat text;
  ev_ref text;
  pay_ref text;
  amt numeric;
  tax numeric;
  parent uuid;
  src uuid;
  res jsonb;
BEGIN
  IF p_event IS NULL OR jsonb_typeof(p_event) <> 'object' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  SELECT * INTO conn FROM public.accounting_connections c WHERE c.key = p_connection;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'unknown_connection');
  END IF;
  IF (coalesce(p_history, false) AND conn.history_mode <> 'on') OR (NOT coalesce(p_history, false) AND conn.capture_mode <> 'live') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'imports_off');
  END IF;
  kind := p_event->>'kind';
  nat := CASE kind WHEN 'payment' THEN 'monetary_income' WHEN 'refund' THEN 'customer_refund'
                   WHEN 'fee' THEN 'payment_fee' WHEN 'payout' THEN 'payment_settlement' END;
  ev_ref := nullif(btrim(coalesce(p_event->>'eventRef', '')), '');
  pay_ref := nullif(btrim(coalesce(p_event->>'paymentRef', '')), '');
  IF nat IS NULL OR ev_ref IS NULL OR length(ev_ref) > 150 OR (pay_ref IS NOT NULL AND length(pay_ref) > 200) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  BEGIN
    amt := nullif(p_event->>'amount', '')::numeric;
    tax := nullif(p_event->>'taxAmount', '')::numeric;
  EXCEPTION WHEN others THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END;
  IF amt < 0 OR tax < 0 OR (kind = 'payment' AND amt = 0) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  IF pay_ref IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('accounting_payment:' || pay_ref, 0));
    SELECT r.id INTO parent FROM public.accounting_records r
     WHERE r.source_ref = pay_ref AND r.nature = 'monetary_income' AND r.origin = 'imported'
     ORDER BY r.created_at, r.id LIMIT 1;
  END IF;
  IF kind = 'payment' AND parent IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'id', parent, 'duplicate', true);
  END IF;
  IF kind = 'payment' THEN parent := NULL; END IF;
  src := public.accounting_connection_source(p_connection);
  res := public.accounting_record_add(NULL, jsonb_build_object(
    'nature', nat, 'sourceId', src, 'sourceRef', pay_ref, 'importKey', kind || ':' || ev_ref,
    'amount', amt, 'currency', p_event->>'currency', 'taxAmount', tax, 'occurredAt', p_event->>'occurredAt',
    'origin', 'imported', 'confirmation', 'confirmed', 'relatesTo', parent, 'customerId', p_event->>'customerId'));
  IF coalesce((res->>'ok')::boolean, false) THEN
    UPDATE public.accounting_connections SET last_recorded_at = now(), updated_at = now() WHERE key = p_connection;
  END IF;
  RETURN res;
END $$;

-- Turns one row of an existing payment table into its financial event. Only a confirmed payment is an
-- event: a started checkout, an unpaid order or credits given for free are nothing here.
CREATE FUNCTION public.accounting_capture_row(p_connection text, p_row uuid, p_history boolean) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  o public.credit_purchase_orders;
  p public.payment_records;
  ref text;
BEGIN
  IF p_connection = 'credit_purchases' THEN
    SELECT * INTO o FROM public.credit_purchase_orders x WHERE x.id = p_row;
    IF NOT FOUND OR o.status <> 'paid' THEN
      RETURN jsonb_build_object('ok', true, 'skipped', true);
    END IF;
    ref := 'credit_purchase:' || o.id::text;
    IF o.provider IS NOT NULL AND o.provider_reference IS NOT NULL THEN
      ref := left(o.provider || ':' || o.provider_reference, 200);
    END IF;
    RETURN public.accounting_capture_event('credit_purchases', jsonb_build_object(
      'kind', 'payment', 'eventRef', o.id::text, 'paymentRef', ref,
      'amount', round(o.amount_cents::numeric / 100, 2), 'currency', upper(o.currency),
      'occurredAt', coalesce(o.confirmed_at, o.updated_at), 'customerId', o.user_id), p_history);
  ELSIF p_connection = 'payment_records' THEN
    SELECT * INTO p FROM public.payment_records x WHERE x.id = p_row;
    IF NOT FOUND OR p.status NOT IN ('paid','succeeded') THEN
      RETURN jsonb_build_object('ok', true, 'skipped', true);
    END IF;
    ref := 'payment_record:' || p.id::text;
    IF p.provider_reference IS NOT NULL THEN
      ref := left(p.provider || ':' || p.provider_reference, 200);
    END IF;
    RETURN public.accounting_capture_event('payment_records', jsonb_build_object(
      'kind', 'payment', 'eventRef', p.id::text, 'paymentRef', ref,
      'amount', p.amount, 'currency', upper(p.currency),
      'occurredAt', p.updated_at, 'customerId', p.user_id), p_history);
  END IF;
  RETURN jsonb_build_object('ok', false, 'error', 'unknown_connection');
END $$;

-- Records waiting payment events, a bounded number at a time. An event that fails stays in the queue
-- with its reason and is tried again; nothing is recorded twice.
CREATE FUNCTION public.accounting_capture_process(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  q public.accounting_capture_queue;
  res jsonb;
  recorded integer := 0;
  failed integer := 0;
BEGIN
  IF NOT (SELECT s.imports_enabled FROM public.accounting_settings s WHERE s.id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'imports_off');
  END IF;
  FOR q IN
    SELECT * FROM public.accounting_capture_queue x
     ORDER BY x.last_attempt_at NULLS FIRST, x.id
     LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)
     FOR UPDATE SKIP LOCKED
  LOOP
    BEGIN
      res := public.accounting_capture_row(q.connection_key, q.row_id, false);
    EXCEPTION WHEN OTHERS THEN
      res := jsonb_build_object('ok', false, 'error', left(SQLERRM, 200));
    END;
    IF coalesce((res->>'ok')::boolean, false) THEN
      DELETE FROM public.accounting_capture_queue WHERE id = q.id;
      recorded := recorded + 1;
    ELSE
      UPDATE public.accounting_capture_queue SET attempts = attempts + 1, last_error = left(coalesce(res->>'error', 'failed'), 200),
        last_attempt_at = now() WHERE id = q.id;
      UPDATE public.accounting_connections SET last_error = left(coalesce(res->>'error', 'failed'), 200), last_error_at = now(),
        updated_at = now() WHERE key = q.connection_key;
      failed := failed + 1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'recorded', recorded, 'failed', failed);
END $$;

-- Imports earlier confirmed payments of one connection in bounded steps, oldest first. It can be run
-- again from the start at any time: a payment already recorded is found, not recorded again.
CREATE FUNCTION public.accounting_history_import_step(p_actor uuid, p_connection text, p_limit integer, p_restart boolean) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  conn public.accounting_connections;
  cur_at timestamptz;
  cur_id uuid;
  r record;
  res jsonb;
  lim integer := least(greatest(coalesce(p_limit, 100), 1), 500);
  seen integer := 0;
  recorded integer := 0;
  existing integer := 0;
  problem text;
BEGIN
  IF p_actor IS NULL OR NOT public.is_super_admin(p_actor) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  SELECT * INTO conn FROM public.accounting_connections c WHERE c.key = p_connection FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'unknown_connection');
  END IF;
  IF conn.history_mode <> 'on' OR NOT (SELECT s.imports_enabled FROM public.accounting_settings s WHERE s.id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'imports_off');
  END IF;
  IF NOT coalesce(p_restart, false) AND conn.history_cursor IS NOT NULL THEN
    cur_at := (conn.history_cursor->>'at')::timestamptz;
    cur_id := (conn.history_cursor->>'id')::uuid;
  END IF;
  FOR r IN
    SELECT x.id, x.ts FROM (
      SELECT o.id, coalesce(o.confirmed_at, o.updated_at) AS ts FROM public.credit_purchase_orders o
       WHERE p_connection = 'credit_purchases' AND o.status = 'paid'
      UNION ALL
      SELECT p.id, p.updated_at AS ts FROM public.payment_records p
       WHERE p_connection = 'payment_records' AND p.status IN ('paid','succeeded')
    ) x
    WHERE cur_at IS NULL OR (x.ts, x.id) > (cur_at, cur_id)
    ORDER BY x.ts, x.id LIMIT lim
  LOOP
    BEGIN
      res := public.accounting_capture_row(p_connection, r.id, true);
    EXCEPTION WHEN OTHERS THEN
      res := jsonb_build_object('ok', false, 'error', left(SQLERRM, 200));
    END;
    IF NOT coalesce((res->>'ok')::boolean, false) THEN
      problem := left(coalesce(res->>'error', 'failed'), 200);
      EXIT; -- stop before the payment that failed; the next step starts with it again
    END IF;
    seen := seen + 1;
    IF coalesce((res->>'duplicate')::boolean, false) THEN existing := existing + 1;
    ELSIF NOT coalesce((res->>'skipped')::boolean, false) THEN recorded := recorded + 1;
    END IF;
    cur_at := r.ts;
    cur_id := r.id;
  END LOOP;
  UPDATE public.accounting_connections SET
    history_cursor = CASE WHEN cur_at IS NULL THEN NULL ELSE jsonb_build_object('at', cur_at, 'id', cur_id) END,
    history_done_at = CASE WHEN problem IS NULL AND seen < lim THEN now() ELSE NULL END,
    last_error = coalesce(problem, last_error),
    last_error_at = CASE WHEN problem IS NULL THEN last_error_at ELSE now() END,
    updated_at = now()
  WHERE key = p_connection;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'accounting.history_import_step', 'accounting_connection', p_connection, NULL,
    jsonb_build_object('seen', seen, 'recorded', recorded, 'already_recorded', existing, 'error', problem,
      'restarted', coalesce(p_restart, false)));
  IF problem IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', problem, 'recorded', recorded, 'existing', existing);
  END IF;
  RETURN jsonb_build_object('ok', true, 'done', seen < lim, 'recorded', recorded, 'existing', existing);
END $$;

-- ===== Manual income =====
-- Checks what a person entered and returns it in the record's shape. Nothing is assumed: the source and
-- the income category must be chosen, exist and be active.
CREATE FUNCTION public.accounting_income_normalize(p_value jsonb, p_zone text) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  v_source uuid;
  v_category uuid;
  v_amount numeric;
  v_currency text;
  v_day date;
  v_ref text;
  v_note text;
  v_today date := (now() AT TIME ZONE p_zone)::date;
BEGIN
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' OR length(p_value::text) > 4000 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  BEGIN
    v_source := nullif(p_value->>'sourceId', '')::uuid;
    v_category := nullif(p_value->>'categoryId', '')::uuid;
  EXCEPTION WHEN others THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END;
  IF v_source IS NULL OR NOT EXISTS (SELECT 1 FROM public.accounting_sources s WHERE s.id = v_source AND s.active) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_source');
  END IF;
  IF EXISTS (SELECT 1 FROM public.accounting_connections c WHERE c.source_id = v_source) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'source_automatic');
  END IF;
  IF v_category IS NULL OR NOT EXISTS (SELECT 1 FROM public.accounting_categories c
       WHERE c.id = v_category AND c.active AND c.kind = 'income') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_category');
  END IF;
  IF coalesce(p_value->>'amount', '') !~ '^[0-9]{1,12}(\.[0-9]{1,4})?$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_amount');
  END IF;
  v_amount := (p_value->>'amount')::numeric;
  IF v_amount <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_amount');
  END IF;
  v_currency := coalesce(p_value->>'currency', '');
  IF v_currency !~ '^[A-Z]{3}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_currency');
  END IF;
  IF coalesce(p_value->>'date', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_date');
  END IF;
  BEGIN
    v_day := (p_value->>'date')::date;
  EXCEPTION WHEN others THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_date');
  END;
  IF v_day > v_today + 1 OR v_day < DATE '2000-01-01' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_date');
  END IF;
  v_ref := nullif(btrim(coalesce(p_value->>'reference', '')), '');
  v_note := nullif(btrim(coalesce(p_value->>'note', '')), '');
  IF length(v_ref) > 200 OR length(v_note) > 1000 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  RETURN jsonb_build_object('ok', true, 'sourceId', v_source, 'categoryId', v_category, 'amount', v_amount, 'currency', v_currency,
    'occurredAt', ((v_day::timestamp + interval '12 hours') AT TIME ZONE p_zone), 'sourceRef', v_ref, 'note', v_note);
END $$;

-- What the action history keeps of a record.
CREATE FUNCTION public.accounting_record_snapshot(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT jsonb_build_object('nature', r.nature, 'source_id', r.source_id, 'category_id', r.category_id, 'amount', r.amount,
    'currency', r.currency, 'occurred_at', r.occurred_at, 'source_ref', r.source_ref, 'note', r.note, 'origin', r.origin,
    'corrects_id', r.corrects_id, 'is_void', r.is_void, 'reason', r.reason)
  FROM public.accounting_records r WHERE r.id = p_id
$$;

-- Records money received outside the automatic payment systems. The form's own key makes a repeated
-- submission give the same record instead of a second one.
CREATE FUNCTION public.accounting_income_add(p_actor uuid, p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  zone text;
  n jsonb;
  res jsonb;
  k text;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'edit_records') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  SELECT s.time_zone INTO zone FROM public.accounting_settings s WHERE s.id;
  n := public.accounting_income_normalize(p_value, zone);
  IF NOT coalesce((n->>'ok')::boolean, false) THEN
    RETURN n;
  END IF;
  k := coalesce(p_value->>'clientKey', '');
  IF k !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  res := public.accounting_record_add(p_actor, (n - 'ok') || jsonb_build_object(
    'nature', 'monetary_income', 'importKey', 'manual:' || lower(k), 'origin', 'manual', 'confirmation', 'confirmed'));
  IF coalesce((res->>'ok')::boolean, false) AND NOT coalesce((res->>'duplicate')::boolean, false) THEN
    INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
    VALUES (p_actor, 'accounting.income_recorded', 'accounting_record', res->>'id', NULL,
      public.accounting_record_snapshot((res->>'id')::uuid));
  END IF;
  RETURN res;
END $$;

-- Corrects a manual income record by a new linked record: either the right values, or a cancellation.
-- The original stays as it was. Automatically recorded payments and refunds cannot be corrected here:
-- they follow their authoritative source.
CREATE FUNCTION public.accounting_income_correct(p_actor uuid, p_record uuid, p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  zone text;
  orig public.accounting_records;
  n jsonb;
  res jsonb;
  why text;
  act text;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'correct_records') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_record IS NULL OR p_value IS NULL OR jsonb_typeof(p_value) <> 'object' OR length(p_value::text) > 5000 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  act := coalesce(p_value->>'action', '');
  why := btrim(coalesce(p_value->>'reason', ''));
  IF act NOT IN ('replace', 'cancel') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  IF length(why) NOT BETWEEN 3 AND 500 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_reason');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('accounting_correct:' || p_record::text, 0));
  SELECT * INTO orig FROM public.accounting_records r WHERE r.id = p_record;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF orig.origin <> 'manual' OR orig.nature <> 'monetary_income' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_manual');
  END IF;
  IF orig.is_void THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_cancelled');
  END IF;
  IF EXISTS (SELECT 1 FROM public.accounting_records c WHERE c.corrects_id = p_record) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_corrected');
  END IF;
  IF act = 'cancel' THEN
    n := jsonb_build_object('sourceId', orig.source_id, 'categoryId', orig.category_id, 'amount', orig.amount,
      'currency', orig.currency, 'occurredAt', orig.occurred_at, 'sourceRef', orig.source_ref, 'isVoid', true);
  ELSE
    SELECT s.time_zone INTO zone FROM public.accounting_settings s WHERE s.id;
    n := public.accounting_income_normalize(p_value, zone);
    IF NOT coalesce((n->>'ok')::boolean, false) THEN
      RETURN n;
    END IF;
    n := n - 'ok';
  END IF;
  res := public.accounting_record_add(p_actor, n || jsonb_build_object(
    'nature', 'monetary_income', 'origin', 'manual', 'confirmation', 'confirmed', 'correctsId', p_record, 'reason', why));
  IF coalesce((res->>'ok')::boolean, false) THEN
    INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
    VALUES (p_actor, 'accounting.income_' || CASE WHEN act = 'cancel' THEN 'cancelled' ELSE 'corrected' END,
      'accounting_record', p_record::text, public.accounting_record_snapshot(p_record),
      public.accounting_record_snapshot((res->>'id')::uuid));
  ELSIF res->>'error' = 'conflict' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_corrected');
  END IF;
  RETURN res;
END $$;

-- ===== Reading Income =====
-- The Income page in one answer: the period in the accounting time zone, the totals of the period (by
-- record kind, source, category, currency and confirmation), the same by day or month, the sources and
-- income categories, and the state of each connection. Read from the period totals only.
CREATE FUNCTION public.accounting_income_summary(p_actor uuid, p_period text, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  s public.accounting_settings;
  v_today date;
  v_from date;
  v_to date;
  v_year date;
  v_months integer;
  v_natures text[] := ARRAY['monetary_income','customer_refund','payment_fee','payment_settlement'];
  v_ready boolean;
  v_rows jsonb;
  v_series jsonb;
  v_sources jsonb;
  v_categories jsonb;
  v_connections jsonb;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'view_income') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  SELECT * INTO s FROM public.accounting_settings x WHERE x.id;
  v_today := (now() AT TIME ZONE s.time_zone)::date;
  v_year := make_date(extract(year FROM v_today)::integer, coalesce(s.fiscal_year_start_month, 1), 1);
  IF v_year > v_today THEN v_year := (v_year - interval '1 year')::date; END IF;
  IF p_period = 'today' THEN
    v_from := v_today; v_to := v_today;
  ELSIF p_period = 'yesterday' THEN
    v_from := v_today - 1; v_to := v_today - 1;
  ELSIF p_period = 'month' THEN
    v_from := date_trunc('month', v_today)::date;
    v_to := (v_from + interval '1 month' - interval '1 day')::date;
  ELSIF p_period = 'prev_month' THEN
    v_from := (date_trunc('month', v_today) - interval '1 month')::date;
    v_to := (date_trunc('month', v_today) - interval '1 day')::date;
  ELSIF p_period = 'quarter' THEN
    v_months := (extract(year FROM v_today)::integer * 12 + extract(month FROM v_today)::integer)
              - (extract(year FROM v_year)::integer * 12 + extract(month FROM v_year)::integer);
    v_from := (v_year + make_interval(months => (v_months / 3) * 3))::date;
    v_to := (v_from + interval '3 months' - interval '1 day')::date;
  ELSIF p_period = 'year' THEN
    v_from := v_year;
    v_to := (v_year + interval '1 year' - interval '1 day')::date;
  ELSIF p_period = 'custom' AND p_from IS NOT NULL AND p_to IS NOT NULL AND p_from <= p_to AND (p_to - p_from) <= 3660 THEN
    v_from := p_from; v_to := p_to;
  ELSE
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_range');
  END IF;

  SELECT coalesce((SELECT st.phase = 'complete' FROM public.accounting_totals_state st WHERE st.time_zone = s.time_zone), false) INTO v_ready;

  SELECT coalesce(jsonb_agg(jsonb_build_object('nature', g.nature, 'sourceId', g.source_id, 'categoryId', g.category_id,
      'currency', g.currency, 'confirmed', g.confirmed, 'amount', g.amt::text, 'count', g.n, 'unknown', g.unk,
      'tax', g.tax::text, 'taxCount', g.taxn)), '[]'::jsonb) INTO v_rows
  FROM (
    SELECT c.nature, c.source_id, c.category_id, c.currency, c.confirmed,
      sum(c.records_count) AS n, sum(c.unknown_count) AS unk,
      CASE WHEN sum(c.records_count - c.unknown_count) > 0 THEN sum(c.amount) END AS amt,
      CASE WHEN sum(c.tax_count) > 0 THEN sum(c.tax_amount) END AS tax, sum(c.tax_count) AS taxn
    FROM public.accounting_period_cells(s.time_zone, v_from, v_to, v_natures) c
    GROUP BY c.nature, c.source_id, c.category_id, c.currency, c.confirmed
    HAVING sum(c.records_count) > 0
  ) g;

  SELECT coalesce(jsonb_agg(jsonb_build_object('bucket', g.bucket, 'nature', g.nature, 'currency', g.currency,
      'confirmed', g.confirmed, 'amount', g.amt::text, 'count', g.n, 'unknown', g.unk) ORDER BY g.bucket), '[]'::jsonb) INTO v_series
  FROM (
    SELECT c.bucket, c.nature, c.currency, c.confirmed, sum(c.records_count) AS n, sum(c.unknown_count) AS unk,
      CASE WHEN sum(c.records_count - c.unknown_count) > 0 THEN sum(c.amount) END AS amt
    FROM public.accounting_period_cells(s.time_zone, v_from, v_to, v_natures) c
    GROUP BY c.bucket, c.nature, c.currency, c.confirmed
    HAVING sum(c.records_count) > 0
  ) g;

  SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'sourceType', x.source_type, 'name', x.name, 'active', x.active)
      ORDER BY x.source_type, x.name, x.id), '[]'::jsonb) INTO v_sources
  FROM (SELECT * FROM public.accounting_sources ORDER BY source_type, name, id LIMIT 1000) x;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'active', x.active) ORDER BY x.name, x.id), '[]'::jsonb) INTO v_categories
  FROM (SELECT * FROM public.accounting_categories WHERE kind = 'income' ORDER BY name, id LIMIT 1000) x;
  SELECT coalesce(jsonb_agg(jsonb_build_object('key', c.key, 'sourceId', c.source_id, 'captureMode', c.capture_mode,
      'historyMode', c.history_mode, 'historyDoneAt', c.history_done_at, 'lastRecordedAt', c.last_recorded_at,
      'lastError', c.last_error, 'lastErrorAt', c.last_error_at,
      'waiting', (SELECT count(*) FROM public.accounting_capture_queue q WHERE q.connection_key = c.key)) ORDER BY c.key), '[]'::jsonb)
    INTO v_connections
  FROM public.accounting_connections c;

  RETURN jsonb_build_object('ok', true, 'period', p_period, 'from', v_from, 'to', v_to, 'today', v_today,
    'byDay', (v_to - v_from) <= 62, 'timeZone', s.time_zone, 'reportingCurrency', s.reporting_currency,
    'importsEnabled', s.imports_enabled, 'ready', v_ready,
    'rows', v_rows, 'series', v_series, 'sources', v_sources, 'categories', v_categories, 'connections', v_connections);
END $$;

-- Single income records, only on request: filtered and paged in the database, newest first.
CREATE FUNCTION public.accounting_income_records(
  p_actor uuid, p_from date, p_to date, p_filter jsonb, p_before_at timestamptz, p_before_id uuid, p_limit integer
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  zone text;
  lim integer := least(greatest(coalesce(p_limit, 25), 1), 100);
  f jsonb := coalesce(p_filter, '{}'::jsonb);
  f_nature text := nullif(f->>'nature', '');
  f_currency text := nullif(f->>'currency', '');
  f_origin text := nullif(f->>'origin', '');
  f_source uuid;
  f_category uuid;
  v_rows jsonb;
  v_count integer;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'view_income_details') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_from > p_to OR (p_to - p_from) > 3660 OR jsonb_typeof(f) <> 'object'
     OR ((p_before_at IS NULL) <> (p_before_id IS NULL)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_range');
  END IF;
  BEGIN
    f_source := nullif(f->>'sourceId', '')::uuid;
    f_category := nullif(f->>'categoryId', '')::uuid;
  EXCEPTION WHEN others THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_range');
  END;
  SELECT s.time_zone INTO zone FROM public.accounting_settings s WHERE s.id;

  SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'nature', x.nature, 'amount', x.amount::text, 'currency', x.currency,
      'taxAmount', x.tax_amount::text, 'occurredAt', x.occurred_at, 'origin', x.origin, 'confirmation', x.confirmation,
      'sourceId', x.source_id, 'categoryId', x.category_id, 'sourceRef', x.source_ref, 'note', x.note, 'reason', x.reason,
      'isVoid', x.is_void, 'correctsId', x.corrects_id, 'correctedBy', x.corrected_by, 'relatesTo', x.relates_to,
      'customerId', x.customer_id, 'createdAt', x.created_at, 'createdBy', x.email)
      ORDER BY x.occurred_at DESC, x.id DESC), '[]'::jsonb), count(*)
    INTO v_rows, v_count
  FROM (
    SELECT r.*, u.email, (SELECT c.id FROM public.accounting_records c WHERE c.corrects_id = r.id) AS corrected_by
    FROM public.accounting_records r
    LEFT JOIN auth.users u ON u.id = r.created_by
    WHERE r.nature IN ('monetary_income','customer_refund','payment_fee','payment_settlement')
      AND r.occurred_at >= (p_from::timestamp AT TIME ZONE zone)
      AND r.occurred_at < ((p_to + 1)::timestamp AT TIME ZONE zone)
      AND (f_nature IS NULL OR r.nature = f_nature)
      AND (f_currency IS NULL OR r.currency = f_currency)
      AND (f_origin IS NULL OR r.origin = f_origin)
      AND (f_source IS NULL OR r.source_id = f_source)
      AND (f_category IS NULL OR r.category_id = f_category)
      AND (p_before_at IS NULL OR (r.occurred_at, r.id) < (p_before_at, p_before_id))
    ORDER BY r.occurred_at DESC, r.id DESC
    LIMIT lim + 1
  ) x;
  RETURN jsonb_build_object('ok', true, 'rows', v_rows, 'more', v_count > lim, 'limit', lim, 'timeZone', zone);
END $$;

REVOKE ALL ON FUNCTION public.accounting_totals_add(public.accounting_records, integer, text),
  public.accounting_totals_apply(public.accounting_records, text), public.accounting_records_totals(),
  public.accounting_totals_prepare(uuid, integer), public.accounting_period_cells(text, date, date, text[]),
  public.accounting_enqueue_credit_purchase(), public.accounting_enqueue_payment_record(),
  public.accounting_connection_source(text), public.accounting_capture_event(text, jsonb, boolean),
  public.accounting_capture_row(text, uuid, boolean), public.accounting_capture_process(integer),
  public.accounting_history_import_step(uuid, text, integer, boolean), public.accounting_income_normalize(jsonb, text),
  public.accounting_record_snapshot(uuid), public.accounting_income_add(uuid, jsonb),
  public.accounting_income_correct(uuid, uuid, jsonb), public.accounting_income_summary(uuid, text, date, date),
  public.accounting_income_records(uuid, date, date, jsonb, timestamptz, uuid, integer) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accounting_totals_add(public.accounting_records, integer, text),
  public.accounting_totals_apply(public.accounting_records, text),
  public.accounting_totals_prepare(uuid, integer), public.accounting_period_cells(text, date, date, text[]),
  public.accounting_connection_source(text), public.accounting_capture_event(text, jsonb, boolean),
  public.accounting_capture_row(text, uuid, boolean), public.accounting_capture_process(integer),
  public.accounting_history_import_step(uuid, text, integer, boolean), public.accounting_income_normalize(jsonb, text),
  public.accounting_record_snapshot(uuid), public.accounting_income_add(uuid, jsonb),
  public.accounting_income_correct(uuid, uuid, jsonb), public.accounting_income_summary(uuid, text, date, date),
  public.accounting_income_records(uuid, date, date, jsonb, timestamptz, uuid, integer) TO service_role;
