-- Project Joy Accounting, stage 8 (Order 35.7): finalization.
-- 1. A statement requirement for each provider financial account (required / not applicable / not configured).
-- 2. An optional payment deadline for manual expenses and confirmed provider statements, kept as a protected
--    history beside the records, which stay unchanged.
-- 3. What Financial Control needs to compare calculated and confirmed provider balances, with its thresholds.
-- Nothing here changes a recorded amount, deletes anything, contacts a provider or creates a schedule.

-- ===== 1. Statement requirement per provider account =====
-- A setting about an existing Provider Finance account, by its own identifier: no second registry.
-- No row, or "not_configured" = the owner has not decided yet.
CREATE TABLE public.accounting_provider_requirements (
  account_id uuid PRIMARY KEY REFERENCES public.provider_finance_accounts(id),
  statement text NOT NULL CHECK (statement IN ('required','not_applicable','not_configured')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
ALTER TABLE public.accounting_provider_requirements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.accounting_provider_requirements FROM public, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.accounting_provider_requirements TO service_role;

CREATE FUNCTION public.accounting_provider_requirement_set(p_actor uuid, p_account uuid, p_statement text) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  prev text;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'manage_settings') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_account IS NULL OR p_statement IS NULL OR p_statement NOT IN ('required','not_applicable','not_configured')
     OR NOT EXISTS (SELECT 1 FROM public.provider_finance_accounts a WHERE a.id = p_account) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('accounting_provider_requirement:' || p_account::text, 0));
  SELECT q.statement INTO prev FROM public.accounting_provider_requirements q WHERE q.account_id = p_account;
  IF coalesce(prev, 'not_configured') = p_statement THEN
    RETURN jsonb_build_object('ok', true);
  END IF;
  INSERT INTO public.accounting_provider_requirements (account_id, statement, updated_by) VALUES (p_account, p_statement, p_actor)
  ON CONFLICT (account_id) DO UPDATE SET statement = EXCLUDED.statement, updated_at = now(), updated_by = EXCLUDED.updated_by;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'accounting.provider_statement_requirement_set', 'provider_finance_account', p_account::text,
    jsonb_build_object('statement', coalesce(prev, 'not_configured')), jsonb_build_object('statement', p_statement));
  RETURN jsonb_build_object('ok', true);
END $$;

-- ===== 2. Payment deadlines =====
-- One row per entry, never changed or deleted; the newest row of a record is in force and a NULL date
-- means the deadline was removed. The financial record itself is not touched.
CREATE TABLE public.accounting_payment_deadlines (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  record_id uuid NOT NULL REFERENCES public.accounting_records(id),
  due_date date,
  reason text CHECK (reason IS NULL OR length(reason) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid
);
CREATE INDEX accounting_payment_deadlines_record ON public.accounting_payment_deadlines (record_id, id DESC);
ALTER TABLE public.accounting_payment_deadlines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.accounting_payment_deadlines FROM public, anon, authenticated;
GRANT SELECT, INSERT ON public.accounting_payment_deadlines TO service_role;

-- The deadline in force for a record: its own newest entry, else the one of the record it corrects.
CREATE FUNCTION public.accounting_record_deadline(p_record uuid) RETURNS date
LANGUAGE sql STABLE SET search_path = public AS $$
  WITH RECURSIVE chain(id, depth) AS (
    SELECT p_record, 0
    UNION ALL
    SELECT r.corrects_id, c.depth + 1 FROM chain c JOIN public.accounting_records r ON r.id = c.id
     WHERE r.corrects_id IS NOT NULL AND c.depth < 50
  )
  SELECT d.due_date FROM chain c
    JOIN LATERAL (SELECT x.due_date FROM public.accounting_payment_deadlines x WHERE x.record_id = c.id ORDER BY x.id DESC LIMIT 1) d ON true
   ORDER BY c.depth LIMIT 1
$$;

-- A deadline text as a date, or NULL when it is not a usable date. No deadline is ever assumed.
CREATE FUNCTION public.accounting_deadline_date(p_day text, p_zone text) RETURNS date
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
  IF d < DATE '2000-01-01' OR d > (now() AT TIME ZONE p_zone)::date + 3660 THEN RETURN NULL; END IF;
  RETURN d;
END $$;

-- Sets, changes or removes the deadline of an expense or a statement in force.
CREATE FUNCTION public.accounting_deadline_set(p_actor uuid, p_record uuid, p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  r public.accounting_records;
  zone text;
  v_text text;
  v_due date;
  v_reason text;
  prev date;
BEGIN
  IF p_actor IS NULL OR p_record IS NULL OR p_value IS NULL OR jsonb_typeof(p_value) <> 'object' OR length(p_value::text) > 2000 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  SELECT * INTO r FROM public.accounting_records x WHERE x.id = p_record;
  IF NOT FOUND OR r.nature <> 'document_confirmed_expense' OR (r.origin <> 'manual' AND r.period_start IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'error', CASE WHEN public.accounting_can(p_actor, 'view_expense_details') THEN 'not_found' ELSE 'forbidden' END);
  END IF;
  -- A statement belongs to the people who confirm reconciliations, a manual expense to those who enter records.
  IF NOT public.accounting_can(p_actor, CASE WHEN r.period_start IS NOT NULL THEN 'confirm_reconciliations' ELSE 'edit_records' END) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('accounting_deadline:' || p_record::text, 0));
  IF r.is_void OR EXISTS (SELECT 1 FROM public.accounting_records c WHERE c.corrects_id = r.id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_in_force');
  END IF;
  SELECT s.time_zone INTO zone FROM public.accounting_settings s WHERE s.id;
  v_text := nullif(p_value->>'date', '');
  IF v_text IS NOT NULL THEN
    v_due := public.accounting_deadline_date(v_text, zone);
    IF v_due IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_due_date');
    END IF;
  END IF;
  v_reason := nullif(btrim(coalesce(p_value->>'reason', '')), '');
  IF length(v_reason) > 500 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_reason');
  END IF;
  prev := public.accounting_record_deadline(p_record);
  IF prev IS NOT DISTINCT FROM v_due THEN
    RETURN jsonb_build_object('ok', true);
  END IF;
  -- Changing or removing a recorded deadline is explained; a first deadline needs no reason.
  IF prev IS NOT NULL AND (v_reason IS NULL OR length(v_reason) < 3) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_reason');
  END IF;
  INSERT INTO public.accounting_payment_deadlines (record_id, due_date, reason, created_by) VALUES (p_record, v_due, v_reason, p_actor);
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'accounting.payment_deadline_set', 'accounting_record', p_record::text,
    jsonb_build_object('payment_due', prev), jsonb_build_object('payment_due', v_due, 'reason', v_reason));
  RETURN jsonb_build_object('ok', true);
END $$;

-- Entry and reading of expenses and statements, with the optional deadline.
CREATE OR REPLACE FUNCTION public.accounting_expense_add(p_actor uuid, p_value jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  zone text;
  n jsonb;
  res jsonb;
  pay jsonb;
  k text;
  paid boolean;
  pay_at timestamptz;
  v_due date;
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
  -- The payment deadline is optional; one that is given must be a real date.
  IF nullif(p_value->>'dueDate', '') IS NOT NULL THEN
    v_due := public.accounting_deadline_date(p_value->>'dueDate', zone);
    IF v_due IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_due_date');
    END IF;
  END IF;
  res := public.accounting_record_add(p_actor, (n - 'ok') || jsonb_build_object(
    'nature', 'document_confirmed_expense', 'importKey', 'manual:' || k, 'origin', 'manual', 'confirmation', 'confirmed'));
  IF NOT coalesce((res->>'ok')::boolean, false) OR coalesce((res->>'duplicate')::boolean, false) THEN
    RETURN res;
  END IF;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'accounting.expense_recorded', 'accounting_record', res->>'id', NULL,
    public.accounting_record_snapshot((res->>'id')::uuid) || CASE WHEN v_due IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('payment_due', v_due) END);
  IF v_due IS NOT NULL THEN
    INSERT INTO public.accounting_payment_deadlines (record_id, due_date, created_by) VALUES ((res->>'id')::uuid, v_due, p_actor);
  END IF;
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
END $function$;

CREATE OR REPLACE FUNCTION public.accounting_statement_confirm(p_actor uuid, p_account uuid, p_month date, p_value jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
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
  v_due date;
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
  -- The payment deadline is optional; one that is given must be a real date.
  IF nullif(p_value->>'dueDate', '') IS NOT NULL THEN
    v_due := public.accounting_deadline_date(p_value->>'dueDate', zone);
    IF v_due IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_due_date');
    END IF;
  END IF;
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
      public.accounting_record_snapshot((res->>'id')::uuid) || jsonb_build_object('provider_account_id', p_account)
        || CASE WHEN v_due IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('payment_due', v_due) END);
    IF v_due IS NOT NULL THEN
      INSERT INTO public.accounting_payment_deadlines (record_id, due_date, created_by) VALUES ((res->>'id')::uuid, v_due, p_actor);
    END IF;
  END IF;
  RETURN res;
END $function$;

CREATE OR REPLACE FUNCTION public.accounting_expense_records(p_actor uuid, p_from date, p_to date, p_filter jsonb, p_before_at timestamp with time zone, p_before_id uuid, p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
      'paid', x.paid::text, 'dueDate', x.due, 'createdAt', x.created_at, 'createdBy', x.email)
      ORDER BY x.occurred_at DESC, x.id DESC), '[]'::jsonb), count(*)
    INTO v_rows, v_count
  FROM (
    SELECT r.*, u.email, (SELECT c.id FROM public.accounting_records c WHERE c.corrects_id = r.id) AS corrected_by,
      CASE WHEN r.nature = 'document_confirmed_expense' THEN public.accounting_record_paid(r.id) END AS paid,
      CASE WHEN r.nature = 'document_confirmed_expense' THEN public.accounting_record_deadline(r.id) END AS due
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
END $function$;

CREATE OR REPLACE FUNCTION public.accounting_expenses_summary(p_actor uuid, p_period text, p_from date, p_to date, p_department text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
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
  v_overdue jsonb;
  v_today date;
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
      'statement', (SELECT nullif(q.statement, 'not_configured') FROM public.accounting_provider_requirements q WHERE q.account_id = a.id),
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
      'paid', public.accounting_record_paid(r.id)::text, 'dueDate', public.accounting_record_deadline(r.id)) ORDER BY r.period_start), '[]'::jsonb) INTO v_statements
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

  -- Of those, the ones whose recorded payment deadline has passed. An expense without a deadline is never overdue.
  v_today := (rng->>'today')::date;
  SELECT coalesce(jsonb_agg(jsonb_build_object('currency', g.currency, 'amount', g.amt::text, 'count', g.n, 'since', g.since)), '[]'::jsonb) INTO v_overdue
  FROM (
    SELECT e.currency, sum(e.amount - e.paid) AS amt, count(*) AS n, min(e.due) AS since
    FROM (SELECT r.currency, r.amount, public.accounting_record_paid(r.id) AS paid, public.accounting_record_deadline(r.id) AS due
            FROM public.accounting_records r
           WHERE r.nature = 'document_confirmed_expense' AND r.origin = 'manual' AND r.amount IS NOT NULL
             AND r.occurred_at >= ts_from AND r.occurred_at < ts_to
             AND (p_department IS NULL OR (f_none AND r.department_id IS NULL) OR r.department_id = f_dept)
             AND NOT r.is_void AND NOT EXISTS (SELECT 1 FROM public.accounting_records c WHERE c.corrects_id = r.id)) e
    WHERE e.amount > e.paid AND e.due IS NOT NULL AND e.due < v_today GROUP BY e.currency) g;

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
    'topups', v_topups, 'months', v_months, 'statements', v_statements, 'outstanding', v_outstanding, 'overdue', v_overdue,
    'departments', v_departments, 'department', p_department,
    'days', v_days, 'providerTotals', v_totals, 'classes', v_classes);
END $function$;

CREATE OR REPLACE FUNCTION public.accounting_reconciliation(p_actor uuid, p_account uuid, p_month date, p_engines jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
      'isCorrection', r.corrects_id IS NOT NULL, 'paid', public.accounting_record_paid(r.id)::text,
      'dueDate', public.accounting_record_deadline(r.id)) INTO v_statement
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
END $function$;

-- ===== 3. Provider balances for Financial Control =====
ALTER TABLE public.accounting_control_settings
  ADD COLUMN balance_yellow_percent numeric(8,2) CHECK (balance_yellow_percent IS NULL OR (balance_yellow_percent > 0 AND balance_yellow_percent <= 100000)),
  ADD COLUMN balance_red_percent numeric(8,2) CHECK (balance_red_percent IS NULL OR (balance_red_percent > 0 AND balance_red_percent <= 100000)),
  ADD COLUMN balance_min_amount numeric(14,2) CHECK (balance_min_amount IS NULL OR balance_min_amount >= 0),
  ADD CONSTRAINT accounting_control_balance_levels CHECK (balance_red_percent IS NULL OR (balance_yellow_percent IS NOT NULL AND balance_red_percent >= balance_yellow_percent));

-- What was recorded between a balance and the edge of the month it stands for: at most three days of one account.
CREATE FUNCTION public.accounting_balance_gap(p_account uuid, p_currency text, p_at timestamptz, p_edge timestamptz, p_engines jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT jsonb_build_object('before', p_at < p_edge, 'edge', p_edge,
    'usage', (SELECT jsonb_build_object('summaries', u.summaries::text, 'summariesCount', u.summaries_count,
        'summariesOther', u.summaries_other, 'reportedOps', u.reported_ops::text, 'estimatedOps', u.estimated_ops::text,
        'opsCount', u.ops_count, 'unknownOps', u.unknown_ops, 'otherOps', u.other_ops)
      FROM public.accounting_provider_usage(p_account, least(p_at, p_edge), greatest(p_at, p_edge), p_engines) u),
    'topups', (SELECT coalesce(sum(x.amount) FILTER (WHERE x.currency = p_currency), 0)::text FROM public.provider_finance_topups x
      WHERE x.account_id = p_account AND x.cancelled_at IS NULL AND x.occurred_at > least(p_at, p_edge) AND x.occurred_at <= greatest(p_at, p_edge)),
    'adjustments', (SELECT coalesce(sum(x.amount) FILTER (WHERE x.currency = p_currency), 0)::text FROM public.provider_finance_adjustments x
      WHERE x.account_id = p_account AND x.effective_at > least(p_at, p_edge) AND x.effective_at <= greatest(p_at, p_edge)),
    'movements', (SELECT count(*) FROM public.provider_finance_topups x
      WHERE x.account_id = p_account AND x.cancelled_at IS NULL AND x.occurred_at > least(p_at, p_edge) AND x.occurred_at <= greatest(p_at, p_edge))
      + (SELECT count(*) FROM public.provider_finance_adjustments x
      WHERE x.account_id = p_account AND x.effective_at > least(p_at, p_edge) AND x.effective_at <= greatest(p_at, p_edge)),
    'otherCurrency', (SELECT count(*) FROM public.provider_finance_topups x
      WHERE x.account_id = p_account AND x.cancelled_at IS NULL AND x.currency <> p_currency AND x.occurred_at > least(p_at, p_edge) AND x.occurred_at <= greatest(p_at, p_edge))
      + (SELECT count(*) FROM public.provider_finance_adjustments x
      WHERE x.account_id = p_account AND x.currency <> p_currency AND x.effective_at > least(p_at, p_edge) AND x.effective_at <= greatest(p_at, p_edge)))
$$;

-- The recorded balances at the two edges of each completed month since p_from (at most the last twelve),
-- for every provider account, with the top-ups and corrections of the month. The consumption of the month
-- is taken by the caller from the consolidated provider months; single operations are read only for the
-- short time between a balance and its edge, and only when both balances exist. Bounded: at most p_pairs
-- account months get that reading, the others are returned as skipped.
CREATE FUNCTION public.accounting_balance_review(p_actor uuid, p_from date, p_engines jsonb, p_pairs integer DEFAULT 200) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  zone text;
  today date;
  m date;
  m_first date;
  m_last date;
  m_from timestamptz;
  m_to timestamptz;
  a record;
  o record;
  c record;
  v_rows jsonb := '[]'::jsonb;
  v_row jsonb;
  v_done integer := 0;
  v_skipped integer := 0;
  v_cap integer := least(greatest(coalesce(p_pairs, 200), 1), 500);
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'view_expenses') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_from IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_range');
  END IF;
  SELECT s.time_zone INTO zone FROM public.accounting_settings s WHERE s.id;
  today := (now() AT TIME ZONE zone)::date;
  -- The last completed month, and back from it: whole months that began on or after p_from, twelve at most.
  m_last := (date_trunc('month', today) - interval '1 month')::date;
  m_first := greatest((date_trunc('month', p_from - 1) + interval '1 month')::date, (m_last - interval '11 months')::date);
  m := m_last;
  WHILE m >= m_first LOOP
    m_from := m::timestamp AT TIME ZONE zone;
    m_to := (m + interval '1 month')::timestamp AT TIME ZONE zone;
    FOR a IN SELECT x.id, x.currency FROM public.provider_finance_accounts x ORDER BY x.id LIMIT 500 LOOP
      SELECT r.amount, r.observed_at, r.kind INTO o FROM public.provider_finance_readings r
       WHERE r.account_id = a.id AND r.kind IN ('manual','reported') AND r.amount IS NOT NULL AND r.currency = a.currency
         AND r.observed_at >= m_from - interval '3 days' AND r.observed_at <= m_from + interval '3 days'
       ORDER BY abs(extract(epoch FROM (r.observed_at - m_from))), r.created_at DESC LIMIT 1;
      SELECT r.amount, r.observed_at, r.kind INTO c FROM public.provider_finance_readings r
       WHERE r.account_id = a.id AND r.kind IN ('manual','reported') AND r.amount IS NOT NULL AND r.currency = a.currency
         AND r.observed_at >= m_to - interval '3 days' AND r.observed_at <= m_to + interval '3 days'
         AND (o.observed_at IS NULL OR r.observed_at > o.observed_at)
       ORDER BY abs(extract(epoch FROM (r.observed_at - m_to))), r.created_at DESC LIMIT 1;
      v_row := jsonb_build_object('accountId', a.id, 'month', m,
        'opening', CASE WHEN o.observed_at IS NULL THEN NULL ELSE jsonb_build_object('amount', o.amount::text, 'at', o.observed_at, 'kind', o.kind) END,
        'closing', CASE WHEN c.observed_at IS NULL THEN NULL ELSE jsonb_build_object('amount', c.amount::text, 'at', c.observed_at, 'kind', c.kind) END,
        'skipped', false);
      IF o.observed_at IS NOT NULL AND c.observed_at IS NOT NULL THEN
        IF v_done >= v_cap THEN
          v_skipped := v_skipped + 1;
          v_row := v_row || jsonb_build_object('skipped', true);
        ELSE
          v_done := v_done + 1;
          v_row := v_row || jsonb_build_object(
            'openingGap', public.accounting_balance_gap(a.id, a.currency, o.observed_at, m_from, p_engines),
            'closingGap', public.accounting_balance_gap(a.id, a.currency, c.observed_at, m_to, p_engines),
            'topups', (SELECT jsonb_build_object('amount', (sum(x.amount) FILTER (WHERE x.currency = a.currency))::text,
                'count', count(*) FILTER (WHERE x.currency = a.currency), 'other', count(*) FILTER (WHERE x.currency <> a.currency))
              FROM public.provider_finance_topups x
             WHERE x.account_id = a.id AND x.cancelled_at IS NULL AND x.occurred_at >= m_from AND x.occurred_at < m_to),
            'adjustments', (SELECT jsonb_build_object('amount', (sum(x.amount) FILTER (WHERE x.currency = a.currency))::text,
                'count', count(*) FILTER (WHERE x.currency = a.currency), 'other', count(*) FILTER (WHERE x.currency <> a.currency))
              FROM public.provider_finance_adjustments x
             WHERE x.account_id = a.id AND x.effective_at >= m_from AND x.effective_at < m_to));
        END IF;
      END IF;
      v_rows := v_rows || v_row;
    END LOOP;
    m := (m - interval '1 month')::date;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'firstMonth', m_first, 'lastMonth', m_last, 'rows', v_rows, 'skipped', v_skipped);
END $$;

-- The control settings with the balance thresholds.
CREATE OR REPLACE FUNCTION public.accounting_control_settings_json(s accounting_control_settings)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'enabled', s.enabled, 'rules', s.rules, 'intervalMinutes', s.interval_minutes, 'startDate', s.start_date,
    'statementYellowDays', s.statement_yellow_days, 'statementRedDays', s.statement_red_days, 'statementReminderDays', s.statement_reminder_days,
    'increaseYellowPercent', s.increase_yellow_percent::text, 'increaseRedPercent', s.increase_red_percent::text, 'increaseMinAmount', s.increase_min_amount::text,
    'freshnessYellowHours', s.freshness_yellow_hours, 'freshnessRedHours', s.freshness_red_hours,
    'reconcileYellowPercent', s.reconcile_yellow_percent::text, 'reconcileRedPercent', s.reconcile_red_percent::text,
    'balanceYellowPercent', s.balance_yellow_percent::text, 'balanceRedPercent', s.balance_red_percent::text, 'balanceMinAmount', s.balance_min_amount::text,
    'version', s.version)
$function$;

CREATE OR REPLACE FUNCTION public.accounting_control_settings_save(p_actor uuid, p_value jsonb, p_expected_version integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  cur public.accounting_control_settings;
  nxt public.accounting_control_settings;
  v_rules jsonb := '{}'::jsonb;
  k text;
  today date;
BEGIN
  IF p_actor IS NULL OR NOT public.accounting_can(p_actor, 'manage_control') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' OR length(p_value::text) > 4000
     OR jsonb_typeof(p_value->'enabled') IS DISTINCT FROM 'boolean' OR jsonb_typeof(p_value->'rules') IS DISTINCT FROM 'object' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  SELECT * INTO cur FROM public.accounting_control_settings x WHERE x.id FOR UPDATE;
  IF cur.version IS DISTINCT FROM p_expected_version THEN
    RETURN jsonb_build_object('ok', false, 'error', 'conflict');
  END IF;
  FOREACH k IN ARRAY public.accounting_control_rules() LOOP
    IF jsonb_typeof(p_value->'rules'->k) = 'boolean' AND (p_value->'rules'->>k)::boolean = false THEN
      v_rules := v_rules || jsonb_build_object(k, false);
    END IF;
  END LOOP;
  SELECT (now() AT TIME ZONE s.time_zone)::date INTO today FROM public.accounting_settings s WHERE s.id;
  BEGIN
    UPDATE public.accounting_control_settings x SET
      enabled = (p_value->>'enabled')::boolean,
      rules = v_rules,
      interval_minutes = nullif(p_value->>'intervalMinutes', '')::integer,
      start_date = nullif(p_value->>'startDate', '')::date,
      statement_yellow_days = nullif(p_value->>'statementYellowDays', '')::integer,
      statement_red_days = nullif(p_value->>'statementRedDays', '')::integer,
      statement_reminder_days = nullif(p_value->>'statementReminderDays', '')::integer,
      increase_yellow_percent = nullif(p_value->>'increaseYellowPercent', '')::numeric,
      increase_red_percent = nullif(p_value->>'increaseRedPercent', '')::numeric,
      increase_min_amount = nullif(p_value->>'increaseMinAmount', '')::numeric,
      freshness_yellow_hours = nullif(p_value->>'freshnessYellowHours', '')::integer,
      freshness_red_hours = nullif(p_value->>'freshnessRedHours', '')::integer,
      reconcile_yellow_percent = nullif(p_value->>'reconcileYellowPercent', '')::numeric,
      reconcile_red_percent = nullif(p_value->>'reconcileRedPercent', '')::numeric,
      balance_yellow_percent = nullif(p_value->>'balanceYellowPercent', '')::numeric,
      balance_red_percent = nullif(p_value->>'balanceRedPercent', '')::numeric,
      balance_min_amount = nullif(p_value->>'balanceMinAmount', '')::numeric,
      version = x.version + 1, updated_at = now(), updated_by = p_actor
    WHERE x.id RETURNING * INTO nxt;
  EXCEPTION WHEN check_violation OR invalid_text_representation OR numeric_value_out_of_range OR datetime_field_overflow OR invalid_datetime_format THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END;
  -- The checks read one custom period, which the accounting periods limit to ten years.
  IF nxt.start_date IS NOT NULL AND (nxt.start_date > today OR today - nxt.start_date > 3660) THEN
    RAISE EXCEPTION 'accounting_control_start_date' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'accounting.control_settings_changed', 'accounting_control_settings', 'settings',
    public.accounting_control_settings_json(cur), public.accounting_control_settings_json(nxt));
  RETURN jsonb_build_object('ok', true);
EXCEPTION WHEN SQLSTATE 'P0001' THEN
  RETURN jsonb_build_object('ok', false, 'error', 'invalid_start_date');
END $function$;

REVOKE ALL ON FUNCTION public.accounting_provider_requirement_set(uuid, uuid, text), public.accounting_record_deadline(uuid),
  public.accounting_deadline_date(text, text), public.accounting_deadline_set(uuid, uuid, jsonb),
  public.accounting_balance_gap(uuid, text, timestamptz, timestamptz, jsonb), public.accounting_balance_review(uuid, date, jsonb, integer)
  FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accounting_provider_requirement_set(uuid, uuid, text), public.accounting_record_deadline(uuid),
  public.accounting_deadline_date(text, text), public.accounting_deadline_set(uuid, uuid, jsonb),
  public.accounting_balance_gap(uuid, text, timestamptz, timestamptz, jsonb), public.accounting_balance_review(uuid, date, jsonb, integer)
  TO service_role;
