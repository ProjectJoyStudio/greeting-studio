-- Project Joy Accounting, stage 6 (Order 35.5): Financial Overview and reporting.
-- Nothing here creates a second ledger. The overview and the reports read the existing period totals, the
-- existing Provider Finance and Charity records and the existing document links. This migration adds only
-- what those could not say yet: two more reporting periods, documented currency conversions, provider
-- consumption by day, the accounting class of a provider account, credit movements by day, and two more
-- reasons that protect a document from permanent deletion. No schedule, import or external request is created.

-- ===== 1. Reporting periods: the current and the previous week (Monday to Sunday) =====
CREATE OR REPLACE FUNCTION public.accounting_period_range(p_period text, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  s public.accounting_settings;
  v_today date;
  v_from date;
  v_to date;
  v_year date;
  v_months integer;
BEGIN
  SELECT * INTO s FROM public.accounting_settings x WHERE x.id;
  v_today := (now() AT TIME ZONE s.time_zone)::date;
  v_year := make_date(extract(year FROM v_today)::integer, coalesce(s.fiscal_year_start_month, 1), 1);
  IF v_year > v_today THEN v_year := (v_year - interval '1 year')::date; END IF;
  IF p_period = 'today' THEN
    v_from := v_today; v_to := v_today;
  ELSIF p_period = 'yesterday' THEN
    v_from := v_today - 1; v_to := v_today - 1;
  ELSIF p_period = 'week' THEN
    v_from := date_trunc('week', v_today)::date; v_to := v_from + 6;
  ELSIF p_period = 'prev_week' THEN
    v_from := date_trunc('week', v_today)::date - 7; v_to := v_from + 6;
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
  RETURN jsonb_build_object('ok', true, 'from', v_from, 'to', v_to, 'today', v_today, 'timeZone', s.time_zone);
END $$;

-- ===== 2. Documented currency conversions =====
-- A conversion belongs to one record and is entered by a person from a document: the rate, its date and
-- its source. Records never change, so a conversion is its own protected row; a later row for the same
-- record replaces the earlier one (which stays), and a cancelling row leaves the record unconverted.
CREATE TABLE public.accounting_record_conversions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  record_id uuid NOT NULL REFERENCES public.accounting_records(id),
  is_void boolean NOT NULL DEFAULT false,
  reporting_currency text CHECK (reporting_currency IS NULL OR reporting_currency ~ '^[A-Z]{3}$'),
  exchange_rate numeric CHECK (exchange_rate IS NULL OR exchange_rate > 0),
  rate_date date,
  rate_source text CHECK (rate_source IS NULL OR length(rate_source) BETWEEN 1 AND 200),
  reporting_amount numeric CHECK (reporting_amount IS NULL OR reporting_amount >= 0),
  reason text CHECK (reason IS NULL OR length(reason) <= 500),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_by uuid,
  CONSTRAINT accounting_record_conversions_complete CHECK (is_void OR (reporting_currency IS NOT NULL AND exchange_rate IS NOT NULL
    AND rate_date IS NOT NULL AND rate_source IS NOT NULL AND reporting_amount IS NOT NULL))
);
CREATE INDEX accounting_record_conversions_record ON public.accounting_record_conversions (record_id, created_at DESC, id DESC);
ALTER TABLE public.accounting_record_conversions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.accounting_record_conversions FROM public, anon, authenticated;
GRANT SELECT, INSERT ON public.accounting_record_conversions TO service_role;
CREATE TRIGGER accounting_record_conversions_immutable BEFORE UPDATE OR DELETE ON public.accounting_record_conversions
  FOR EACH ROW EXECUTE FUNCTION public.accounting_history_immutable();
COMMENT ON TABLE public.accounting_record_conversions IS 'Documented conversions of single records into the reporting currency. Insert-only: the newest row of a record is the one in force.';

-- The conversion in force for a record: its newest conversion row, or the one saved with the record itself.
CREATE FUNCTION public.accounting_record_conversion(p_record uuid)
RETURNS TABLE (conversion_id uuid, reporting_currency text, exchange_rate numeric, rate_date date, rate_source text, reporting_amount numeric)
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT c.id, c.reporting_currency, c.exchange_rate, c.rate_date, c.rate_source, c.reporting_amount
    FROM (SELECT * FROM public.accounting_record_conversions x WHERE x.record_id = p_record ORDER BY x.created_at DESC, x.id DESC LIMIT 1) c
   WHERE NOT c.is_void
  UNION ALL
  SELECT NULL::uuid, r.reporting_currency, r.exchange_rate, r.exchange_rate_date, r.exchange_rate_source, r.reporting_amount
    FROM public.accounting_records r
   WHERE r.id = p_record AND r.reporting_amount IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.accounting_record_conversions x WHERE x.record_id = p_record)
$$;

-- The period totals carry the converted part of each cell, so a consolidated figure is read, never recalculated.
ALTER TABLE public.accounting_period_totals
  ADD COLUMN reporting_amount numeric,
  ADD COLUMN converted_count bigint NOT NULL DEFAULT 0;
COMMENT ON COLUMN public.accounting_period_totals.converted_count IS 'Records of the cell that have a documented conversion into the reporting currency; reporting_amount is their converted total.';

CREATE OR REPLACE FUNCTION public.accounting_totals_add(p_rec public.accounting_records, p_sign integer, p_zone text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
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
  rc text;
  cv numeric;
  cvc integer := 0;
BEGIN
  IF p_rec.amount IS NULL THEN unk := p_sign; END IF;
  IF p_rec.tax_amount IS NOT NULL THEN txc := p_sign; END IF;
  -- The record's documented conversion into the reporting currency travels with it, in and out of the totals.
  SELECT s.reporting_currency INTO rc FROM public.accounting_settings s WHERE s.id;
  IF p_rec.amount IS NOT NULL AND p_rec.currency IS DISTINCT FROM rc THEN
    SELECT c.reporting_amount INTO cv FROM public.accounting_record_conversion(p_rec.id) c WHERE c.reporting_currency = rc LIMIT 1;
    IF cv IS NOT NULL THEN cv := cv * p_sign; cvc := p_sign; END IF;
  END IF;
  FOREACH g IN ARRAY ARRAY['day','month'] LOOP
    IF g = 'day' THEN d := local_day; ELSE d := date_trunc('month', local_day)::date; END IF;
    done := false;
    FOR attempt IN 1..3 LOOP
      UPDATE public.accounting_period_totals t SET
        amount = CASE WHEN amt IS NULL THEN t.amount ELSE coalesce(t.amount, 0) + amt END,
        credits = CASE WHEN cr IS NULL THEN t.credits ELSE coalesce(t.credits, 0) + cr END,
        tax_amount = CASE WHEN tx IS NULL THEN t.tax_amount ELSE coalesce(t.tax_amount, 0) + tx END,
        tax_count = t.tax_count + txc,
        reporting_amount = CASE WHEN cv IS NULL THEN t.reporting_amount ELSE coalesce(t.reporting_amount, 0) + cv END,
        converted_count = t.converted_count + cvc,
        records_count = t.records_count + p_sign,
        unknown_count = t.unknown_count + unk,
        updated_at = now()
      WHERE t.granularity = g AND t.period_start = d AND t.time_zone = p_zone AND t.nature = p_rec.nature
        AND t.source_id IS NOT DISTINCT FROM p_rec.source_id AND t.category_id IS NOT DISTINCT FROM p_rec.category_id
        AND t.department_id IS NOT DISTINCT FROM p_rec.department_id
        AND t.currency IS NOT DISTINCT FROM p_rec.currency AND t.confirmed = conf;
      IF FOUND THEN done := true; EXIT; END IF;
      BEGIN
        INSERT INTO public.accounting_period_totals (granularity, period_start, time_zone, nature, source_id, category_id, department_id,
          currency, confirmed, amount, credits, tax_amount, tax_count, records_count, unknown_count, reporting_amount, converted_count)
        VALUES (g, d, p_zone, p_rec.nature, p_rec.source_id, p_rec.category_id, p_rec.department_id, p_rec.currency,
          conf, amt, cr, tx, txc, p_sign, unk, cv, cvc);
        done := true;
        EXIT;
      EXCEPTION WHEN unique_violation THEN
        NULL; -- someone else created the row at the same moment: update it on the next turn
      END;
    END LOOP;
    IF NOT done THEN RAISE EXCEPTION 'accounting totals could not be updated'; END IF;
  END LOOP;
END $function$;

-- Puts a conversion of a record that is already in the totals into its two cells, or takes it out.
CREATE FUNCTION public.accounting_totals_convert(p_rec public.accounting_records, p_amount numeric, p_sign integer, p_zone text) RETURNS void
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  local_day date := (p_rec.occurred_at AT TIME ZONE p_zone)::date;
BEGIN
  UPDATE public.accounting_period_totals t SET
    reporting_amount = coalesce(t.reporting_amount, 0) + p_amount * p_sign,
    converted_count = t.converted_count + p_sign, updated_at = now()
  WHERE t.time_zone = p_zone AND t.nature = p_rec.nature
    AND ((t.granularity = 'day' AND t.period_start = local_day) OR (t.granularity = 'month' AND t.period_start = date_trunc('month', local_day)::date))
    AND t.source_id IS NOT DISTINCT FROM p_rec.source_id AND t.category_id IS NOT DISTINCT FROM p_rec.category_id
    AND t.department_id IS NOT DISTINCT FROM p_rec.department_id
    AND t.currency IS NOT DISTINCT FROM p_rec.currency AND t.confirmed = (p_rec.confirmation = 'confirmed');
END $$;

-- Enters, replaces or cancels the documented conversion of one record. The record itself never changes.
-- The converted amount is the original amount times the rate, rounded to two decimals; nothing is looked up.
CREATE FUNCTION public.accounting_conversion_set(p_actor uuid, p_record uuid, p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  r public.accounting_records;
  rc text;
  zone text;
  ready boolean;
  cur record;
  had boolean;
  act text;
  v_rate numeric;
  v_date date;
  v_src text;
  v_reason text;
  v_amount numeric;
  new_id uuid;
  prev jsonb;
BEGIN
  IF p_actor IS NULL OR NOT (public.accounting_can(p_actor, 'edit_records') OR public.accounting_can(p_actor, 'correct_records')) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_record IS NULL OR p_value IS NULL OR jsonb_typeof(p_value) <> 'object' OR length(p_value::text) > 3000 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  act := coalesce(p_value->>'action', '');
  IF act NOT IN ('set', 'cancel') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  PERFORM pg_advisory_xact_lock_shared(hashtextextended('accounting:totals', 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('accounting_conversion:' || p_record::text, 0));
  SELECT * INTO r FROM public.accounting_records x WHERE x.id = p_record;
  IF NOT FOUND OR NOT public.accounting_can_see_record(p_actor, p_record) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF NOT public.accounting_record_in_force(p_record) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'conv_not_in_force');
  END IF;
  SELECT s.reporting_currency, s.time_zone INTO rc, zone FROM public.accounting_settings s WHERE s.id;
  IF r.amount IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'conv_amount_unknown');
  END IF;
  IF r.currency = rc THEN
    RETURN jsonb_build_object('ok', false, 'error', 'conv_same_currency');
  END IF;
  SELECT * INTO cur FROM public.accounting_record_conversion(p_record) LIMIT 1;
  had := FOUND;
  v_reason := nullif(btrim(coalesce(p_value->>'reason', '')), '');
  IF had THEN
    IF NOT public.accounting_can(p_actor, 'correct_records') THEN
      RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
    END IF;
    IF v_reason IS NULL OR length(v_reason) < 3 OR length(v_reason) > 500 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_reason');
    END IF;
  ELSE
    IF NOT public.accounting_can(p_actor, 'edit_records') THEN
      RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
    END IF;
    IF act = 'cancel' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid');
    END IF;
    IF length(v_reason) > 500 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_reason');
    END IF;
  END IF;
  IF act = 'set' THEN
    IF coalesce(p_value->>'rate', '') !~ '^[0-9]{1,9}(\.[0-9]{1,10})?$' OR (p_value->>'rate')::numeric <= 0 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'conv_invalid_rate');
    END IF;
    v_rate := (p_value->>'rate')::numeric;
    IF coalesce(p_value->>'rateDate', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'conv_invalid_date');
    END IF;
    BEGIN
      v_date := (p_value->>'rateDate')::date;
    EXCEPTION WHEN others THEN
      RETURN jsonb_build_object('ok', false, 'error', 'conv_invalid_date');
    END;
    IF v_date < DATE '2000-01-01' OR v_date > (now() AT TIME ZONE zone)::date THEN
      RETURN jsonb_build_object('ok', false, 'error', 'conv_invalid_date');
    END IF;
    v_src := nullif(btrim(coalesce(p_value->>'rateSource', '')), '');
    IF v_src IS NULL OR length(v_src) > 200 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'conv_invalid_source');
    END IF;
    v_amount := round(r.amount * v_rate, 2);
  END IF;
  SELECT coalesce((SELECT st.phase = 'complete' FROM public.accounting_totals_state st WHERE st.time_zone = zone), false) INTO ready;
  IF had THEN
    prev := jsonb_build_object('reporting_currency', cur.reporting_currency, 'exchange_rate', cur.exchange_rate, 'rate_date', cur.rate_date,
      'rate_source', cur.rate_source, 'reporting_amount', cur.reporting_amount);
    IF ready AND cur.reporting_currency = rc THEN
      PERFORM public.accounting_totals_convert(r, cur.reporting_amount, -1, zone);
    END IF;
  END IF;
  IF act = 'set' THEN
    INSERT INTO public.accounting_record_conversions (record_id, reporting_currency, exchange_rate, rate_date, rate_source, reporting_amount, reason, created_by)
    VALUES (p_record, rc, v_rate, v_date, v_src, v_amount, v_reason, p_actor) RETURNING id INTO new_id;
    IF ready THEN
      PERFORM public.accounting_totals_convert(r, v_amount, 1, zone);
    END IF;
  ELSE
    INSERT INTO public.accounting_record_conversions (record_id, is_void, reason, created_by)
    VALUES (p_record, true, v_reason, p_actor) RETURNING id INTO new_id;
  END IF;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, CASE WHEN act = 'cancel' THEN 'accounting.conversion_cancelled' WHEN had THEN 'accounting.conversion_replaced' ELSE 'accounting.conversion_entered' END,
    'accounting_record', p_record::text, prev,
    jsonb_build_object('conversion_id', new_id, 'original_amount', r.amount, 'original_currency', r.currency, 'reporting_currency', rc,
      'exchange_rate', v_rate, 'rate_date', v_date, 'rate_source', v_src, 'reporting_amount', v_amount, 'reason', v_reason));
  RETURN jsonb_build_object('ok', true);
END $$;

-- The conversion of one record with its entry history, for a person who may see the record.
CREATE FUNCTION public.accounting_conversion_get(p_actor uuid, p_record uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r public.accounting_records;
  rc text;
  v_current jsonb;
  v_history jsonb;
BEGIN
  IF p_actor IS NULL OR p_record IS NULL OR NOT public.accounting_can_see_record(p_actor, p_record) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  SELECT * INTO r FROM public.accounting_records x WHERE x.id = p_record;
  SELECT s.reporting_currency INTO rc FROM public.accounting_settings s WHERE s.id;
  SELECT jsonb_build_object('currency', c.reporting_currency, 'rate', c.exchange_rate::text, 'rateDate', c.rate_date,
      'rateSource', c.rate_source, 'amount', c.reporting_amount::text) INTO v_current
    FROM public.accounting_record_conversion(p_record) c LIMIT 1;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'isVoid', h.is_void, 'currency', h.reporting_currency, 'rate', h.exchange_rate::text,
      'rateDate', h.rate_date, 'rateSource', h.rate_source, 'amount', h.reporting_amount::text, 'reason', h.reason,
      'createdAt', h.created_at, 'createdBy', u.email) ORDER BY h.created_at DESC, h.id DESC), '[]'::jsonb) INTO v_history
    FROM (SELECT * FROM public.accounting_record_conversions x WHERE x.record_id = p_record ORDER BY x.created_at DESC, x.id DESC LIMIT 50) h
    LEFT JOIN auth.users u ON u.id = h.created_by;
  RETURN jsonb_build_object('ok', true, 'reportingCurrency', rc, 'amount', r.amount::text, 'currency', r.currency,
    'inForce', public.accounting_record_in_force(p_record), 'current', v_current, 'history', v_history,
    'canEnter', public.accounting_can(p_actor, 'edit_records'), 'canCorrect', public.accounting_can(p_actor, 'correct_records'));
END $$;

-- The cells of a period, now with the converted part of each cell.
DROP FUNCTION public.accounting_period_cells(text, date, date, text[]);
CREATE FUNCTION public.accounting_period_cells(p_zone text, p_from date, p_to date, p_natures text[])
 RETURNS TABLE(bucket date, nature text, source_id uuid, category_id uuid, currency text, confirmed boolean, amount numeric,
   records_count bigint, unknown_count bigint, tax_amount numeric, tax_count bigint, department_id uuid,
   reporting_amount numeric, converted_count bigint)
 LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  WITH b AS (
    SELECT (p_to - p_from) <= 62 AS by_day,
      CASE WHEN date_trunc('month', p_from)::date < p_from THEN (date_trunc('month', p_from) + interval '1 month')::date
           ELSE date_trunc('month', p_from)::date END AS full_from,
      date_trunc('month', p_to + 1)::date AS full_to
  )
  SELECT CASE WHEN b.by_day THEN t.period_start ELSE date_trunc('month', t.period_start)::date END,
    t.nature, t.source_id, t.category_id, t.currency, t.confirmed,
    t.amount, t.records_count, t.unknown_count, t.tax_amount, t.tax_count, t.department_id,
    t.reporting_amount, t.converted_count
  FROM public.accounting_period_totals t, b
  WHERE t.time_zone = p_zone AND t.nature = ANY(p_natures) AND (
    (t.granularity = 'day' AND t.period_start BETWEEN p_from AND p_to
       AND (b.by_day OR t.period_start < b.full_from OR t.period_start >= b.full_to))
    OR (t.granularity = 'month' AND NOT b.by_day AND t.period_start >= b.full_from AND t.period_start < b.full_to))
$function$;

-- The Income page in one answer: the same as before, with the shared period rules and the converted part of each line.
CREATE OR REPLACE FUNCTION public.accounting_income_summary(p_actor uuid, p_period text, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  rng jsonb;
  s public.accounting_settings;
  v_from date;
  v_to date;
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
  rng := public.accounting_period_range(p_period, p_from, p_to);
  IF NOT coalesce((rng->>'ok')::boolean, false) THEN
    RETURN rng;
  END IF;
  SELECT * INTO s FROM public.accounting_settings x WHERE x.id;
  v_from := (rng->>'from')::date;
  v_to := (rng->>'to')::date;

  SELECT coalesce((SELECT st.phase = 'complete' FROM public.accounting_totals_state st WHERE st.time_zone = s.time_zone), false) INTO v_ready;

  SELECT coalesce(jsonb_agg(jsonb_build_object('nature', g.nature, 'sourceId', g.source_id, 'categoryId', g.category_id,
      'currency', g.currency, 'confirmed', g.confirmed, 'amount', g.amt::text, 'count', g.n, 'unknown', g.unk,
      'tax', g.tax::text, 'taxCount', g.taxn, 'reporting', g.rep::text, 'converted', g.conv)), '[]'::jsonb) INTO v_rows
  FROM (
    SELECT c.nature, c.source_id, c.category_id, c.currency, c.confirmed,
      sum(c.records_count) AS n, sum(c.unknown_count) AS unk,
      CASE WHEN sum(c.records_count - c.unknown_count) > 0 THEN sum(c.amount) END AS amt,
      CASE WHEN sum(c.tax_count) > 0 THEN sum(c.tax_amount) END AS tax, sum(c.tax_count) AS taxn,
      CASE WHEN sum(c.converted_count) > 0 THEN sum(c.reporting_amount) END AS rep, sum(c.converted_count) AS conv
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

  RETURN jsonb_build_object('ok', true, 'period', p_period, 'from', v_from, 'to', v_to, 'today', rng->'today',
    'byDay', (v_to - v_from) <= 62, 'timeZone', s.time_zone, 'reportingCurrency', s.reporting_currency,
    'importsEnabled', s.imports_enabled, 'ready', v_ready,
    'rows', v_rows, 'series', v_series, 'sources', v_sources, 'categories', v_categories, 'connections', v_connections);
END $$;

-- ===== 3. Provider consumption by day =====
-- The monthly consolidation stays. Next to it, the operations of each account are kept per day, so a period
-- shorter than a month shows what was really used on its days instead of a whole month's figure. Operations
-- that a provider total already covers are left out, exactly as in the monthly figures. Derived data.
CREATE TABLE public.accounting_provider_days (
  account_id uuid NOT NULL REFERENCES public.provider_finance_accounts(id),
  day date NOT NULL,
  time_zone text NOT NULL,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  reported_ops numeric,
  estimated_ops numeric,
  ops_count bigint NOT NULL DEFAULT 0,
  unknown_ops bigint NOT NULL DEFAULT 0,
  other_ops bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, day)
);
COMMENT ON TABLE public.accounting_provider_days IS 'Operations of each provider account per day, read from Provider Finance. Derived data: rebuilt with the month it belongs to.';
CREATE INDEX accounting_provider_days_day ON public.accounting_provider_days (day);
ALTER TABLE public.accounting_provider_days ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.accounting_provider_days FROM public, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.accounting_provider_days TO service_role;
ALTER TABLE public.accounting_provider_months ADD COLUMN days_at timestamptz;
COMMENT ON COLUMN public.accounting_provider_months.days_at IS 'When the days of this month were worked out; NULL = the month has a monthly figure only.';

CREATE OR REPLACE FUNCTION public.accounting_provider_consolidate(p_actor uuid, p_month date, p_engines jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  zone text;
  m date;
  m_from timestamptz;
  m_to timestamptz;
  n integer;
BEGIN
  IF p_actor IS NOT NULL AND NOT public.accounting_can(p_actor, 'confirm_reconciliations') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  SELECT s.time_zone INTO zone FROM public.accounting_settings s WHERE s.id;
  IF p_month IS NULL OR p_month < DATE '2020-01-01' OR p_month > (now() AT TIME ZONE zone)::date THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_month');
  END IF;
  m := date_trunc('month', p_month)::date;
  m_from := m::timestamp AT TIME ZONE zone;
  m_to := (m + interval '1 month')::timestamp AT TIME ZONE zone;
  PERFORM pg_advisory_xact_lock(hashtextextended('accounting_provider_month:' || m::text, 0));
  INSERT INTO public.accounting_provider_months AS t (account_id, month, time_zone, currency, summaries, summaries_count, summaries_other,
    reported_ops, estimated_ops, ops_count, unknown_ops, other_ops, computed_at, computed_by, days_at)
  SELECT u.account_id, m, zone, a.currency, u.summaries, u.summaries_count, u.summaries_other,
    u.reported_ops, u.estimated_ops, u.ops_count, u.unknown_ops, u.other_ops, now(), p_actor, now()
  FROM public.accounting_provider_usage(NULL, m_from, m_to, p_engines) u
  JOIN public.provider_finance_accounts a ON a.id = u.account_id
  ON CONFLICT (account_id, month) DO UPDATE SET time_zone = EXCLUDED.time_zone, currency = EXCLUDED.currency,
    summaries = EXCLUDED.summaries, summaries_count = EXCLUDED.summaries_count, summaries_other = EXCLUDED.summaries_other,
    reported_ops = EXCLUDED.reported_ops, estimated_ops = EXCLUDED.estimated_ops, ops_count = EXCLUDED.ops_count,
    unknown_ops = EXCLUDED.unknown_ops, other_ops = EXCLUDED.other_ops, computed_at = EXCLUDED.computed_at, computed_by = EXCLUDED.computed_by,
    days_at = EXCLUDED.days_at;
  GET DIAGNOSTICS n = ROW_COUNT;
  -- The same operations, by the day they happened on in the accounting time zone.
  DELETE FROM public.accounting_provider_days d WHERE d.day >= m AND d.day < (m + interval '1 month')::date;
  INSERT INTO public.accounting_provider_days (account_id, day, time_zone, currency, reported_ops, estimated_ops, ops_count, unknown_ops, other_ops)
  SELECT a.id, (o.at AT TIME ZONE zone)::date, zone, a.currency,
    sum(o.amount) FILTER (WHERE o.basis = 'reported' AND o.amount IS NOT NULL AND o.currency = a.currency),
    sum(o.amount) FILTER (WHERE o.basis = 'estimated' AND o.amount IS NOT NULL AND o.currency = a.currency),
    count(*), count(*) FILTER (WHERE o.amount IS NULL),
    count(*) FILTER (WHERE o.amount IS NOT NULL AND o.currency IS DISTINCT FROM a.currency)
  FROM public.provider_finance_operation_costs(p_engines, m_from, m_to) o
  JOIN public.provider_finance_operation_accounts() acct ON acct.provider_key = o.provider_key
  JOIN public.provider_finance_accounts a ON a.id = acct.account_id
  WHERE NOT EXISTS (SELECT 1 FROM public.provider_finance_expense_summaries y
                     WHERE y.account_id = a.id AND y.cancelled_at IS NULL AND o.at >= y.period_from AND o.at < y.period_to)
  GROUP BY a.id, (o.at AT TIME ZONE zone)::date, a.currency;
  RETURN jsonb_build_object('ok', true, 'accounts', n, 'month', m);
END $$;

-- ===== 4. The accounting class of a provider account =====
-- An expense category and an optional department for an existing Provider Finance account, by its own
-- identifier. Each row applies from the first day of a month; earlier months keep the class they had.
-- Insert-only: a change is a new row, so every reporting period can always be read as it was classed.
CREATE TABLE public.accounting_provider_classes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.provider_finance_accounts(id),
  category_id uuid REFERENCES public.accounting_categories(id),
  department_id uuid REFERENCES public.accounting_departments(id),
  effective_from date NOT NULL CHECK (effective_from = date_trunc('month', effective_from)::date),
  reason text CHECK (reason IS NULL OR length(reason) <= 500),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_by uuid
);
CREATE INDEX accounting_provider_classes_account ON public.accounting_provider_classes (account_id, effective_from DESC, created_at DESC);
CREATE INDEX accounting_provider_classes_category ON public.accounting_provider_classes (category_id);
CREATE INDEX accounting_provider_classes_department ON public.accounting_provider_classes (department_id);
ALTER TABLE public.accounting_provider_classes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.accounting_provider_classes FROM public, anon, authenticated;
GRANT SELECT, INSERT ON public.accounting_provider_classes TO service_role;
CREATE TRIGGER accounting_provider_classes_immutable BEFORE UPDATE OR DELETE ON public.accounting_provider_classes
  FOR EACH ROW EXECUTE FUNCTION public.accounting_history_immutable();

CREATE FUNCTION public.accounting_provider_classify(p_actor uuid, p_account uuid, p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  zone text;
  this_month date;
  v_cat uuid;
  v_dept uuid;
  v_from date;
  v_reason text;
  prev public.accounting_provider_classes;
  new_id uuid;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'manage_settings') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_account IS NULL OR p_value IS NULL OR jsonb_typeof(p_value) <> 'object' OR length(p_value::text) > 3000
     OR NOT EXISTS (SELECT 1 FROM public.provider_finance_accounts a WHERE a.id = p_account) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  SELECT s.time_zone INTO zone FROM public.accounting_settings s WHERE s.id;
  this_month := date_trunc('month', (now() AT TIME ZONE zone)::date)::date;
  BEGIN
    v_cat := nullif(p_value->>'categoryId', '')::uuid;
    v_dept := nullif(p_value->>'departmentId', '')::uuid;
    v_from := (p_value->>'from')::date;
  EXCEPTION WHEN others THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END;
  v_reason := nullif(btrim(coalesce(p_value->>'reason', '')), '');
  IF v_from IS NULL OR v_from <> date_trunc('month', v_from)::date OR v_from < DATE '2020-01-01' OR v_from > (this_month + interval '1 month')::date THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_month');
  END IF;
  IF v_cat IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.accounting_categories c WHERE c.id = v_cat AND c.kind = 'expense' AND c.active) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_category');
  END IF;
  IF v_dept IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.accounting_departments d WHERE d.id = v_dept AND d.active) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_department');
  END IF;
  IF length(v_reason) > 500 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_reason');
  END IF;
  -- Months that have already begun are reclassed only knowingly, with a reason: nothing is moved silently.
  IF v_from < this_month AND (coalesce((p_value->>'confirmEarlier')::boolean, false) IS NOT TRUE OR v_reason IS NULL OR length(v_reason) < 3) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'class_earlier_needs_reason');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('accounting_provider_class:' || p_account::text, 0));
  SELECT * INTO prev FROM public.accounting_provider_classes c WHERE c.account_id = p_account AND c.effective_from <= v_from
   ORDER BY c.effective_from DESC, c.created_at DESC LIMIT 1;
  INSERT INTO public.accounting_provider_classes (account_id, category_id, department_id, effective_from, reason, created_by)
  VALUES (p_account, v_cat, v_dept, v_from, v_reason, p_actor) RETURNING id INTO new_id;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'accounting.provider_class_set', 'provider_finance_account', p_account::text,
    CASE WHEN prev.id IS NULL THEN NULL ELSE jsonb_build_object('category_id', prev.category_id, 'department_id', prev.department_id, 'effective_from', prev.effective_from) END,
    jsonb_build_object('class_id', new_id, 'category_id', v_cat, 'department_id', v_dept, 'effective_from', v_from, 'reason', v_reason));
  RETURN jsonb_build_object('ok', true);
END $$;

-- ===== 5. Credit movements by day =====
-- Read from the wallet system's own transaction history, never changed. One row per day, kind of
-- transaction, credit bucket and direction, so the overview adds a few rows instead of every transaction.
-- Test wallets are left out. Derived data: rebuilt one month at a time, on request.
CREATE TABLE public.accounting_credit_days (
  day date NOT NULL,
  time_zone text NOT NULL,
  txn_type text NOT NULL,
  bucket text NOT NULL,
  direction smallint NOT NULL CHECK (direction IN (-1, 1)),
  credits bigint NOT NULL,
  txn_count bigint NOT NULL,
  PRIMARY KEY (day, txn_type, bucket, direction)
);
CREATE TABLE public.accounting_credit_months (
  month date PRIMARY KEY CHECK (month = date_trunc('month', month)::date),
  time_zone text NOT NULL,
  computed_at timestamptz NOT NULL DEFAULT now(),
  computed_by uuid
);
ALTER TABLE public.accounting_credit_days ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accounting_credit_months ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.accounting_credit_days, public.accounting_credit_months FROM public, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.accounting_credit_days, public.accounting_credit_months TO service_role;
-- A small index by time, so a month of transactions is found without reading the whole history.
CREATE INDEX IF NOT EXISTS credit_transactions_created_brin ON public.credit_transactions USING brin (created_at);

CREATE FUNCTION public.accounting_credit_consolidate(p_actor uuid, p_month date) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  zone text;
  m date;
  m_from timestamptz;
  m_to timestamptz;
BEGIN
  IF p_actor IS NOT NULL AND NOT public.accounting_can(p_actor, 'view_overview') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  SELECT s.time_zone INTO zone FROM public.accounting_settings s WHERE s.id;
  IF p_month IS NULL OR p_month < DATE '2020-01-01' OR p_month > (now() AT TIME ZONE zone)::date THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_month');
  END IF;
  m := date_trunc('month', p_month)::date;
  m_from := m::timestamp AT TIME ZONE zone;
  m_to := (m + interval '1 month')::timestamp AT TIME ZONE zone;
  PERFORM pg_advisory_xact_lock(hashtextextended('accounting_credit_month:' || m::text, 0));
  DELETE FROM public.accounting_credit_days d WHERE d.day >= m AND d.day < (m + interval '1 month')::date;
  INSERT INTO public.accounting_credit_days (day, time_zone, txn_type, bucket, direction, credits, txn_count)
  SELECT (t.created_at AT TIME ZONE zone)::date, zone, t.txn_type::text, coalesce(t.bucket, ''),
    CASE WHEN t.amount > 0 THEN 1 ELSE -1 END, sum(abs(t.amount)), count(*)
  FROM public.credit_transactions t
  JOIN public.credit_wallets w ON w.id = t.wallet_id
  WHERE t.created_at >= m_from AND t.created_at < m_to AND t.amount <> 0
    AND coalesce(t.status, 'completed') = 'completed' AND NOT coalesce(w.is_test, false)
  GROUP BY 1, 3, 4, 5;
  INSERT INTO public.accounting_credit_months (month, time_zone, computed_at, computed_by) VALUES (m, zone, now(), p_actor)
  ON CONFLICT (month) DO UPDATE SET time_zone = EXCLUDED.time_zone, computed_at = EXCLUDED.computed_at, computed_by = EXCLUDED.computed_by;
  RETURN jsonb_build_object('ok', true, 'month', m);
END $$;

-- Credit movements of a period and the credits customers hold now. Movements and balances are different
-- things: the first belong to the period, the second is the state at the moment of reading.
CREATE FUNCTION public.accounting_credit_summary(p_actor uuid, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  zone text;
  today date;
  v_rows jsonb;
  v_missing jsonb;
  v_oldest timestamptz;
  v_balances jsonb;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'view_overview') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_from > p_to OR (p_to - p_from) > 3660 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_range');
  END IF;
  SELECT s.time_zone INTO zone FROM public.accounting_settings s WHERE s.id;
  today := (now() AT TIME ZONE zone)::date;
  SELECT coalesce(jsonb_agg(jsonb_build_object('type', g.txn_type, 'bucket', g.bucket, 'direction', g.direction, 'credits', g.credits, 'count', g.n)), '[]'::jsonb) INTO v_rows
  FROM (SELECT d.txn_type, d.bucket, d.direction, sum(d.credits) AS credits, sum(d.txn_count) AS n
          FROM public.accounting_credit_days d WHERE d.time_zone = zone AND d.day BETWEEN p_from AND p_to
         GROUP BY d.txn_type, d.bucket, d.direction) g;
  SELECT coalesce(jsonb_agg(x.m ORDER BY x.m), '[]'::jsonb) INTO v_missing
  FROM (SELECT gs::date AS m FROM generate_series(date_trunc('month', p_from), date_trunc('month', least(p_to, today)), interval '1 month') gs) x
  WHERE NOT EXISTS (SELECT 1 FROM public.accounting_credit_months c WHERE c.month = x.m AND c.time_zone = zone);
  SELECT min(c.computed_at) INTO v_oldest FROM public.accounting_credit_months c
   WHERE c.time_zone = zone AND c.month >= date_trunc('month', p_from)::date AND c.month <= date_trunc('month', p_to)::date;
  SELECT jsonb_build_object('bonus', coalesce(sum(w.balance), 0), 'purchased', coalesce(sum(w.purchased_balance), 0),
      'reserved', coalesce(sum(w.reserved), 0), 'wallets', count(*), 'at', now()) INTO v_balances
    FROM public.credit_wallets w WHERE NOT coalesce(w.is_test, false);
  RETURN jsonb_build_object('ok', true, 'from', p_from, 'to', p_to, 'rows', v_rows, 'missingMonths', v_missing,
    'computedAt', v_oldest, 'balances', v_balances);
END $$;

-- ===== 6. Records without a supporting document =====
CREATE INDEX accounting_records_manual_time ON public.accounting_records (occurred_at) WHERE origin IN ('manual', 'document');
-- Hand-entered records in force in a period that have no document attached, counted per kind. A kind the
-- caller may not see is not counted at all (NULL), so a count never tells more than the person's rights do.
CREATE FUNCTION public.accounting_records_undocumented(p_actor uuid, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  zone text;
  ts_from timestamptz;
  ts_to timestamptz;
  inc boolean := public.accounting_can(p_actor, 'view_income');
  ex boolean := public.accounting_can(p_actor, 'view_expenses');
  ch boolean := public.accounting_can(p_actor, 'view_charity');
  v jsonb;
BEGIN
  IF p_actor IS NULL OR NOT (inc OR ex OR ch) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_from > p_to OR (p_to - p_from) > 3660 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_range');
  END IF;
  SELECT s.time_zone INTO zone FROM public.accounting_settings s WHERE s.id;
  ts_from := p_from::timestamp AT TIME ZONE zone;
  ts_to := (p_to + 1)::timestamp AT TIME ZONE zone;
  SELECT jsonb_build_object(
      'income', count(*) FILTER (WHERE inc AND r.nature = 'monetary_income'),
      'expenses', count(*) FILTER (WHERE ex AND r.nature = 'document_confirmed_expense' AND r.period_start IS NULL),
      'statements', count(*) FILTER (WHERE ex AND r.nature = 'document_confirmed_expense' AND r.period_start IS NOT NULL),
      'payments', count(*) FILTER (WHERE ex AND r.nature = 'monetary_payment'),
      'charity', count(*) FILTER (WHERE ch AND r.nature = 'charity_bank_transfer')) INTO v
    FROM public.accounting_records r
   WHERE r.origin IN ('manual', 'document') AND r.occurred_at >= ts_from AND r.occurred_at < ts_to AND NOT r.is_void
     AND NOT EXISTS (SELECT 1 FROM public.accounting_records c WHERE c.corrects_id = r.id)
     AND NOT EXISTS (SELECT 1 FROM public.accounting_record_documents l WHERE l.record_id = r.id AND l.active);
  RETURN jsonb_build_object('ok', true,
    'income', CASE WHEN inc THEN v->'income' END, 'expenses', CASE WHEN ex THEN v->'expenses' END,
    'statements', CASE WHEN ex THEN v->'statements' END, 'payments', CASE WHEN ex THEN v->'payments' END,
    'charity', CASE WHEN ch THEN v->'charity' END);
END $$;

-- ===== 7. Documents of unpaid expenses and of months not reconciled stay protected =====
-- Two more reasons, read from the financial records themselves. They add to the manual protection and the
-- retention rules; they remove nothing, and their absence never says that deleting is lawful.
CREATE OR REPLACE FUNCTION public.accounting_document_deletion_block(d public.accounting_documents) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  e jsonb;
BEGIN
  IF d.deletion_state = 'deleted' THEN RETURN 'deleted'; END IF;
  IF d.state = 'awaiting_upload' THEN RETURN 'not_stored'; END IF;
  IF d.object_key <> 'system/accounting/documents/' || d.id::text || '/original.' || d.file_ext THEN RETURN 'foreign_file'; END IF;
  IF EXISTS (SELECT 1 FROM public.accounting_documents o WHERE o.object_key = d.object_key AND o.id <> d.id) THEN RETURN 'shared_file'; END IF;
  IF EXISTS (SELECT 1 FROM public.accounting_document_holds h WHERE h.document_id = d.id AND h.released_at IS NULL) THEN RETURN 'hold'; END IF;
  -- An expense or a statement that is still owed: its paperwork is needed until it is paid.
  IF EXISTS (SELECT 1 FROM public.accounting_record_documents l
               JOIN public.accounting_records r ON r.id = l.record_id
               LEFT JOIN public.accounting_sources s ON s.id = r.source_id
               LEFT JOIN public.provider_finance_accounts a ON a.id = s.provider_account_id
              WHERE l.document_id = d.id AND l.active AND r.nature = 'document_confirmed_expense' AND r.amount IS NOT NULL
                AND NOT r.is_void AND NOT EXISTS (SELECT 1 FROM public.accounting_records c WHERE c.corrects_id = r.id)
                AND (r.period_start IS NULL OR a.billing_method IN ('subscription', 'usage'))
                AND r.amount > public.accounting_record_paid(r.id)) THEN
    RETURN 'unpaid_expense';
  END IF;
  -- A month of a provider account that has no confirmed statement yet.
  IF EXISTS (SELECT 1 FROM public.accounting_document_targets t
              WHERE t.document_id = d.id AND t.active AND t.target_kind = 'provider_month'
                AND public.accounting_statement_in_force(t.target_id, t.month) IS NULL) THEN
    RETURN 'open_reconciliation';
  END IF;
  e := public.accounting_document_retention_effective(d);
  IF (e->>'ruleActive')::boolean IS NOT TRUE THEN RETURN 'no_rule'; END IF;
  IF (e->>'indefinite')::boolean THEN RETURN 'indefinite'; END IF;
  IF (e->>'until') IS NULL THEN RETURN 'start_unknown'; END IF;
  IF (e->>'until')::date >= public.accounting_today() THEN RETURN 'retention_running'; END IF;
  IF EXISTS (SELECT 1 FROM public.accounting_document_checks c WHERE c.document_id = d.id AND c.lease_until > now()) THEN RETURN 'busy_check'; END IF;
  IF d.scan_state = 'scanning' AND d.scan_started_at > now() - interval '15 minutes' THEN RETURN 'busy_scan'; END IF;
  IF EXISTS (SELECT 1 FROM public.storage_placements p WHERE p.object_key = d.object_key AND p.backup_lease_until > now()) THEN RETURN 'busy_backup'; END IF;
  IF (d.replaces_id IS NOT NULL AND d.replace_applied_at IS NULL AND d.state = 'stored')
     OR EXISTS (SELECT 1 FROM public.accounting_documents n WHERE n.replaces_id = d.id AND n.state = 'awaiting_upload') THEN
    RETURN 'busy_replacement';
  END IF;
  IF EXISTS (SELECT 1 FROM public.accounting_document_uploads u WHERE u.document_id = d.id AND u.cancel_state = 'cancelling') THEN RETURN 'busy_upload'; END IF;
  RETURN NULL;
END $$;

-- ===== 8. Report exports go to the action history =====
CREATE FUNCTION public.accounting_report_export_log(p_actor uuid, p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'export_reports') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' OR length(p_value::text) > 2000 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'accounting.report_exported', 'accounting_report', coalesce(p_value->>'kind', 'report'), NULL, p_value);
  RETURN jsonb_build_object('ok', true);
END $$;

-- ===== 9. Expenses: the days of cut months, provider totals with their real coverage, account classes =====
CREATE OR REPLACE FUNCTION public.accounting_expenses_summary(p_actor uuid, p_period text, p_from date, p_to date, p_department text) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  rng jsonb;
  s public.accounting_settings;
  v_from date;
  v_to date;
  ts_from timestamptz;
  ts_to timestamptz;
  m_first date;
  m_last date;
  v_natures text[] := ARRAY['document_confirmed_expense','monetary_payment','payment_fee'];
  v_ready boolean;
  v_rows jsonb;
  v_series jsonb;
  v_sources jsonb;
  v_categories jsonb;
  v_accounts jsonb;
  v_topups jsonb;
  v_months jsonb;
  v_statements jsonb;
  v_outstanding jsonb;
  v_departments jsonb;
  v_days jsonb;
  v_totals jsonb;
  v_classes jsonb;
  f_none boolean := coalesce(p_department = 'none', false);
  f_dept uuid;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'view_expenses') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  -- The department filter: NULL = everything, 'none' = records without a department, else one department.
  IF p_department IS NOT NULL AND NOT f_none THEN
    BEGIN
      f_dept := p_department::uuid;
    EXCEPTION WHEN others THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_range');
    END;
  END IF;
  rng := public.accounting_period_range(p_period, p_from, p_to);
  IF NOT coalesce((rng->>'ok')::boolean, false) THEN
    RETURN rng;
  END IF;
  SELECT * INTO s FROM public.accounting_settings x WHERE x.id;
  v_from := (rng->>'from')::date;
  v_to := (rng->>'to')::date;
  ts_from := v_from::timestamp AT TIME ZONE s.time_zone;
  ts_to := (v_to + 1)::timestamp AT TIME ZONE s.time_zone;
  m_first := date_trunc('month', v_from)::date;
  m_last := date_trunc('month', v_to)::date;

  SELECT coalesce((SELECT st.phase = 'complete' FROM public.accounting_totals_state st WHERE st.time_zone = s.time_zone), false) INTO v_ready;

  SELECT coalesce(jsonb_agg(jsonb_build_object('nature', g.nature, 'sourceId', g.source_id, 'categoryId', g.category_id,
      'departmentId', g.department_id, 'currency', g.currency, 'confirmed', g.confirmed, 'amount', g.amt::text, 'count', g.n, 'unknown', g.unk,
      'reporting', g.rep::text, 'converted', g.conv)), '[]'::jsonb) INTO v_rows
  FROM (
    SELECT c.nature, c.source_id, c.category_id, c.department_id, c.currency, c.confirmed, sum(c.records_count) AS n, sum(c.unknown_count) AS unk,
      CASE WHEN sum(c.records_count - c.unknown_count) > 0 THEN sum(c.amount) END AS amt,
      CASE WHEN sum(c.converted_count) > 0 THEN sum(c.reporting_amount) END AS rep, sum(c.converted_count) AS conv
    FROM public.accounting_period_cells(s.time_zone, v_from, v_to, v_natures) c
    WHERE p_department IS NULL OR (f_none AND c.department_id IS NULL) OR c.department_id = f_dept
    GROUP BY c.nature, c.source_id, c.category_id, c.department_id, c.currency, c.confirmed
    HAVING sum(c.records_count) > 0
  ) g;
  SELECT coalesce(jsonb_agg(jsonb_build_object('bucket', g.bucket, 'nature', g.nature, 'currency', g.currency,
      'confirmed', g.confirmed, 'amount', g.amt::text, 'count', g.n, 'unknown', g.unk) ORDER BY g.bucket), '[]'::jsonb) INTO v_series
  FROM (
    SELECT c.bucket, c.nature, c.currency, c.confirmed, sum(c.records_count) AS n, sum(c.unknown_count) AS unk,
      CASE WHEN sum(c.records_count - c.unknown_count) > 0 THEN sum(c.amount) END AS amt
    FROM public.accounting_period_cells(s.time_zone, v_from, v_to, v_natures) c
    -- A statement covers its whole month; it is shown with the provider accounts, not as a day's expense.
    WHERE NOT EXISTS (SELECT 1 FROM public.accounting_sources x WHERE x.id = c.source_id AND x.provider_account_id IS NOT NULL)
      AND (p_department IS NULL OR (f_none AND c.department_id IS NULL) OR c.department_id = f_dept)
    GROUP BY c.bucket, c.nature, c.currency, c.confirmed
    HAVING sum(c.records_count) > 0
  ) g;

  SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'sourceType', x.source_type, 'name', x.name, 'active', x.active,
      'providerAccountId', x.provider_account_id,
      'automatic', x.provider_account_id IS NOT NULL OR EXISTS (SELECT 1 FROM public.accounting_connections c WHERE c.source_id = x.id))
      ORDER BY x.source_type, x.name, x.id), '[]'::jsonb) INTO v_sources
  FROM (SELECT * FROM public.accounting_sources ORDER BY source_type, name, id LIMIT 1000) x;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'active', x.active) ORDER BY x.name, x.id), '[]'::jsonb) INTO v_categories
  FROM (SELECT * FROM public.accounting_categories WHERE kind = 'expense' ORDER BY name, id LIMIT 1000) x;

  SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'active', x.active) ORDER BY x.name, x.id), '[]'::jsonb) INTO v_departments
  FROM (SELECT * FROM public.accounting_departments ORDER BY name, id LIMIT 500) x;

  -- Every Provider Finance account, by its own identifier, with its newest recorded balance.
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'providerName', a.provider_name, 'serviceName', a.service_name,
      'currency', a.currency, 'billingMethod', a.billing_method, 'monitoring', a.monitoring,
      'balance', (SELECT jsonb_build_object('amount', r.amount::text, 'at', r.observed_at, 'kind', r.kind)
                    FROM public.provider_finance_readings r
                   WHERE r.account_id = a.id AND r.kind IN ('manual','reported') AND r.amount IS NOT NULL AND r.currency = a.currency
                   ORDER BY r.observed_at DESC, r.created_at DESC LIMIT 1))
      ORDER BY a.provider_name, a.service_name, a.id), '[]'::jsonb) INTO v_accounts
  FROM (SELECT * FROM public.provider_finance_accounts ORDER BY provider_name, service_name, id LIMIT 500) a;

  SELECT coalesce(jsonb_agg(jsonb_build_object('accountId', g.account_id, 'currency', g.currency, 'amount', g.amt::text, 'count', g.n)), '[]'::jsonb) INTO v_topups
  FROM (SELECT x.account_id, x.currency, sum(x.amount) AS amt, count(*) AS n FROM public.provider_finance_topups x
         WHERE x.cancelled_at IS NULL AND x.occurred_at >= ts_from AND x.occurred_at < ts_to GROUP BY x.account_id, x.currency) g;

  SELECT coalesce(jsonb_agg(jsonb_build_object('accountId', x.account_id, 'month', x.month, 'currency', x.currency,
      'summaries', x.summaries::text, 'summariesCount', x.summaries_count, 'summariesOther', x.summaries_other,
      'reportedOps', x.reported_ops::text, 'estimatedOps', x.estimated_ops::text, 'opsCount', x.ops_count,
      'unknownOps', x.unknown_ops, 'otherOps', x.other_ops, 'computedAt', x.computed_at, 'daysAt', x.days_at) ORDER BY x.month, x.account_id), '[]'::jsonb) INTO v_months
  FROM public.accounting_provider_months x
  WHERE x.month >= m_first AND x.month <= m_last AND x.time_zone = s.time_zone;

  SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'accountId', x.provider_account_id, 'month', r.period_start,
      'amount', r.amount::text, 'currency', r.currency, 'reference', r.source_ref, 'documentDate', r.document_date,
      'paid', public.accounting_record_paid(r.id)::text) ORDER BY r.period_start), '[]'::jsonb) INTO v_statements
  FROM public.accounting_records r
  JOIN public.accounting_sources x ON x.id = r.source_id AND x.provider_account_id IS NOT NULL
  WHERE r.nature = 'document_confirmed_expense' AND r.period_start >= m_first AND r.period_start <= m_last
    AND NOT r.is_void AND NOT EXISTS (SELECT 1 FROM public.accounting_records c WHERE c.corrects_id = r.id);

  -- Manual expenses of the period that are not fully paid.
  SELECT coalesce(jsonb_agg(jsonb_build_object('currency', g.currency, 'amount', g.amt::text, 'count', g.n)), '[]'::jsonb) INTO v_outstanding
  FROM (
    SELECT e.currency, sum(e.amount - e.paid) AS amt, count(*) AS n
    FROM (SELECT r.currency, r.amount, public.accounting_record_paid(r.id) AS paid
            FROM public.accounting_records r
           WHERE r.nature = 'document_confirmed_expense' AND r.origin = 'manual' AND r.amount IS NOT NULL
             AND r.occurred_at >= ts_from AND r.occurred_at < ts_to
             AND (p_department IS NULL OR (f_none AND r.department_id IS NULL) OR r.department_id = f_dept)
             AND NOT r.is_void AND NOT EXISTS (SELECT 1 FROM public.accounting_records c WHERE c.corrects_id = r.id)) e
    WHERE e.amount > e.paid GROUP BY e.currency) g;

  -- Days of the months the period cuts: only there a monthly figure would say more than the period holds.
  SELECT coalesce(jsonb_agg(jsonb_build_object('accountId', x.account_id, 'day', x.day, 'currency', x.currency,
      'reportedOps', x.reported_ops::text, 'estimatedOps', x.estimated_ops::text, 'opsCount', x.ops_count,
      'unknownOps', x.unknown_ops, 'otherOps', x.other_ops) ORDER BY x.day, x.account_id), '[]'::jsonb) INTO v_days
  FROM public.accounting_provider_days x
  WHERE x.time_zone = s.time_zone AND x.day BETWEEN v_from AND v_to
    AND (date_trunc('month', x.day)::date < v_from OR (date_trunc('month', x.day) + interval '1 month' - interval '1 day')::date > v_to);

  -- Provider totals that touch the period, each with the time it really covers.
  SELECT coalesce(jsonb_agg(jsonb_build_object('accountId', x.account_id, 'from', x.period_from, 'to', x.period_to,
      'amount', x.amount::text, 'currency', x.currency,
      'inside', (x.period_from >= ts_from AND x.period_to <= ts_to),
      'firstMonth', date_trunc('month', x.period_from AT TIME ZONE s.time_zone)::date,
      'lastMonth', date_trunc('month', (x.period_to - interval '1 microsecond') AT TIME ZONE s.time_zone)::date) ORDER BY x.period_from, x.id), '[]'::jsonb) INTO v_totals
  FROM (SELECT * FROM public.provider_finance_expense_summaries y
         WHERE y.cancelled_at IS NULL AND y.period_to > ts_from AND y.period_from < ts_to ORDER BY y.period_from, y.id LIMIT 2001) x;

  -- The accounting class of each provider account, with the month each one applies from.
  SELECT coalesce(jsonb_agg(jsonb_build_object('accountId', x.account_id, 'categoryId', x.category_id, 'departmentId', x.department_id,
      'from', x.effective_from, 'createdAt', x.created_at) ORDER BY x.effective_from, x.created_at), '[]'::jsonb) INTO v_classes
  FROM (SELECT * FROM public.accounting_provider_classes ORDER BY effective_from DESC, created_at DESC LIMIT 5000) x;

  RETURN jsonb_build_object('ok', true, 'period', p_period, 'from', v_from, 'to', v_to, 'today', rng->'today',
    'byDay', (v_to - v_from) <= 62, 'timeZone', s.time_zone, 'reportingCurrency', s.reporting_currency, 'ready', v_ready,
    'firstMonth', m_first, 'lastMonth', m_last,
    'wholeMonths', (v_from = m_first AND v_to = (m_last + interval '1 month' - interval '1 day')::date),
    'rows', v_rows, 'series', v_series, 'sources', v_sources, 'categories', v_categories, 'accounts', v_accounts,
    'topups', v_topups, 'months', v_months, 'statements', v_statements, 'outstanding', v_outstanding,
    'departments', v_departments, 'department', p_department,
    'days', v_days, 'providerTotals', v_totals, 'classes', v_classes);
END $$;

-- ===== 10. Reconciliation: what lies between a recorded balance and the month's edge =====
CREATE OR REPLACE FUNCTION public.accounting_reconciliation(p_actor uuid, p_account uuid, p_month date, p_engines jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  zone text;
  m date;
  m_from timestamptz;
  m_to timestamptz;
  a public.provider_finance_accounts;
  o_amount numeric; o_at timestamptz; o_kind text;
  c_amount numeric; c_at timestamptz; c_kind text;
  t_end timestamptz;
  v_month jsonb;
  v_span jsonb;
  v_topups jsonb;
  v_adjust jsonb;
  v_span_topups numeric;
  v_span_adjust numeric;
  v_statement jsonb;
  v_history jsonb;
  st uuid;
  g_from timestamptz;
  g_to timestamptz;
  v_ogap jsonb;
  v_cgap jsonb;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'view_expenses') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  SELECT s.time_zone INTO zone FROM public.accounting_settings s WHERE s.id;
  SELECT * INTO a FROM public.provider_finance_accounts x WHERE x.id = p_account;
  IF NOT FOUND OR p_month IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  m := date_trunc('month', p_month)::date;
  IF m < DATE '2020-01-01' OR m > (now() AT TIME ZONE zone)::date THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_month');
  END IF;
  m_from := m::timestamp AT TIME ZONE zone;
  m_to := (m + interval '1 month')::timestamp AT TIME ZONE zone;

  SELECT r.amount, r.observed_at, r.kind INTO o_amount, o_at, o_kind FROM public.provider_finance_readings r
   WHERE r.account_id = p_account AND r.kind IN ('manual','reported') AND r.amount IS NOT NULL AND r.currency = a.currency
     AND r.observed_at >= m_from - interval '3 days' AND r.observed_at <= m_from + interval '3 days'
   ORDER BY abs(extract(epoch FROM (r.observed_at - m_from))), r.created_at DESC LIMIT 1;
  SELECT r.amount, r.observed_at, r.kind INTO c_amount, c_at, c_kind FROM public.provider_finance_readings r
   WHERE r.account_id = p_account AND r.kind IN ('manual','reported') AND r.amount IS NOT NULL AND r.currency = a.currency
     AND r.observed_at >= m_to - interval '3 days' AND r.observed_at <= m_to + interval '3 days'
     AND (o_at IS NULL OR r.observed_at > o_at)
   ORDER BY abs(extract(epoch FROM (r.observed_at - m_to))), r.created_at DESC LIMIT 1;
  t_end := coalesce(c_at, m_to);

  -- What was recorded between this balance and the month's edge: without it a nearby balance is only nearby.
  IF o_at IS NOT NULL THEN
    g_from := least(o_at, m_from); g_to := greatest(o_at, m_from);
    SELECT jsonb_build_object('before', o_at < m_from, 'edge', m_from,
        'usage', (SELECT jsonb_build_object('summaries', u.summaries::text, 'summariesCount', u.summaries_count,
            'summariesOther', u.summaries_other, 'reportedOps', u.reported_ops::text, 'estimatedOps', u.estimated_ops::text,
            'opsCount', u.ops_count, 'unknownOps', u.unknown_ops, 'otherOps', u.other_ops)
          FROM public.accounting_provider_usage(p_account, g_from, g_to, p_engines) u),
        'topups', (SELECT coalesce(sum(x.amount) FILTER (WHERE x.currency = a.currency), 0)::text FROM public.provider_finance_topups x
          WHERE x.account_id = p_account AND x.cancelled_at IS NULL AND x.occurred_at > g_from AND x.occurred_at <= g_to),
        'adjustments', (SELECT coalesce(sum(x.amount) FILTER (WHERE x.currency = a.currency), 0)::text FROM public.provider_finance_adjustments x
          WHERE x.account_id = p_account AND x.effective_at > g_from AND x.effective_at <= g_to),
        'movements', (SELECT count(*) FROM public.provider_finance_topups x
          WHERE x.account_id = p_account AND x.cancelled_at IS NULL AND x.occurred_at > g_from AND x.occurred_at <= g_to)
          + (SELECT count(*) FROM public.provider_finance_adjustments x
          WHERE x.account_id = p_account AND x.effective_at > g_from AND x.effective_at <= g_to),
        'otherCurrency', (SELECT count(*) FROM public.provider_finance_topups x
          WHERE x.account_id = p_account AND x.cancelled_at IS NULL AND x.currency <> a.currency AND x.occurred_at > g_from AND x.occurred_at <= g_to)
          + (SELECT count(*) FROM public.provider_finance_adjustments x
          WHERE x.account_id = p_account AND x.currency <> a.currency AND x.effective_at > g_from AND x.effective_at <= g_to)) INTO v_ogap;
  END IF;

  -- What was recorded between this balance and the month's edge: without it a nearby balance is only nearby.
  IF c_at IS NOT NULL THEN
    g_from := least(c_at, m_to); g_to := greatest(c_at, m_to);
    SELECT jsonb_build_object('before', c_at < m_to, 'edge', m_to,
        'usage', (SELECT jsonb_build_object('summaries', u.summaries::text, 'summariesCount', u.summaries_count,
            'summariesOther', u.summaries_other, 'reportedOps', u.reported_ops::text, 'estimatedOps', u.estimated_ops::text,
            'opsCount', u.ops_count, 'unknownOps', u.unknown_ops, 'otherOps', u.other_ops)
          FROM public.accounting_provider_usage(p_account, g_from, g_to, p_engines) u),
        'topups', (SELECT coalesce(sum(x.amount) FILTER (WHERE x.currency = a.currency), 0)::text FROM public.provider_finance_topups x
          WHERE x.account_id = p_account AND x.cancelled_at IS NULL AND x.occurred_at > g_from AND x.occurred_at <= g_to),
        'adjustments', (SELECT coalesce(sum(x.amount) FILTER (WHERE x.currency = a.currency), 0)::text FROM public.provider_finance_adjustments x
          WHERE x.account_id = p_account AND x.effective_at > g_from AND x.effective_at <= g_to),
        'movements', (SELECT count(*) FROM public.provider_finance_topups x
          WHERE x.account_id = p_account AND x.cancelled_at IS NULL AND x.occurred_at > g_from AND x.occurred_at <= g_to)
          + (SELECT count(*) FROM public.provider_finance_adjustments x
          WHERE x.account_id = p_account AND x.effective_at > g_from AND x.effective_at <= g_to),
        'otherCurrency', (SELECT count(*) FROM public.provider_finance_topups x
          WHERE x.account_id = p_account AND x.cancelled_at IS NULL AND x.currency <> a.currency AND x.occurred_at > g_from AND x.occurred_at <= g_to)
          + (SELECT count(*) FROM public.provider_finance_adjustments x
          WHERE x.account_id = p_account AND x.currency <> a.currency AND x.effective_at > g_from AND x.effective_at <= g_to)) INTO v_cgap;
  END IF;

  SELECT jsonb_build_object('summaries', u.summaries::text, 'summariesCount', u.summaries_count,
      'summariesOther', u.summaries_other, 'reportedOps', u.reported_ops::text, 'estimatedOps', u.estimated_ops::text,
      'opsCount', u.ops_count, 'unknownOps', u.unknown_ops, 'otherOps', u.other_ops) INTO v_month FROM public.accounting_provider_usage(p_account, m_from, m_to, p_engines) u;
  IF o_at IS NOT NULL THEN
    SELECT jsonb_build_object('summaries', u.summaries::text, 'summariesCount', u.summaries_count,
      'summariesOther', u.summaries_other, 'reportedOps', u.reported_ops::text, 'estimatedOps', u.estimated_ops::text,
      'opsCount', u.ops_count, 'unknownOps', u.unknown_ops, 'otherOps', u.other_ops) INTO v_span FROM public.accounting_provider_usage(p_account, o_at, t_end, p_engines) u;
    SELECT coalesce(sum(x.amount), 0) INTO v_span_topups FROM public.provider_finance_topups x
     WHERE x.account_id = p_account AND x.cancelled_at IS NULL AND x.currency = a.currency AND x.occurred_at > o_at AND x.occurred_at <= t_end;
    SELECT coalesce(sum(x.amount), 0) INTO v_span_adjust FROM public.provider_finance_adjustments x
     WHERE x.account_id = p_account AND x.currency = a.currency AND x.effective_at > o_at AND x.effective_at <= t_end;
  END IF;

  SELECT jsonb_build_object('amount', (sum(x.amount) FILTER (WHERE x.currency = a.currency))::text,
      'count', count(*) FILTER (WHERE x.currency = a.currency), 'other', count(*) FILTER (WHERE x.currency <> a.currency)) INTO v_topups
    FROM public.provider_finance_topups x
   WHERE x.account_id = p_account AND x.cancelled_at IS NULL AND x.occurred_at >= m_from AND x.occurred_at < m_to;
  SELECT jsonb_build_object('amount', (sum(x.amount) FILTER (WHERE x.currency = a.currency))::text,
      'count', count(*) FILTER (WHERE x.currency = a.currency), 'other', count(*) FILTER (WHERE x.currency <> a.currency)) INTO v_adjust
    FROM public.provider_finance_adjustments x
   WHERE x.account_id = p_account AND x.effective_at >= m_from AND x.effective_at < m_to;

  st := public.accounting_statement_in_force(p_account, m);
  SELECT jsonb_build_object('id', r.id, 'amount', r.amount::text, 'currency', r.currency, 'reference', r.source_ref,
      'documentDate', r.document_date, 'note', r.note, 'confirmedAt', r.created_at, 'confirmedBy', u.email,
      'isCorrection', r.corrects_id IS NOT NULL, 'paid', public.accounting_record_paid(r.id)::text) INTO v_statement
    FROM public.accounting_records r LEFT JOIN auth.users u ON u.id = r.created_by WHERE r.id = st;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'amount', r.amount::text, 'currency', r.currency, 'reference', r.source_ref,
      'documentDate', r.document_date, 'isVoid', r.is_void, 'reason', r.reason, 'correctsId', r.corrects_id,
      'createdAt', r.created_at, 'createdBy', u.email) ORDER BY r.created_at DESC), '[]'::jsonb) INTO v_history
    FROM (SELECT x.* FROM public.accounting_records x JOIN public.accounting_sources s ON s.id = x.source_id
           WHERE s.provider_account_id = p_account AND x.period_start = m AND x.nature = 'document_confirmed_expense'
           ORDER BY x.created_at DESC LIMIT 50) r
    LEFT JOIN auth.users u ON u.id = r.created_by;

  RETURN jsonb_build_object('ok', true, 'timeZone', zone, 'month', m, 'monthFrom', m_from, 'monthTo', m_to,
    'account', jsonb_build_object('id', a.id, 'providerName', a.provider_name, 'serviceName', a.service_name, 'currency', a.currency,
      'billingMethod', a.billing_method, 'monitoring', a.monitoring),
    'opening', CASE WHEN o_at IS NULL THEN NULL ELSE jsonb_build_object('amount', o_amount::text, 'at', o_at, 'kind', o_kind) END,
    'closing', CASE WHEN c_at IS NULL THEN NULL ELSE jsonb_build_object('amount', c_amount::text, 'at', c_at, 'kind', c_kind) END,
    'topups', v_topups, 'adjustments', v_adjust,
    'usage', v_month,
    'span', CASE WHEN o_at IS NULL THEN NULL ELSE jsonb_build_object('until', t_end, 'topups', v_span_topups::text,
      'adjustments', v_span_adjust::text, 'usage', v_span) END,
    'statement', v_statement, 'history', v_history, 'openingGap', v_ogap, 'closingGap', v_cgap);
END $$;

-- ===== 11. Completed charity collections can be found by number =====
DROP FUNCTION public.accounting_charity_collections(uuid, integer, integer);
CREATE FUNCTION public.accounting_charity_collections(p_actor uuid, p_limit integer, p_offset integer, p_search text) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  lim integer := least(greatest(coalesce(p_limit, 20), 1), 100);
  skip integer := greatest(coalesce(p_offset, 0), 0);
  v_rows jsonb;
  v_total bigint;
  q text := nullif(btrim(coalesce(p_search, '')), '');
  v_num integer;
BEGIN
  -- The search is by the collection's number; anything else finds nothing.
  IF q ~ '^[0-9]{1,9}$' THEN v_num := q::integer; END IF;
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'view_charity') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  SELECT count(*) INTO v_total FROM public.charity_collections c WHERE c.status <> 'active' AND (q IS NULL OR c.number = v_num);
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'number', c.number, 'status', c.status,
      'collectedCredits', c.collected_credits, 'equivalent', c.amount_eur::text, 'transferredCredits', c.transferred_credits,
      'closedAt', c.closed_at,
      'confirmations', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'credits', k.credits, 'confirmedAt', k.confirmed_at,
            'reportId', k.report_id, 'reportPublished', rp.published IS NOT NULL,
            'foundation', nullif(coalesce(rp.published->>'foundation', rp.content->>'foundation'), ''),
            'correctedAt', x.corrected_at,
            'linked', (SELECT count(*) FROM public.accounting_charity_associations a JOIN public.accounting_records r ON r.id = a.record_id
                        WHERE a.confirmation_id = k.id AND NOT r.is_void
                          AND NOT EXISTS (SELECT 1 FROM public.accounting_records z WHERE z.corrects_id = r.id)))
            ORDER BY k.confirmed_at, k.id), '[]'::jsonb)
          FROM public.charity_transfer_confirmations k
          LEFT JOIN public.charity_reports rp ON rp.id = k.report_id
          LEFT JOIN public.charity_transfer_corrections x ON x.confirmation_id = k.id
         WHERE k.collection_id = c.id),
      'money', (SELECT coalesce(jsonb_agg(jsonb_build_object('currency', g.currency, 'amount', g.amt::text, 'count', g.n)), '[]'::jsonb)
          FROM (SELECT r.currency, sum(a.amount) AS amt, count(*) AS n
                  FROM public.accounting_charity_allocations a JOIN public.accounting_records r ON r.id = a.record_id
                 WHERE a.collection_id = c.id AND NOT r.is_void
                   AND NOT EXISTS (SELECT 1 FROM public.accounting_records z WHERE z.corrects_id = r.id)
                 GROUP BY r.currency) g))
      ORDER BY c.number DESC), '[]'::jsonb) INTO v_rows
  FROM (SELECT * FROM public.charity_collections x WHERE x.status <> 'active' AND (q IS NULL OR x.number = v_num)
         ORDER BY x.number DESC LIMIT lim OFFSET skip) c;
  RETURN jsonb_build_object('ok', true, 'rows', v_rows, 'total', v_total, 'limit', lim, 'offset', skip);
END $$;

REVOKE ALL ON FUNCTION public.accounting_record_conversion(uuid), public.accounting_totals_convert(public.accounting_records, numeric, integer, text), public.accounting_conversion_set(uuid, uuid, jsonb), public.accounting_conversion_get(uuid, uuid), public.accounting_period_cells(text, date, date, text[]), public.accounting_provider_classify(uuid, uuid, jsonb), public.accounting_credit_consolidate(uuid, date), public.accounting_credit_summary(uuid, date, date), public.accounting_records_undocumented(uuid, date, date), public.accounting_report_export_log(uuid, jsonb), public.accounting_charity_collections(uuid, integer, integer, text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accounting_record_conversion(uuid), public.accounting_totals_convert(public.accounting_records, numeric, integer, text), public.accounting_conversion_set(uuid, uuid, jsonb), public.accounting_conversion_get(uuid, uuid), public.accounting_period_cells(text, date, date, text[]), public.accounting_provider_classify(uuid, uuid, jsonb), public.accounting_credit_consolidate(uuid, date), public.accounting_credit_summary(uuid, date, date), public.accounting_records_undocumented(uuid, date, date), public.accounting_report_export_log(uuid, jsonb), public.accounting_charity_collections(uuid, integer, integer, text) TO service_role;
