-- Project Joy Accounting, stage 3 (Order 35.2): Expenses and the connection to Provider Finance.
-- Provider accounts, balances, top-ups, expense totals and corrections are READ from Provider Finance as
-- they are; nothing is copied, imported or recalculated there. Accounting adds only what it alone keeps:
-- confirmed monthly statements, manual business expenses and their payments, and a monthly consolidation.

-- ===== Permission =====
CREATE OR REPLACE FUNCTION public.accounting_perms() RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT ARRAY['view_overview','view_income','view_income_details','view_expenses','view_expense_details','edit_records',
    'correct_records','confirm_reconciliations','view_charity','view_documents','upload_documents','export_reports',
    'use_ai_assistant','manage_settings']
$$;

-- ===== Records: the period a statement covers and the date of its document =====
ALTER TABLE public.accounting_records
  ADD COLUMN period_start date,
  ADD COLUMN period_end date,
  ADD COLUMN document_date date,
  ADD CONSTRAINT accounting_records_period CHECK ((period_start IS NULL) = (period_end IS NULL) AND (period_start IS NULL OR period_end >= period_start));
COMMENT ON COLUMN public.accounting_records.period_start IS 'First day of the period a provider statement or invoice covers; NULL for a record of one moment.';
COMMENT ON COLUMN public.accounting_records.document_date IS 'Date written on the invoice or statement. No document is stored or verified by this field.';
CREATE INDEX accounting_records_period ON public.accounting_records (source_id, period_start) WHERE period_start IS NOT NULL;

CREATE OR REPLACE FUNCTION public.accounting_record_add(p_actor uuid, p_value jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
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
    OR (nullif(p_value->>'correctsId', '') IS NOT NULL AND public.accounting_can(p_actor, 'correct_records'))
    OR (nullif(p_value->>'periodStart', '') IS NOT NULL AND public.accounting_can(p_actor, 'confirm_reconciliations'));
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
    rec.period_start := nullif(p_value->>'periodStart', '')::date;
    rec.period_end := nullif(p_value->>'periodEnd', '')::date;
    rec.document_date := nullif(p_value->>'documentDate', '')::date;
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
      exchange_rate_source, corrects_id, note, tax_amount, is_void, reason, relates_to, customer_id,
      period_start, period_end, document_date, created_by)
    VALUES (rec.nature, rec.category_id, rec.source_id, rec.source_ref, rec.import_key, rec.amount, rec.currency, rec.credits,
      rec.occurred_at, rec.origin, rec.confirmation, rec.reporting_amount, rec.reporting_currency, rec.exchange_rate,
      rec.exchange_rate_date, rec.exchange_rate_source, rec.corrects_id, rec.note, rec.tax_amount, rec.is_void, rec.reason,
      rec.relates_to, rec.customer_id, rec.period_start, rec.period_end, rec.document_date, p_actor)
    RETURNING id INTO found_id;
  EXCEPTION
    WHEN check_violation OR not_null_violation OR foreign_key_violation THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid');
    WHEN unique_violation THEN
      RETURN jsonb_build_object('ok', false, 'error', 'conflict');
  END;
  RETURN jsonb_build_object('ok', true, 'id', found_id, 'duplicate', false);
END $function$;

CREATE OR REPLACE FUNCTION public.accounting_record_snapshot(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT jsonb_build_object('nature', r.nature, 'source_id', r.source_id, 'category_id', r.category_id, 'amount', r.amount,
    'currency', r.currency, 'occurred_at', r.occurred_at, 'source_ref', r.source_ref, 'note', r.note, 'origin', r.origin,
    'corrects_id', r.corrects_id, 'is_void', r.is_void, 'reason', r.reason, 'relates_to', r.relates_to,
    'period_start', r.period_start, 'period_end', r.period_end, 'document_date', r.document_date)
  FROM public.accounting_records r WHERE r.id = p_id
$$;

-- A record in force: not a cancellation and not corrected by a later record.
CREATE FUNCTION public.accounting_record_in_force(p_id uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.accounting_records r WHERE r.id = p_id AND NOT r.is_void
    AND NOT EXISTS (SELECT 1 FROM public.accounting_records c WHERE c.corrects_id = r.id))
$$;
-- What was actually paid towards an expense: its payments in force.
CREATE FUNCTION public.accounting_record_paid(p_id uuid) RETURNS numeric
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT coalesce(sum(p.amount), 0) FROM public.accounting_records p
   WHERE p.relates_to = p_id AND p.nature = 'monetary_payment' AND NOT p.is_void
     AND NOT EXISTS (SELECT 1 FROM public.accounting_records c WHERE c.corrects_id = p.id)
$$;

-- The reporting period in the accounting time zone: its first day, its last day and today.
CREATE FUNCTION public.accounting_period_range(p_period text, p_from date, p_to date) RETURNS jsonb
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

-- ===== Provider Finance accounts as accounting sources =====
-- Every provider account, existing or future, is an accounting source by its own identifier. The source
-- row is made the first time Accounting keeps a record for the account; nothing is registered twice.
CREATE FUNCTION public.accounting_provider_source(p_account uuid) RETURNS uuid
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  sid uuid;
  a public.provider_finance_accounts;
  nm text;
BEGIN
  SELECT * INTO a FROM public.provider_finance_accounts x WHERE x.id = p_account;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('accounting_provider_source:' || p_account::text, 0));
  SELECT s.id INTO sid FROM public.accounting_sources s WHERE s.provider_account_id = p_account;
  IF sid IS NOT NULL THEN RETURN sid; END IF;
  nm := left(a.provider_name || ' — ' || a.service_name, 80);
  IF EXISTS (SELECT 1 FROM public.accounting_sources s WHERE s.source_type = 'provider' AND lower(btrim(s.name)) = lower(btrim(nm))) THEN
    nm := left(nm, 70) || ' ' || left(p_account::text, 8);
  END IF;
  INSERT INTO public.accounting_sources (source_type, name, provider_account_id) VALUES ('provider', nm, p_account) RETURNING id INTO sid;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (NULL, 'accounting.source_created', 'accounting_source', sid::text, NULL,
    jsonb_build_object('source_type', 'provider', 'name', nm, 'provider_account_id', p_account, 'active', true));
  RETURN sid;
END $$;

-- What Provider Finance holds about consumption between two moments, per account, in the account's own
-- currency: provider expense totals, and the operations those totals do not cover, kept apart by basis
-- (stated by the provider, estimated, unknown). An operation inside a total is detail of that total and is
-- left out, exactly as Provider Finance itself does. Nothing is stored and nothing is asked from a provider.
CREATE FUNCTION public.accounting_provider_usage(p_account uuid, p_from timestamptz, p_to timestamptz, p_engines jsonb)
RETURNS TABLE (account_id uuid, summaries numeric, summaries_count bigint, summaries_other bigint,
  reported_ops numeric, estimated_ops numeric, ops_count bigint, unknown_ops bigint, other_ops bigint)
LANGUAGE sql STABLE SET search_path = public AS $$
  WITH acct AS MATERIALIZED (
    SELECT * FROM public.provider_finance_operation_accounts()
  ), ops AS MATERIALIZED (
    SELECT acct.account_id AS acc, o.at, o.basis, o.amount, o.currency
      FROM public.provider_finance_operation_costs(p_engines, p_from, p_to) o
      JOIN acct ON acct.provider_key = o.provider_key
     WHERE acct.account_id IS NOT NULL AND (p_account IS NULL OR acct.account_id = p_account)
  )
  SELECT a.id, s.amount, s.n, s.other, o.reported, o.estimated, o.n, o.unknown, o.other
    FROM public.provider_finance_accounts a
    CROSS JOIN LATERAL (
      SELECT sum(x.amount) FILTER (WHERE x.currency = a.currency) AS amount,
             count(*) FILTER (WHERE x.currency = a.currency) AS n, count(*) FILTER (WHERE x.currency <> a.currency) AS other
        FROM public.provider_finance_expense_summaries x
       WHERE x.account_id = a.id AND x.cancelled_at IS NULL AND x.period_from >= p_from AND x.period_from < p_to) s
    CROSS JOIN LATERAL (
      SELECT sum(x.amount) FILTER (WHERE x.basis = 'reported' AND x.amount IS NOT NULL AND x.currency = a.currency) AS reported,
             sum(x.amount) FILTER (WHERE x.basis = 'estimated' AND x.amount IS NOT NULL AND x.currency = a.currency) AS estimated,
             count(*) AS n, count(*) FILTER (WHERE x.amount IS NULL) AS unknown,
             count(*) FILTER (WHERE x.amount IS NOT NULL AND x.currency IS DISTINCT FROM a.currency) AS other
        FROM ops x
       WHERE x.acc = a.id
         AND NOT EXISTS (SELECT 1 FROM public.provider_finance_expense_summaries y
                          WHERE y.account_id = a.id AND y.cancelled_at IS NULL AND x.at >= y.period_from AND x.at < y.period_to)) o
   WHERE p_account IS NULL OR a.id = p_account
$$;

-- The monthly consolidation: one row per provider account and month, so that the Expenses page never
-- adds up single operations. It is refreshed on request, one month at a time.
CREATE TABLE public.accounting_provider_months (
  account_id uuid NOT NULL REFERENCES public.provider_finance_accounts(id),
  month date NOT NULL CHECK (month = date_trunc('month', month)::date),
  time_zone text NOT NULL,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  summaries numeric,
  summaries_count bigint NOT NULL DEFAULT 0,
  summaries_other bigint NOT NULL DEFAULT 0,
  reported_ops numeric,
  estimated_ops numeric,
  ops_count bigint NOT NULL DEFAULT 0,
  unknown_ops bigint NOT NULL DEFAULT 0,
  other_ops bigint NOT NULL DEFAULT 0,
  computed_at timestamptz NOT NULL DEFAULT now(),
  computed_by uuid,
  PRIMARY KEY (account_id, month)
);
COMMENT ON TABLE public.accounting_provider_months IS 'Consolidated consumption of each provider account per month, read from Provider Finance. Derived data: it can be rebuilt at any time.';
CREATE INDEX accounting_provider_months_month ON public.accounting_provider_months (month);
ALTER TABLE public.accounting_provider_months ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.accounting_provider_months FROM public, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.accounting_provider_months TO service_role;

-- Refreshes the consolidation of one month for every provider account. No actor = the site's own run.
CREATE FUNCTION public.accounting_provider_consolidate(p_actor uuid, p_month date, p_engines jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  zone text;
  m date;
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
  INSERT INTO public.accounting_provider_months AS t (account_id, month, time_zone, currency, summaries, summaries_count, summaries_other,
    reported_ops, estimated_ops, ops_count, unknown_ops, other_ops, computed_at, computed_by)
  SELECT u.account_id, m, zone, a.currency, u.summaries, u.summaries_count, u.summaries_other,
    u.reported_ops, u.estimated_ops, u.ops_count, u.unknown_ops, u.other_ops, now(), p_actor
  FROM public.accounting_provider_usage(NULL, (m::timestamp AT TIME ZONE zone), ((m + interval '1 month')::timestamp AT TIME ZONE zone), p_engines) u
  JOIN public.provider_finance_accounts a ON a.id = u.account_id
  ON CONFLICT (account_id, month) DO UPDATE SET time_zone = EXCLUDED.time_zone, currency = EXCLUDED.currency,
    summaries = EXCLUDED.summaries, summaries_count = EXCLUDED.summaries_count, summaries_other = EXCLUDED.summaries_other,
    reported_ops = EXCLUDED.reported_ops, estimated_ops = EXCLUDED.estimated_ops, ops_count = EXCLUDED.ops_count,
    unknown_ops = EXCLUDED.unknown_ops, other_ops = EXCLUDED.other_ops, computed_at = EXCLUDED.computed_at, computed_by = EXCLUDED.computed_by;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN jsonb_build_object('ok', true, 'accounts', n, 'month', m);
END $$;

-- ===== Manual business expenses =====
CREATE FUNCTION public.accounting_expense_normalize(p_value jsonb, p_zone text) RETURNS jsonb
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
  -- A provider account's expenses come from Provider Finance and its statements; a payment system's
  -- records come from its connection. A hand-made expense there would count the same money twice.
  IF EXISTS (SELECT 1 FROM public.accounting_sources s WHERE s.id = v_source AND s.provider_account_id IS NOT NULL)
     OR EXISTS (SELECT 1 FROM public.accounting_connections c WHERE c.source_id = v_source) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'source_automatic');
  END IF;
  IF v_category IS NULL OR NOT EXISTS (SELECT 1 FROM public.accounting_categories c
       WHERE c.id = v_category AND c.active AND c.kind = 'expense') THEN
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
    'occurredAt', ((v_day::timestamp + interval '12 hours') AT TIME ZONE p_zone), 'documentDate', v_day, 'sourceRef', v_ref, 'note', v_note);
END $$;

-- A day entered by a person as a moment in the accounting time zone; NULL when it is not a usable day.
CREATE FUNCTION public.accounting_day_moment(p_day text, p_zone text) RETURNS timestamptz
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  d date;
BEGIN
  IF coalesce(p_day, '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RETURN NULL; END IF;
  BEGIN
    d := p_day::date;
  EXCEPTION WHEN others THEN
    RETURN NULL;
  END;
  IF d > (now() AT TIME ZONE p_zone)::date + 1 OR d < DATE '2000-01-01' THEN RETURN NULL; END IF;
  RETURN (d::timestamp + interval '12 hours') AT TIME ZONE p_zone;
END $$;

-- Records an expense (an invoice or another expense document) and, when it is already paid, its payment
-- as a second, linked record. The expense is the cost; the payment is the money that left. They are
-- different kinds of record and are never added together, so one expense is never counted twice.
CREATE FUNCTION public.accounting_expense_add(p_actor uuid, p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  zone text;
  n jsonb;
  res jsonb;
  pay jsonb;
  k text;
  paid boolean;
  pay_at timestamptz;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'edit_records') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  SELECT s.time_zone INTO zone FROM public.accounting_settings s WHERE s.id;
  n := public.accounting_expense_normalize(p_value, zone);
  IF NOT coalesce((n->>'ok')::boolean, false) THEN
    RETURN n;
  END IF;
  k := lower(coalesce(p_value->>'clientKey', ''));
  IF k !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR jsonb_typeof(p_value->'paid') IS DISTINCT FROM 'boolean' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  paid := (p_value->>'paid')::boolean;
  IF paid THEN
    pay_at := public.accounting_day_moment(p_value->>'paymentDate', zone);
    IF pay_at IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_payment_date');
    END IF;
  END IF;
  res := public.accounting_record_add(p_actor, (n - 'ok') || jsonb_build_object(
    'nature', 'document_confirmed_expense', 'importKey', 'manual:' || k, 'origin', 'manual', 'confirmation', 'confirmed'));
  IF NOT coalesce((res->>'ok')::boolean, false) OR coalesce((res->>'duplicate')::boolean, false) THEN
    RETURN res;
  END IF;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'accounting.expense_recorded', 'accounting_record', res->>'id', NULL, public.accounting_record_snapshot((res->>'id')::uuid));
  IF paid THEN
    pay := public.accounting_record_add(p_actor, jsonb_build_object(
      'nature', 'monetary_payment', 'sourceId', n->>'sourceId', 'categoryId', n->>'categoryId', 'amount', n->'amount',
      'currency', n->>'currency', 'occurredAt', pay_at, 'sourceRef', n->>'sourceRef', 'importKey', 'manual:' || k || ':payment',
      'origin', 'manual', 'confirmation', 'confirmed', 'relatesTo', res->>'id'));
    IF NOT coalesce((pay->>'ok')::boolean, false) THEN
      RAISE EXCEPTION 'accounting expense payment could not be recorded';
    END IF;
    INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
    VALUES (p_actor, 'accounting.payment_recorded', 'accounting_record', pay->>'id', NULL, public.accounting_record_snapshot((pay->>'id')::uuid));
  END IF;
  RETURN res;
END $$;

-- Records a payment made for an expense or a provider statement recorded earlier. The payment can never
-- exceed what is still unpaid, so an invoice and its payments stay one expense.
CREATE FUNCTION public.accounting_expense_pay(p_actor uuid, p_record uuid, p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  zone text;
  e public.accounting_records;
  amt numeric;
  pay_at timestamptz;
  ref text;
  k text;
  res jsonb;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'edit_records') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_record IS NULL OR p_value IS NULL OR jsonb_typeof(p_value) <> 'object' OR length(p_value::text) > 2000 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  k := lower(coalesce(p_value->>'clientKey', ''));
  ref := nullif(btrim(coalesce(p_value->>'reference', '')), '');
  IF k !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR length(ref) > 200 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  IF coalesce(p_value->>'amount', '') !~ '^[0-9]{1,12}(\.[0-9]{1,4})?$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_amount');
  END IF;
  amt := (p_value->>'amount')::numeric;
  SELECT s.time_zone INTO zone FROM public.accounting_settings s WHERE s.id;
  pay_at := public.accounting_day_moment(p_value->>'date', zone);
  IF pay_at IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_payment_date');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('accounting_correct:' || p_record::text, 0));
  SELECT * INTO e FROM public.accounting_records r WHERE r.id = p_record;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF e.nature <> 'document_confirmed_expense' OR e.amount IS NULL OR NOT public.accounting_record_in_force(p_record) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_payable');
  END IF;
  IF amt <= 0 OR amt > e.amount - public.accounting_record_paid(p_record) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'payment_too_large');
  END IF;
  res := public.accounting_record_add(p_actor, jsonb_build_object(
    'nature', 'monetary_payment', 'sourceId', e.source_id, 'categoryId', e.category_id, 'amount', amt, 'currency', e.currency,
    'occurredAt', pay_at, 'sourceRef', ref, 'importKey', 'payment:' || k, 'origin', 'manual', 'confirmation', 'confirmed',
    'relatesTo', p_record));
  IF coalesce((res->>'ok')::boolean, false) AND NOT coalesce((res->>'duplicate')::boolean, false) THEN
    INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
    VALUES (p_actor, 'accounting.payment_recorded', 'accounting_record', res->>'id', NULL, public.accounting_record_snapshot((res->>'id')::uuid));
  END IF;
  RETURN res;
END $$;

-- Corrects or cancels a manual expense, a payment or a confirmed provider statement by a new linked
-- record. The original stays. An expense or statement that still has payments is not corrected: its
-- payments are corrected or cancelled first, so no payment is left pointing at a replaced record.
CREATE FUNCTION public.accounting_expense_correct(p_actor uuid, p_record uuid, p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  zone text;
  orig public.accounting_records;
  n jsonb;
  res jsonb;
  why text;
  act text;
  amt numeric;
  at_moment timestamptz;
  ref text;
  note_text text;
  doc date;
  kind text;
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
  SELECT s.time_zone INTO zone FROM public.accounting_settings s WHERE s.id;
  PERFORM pg_advisory_xact_lock(hashtextextended('accounting_correct:' || p_record::text, 0));
  SELECT * INTO orig FROM public.accounting_records r WHERE r.id = p_record;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  kind := 'none';
  IF orig.nature = 'document_confirmed_expense' AND orig.period_start IS NOT NULL AND orig.origin = 'document' THEN kind := 'statement';
  ELSIF orig.nature = 'document_confirmed_expense' AND orig.origin = 'manual' THEN kind := 'expense';
  ELSIF orig.nature = 'monetary_payment' AND orig.origin = 'manual' THEN kind := 'payment';
  END IF;
  IF kind = 'none' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_manual');
  END IF;
  IF orig.is_void THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_cancelled');
  END IF;
  IF EXISTS (SELECT 1 FROM public.accounting_records c WHERE c.corrects_id = p_record) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_corrected');
  END IF;
  IF kind <> 'payment' AND public.accounting_record_paid(p_record) > 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'has_payments');
  END IF;

  -- What every correction keeps from the original.
  n := jsonb_build_object('nature', orig.nature, 'origin', orig.origin, 'confirmation', orig.confirmation,
    'sourceId', orig.source_id, 'categoryId', orig.category_id, 'amount', orig.amount, 'currency', orig.currency,
    'occurredAt', orig.occurred_at, 'sourceRef', orig.source_ref, 'note', orig.note, 'relatesTo', orig.relates_to,
    'periodStart', orig.period_start, 'periodEnd', orig.period_end, 'documentDate', orig.document_date);
  IF act = 'cancel' THEN
    n := n || jsonb_build_object('isVoid', true, 'note', NULL);
  ELSIF kind = 'expense' THEN
    res := public.accounting_expense_normalize(p_value, zone);
    IF NOT coalesce((res->>'ok')::boolean, false) THEN
      RETURN res;
    END IF;
    n := n || (res - 'ok');
  ELSE
    -- A payment or a statement keeps its source, category and link; amount, dates, reference and note may change.
    IF coalesce(p_value->>'amount', '') !~ '^[0-9]{1,12}(\.[0-9]{1,4})?$' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_amount');
    END IF;
    amt := (p_value->>'amount')::numeric;
    ref := nullif(btrim(coalesce(p_value->>'reference', '')), '');
    note_text := nullif(btrim(coalesce(p_value->>'note', '')), '');
    IF length(ref) > 200 OR length(note_text) > 1000 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid');
    END IF;
    IF kind = 'payment' THEN
      at_moment := public.accounting_day_moment(p_value->>'date', zone);
      IF at_moment IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'error', 'invalid_payment_date');
      END IF;
      IF amt <= 0 OR (orig.relates_to IS NOT NULL AND amt > (SELECT e.amount FROM public.accounting_records e WHERE e.id = orig.relates_to)
           - public.accounting_record_paid(orig.relates_to) + orig.amount) THEN
        RETURN jsonb_build_object('ok', false, 'error', 'payment_too_large');
      END IF;
      n := n || jsonb_build_object('amount', amt, 'occurredAt', at_moment, 'sourceRef', ref, 'note', note_text);
    ELSE
      IF ref IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'error', 'invalid_reference');
      END IF;
      IF coalesce(p_value->>'currency', '') !~ '^[A-Z]{3}$' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'invalid_currency');
      END IF;
      IF public.accounting_day_moment(p_value->>'date', zone) IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'error', 'invalid_date');
      END IF;
      doc := (p_value->>'date')::date;
      n := n || jsonb_build_object('amount', amt, 'currency', p_value->>'currency', 'documentDate', doc, 'sourceRef', ref, 'note', note_text);
    END IF;
  END IF;
  res := public.accounting_record_add(p_actor, n || jsonb_build_object('correctsId', p_record, 'reason', why));
  IF coalesce((res->>'ok')::boolean, false) THEN
    INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
    VALUES (p_actor, 'accounting.' || kind || '_' || CASE WHEN act = 'cancel' THEN 'cancelled' ELSE 'corrected' END,
      'accounting_record', p_record::text, public.accounting_record_snapshot(p_record),
      public.accounting_record_snapshot((res->>'id')::uuid));
  ELSIF res->>'error' = 'conflict' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_corrected');
  END IF;
  RETURN res;
END $$;

-- ===== Monthly provider reconciliation =====
-- The statement in force for one provider account and month, if any.
CREATE FUNCTION public.accounting_statement_in_force(p_account uuid, p_month date) RETURNS uuid
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT r.id FROM public.accounting_records r
    JOIN public.accounting_sources s ON s.id = r.source_id
   WHERE s.provider_account_id = p_account AND r.period_start = p_month AND r.nature = 'document_confirmed_expense'
     AND NOT r.is_void AND NOT EXISTS (SELECT 1 FROM public.accounting_records c WHERE c.corrects_id = r.id)
   ORDER BY r.created_at DESC LIMIT 1
$$;

-- Confirms the actual expenses of one provider account for one month from the provider's invoice or
-- statement. One statement per account and month: a second one is refused, a wrong one is corrected.
-- Provider Finance records are not changed; the statement only points at the account and the month.
CREATE FUNCTION public.accounting_statement_confirm(p_actor uuid, p_account uuid, p_month date, p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  zone text;
  m date;
  src uuid;
  amt numeric;
  ref text;
  note_text text;
  doc date;
  k text;
  res jsonb;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'confirm_reconciliations') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_account IS NULL OR p_month IS NULL OR p_value IS NULL OR jsonb_typeof(p_value) <> 'object' OR length(p_value::text) > 3000 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  SELECT s.time_zone INTO zone FROM public.accounting_settings s WHERE s.id;
  m := date_trunc('month', p_month)::date;
  IF m < DATE '2020-01-01' OR m > (now() AT TIME ZONE zone)::date THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_month');
  END IF;
  k := lower(coalesce(p_value->>'clientKey', ''));
  ref := nullif(btrim(coalesce(p_value->>'reference', '')), '');
  note_text := nullif(btrim(coalesce(p_value->>'note', '')), '');
  IF k !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR length(note_text) > 1000 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  IF ref IS NULL OR length(ref) > 200 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_reference');
  END IF;
  IF coalesce(p_value->>'amount', '') !~ '^[0-9]{1,12}(\.[0-9]{1,4})?$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_amount');
  END IF;
  amt := (p_value->>'amount')::numeric;
  IF coalesce(p_value->>'currency', '') !~ '^[A-Z]{3}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_currency');
  END IF;
  IF public.accounting_day_moment(p_value->>'date', zone) IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_date');
  END IF;
  doc := (p_value->>'date')::date;
  src := public.accounting_provider_source(p_account);
  IF src IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'account_missing');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('accounting_statement:' || p_account::text || ':' || m::text, 0));
  IF public.accounting_statement_in_force(p_account, m) IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.accounting_records r WHERE r.source_id = src AND r.import_key = 'statement:' || k) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_confirmed');
  END IF;
  res := public.accounting_record_add(p_actor, jsonb_build_object(
    'nature', 'document_confirmed_expense', 'sourceId', src, 'amount', amt, 'currency', p_value->>'currency',
    'occurredAt', ((m::timestamp + interval '12 hours') AT TIME ZONE zone), 'sourceRef', ref, 'note', note_text,
    'importKey', 'statement:' || k, 'origin', 'document', 'confirmation', 'confirmed',
    'periodStart', m, 'periodEnd', (m + interval '1 month' - interval '1 day')::date, 'documentDate', doc));
  IF coalesce((res->>'ok')::boolean, false) AND NOT coalesce((res->>'duplicate')::boolean, false) THEN
    INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
    VALUES (p_actor, 'accounting.statement_confirmed', 'accounting_record', res->>'id', NULL,
      public.accounting_record_snapshot((res->>'id')::uuid) || jsonb_build_object('provider_account_id', p_account));
  END IF;
  RETURN res;
END $$;

-- Everything the reconciliation of one provider account and month needs, in one answer. Balances are
-- taken only when recorded within three days of the month's first or last moment; without them no
-- balance is calculated. The calculation runs between the two recorded moments, the way Provider Finance
-- calculates: opening balance + top-ups + corrections − consumption, never counting an operation that a
-- provider total already covers.
CREATE FUNCTION public.accounting_reconciliation(p_actor uuid, p_account uuid, p_month date, p_engines jsonb) RETURNS jsonb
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
    'statement', v_statement, 'history', v_history);
END $$;

-- ===== Reading Expenses =====
-- The Expenses page in one answer. Record totals come from the period totals; top-ups, balances and
-- statements are read from where they are kept; provider consumption comes from the monthly
-- consolidation. Nothing here goes through single operations.
CREATE FUNCTION public.accounting_expenses_summary(p_actor uuid, p_period text, p_from date, p_to date) RETURNS jsonb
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
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'view_expenses') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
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
      'currency', g.currency, 'confirmed', g.confirmed, 'amount', g.amt::text, 'count', g.n, 'unknown', g.unk)), '[]'::jsonb) INTO v_rows
  FROM (
    SELECT c.nature, c.source_id, c.category_id, c.currency, c.confirmed, sum(c.records_count) AS n, sum(c.unknown_count) AS unk,
      CASE WHEN sum(c.records_count - c.unknown_count) > 0 THEN sum(c.amount) END AS amt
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
    -- A statement covers its whole month; it is shown with the provider accounts, not as a day's expense.
    WHERE NOT EXISTS (SELECT 1 FROM public.accounting_sources x WHERE x.id = c.source_id AND x.provider_account_id IS NOT NULL)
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
      'unknownOps', x.unknown_ops, 'otherOps', x.other_ops, 'computedAt', x.computed_at) ORDER BY x.month, x.account_id), '[]'::jsonb) INTO v_months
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
             AND NOT r.is_void AND NOT EXISTS (SELECT 1 FROM public.accounting_records c WHERE c.corrects_id = r.id)) e
    WHERE e.amount > e.paid GROUP BY e.currency) g;

  RETURN jsonb_build_object('ok', true, 'period', p_period, 'from', v_from, 'to', v_to, 'today', rng->'today',
    'byDay', (v_to - v_from) <= 62, 'timeZone', s.time_zone, 'reportingCurrency', s.reporting_currency, 'ready', v_ready,
    'firstMonth', m_first, 'lastMonth', m_last,
    'wholeMonths', (v_from = m_first AND v_to = (m_last + interval '1 month' - interval '1 day')::date),
    'rows', v_rows, 'series', v_series, 'sources', v_sources, 'categories', v_categories, 'accounts', v_accounts,
    'topups', v_topups, 'months', v_months, 'statements', v_statements, 'outstanding', v_outstanding);
END $$;

-- Single expense records, only on request: manual expenses, payments, statements and payment fees,
-- filtered and paged in the database, newest first.
CREATE FUNCTION public.accounting_expense_records(
  p_actor uuid, p_from date, p_to date, p_filter jsonb, p_before_at timestamptz, p_before_id uuid, p_limit integer
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  zone text;
  lim integer := least(greatest(coalesce(p_limit, 25), 1), 100);
  f jsonb := coalesce(p_filter, '{}'::jsonb);
  f_nature text := nullif(f->>'nature', '');
  f_source uuid;
  f_category uuid;
  v_rows jsonb;
  v_count integer;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'view_expense_details') THEN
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
      'occurredAt', x.occurred_at, 'origin', x.origin, 'sourceId', x.source_id, 'categoryId', x.category_id,
      'sourceRef', x.source_ref, 'note', x.note, 'reason', x.reason, 'isVoid', x.is_void, 'correctsId', x.corrects_id,
      'correctedBy', x.corrected_by, 'relatesTo', x.relates_to, 'periodStart', x.period_start, 'documentDate', x.document_date,
      'paid', x.paid::text, 'createdAt', x.created_at, 'createdBy', x.email)
      ORDER BY x.occurred_at DESC, x.id DESC), '[]'::jsonb), count(*)
    INTO v_rows, v_count
  FROM (
    SELECT r.*, u.email, (SELECT c.id FROM public.accounting_records c WHERE c.corrects_id = r.id) AS corrected_by,
      CASE WHEN r.nature = 'document_confirmed_expense' THEN public.accounting_record_paid(r.id) END AS paid
    FROM public.accounting_records r
    LEFT JOIN auth.users u ON u.id = r.created_by
    WHERE r.nature IN ('document_confirmed_expense','monetary_payment','payment_fee')
      AND r.occurred_at >= (p_from::timestamp AT TIME ZONE zone)
      AND r.occurred_at < ((p_to + 1)::timestamp AT TIME ZONE zone)
      AND (f_nature IS NULL OR r.nature = f_nature)
      AND (f_source IS NULL OR r.source_id = f_source)
      AND (f_category IS NULL OR r.category_id = f_category)
      AND (p_before_at IS NULL OR (r.occurred_at, r.id) < (p_before_at, p_before_id))
    ORDER BY r.occurred_at DESC, r.id DESC
    LIMIT lim + 1
  ) x;
  RETURN jsonb_build_object('ok', true, 'rows', v_rows, 'more', v_count > lim, 'limit', lim, 'timeZone', zone);
END $$;

-- Provider top-ups of a period, read from Provider Finance as recorded there (cancelled ones are left
-- out), one page at a time. Accounting keeps no copy, so a top-up is entered once.
CREATE FUNCTION public.accounting_provider_topups(
  p_actor uuid, p_from date, p_to date, p_account uuid, p_before_at timestamptz, p_before_id uuid, p_limit integer
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  zone text;
  lim integer := least(greatest(coalesce(p_limit, 25), 1), 100);
  v_rows jsonb;
  v_count integer;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'view_expense_details') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_from > p_to OR (p_to - p_from) > 3660 OR ((p_before_at IS NULL) <> (p_before_id IS NULL)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_range');
  END IF;
  SELECT s.time_zone INTO zone FROM public.accounting_settings s WHERE s.id;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'accountId', x.account_id, 'amount', x.amount::text, 'currency', x.currency,
      'occurredAt', x.occurred_at, 'transactionRef', x.transaction_ref, 'receiptRef', x.receipt_ref, 'note', x.note,
      'recordedAt', x.created_at, 'recordedBy', x.email) ORDER BY x.occurred_at DESC, x.id DESC), '[]'::jsonb), count(*)
    INTO v_rows, v_count
  FROM (
    SELECT t.*, u.email FROM public.provider_finance_topups t LEFT JOIN auth.users u ON u.id = t.recorded_by
     WHERE t.cancelled_at IS NULL
       AND t.occurred_at >= (p_from::timestamp AT TIME ZONE zone) AND t.occurred_at < ((p_to + 1)::timestamp AT TIME ZONE zone)
       AND (p_account IS NULL OR t.account_id = p_account)
       AND (p_before_at IS NULL OR (t.occurred_at, t.id) < (p_before_at, p_before_id))
     ORDER BY t.occurred_at DESC, t.id DESC LIMIT lim + 1
  ) x;
  RETURN jsonb_build_object('ok', true, 'rows', v_rows, 'more', v_count > lim, 'limit', lim, 'timeZone', zone);
END $$;

REVOKE ALL ON FUNCTION public.accounting_record_in_force(uuid), public.accounting_record_paid(uuid),
  public.accounting_period_range(text, date, date), public.accounting_provider_source(uuid),
  public.accounting_provider_usage(uuid, timestamptz, timestamptz, jsonb), public.accounting_provider_consolidate(uuid, date, jsonb),
  public.accounting_expense_normalize(jsonb, text), public.accounting_day_moment(text, text),
  public.accounting_expense_add(uuid, jsonb), public.accounting_expense_pay(uuid, uuid, jsonb),
  public.accounting_expense_correct(uuid, uuid, jsonb), public.accounting_statement_in_force(uuid, date),
  public.accounting_statement_confirm(uuid, uuid, date, jsonb), public.accounting_reconciliation(uuid, uuid, date, jsonb),
  public.accounting_expenses_summary(uuid, text, date, date),
  public.accounting_expense_records(uuid, date, date, jsonb, timestamptz, uuid, integer),
  public.accounting_provider_topups(uuid, date, date, uuid, timestamptz, uuid, integer) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accounting_record_in_force(uuid), public.accounting_record_paid(uuid),
  public.accounting_period_range(text, date, date), public.accounting_provider_source(uuid),
  public.accounting_provider_usage(uuid, timestamptz, timestamptz, jsonb), public.accounting_provider_consolidate(uuid, date, jsonb),
  public.accounting_expense_normalize(jsonb, text), public.accounting_day_moment(text, text),
  public.accounting_expense_add(uuid, jsonb), public.accounting_expense_pay(uuid, uuid, jsonb),
  public.accounting_expense_correct(uuid, uuid, jsonb), public.accounting_statement_in_force(uuid, date),
  public.accounting_statement_confirm(uuid, uuid, date, jsonb), public.accounting_reconciliation(uuid, uuid, date, jsonb),
  public.accounting_expenses_summary(uuid, text, date, date),
  public.accounting_expense_records(uuid, date, date, jsonb, timestamptz, uuid, integer),
  public.accounting_provider_topups(uuid, date, date, uuid, timestamptz, uuid, integer) TO service_role;
