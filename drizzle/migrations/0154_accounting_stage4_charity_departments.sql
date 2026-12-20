-- Project Joy Accounting, stage 4 (Order 35.3): Charity Accounting and optional departments.
-- Charity credits, collections, confirmations and corrections are READ from the JOY Charity Donation Box
-- as they are; nothing is copied and nothing there is changed. Accounting adds only what it alone keeps:
-- the actual bank transfers to charity foundations, entered by hand, and their links to collections and
-- confirmations. Departments are an optional label on expense records, never a second set of records.

-- ===== Permission =====
CREATE OR REPLACE FUNCTION public.accounting_perms() RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT ARRAY['view_overview','view_income','view_income_details','view_expenses','view_expense_details','edit_records',
    'correct_records','confirm_reconciliations','view_charity','view_charity_details','view_documents','upload_documents',
    'export_reports','use_ai_assistant','manage_settings']
$$;

-- ===== Departments and business directions =====
CREATE TABLE public.accounting_departments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  deactivated_at timestamptz
);
COMMENT ON TABLE public.accounting_departments IS 'Departments and business directions for expense allocation. Created by the owner; deactivated, never deleted.';
CREATE UNIQUE INDEX accounting_departments_name ON public.accounting_departments (lower(btrim(name)));
ALTER TABLE public.accounting_departments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.accounting_departments FROM public, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.accounting_departments TO service_role;

ALTER TABLE public.accounting_records ADD COLUMN department_id uuid REFERENCES public.accounting_departments(id);
COMMENT ON COLUMN public.accounting_records.department_id IS 'Optional department or business direction of an expense. NULL = unassigned.';
CREATE INDEX accounting_records_department ON public.accounting_records (department_id) WHERE department_id IS NOT NULL;

-- The period totals gain the department as one more dimension, so a department total is a breakdown of
-- the same records. Rows that exist already belong to no department, which is what their records say.
ALTER TABLE public.accounting_period_totals ADD COLUMN department_id uuid REFERENCES public.accounting_departments(id);
CREATE INDEX accounting_period_totals_department ON public.accounting_period_totals (department_id) WHERE department_id IS NOT NULL;
DROP INDEX public.accounting_period_totals_key;
CREATE UNIQUE INDEX accounting_period_totals_key ON public.accounting_period_totals (granularity, period_start, time_zone, nature,
  COALESCE(source_id, '00000000-0000-0000-0000-000000000000'::uuid), COALESCE(category_id, '00000000-0000-0000-0000-000000000000'::uuid),
  COALESCE(department_id, '00000000-0000-0000-0000-000000000000'::uuid), COALESCE(currency, ''::text), confirmed);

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
        AND t.department_id IS NOT DISTINCT FROM p_rec.department_id
        AND t.currency IS NOT DISTINCT FROM p_rec.currency AND t.confirmed = conf;
      IF FOUND THEN done := true; EXIT; END IF;
      BEGIN
        INSERT INTO public.accounting_period_totals (granularity, period_start, time_zone, nature, source_id, category_id, department_id,
          currency, confirmed, amount, credits, tax_amount, tax_count, records_count, unknown_count)
        VALUES (g, d, p_zone, p_rec.nature, p_rec.source_id, p_rec.category_id, p_rec.department_id, p_rec.currency,
          conf, amt, cr, tx, txc, p_sign, unk);
        done := true;
        EXIT;
      EXCEPTION WHEN unique_violation THEN
        NULL; -- someone else created the row at the same moment: update it on the next turn
      END;
    END LOOP;
    IF NOT done THEN RAISE EXCEPTION 'accounting totals could not be updated'; END IF;
  END LOOP;
END $function$;

-- The cells of a period, now with the department of each cell. Callers that do not ask for it add the cells up as before.
DROP FUNCTION public.accounting_period_cells(text, date, date, text[]);
CREATE FUNCTION public.accounting_period_cells(p_zone text, p_from date, p_to date, p_natures text[])
 RETURNS TABLE(bucket date, nature text, source_id uuid, category_id uuid, currency text, confirmed boolean, amount numeric,
   records_count bigint, unknown_count bigint, tax_amount numeric, tax_count bigint, department_id uuid)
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
    t.amount, t.records_count, t.unknown_count, t.tax_amount, t.tax_count, t.department_id
  FROM public.accounting_period_totals t, b
  WHERE t.time_zone = p_zone AND t.nature = ANY(p_natures) AND (
    (t.granularity = 'day' AND t.period_start BETWEEN p_from AND p_to
       AND (b.by_day OR t.period_start < b.full_from OR t.period_start >= b.full_to))
    OR (t.granularity = 'month' AND NOT b.by_day AND t.period_start >= b.full_from AND t.period_start < b.full_to))
$function$;

-- Adds, renames, deactivates or reactivates a department. Nothing is deleted: records keep their department.
CREATE FUNCTION public.accounting_department_save(p_actor uuid, p_id uuid, p_value jsonb, p_expected_version integer) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  cur public.accounting_departments;
  nxt public.accounting_departments;
  nm text;
  act text;
BEGIN
  IF NOT public.accounting_can(p_actor, 'manage_settings') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' OR length(p_value::text) > 1000
     OR (p_value ? 'active' AND jsonb_typeof(p_value->'active') <> 'boolean') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  nm := btrim(coalesce(p_value->>'name', ''));
  IF jsonb_typeof(p_value->'name') IS DISTINCT FROM 'string' OR length(nm) NOT BETWEEN 1 AND 80 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_name');
  END IF;
  IF p_id IS NULL THEN
    BEGIN
      INSERT INTO public.accounting_departments (name, created_by, updated_by) VALUES (nm, p_actor, p_actor) RETURNING * INTO nxt;
    EXCEPTION WHEN unique_violation THEN
      RETURN jsonb_build_object('ok', false, 'error', 'duplicate');
    END;
    INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
    VALUES (p_actor, 'accounting.department_created', 'accounting_department', nxt.id::text, NULL,
      jsonb_build_object('name', nxt.name, 'active', nxt.active));
    RETURN jsonb_build_object('ok', true, 'id', nxt.id, 'version', nxt.version);
  END IF;
  SELECT * INTO cur FROM public.accounting_departments WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF cur.version IS DISTINCT FROM p_expected_version THEN
    RETURN jsonb_build_object('ok', false, 'error', 'conflict');
  END IF;
  nxt := cur;
  nxt.name := nm;
  nxt.active := coalesce((p_value->>'active')::boolean, cur.active);
  IF nxt.name = cur.name AND nxt.active = cur.active THEN
    RETURN jsonb_build_object('ok', true, 'id', cur.id, 'version', cur.version);
  END IF;
  act := CASE WHEN cur.active AND NOT nxt.active THEN 'accounting.department_deactivated'
              WHEN nxt.active AND NOT cur.active THEN 'accounting.department_reactivated'
              ELSE 'accounting.department_renamed' END;
  BEGIN
    UPDATE public.accounting_departments SET name = nxt.name, active = nxt.active,
      deactivated_at = CASE WHEN nxt.active THEN NULL ELSE coalesce(cur.deactivated_at, now()) END,
      version = cur.version + 1, updated_at = now(), updated_by = p_actor WHERE id = p_id;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('ok', false, 'error', 'duplicate');
  END;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, act, 'accounting_department', cur.id::text,
    jsonb_build_object('name', cur.name, 'active', cur.active), jsonb_build_object('name', nxt.name, 'active', nxt.active));
  RETURN jsonb_build_object('ok', true, 'id', cur.id, 'version', cur.version + 1);
END $$;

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
    rec.department_id := nullif(p_value->>'departmentId', '')::uuid;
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
      period_start, period_end, document_date, department_id, created_by)
    VALUES (rec.nature, rec.category_id, rec.source_id, rec.source_ref, rec.import_key, rec.amount, rec.currency, rec.credits,
      rec.occurred_at, rec.origin, rec.confirmation, rec.reporting_amount, rec.reporting_currency, rec.exchange_rate,
      rec.exchange_rate_date, rec.exchange_rate_source, rec.corrects_id, rec.note, rec.tax_amount, rec.is_void, rec.reason,
      rec.relates_to, rec.customer_id, rec.period_start, rec.period_end, rec.document_date, rec.department_id, p_actor)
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
    'period_start', r.period_start, 'period_end', r.period_end, 'document_date', r.document_date, 'department_id', r.department_id)
  FROM public.accounting_records r WHERE r.id = p_id
$$;

CREATE OR REPLACE FUNCTION public.accounting_expense_normalize(p_value jsonb, p_zone text) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  v_source uuid;
  v_category uuid;
  v_amount numeric;
  v_currency text;
  v_day date;
  v_ref text;
  v_note text;
  v_department uuid;
  v_keep uuid;
  v_today date := (now() AT TIME ZONE p_zone)::date;
BEGIN
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' OR length(p_value::text) > 4000 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  BEGIN
    v_source := nullif(p_value->>'sourceId', '')::uuid;
    v_category := nullif(p_value->>'categoryId', '')::uuid;
    v_department := nullif(p_value->>'departmentId', '')::uuid;
    v_keep := nullif(p_value->>'keepDepartmentId', '')::uuid;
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
  -- A department is optional. A new choice must be an active department; a correction may keep the
  -- department its record already has, even when that department was deactivated since.
  IF v_department IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.accounting_departments d
       WHERE d.id = v_department AND (d.active OR d.id = v_keep)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_department');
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
    'occurredAt', ((v_day::timestamp + interval '12 hours') AT TIME ZONE p_zone), 'documentDate', v_day, 'sourceRef', v_ref, 'note', v_note, 'departmentId', v_department);
END $$;

CREATE OR REPLACE FUNCTION public.accounting_expense_add(p_actor uuid, p_value jsonb) RETURNS jsonb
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
  n := public.accounting_expense_normalize(p_value - 'keepDepartmentId', zone);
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
      'origin', 'manual', 'confirmation', 'confirmed', 'relatesTo', res->>'id', 'departmentId', n->>'departmentId'));
    IF NOT coalesce((pay->>'ok')::boolean, false) THEN
      RAISE EXCEPTION 'accounting expense payment could not be recorded';
    END IF;
    INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
    VALUES (p_actor, 'accounting.payment_recorded', 'accounting_record', pay->>'id', NULL, public.accounting_record_snapshot((pay->>'id')::uuid));
  END IF;
  RETURN res;
END $$;

CREATE OR REPLACE FUNCTION public.accounting_expense_pay(p_actor uuid, p_record uuid, p_value jsonb) RETURNS jsonb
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
    'relatesTo', p_record, 'departmentId', e.department_id));
  IF coalesce((res->>'ok')::boolean, false) AND NOT coalesce((res->>'duplicate')::boolean, false) THEN
    INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
    VALUES (p_actor, 'accounting.payment_recorded', 'accounting_record', res->>'id', NULL, public.accounting_record_snapshot((res->>'id')::uuid));
  END IF;
  RETURN res;
END $$;

CREATE OR REPLACE FUNCTION public.accounting_expense_correct(p_actor uuid, p_record uuid, p_value jsonb) RETURNS jsonb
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
    'periodStart', orig.period_start, 'periodEnd', orig.period_end, 'documentDate', orig.document_date,
    'departmentId', orig.department_id);
  IF act = 'cancel' THEN
    n := n || jsonb_build_object('isVoid', true, 'note', NULL);
  ELSIF kind = 'expense' THEN
    res := public.accounting_expense_normalize((p_value - 'keepDepartmentId') || jsonb_build_object('keepDepartmentId', orig.department_id), zone);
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

DROP FUNCTION public.accounting_expenses_summary(uuid, text, date, date);
CREATE FUNCTION public.accounting_expenses_summary(p_actor uuid, p_period text, p_from date, p_to date, p_department text) RETURNS jsonb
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
      'departmentId', g.department_id, 'currency', g.currency, 'confirmed', g.confirmed, 'amount', g.amt::text, 'count', g.n, 'unknown', g.unk)), '[]'::jsonb) INTO v_rows
  FROM (
    SELECT c.nature, c.source_id, c.category_id, c.department_id, c.currency, c.confirmed, sum(c.records_count) AS n, sum(c.unknown_count) AS unk,
      CASE WHEN sum(c.records_count - c.unknown_count) > 0 THEN sum(c.amount) END AS amt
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
             AND (p_department IS NULL OR (f_none AND r.department_id IS NULL) OR r.department_id = f_dept)
             AND NOT r.is_void AND NOT EXISTS (SELECT 1 FROM public.accounting_records c WHERE c.corrects_id = r.id)) e
    WHERE e.amount > e.paid GROUP BY e.currency) g;

  RETURN jsonb_build_object('ok', true, 'period', p_period, 'from', v_from, 'to', v_to, 'today', rng->'today',
    'byDay', (v_to - v_from) <= 62, 'timeZone', s.time_zone, 'reportingCurrency', s.reporting_currency, 'ready', v_ready,
    'firstMonth', m_first, 'lastMonth', m_last,
    'wholeMonths', (v_from = m_first AND v_to = (m_last + interval '1 month' - interval '1 day')::date),
    'rows', v_rows, 'series', v_series, 'sources', v_sources, 'categories', v_categories, 'accounts', v_accounts,
    'topups', v_topups, 'months', v_months, 'statements', v_statements, 'outstanding', v_outstanding,
    'departments', v_departments, 'department', p_department);
END $$;

CREATE OR REPLACE FUNCTION public.accounting_expense_records(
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
  f_department text := nullif(f->>'department', '');
  f_dept uuid;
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
    IF f_department IS NOT NULL AND f_department <> 'none' THEN f_dept := f_department::uuid; END IF;
  EXCEPTION WHEN others THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_range');
  END;
  SELECT s.time_zone INTO zone FROM public.accounting_settings s WHERE s.id;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'nature', x.nature, 'amount', x.amount::text, 'currency', x.currency,
      'occurredAt', x.occurred_at, 'origin', x.origin, 'sourceId', x.source_id, 'categoryId', x.category_id,
      'sourceRef', x.source_ref, 'note', x.note, 'reason', x.reason, 'isVoid', x.is_void, 'correctsId', x.corrects_id,
      'correctedBy', x.corrected_by, 'relatesTo', x.relates_to, 'periodStart', x.period_start, 'documentDate', x.document_date, 'departmentId', x.department_id,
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
      AND (f_department IS NULL OR (f_department = 'none' AND r.department_id IS NULL) OR r.department_id = f_dept)
      AND (p_before_at IS NULL OR (r.occurred_at, r.id) < (p_before_at, p_before_id))
    ORDER BY r.occurred_at DESC, r.id DESC
    LIMIT lim + 1
  ) x;
  RETURN jsonb_build_object('ok', true, 'rows', v_rows, 'more', v_count > lim, 'limit', lim, 'timeZone', zone);
END $$;

-- ===== Actual charity bank transfers =====
-- A transfer is one accounting record (nature charity_bank_transfer, money that left). What is special
-- to a charity transfer is kept beside it: its purpose and country, how much of it belongs to which
-- completed collection, and which internal confirmations of Charity Management it answers. All three are
-- written once with their record and never changed: a correction is a new record with its own rows.
CREATE TABLE public.accounting_charity_transfers (
  record_id uuid PRIMARY KEY REFERENCES public.accounting_records(id),
  country text CHECK (country IS NULL OR country ~ '^[A-Z]{2}$'),
  purpose text NOT NULL CHECK (length(purpose) BETWEEN 1 AND 500),
  document_ref text CHECK (document_ref IS NULL OR length(document_ref) BETWEEN 1 AND 200)
);
COMMENT ON TABLE public.accounting_charity_transfers IS 'Details of an actual bank transfer to a charity foundation, entered by hand. No bank payment is made or verified here.';
COMMENT ON COLUMN public.accounting_charity_transfers.document_ref IS 'Where the supporting bank document can be found. A reference only: no document is stored.';
CREATE TABLE public.accounting_charity_allocations (
  record_id uuid NOT NULL REFERENCES public.accounting_records(id),
  collection_id uuid NOT NULL REFERENCES public.charity_collections(id),
  amount numeric NOT NULL CHECK (amount > 0),
  PRIMARY KEY (record_id, collection_id)
);
COMMENT ON TABLE public.accounting_charity_allocations IS 'The part of a charity bank transfer that belongs to a completed collection, in the transfer''s own currency. The transfer itself is counted once, by its record.';
CREATE INDEX accounting_charity_allocations_collection ON public.accounting_charity_allocations (collection_id);
CREATE TABLE public.accounting_charity_associations (
  record_id uuid NOT NULL REFERENCES public.accounting_records(id),
  confirmation_id uuid NOT NULL REFERENCES public.charity_transfer_confirmations(id),
  PRIMARY KEY (record_id, confirmation_id)
);
COMMENT ON TABLE public.accounting_charity_associations IS 'Which internal transfer confirmations of Charity Management a bank transfer answers. A confirmation is never proof of a bank payment.';
CREATE INDEX accounting_charity_associations_confirmation ON public.accounting_charity_associations (confirmation_id);
CREATE TRIGGER accounting_charity_transfers_immutable BEFORE DELETE OR UPDATE ON public.accounting_charity_transfers
  FOR EACH ROW EXECUTE FUNCTION public.accounting_history_immutable();
CREATE TRIGGER accounting_charity_allocations_immutable BEFORE DELETE OR UPDATE ON public.accounting_charity_allocations
  FOR EACH ROW EXECUTE FUNCTION public.accounting_history_immutable();
CREATE TRIGGER accounting_charity_associations_immutable BEFORE DELETE OR UPDATE ON public.accounting_charity_associations
  FOR EACH ROW EXECUTE FUNCTION public.accounting_history_immutable();
ALTER TABLE public.accounting_charity_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accounting_charity_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accounting_charity_associations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.accounting_charity_transfers, public.accounting_charity_allocations, public.accounting_charity_associations FROM public, anon, authenticated;
GRANT SELECT, INSERT ON public.accounting_charity_transfers, public.accounting_charity_allocations, public.accounting_charity_associations TO service_role;

-- Checks what a person entered for a charity bank transfer and returns it in the stored shape.
CREATE FUNCTION public.accounting_charity_normalize(p_value jsonb, p_zone text) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  v_source uuid;
  v_keep uuid;
  v_amount numeric;
  v_currency text;
  v_at timestamptz;
  v_ref text;
  v_purpose text;
  v_note text;
  v_country text;
  v_doc text;
  v_alloc jsonb := '[]'::jsonb;
  v_conf jsonb := '[]'::jsonb;
  v_sum numeric := 0;
  item jsonb;
  v_coll uuid;
  v_part numeric;
  v_id uuid;
  v_seen uuid[] := '{}'::uuid[];
BEGIN
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' OR length(p_value::text) > 20000 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  BEGIN
    v_source := nullif(p_value->>'sourceId', '')::uuid;
    v_keep := nullif(p_value->>'keepSourceId', '')::uuid;
  EXCEPTION WHEN others THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END;
  -- The receiving foundation is a financial source of the type "charity", created in the accounting settings.
  IF v_source IS NULL OR NOT EXISTS (SELECT 1 FROM public.accounting_sources s
       WHERE s.id = v_source AND s.source_type = 'charity' AND s.provider_account_id IS NULL AND (s.active OR s.id = v_keep)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_foundation');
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
  v_at := public.accounting_day_moment(p_value->>'date', p_zone);
  IF v_at IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_date');
  END IF;
  v_ref := nullif(btrim(coalesce(p_value->>'reference', '')), '');
  IF v_ref IS NULL OR length(v_ref) > 200 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_reference');
  END IF;
  v_purpose := nullif(btrim(coalesce(p_value->>'purpose', '')), '');
  IF v_purpose IS NULL OR length(v_purpose) > 500 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_purpose');
  END IF;
  v_note := nullif(btrim(coalesce(p_value->>'note', '')), '');
  v_doc := nullif(btrim(coalesce(p_value->>'documentRef', '')), '');
  IF length(v_note) > 1000 OR length(v_doc) > 200 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  v_country := nullif(coalesce(p_value->>'country', ''), '');
  IF v_country IS NOT NULL AND v_country !~ '^[A-Z]{2}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_country');
  END IF;

  -- Parts of the transfer that belong to completed collections. Together never more than the transfer.
  IF jsonb_typeof(coalesce(p_value->'allocations', '[]'::jsonb)) <> 'array' OR jsonb_array_length(coalesce(p_value->'allocations', '[]'::jsonb)) > 50 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_allocations');
  END IF;
  FOR item IN SELECT * FROM jsonb_array_elements(coalesce(p_value->'allocations', '[]'::jsonb)) LOOP
    BEGIN
      v_coll := nullif(item->>'collectionId', '')::uuid;
    EXCEPTION WHEN others THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_allocations');
    END;
    IF v_coll IS NULL OR v_coll = ANY(v_seen) OR coalesce(item->>'amount', '') !~ '^[0-9]{1,12}(\.[0-9]{1,4})?$' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_allocations');
    END IF;
    v_part := (item->>'amount')::numeric;
    IF v_part <= 0 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_allocations');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.charity_collections c WHERE c.id = v_coll AND c.status <> 'active') THEN
      RETURN jsonb_build_object('ok', false, 'error', 'collection_not_completed');
    END IF;
    v_seen := v_seen || v_coll;
    v_sum := v_sum + v_part;
    v_alloc := v_alloc || jsonb_build_object('collectionId', v_coll, 'amount', v_part);
  END LOOP;
  IF v_sum > v_amount THEN
    RETURN jsonb_build_object('ok', false, 'error', 'allocations_too_large');
  END IF;

  -- Internal confirmations this transfer answers: only confirmations in force, of the collections named above.
  IF jsonb_typeof(coalesce(p_value->'confirmations', '[]'::jsonb)) <> 'array' OR jsonb_array_length(coalesce(p_value->'confirmations', '[]'::jsonb)) > 100 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_confirmation');
  END IF;
  FOR item IN SELECT * FROM jsonb_array_elements(coalesce(p_value->'confirmations', '[]'::jsonb)) LOOP
    BEGIN
      v_id := nullif(item #>> '{}', '')::uuid;
    EXCEPTION WHEN others THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_confirmation');
    END;
    IF v_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.charity_transfer_confirmations k WHERE k.id = v_id AND k.collection_id = ANY(v_seen)) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_confirmation');
    END IF;
    IF EXISTS (SELECT 1 FROM public.charity_transfer_corrections x WHERE x.confirmation_id = v_id) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'confirmation_corrected');
    END IF;
    IF NOT v_conf @> jsonb_build_array(v_id) THEN
      v_conf := v_conf || to_jsonb(v_id);
    END IF;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'sourceId', v_source, 'amount', v_amount, 'currency', v_currency, 'occurredAt', v_at,
    'sourceRef', v_ref, 'note', v_note, 'purpose', v_purpose, 'country', v_country, 'documentRef', v_doc,
    'allocations', v_alloc, 'confirmations', v_conf);
END $$;

CREATE FUNCTION public.accounting_charity_attach(p_record uuid, p_n jsonb) RETURNS void
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  INSERT INTO public.accounting_charity_transfers (record_id, country, purpose, document_ref)
  VALUES (p_record, p_n->>'country', p_n->>'purpose', p_n->>'documentRef');
  INSERT INTO public.accounting_charity_allocations (record_id, collection_id, amount)
  SELECT p_record, (a->>'collectionId')::uuid, (a->>'amount')::numeric FROM jsonb_array_elements(p_n->'allocations') a;
  INSERT INTO public.accounting_charity_associations (record_id, confirmation_id)
  SELECT p_record, (c #>> '{}')::uuid FROM jsonb_array_elements(p_n->'confirmations') c;
END $$;

-- What is kept beside a charity transfer record, with the present state of the confirmations it points at.
CREATE FUNCTION public.accounting_charity_details(p_record uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT jsonb_build_object('country', t.country, 'purpose', t.purpose, 'documentRef', t.document_ref,
    'allocations', (SELECT coalesce(jsonb_agg(jsonb_build_object('collectionId', a.collection_id, 'number', c.number,
          'amount', a.amount::text) ORDER BY c.number), '[]'::jsonb)
        FROM public.accounting_charity_allocations a JOIN public.charity_collections c ON c.id = a.collection_id
       WHERE a.record_id = p_record),
    'confirmations', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'collectionId', k.collection_id, 'number', c.number,
          'credits', k.credits, 'confirmedAt', k.confirmed_at, 'reportId', k.report_id, 'correctedAt', x.corrected_at)
          ORDER BY k.confirmed_at, k.id), '[]'::jsonb)
        FROM public.accounting_charity_associations s
        JOIN public.charity_transfer_confirmations k ON k.id = s.confirmation_id
        JOIN public.charity_collections c ON c.id = k.collection_id
        LEFT JOIN public.charity_transfer_corrections x ON x.confirmation_id = k.id
       WHERE s.record_id = p_record))
  FROM public.accounting_charity_transfers t WHERE t.record_id = p_record
$$;

-- Guards against entering the same bank transfer twice: the same bank reference is refused, and the same
-- foundation, day, amount and currency under another reference needs the person's explicit confirmation.
CREATE FUNCTION public.accounting_charity_duplicate(p_n jsonb, p_exclude uuid, p_similar_ok boolean) RETURNS text
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM public.accounting_records r
                  WHERE r.nature = 'charity_bank_transfer' AND r.source_ref = p_n->>'sourceRef' AND r.id IS DISTINCT FROM p_exclude
                    AND NOT r.is_void AND NOT EXISTS (SELECT 1 FROM public.accounting_records c WHERE c.corrects_id = r.id))
      THEN 'duplicate_reference'
    WHEN NOT p_similar_ok AND EXISTS (SELECT 1 FROM public.accounting_records r
                  WHERE r.nature = 'charity_bank_transfer' AND r.source_id = (p_n->>'sourceId')::uuid
                    AND r.amount = (p_n->>'amount')::numeric AND r.currency = p_n->>'currency'
                    AND r.occurred_at = (p_n->>'occurredAt')::timestamptz AND r.id IS DISTINCT FROM p_exclude
                    AND NOT r.is_void AND NOT EXISTS (SELECT 1 FROM public.accounting_records c WHERE c.corrects_id = r.id))
      THEN 'similar_exists'
  END
$$;

-- Records an actual bank transfer to a charity foundation, made outside the website. Nothing is paid,
-- no bank is contacted, and no charity record, wallet or public report is touched.
CREATE FUNCTION public.accounting_charity_transfer_add(p_actor uuid, p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  zone text;
  n jsonb;
  k text;
  res jsonb;
  dup text;
  found_id uuid;
  similar_ok boolean;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'edit_records') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  SELECT s.time_zone INTO zone FROM public.accounting_settings s WHERE s.id;
  n := public.accounting_charity_normalize(p_value - 'keepSourceId', zone);
  IF NOT coalesce((n->>'ok')::boolean, false) THEN
    RETURN n;
  END IF;
  k := lower(coalesce(p_value->>'clientKey', ''));
  IF k !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  similar_ok := coalesce(jsonb_typeof(p_value->'confirmSimilar') = 'boolean' AND (p_value->>'confirmSimilar')::boolean, false);
  -- Charity transfers are few: one at a time, so two people cannot enter the same transfer at the same moment.
  PERFORM pg_advisory_xact_lock(hashtextextended('accounting_charity_transfer', 0));
  SELECT r.id INTO found_id FROM public.accounting_records r
   WHERE r.source_id = (n->>'sourceId')::uuid AND r.import_key = 'charity:' || k;
  IF found_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'id', found_id, 'duplicate', true);
  END IF;
  dup := public.accounting_charity_duplicate(n, NULL, similar_ok);
  IF dup IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', dup);
  END IF;
  res := public.accounting_record_add(p_actor, jsonb_build_object(
    'nature', 'charity_bank_transfer', 'sourceId', n->>'sourceId', 'amount', n->'amount', 'currency', n->>'currency',
    'occurredAt', n->>'occurredAt', 'sourceRef', n->>'sourceRef', 'note', n->>'note', 'importKey', 'charity:' || k,
    'origin', 'manual', 'confirmation', 'confirmed'));
  IF NOT coalesce((res->>'ok')::boolean, false) OR coalesce((res->>'duplicate')::boolean, false) THEN
    RETURN res;
  END IF;
  PERFORM public.accounting_charity_attach((res->>'id')::uuid, n);
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'accounting.charity_transfer_recorded', 'accounting_record', res->>'id', NULL,
    public.accounting_record_snapshot((res->>'id')::uuid) || jsonb_build_object('charity', public.accounting_charity_details((res->>'id')::uuid)));
  RETURN res;
END $$;

-- Corrects or cancels a charity transfer entry by a new linked record. The original and its links stay.
-- Nothing is paid back, no credits move, and no collection, confirmation or public report is changed.
CREATE FUNCTION public.accounting_charity_transfer_correct(p_actor uuid, p_record uuid, p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  zone text;
  orig public.accounting_records;
  n jsonb;
  res jsonb;
  why text;
  act text;
  dup text;
  v_before jsonb;
  similar_ok boolean;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'correct_records') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_record IS NULL OR p_value IS NULL OR jsonb_typeof(p_value) <> 'object' OR length(p_value::text) > 20000 THEN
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
  similar_ok := coalesce(jsonb_typeof(p_value->'confirmSimilar') = 'boolean' AND (p_value->>'confirmSimilar')::boolean, false);
  SELECT s.time_zone INTO zone FROM public.accounting_settings s WHERE s.id;
  PERFORM pg_advisory_xact_lock(hashtextextended('accounting_charity_transfer', 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('accounting_correct:' || p_record::text, 0));
  SELECT * INTO orig FROM public.accounting_records r WHERE r.id = p_record;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF orig.nature <> 'charity_bank_transfer' OR orig.origin <> 'manual' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_manual');
  END IF;
  IF orig.is_void THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_cancelled');
  END IF;
  IF EXISTS (SELECT 1 FROM public.accounting_records c WHERE c.corrects_id = p_record) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_corrected');
  END IF;
  v_before := public.accounting_record_snapshot(p_record) || jsonb_build_object('charity', public.accounting_charity_details(p_record));
  IF act = 'cancel' THEN
    res := public.accounting_record_add(p_actor, jsonb_build_object(
      'nature', orig.nature, 'origin', orig.origin, 'confirmation', orig.confirmation, 'sourceId', orig.source_id,
      'amount', orig.amount, 'currency', orig.currency, 'occurredAt', orig.occurred_at, 'sourceRef', orig.source_ref,
      'isVoid', true, 'correctsId', p_record, 'reason', why));
  ELSE
    n := public.accounting_charity_normalize((p_value - 'keepSourceId') || jsonb_build_object('keepSourceId', orig.source_id), zone);
    IF NOT coalesce((n->>'ok')::boolean, false) THEN
      RETURN n;
    END IF;
    dup := public.accounting_charity_duplicate(n, p_record, similar_ok);
    IF dup IS NOT NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', dup);
    END IF;
    res := public.accounting_record_add(p_actor, jsonb_build_object(
      'nature', orig.nature, 'origin', orig.origin, 'confirmation', orig.confirmation, 'sourceId', n->>'sourceId',
      'amount', n->'amount', 'currency', n->>'currency', 'occurredAt', n->>'occurredAt', 'sourceRef', n->>'sourceRef',
      'note', n->>'note', 'correctsId', p_record, 'reason', why));
    IF coalesce((res->>'ok')::boolean, false) THEN
      PERFORM public.accounting_charity_attach((res->>'id')::uuid, n);
    END IF;
  END IF;
  IF coalesce((res->>'ok')::boolean, false) THEN
    INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
    VALUES (p_actor, 'accounting.charity_transfer_' || CASE WHEN act = 'cancel' THEN 'cancelled' ELSE 'corrected' END,
      'accounting_record', p_record::text, v_before,
      public.accounting_record_snapshot((res->>'id')::uuid) || jsonb_build_object('charity', public.accounting_charity_details((res->>'id')::uuid)));
  ELSIF res->>'error' = 'conflict' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_corrected');
  END IF;
  RETURN res;
END $$;

-- ===== Reading Charity Accounting =====
-- The page in one answer. Credits and their historical EUR equivalents come from the collections of the
-- JOY Charity Donation Box (its own consolidated figures) and, for the chosen period, from the donations
-- of that period; actual transfers come from the accounting period totals. No donor is returned.
CREATE FUNCTION public.accounting_charity_summary(p_actor uuid, p_period text, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  rng jsonb;
  s public.accounting_settings;
  v_from date;
  v_to date;
  ts_from timestamptz;
  ts_to timestamptz;
  v_ready boolean;
  v_state jsonb;
  v_donated jsonb;
  v_confirmed jsonb;
  v_corrected jsonb;
  v_transfers jsonb;
  v_lifetime jsonb;
  v_allocated jsonb;
  v_attention jsonb;
  v_sources jsonb;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'view_charity') THEN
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
  SELECT coalesce((SELECT st.phase = 'complete' FROM public.accounting_totals_state st WHERE st.time_zone = s.time_zone), false) INTO v_ready;

  -- The state today, from the collections: each keeps its own credits and the EUR equivalents saved with its donations.
  SELECT jsonb_build_object(
      'totalCredits', coalesce(sum(c.collected_credits), 0),
      'totalEquivalent', coalesce(sum(c.amount_eur), 0)::text,
      'currentCredits', coalesce(sum(c.collected_credits) FILTER (WHERE c.status = 'active'), 0),
      'currentEquivalent', coalesce(sum(c.amount_eur) FILTER (WHERE c.status = 'active'), 0)::text,
      'completedCredits', coalesce(sum(c.collected_credits) FILTER (WHERE c.status <> 'active'), 0),
      'completedEquivalent', coalesce(sum(c.amount_eur) FILTER (WHERE c.status <> 'active'), 0)::text,
      'completedCount', count(*) FILTER (WHERE c.status <> 'active'),
      'awaitingCredits', coalesce(sum(c.collected_credits - c.transferred_credits) FILTER (WHERE c.status <> 'active'), 0),
      'confirmedCredits', coalesce(sum(c.transferred_credits), 0)) INTO v_state
    FROM public.charity_collections c;

  -- Donations of the period, with the value per credit they were made at. Test donations are left out.
  SELECT jsonb_build_object('credits', coalesce(sum(d.credits), 0), 'equivalent', coalesce(sum(d.amount_eur), 0)::text,
      'count', count(*), 'rateMin', min(d.rate_eur)::text, 'rateMax', max(d.rate_eur)::text) INTO v_donated
    FROM public.charity_donations d
   WHERE d.status = 'completed' AND NOT d.is_test AND d.created_at >= ts_from AND d.created_at < ts_to;

  SELECT jsonb_build_object('credits', coalesce(sum(k.credits), 0), 'count', count(*)) INTO v_confirmed
    FROM public.charity_transfer_confirmations k
   WHERE k.confirmed_at >= ts_from AND k.confirmed_at < ts_to
     AND NOT EXISTS (SELECT 1 FROM public.charity_transfer_corrections x WHERE x.confirmation_id = k.id);
  SELECT jsonb_build_object('credits', coalesce(sum(x.credits), 0), 'count', count(*)) INTO v_corrected
    FROM public.charity_transfer_corrections x
   WHERE x.corrected_at >= ts_from AND x.corrected_at < ts_to;

  -- Actual bank transfers recorded by Accounting: in the period, and in all, per currency.
  SELECT coalesce(jsonb_agg(jsonb_build_object('currency', g.currency, 'amount', g.amt::text, 'count', g.n, 'unknown', g.unk)), '[]'::jsonb) INTO v_transfers
  FROM (
    SELECT c.currency, sum(c.records_count) AS n, sum(c.unknown_count) AS unk,
      CASE WHEN sum(c.records_count - c.unknown_count) > 0 THEN sum(c.amount) END AS amt
    FROM public.accounting_period_cells(s.time_zone, v_from, v_to, ARRAY['charity_bank_transfer']) c
    WHERE c.confirmed GROUP BY c.currency HAVING sum(c.records_count) > 0
  ) g;
  SELECT coalesce(jsonb_agg(jsonb_build_object('currency', g.currency, 'amount', g.amt::text, 'count', g.n, 'unknown', g.unk)), '[]'::jsonb) INTO v_lifetime
  FROM (
    SELECT t.currency, sum(t.records_count) AS n, sum(t.unknown_count) AS unk,
      CASE WHEN sum(t.records_count - t.unknown_count) > 0 THEN sum(t.amount) END AS amt
    FROM public.accounting_period_totals t
    WHERE t.time_zone = s.time_zone AND t.granularity = 'month' AND t.nature = 'charity_bank_transfer' AND t.confirmed
    GROUP BY t.currency HAVING sum(t.records_count) > 0
  ) g;
  SELECT coalesce(jsonb_agg(jsonb_build_object('currency', g.currency, 'amount', g.amt::text)), '[]'::jsonb) INTO v_allocated
  FROM (
    SELECT r.currency, sum(a.amount) AS amt
    FROM public.accounting_charity_allocations a JOIN public.accounting_records r ON r.id = a.record_id
    WHERE NOT r.is_void AND NOT EXISTS (SELECT 1 FROM public.accounting_records c WHERE c.corrects_id = r.id)
    GROUP BY r.currency
  ) g;

  -- What an accountant should look at: nothing here is changed by itself.
  SELECT jsonb_build_object(
    'affected', (SELECT count(DISTINCT a.record_id) FROM public.accounting_charity_associations a
        JOIN public.charity_transfer_corrections x ON x.confirmation_id = a.confirmation_id
        JOIN public.accounting_records r ON r.id = a.record_id
       WHERE NOT r.is_void AND NOT EXISTS (SELECT 1 FROM public.accounting_records c WHERE c.corrects_id = r.id)),
    'confirmedWithoutTransfer', (SELECT count(*) FROM public.charity_collections c
       WHERE c.status <> 'active' AND c.transferred_credits > 0 AND NOT EXISTS (
         SELECT 1 FROM public.accounting_charity_allocations a JOIN public.accounting_records r ON r.id = a.record_id
          WHERE a.collection_id = c.id AND NOT r.is_void AND NOT EXISTS (SELECT 1 FROM public.accounting_records z WHERE z.corrects_id = r.id))),
    'transferWithoutConfirmation', (SELECT count(*) FROM public.charity_collections c
       WHERE c.status <> 'active' AND c.transferred_credits = 0 AND EXISTS (
         SELECT 1 FROM public.accounting_charity_allocations a JOIN public.accounting_records r ON r.id = a.record_id
          WHERE a.collection_id = c.id AND NOT r.is_void AND NOT EXISTS (SELECT 1 FROM public.accounting_records z WHERE z.corrects_id = r.id)))
  ) INTO v_attention;

  SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'active', x.active) ORDER BY x.name, x.id), '[]'::jsonb) INTO v_sources
  FROM (SELECT * FROM public.accounting_sources WHERE source_type = 'charity' AND provider_account_id IS NULL ORDER BY name, id LIMIT 500) x;

  RETURN jsonb_build_object('ok', true, 'period', p_period, 'from', v_from, 'to', v_to, 'today', rng->'today',
    'timeZone', s.time_zone, 'reportingCurrency', s.reporting_currency, 'ready', v_ready,
    'state', v_state, 'donated', v_donated, 'confirmed', v_confirmed, 'corrected', v_corrected,
    'transfers', v_transfers, 'lifetime', v_lifetime, 'allocated', v_allocated, 'attention', v_attention, 'sources', v_sources);
END $$;

-- Completed collections with what Charity Management confirmed and what Accounting recorded as actually
-- transferred, one page at a time, newest first. A corrected confirmation is shown as corrected; a bank
-- transfer that points at it is counted as needing review, and is not changed.
CREATE FUNCTION public.accounting_charity_collections(p_actor uuid, p_limit integer, p_offset integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  lim integer := least(greatest(coalesce(p_limit, 20), 1), 100);
  skip integer := greatest(coalesce(p_offset, 0), 0);
  v_rows jsonb;
  v_total bigint;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'view_charity') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  SELECT count(*) INTO v_total FROM public.charity_collections c WHERE c.status <> 'active';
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
  FROM (SELECT * FROM public.charity_collections x WHERE x.status <> 'active' ORDER BY x.number DESC LIMIT lim OFFSET skip) c;
  RETURN jsonb_build_object('ok', true, 'rows', v_rows, 'total', v_total, 'limit', lim, 'offset', skip);
END $$;

-- Single charity transfer records, only on request, filtered and paged in the database, newest first.
CREATE FUNCTION public.accounting_charity_transfers(
  p_actor uuid, p_from date, p_to date, p_filter jsonb, p_before_at timestamptz, p_before_id uuid, p_limit integer
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  zone text;
  lim integer := least(greatest(coalesce(p_limit, 25), 1), 100);
  f jsonb := coalesce(p_filter, '{}'::jsonb);
  f_source uuid;
  f_collection uuid;
  v_rows jsonb;
  v_count integer;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'view_charity_details') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_from > p_to OR (p_to - p_from) > 3660 OR jsonb_typeof(f) <> 'object'
     OR ((p_before_at IS NULL) <> (p_before_id IS NULL)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_range');
  END IF;
  BEGIN
    f_source := nullif(f->>'sourceId', '')::uuid;
    f_collection := nullif(f->>'collectionId', '')::uuid;
  EXCEPTION WHEN others THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_range');
  END;
  SELECT s.time_zone INTO zone FROM public.accounting_settings s WHERE s.id;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'amount', x.amount::text, 'currency', x.currency,
      'occurredAt', x.occurred_at, 'sourceId', x.source_id, 'sourceRef', x.source_ref, 'note', x.note, 'reason', x.reason,
      'isVoid', x.is_void, 'correctsId', x.corrects_id, 'correctedBy', x.corrected_by, 'createdAt', x.created_at,
      'createdBy', x.email, 'details', public.accounting_charity_details(x.id))
      ORDER BY x.occurred_at DESC, x.id DESC), '[]'::jsonb), count(*)
    INTO v_rows, v_count
  FROM (
    SELECT r.*, u.email, (SELECT c.id FROM public.accounting_records c WHERE c.corrects_id = r.id) AS corrected_by
    FROM public.accounting_records r
    LEFT JOIN auth.users u ON u.id = r.created_by
    WHERE r.nature = 'charity_bank_transfer'
      AND r.occurred_at >= (p_from::timestamp AT TIME ZONE zone)
      AND r.occurred_at < ((p_to + 1)::timestamp AT TIME ZONE zone)
      AND (f_source IS NULL OR r.source_id = f_source)
      AND (f_collection IS NULL OR EXISTS (SELECT 1 FROM public.accounting_charity_allocations a WHERE a.record_id = r.id AND a.collection_id = f_collection))
      AND (p_before_at IS NULL OR (r.occurred_at, r.id) < (p_before_at, p_before_id))
    ORDER BY r.occurred_at DESC, r.id DESC
    LIMIT lim + 1
  ) x;
  RETURN jsonb_build_object('ok', true, 'rows', v_rows, 'more', v_count > lim, 'limit', lim, 'timeZone', zone);
END $$;

REVOKE ALL ON FUNCTION public.accounting_period_cells(text, date, date, text[]),
  public.accounting_department_save(uuid, uuid, jsonb, integer),
  public.accounting_expenses_summary(uuid, text, date, date, text),
  public.accounting_charity_normalize(jsonb, text), public.accounting_charity_attach(uuid, jsonb),
  public.accounting_charity_details(uuid), public.accounting_charity_duplicate(jsonb, uuid, boolean),
  public.accounting_charity_transfer_add(uuid, jsonb), public.accounting_charity_transfer_correct(uuid, uuid, jsonb),
  public.accounting_charity_summary(uuid, text, date, date), public.accounting_charity_collections(uuid, integer, integer),
  public.accounting_charity_transfers(uuid, date, date, jsonb, timestamptz, uuid, integer) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accounting_period_cells(text, date, date, text[]),
  public.accounting_department_save(uuid, uuid, jsonb, integer),
  public.accounting_expenses_summary(uuid, text, date, date, text),
  public.accounting_charity_normalize(jsonb, text), public.accounting_charity_attach(uuid, jsonb),
  public.accounting_charity_details(uuid), public.accounting_charity_duplicate(jsonb, uuid, boolean),
  public.accounting_charity_transfer_add(uuid, jsonb), public.accounting_charity_transfer_correct(uuid, uuid, jsonb),
  public.accounting_charity_summary(uuid, text, date, date), public.accounting_charity_collections(uuid, integer, integer),
  public.accounting_charity_transfers(uuid, date, date, jsonb, timestamptz, uuid, integer) TO service_role;
