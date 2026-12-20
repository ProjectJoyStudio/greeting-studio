-- Project Joy Accounting, stage 1 (Order 35): the foundation. Settings, categories, financial sources,
-- individual access and the protected record model. Nothing here imports, converts or calculates money,
-- and no existing financial record is copied or changed.

-- ===== Settings (one row) =====
CREATE TABLE public.accounting_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  reporting_currency text NOT NULL DEFAULT 'EUR' CHECK (reporting_currency ~ '^[A-Z]{3}$'),
  time_zone text NOT NULL DEFAULT 'UTC' CHECK (length(time_zone) BETWEEN 1 AND 64),
  fiscal_year_start_month integer CHECK (fiscal_year_start_month IS NULL OR fiscal_year_start_month BETWEEN 1 AND 12),
  tax jsonb NOT NULL DEFAULT '{}'::jsonb,
  imports_enabled boolean NOT NULL DEFAULT false CHECK (NOT imports_enabled),
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
COMMENT ON COLUMN public.accounting_settings.fiscal_year_start_month IS 'First month of the reporting year; NULL = not set. No statutory period is assumed.';
COMMENT ON COLUMN public.accounting_settings.tax IS 'Tax details as entered by the owner (country, numbers, VAT status, note). No rate, regime or recognition rule lives here or in code.';
COMMENT ON COLUMN public.accounting_settings.imports_enabled IS 'Automatic financial imports. Constrained off in stage 1; a later order lifts the constraint.';
INSERT INTO public.accounting_settings (id) VALUES (true);

-- ===== Categories =====
CREATE TABLE public.accounting_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('income','expense','financial')),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  deactivated_at timestamptz
);
CREATE UNIQUE INDEX accounting_categories_name ON public.accounting_categories (kind, lower(btrim(name)));

-- ===== Financial sources =====
-- Where financial information comes from. The type is an open key, never a provider name; a provider's
-- financial account is referenced by its existing identifier, not registered a second time.
CREATE TABLE public.accounting_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_type text NOT NULL CHECK (source_type ~ '^[a-z][a-z0-9_]{1,39}$'),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  provider_account_id uuid REFERENCES public.provider_finance_accounts(id),
  external_ref text CHECK (external_ref IS NULL OR length(external_ref) BETWEEN 1 AND 200),
  active boolean NOT NULL DEFAULT true,
  import_mode text NOT NULL DEFAULT 'off' CHECK (import_mode = 'off'),
  import_cursor jsonb,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  deactivated_at timestamptz
);
CREATE UNIQUE INDEX accounting_sources_name ON public.accounting_sources (source_type, lower(btrim(name)));
CREATE UNIQUE INDEX accounting_sources_provider_account ON public.accounting_sources (provider_account_id) WHERE provider_account_id IS NOT NULL;
COMMENT ON COLUMN public.accounting_sources.external_ref IS 'Reference to a record of another existing system (a product key, a payment system key, the charity section).';
COMMENT ON COLUMN public.accounting_sources.import_mode IS 'How records arrive from this source. Constrained off in stage 1.';
COMMENT ON COLUMN public.accounting_sources.import_cursor IS 'Where the last incremental import stopped. Unused in stage 1.';

-- ===== Financial records (protected history; nothing writes here in stage 1) =====
-- money_in / money_out are real movements of money; cost is an operating cost calculation; internal is
-- not money at all. A provider top-up (money_out) and the later consumption of the same funds (cost)
-- are therefore never added together as two expenses, and internal credits are never income.
CREATE FUNCTION public.accounting_nature_class(p_nature text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE p_nature
    WHEN 'monetary_income' THEN 'money_in'
    WHEN 'monetary_payment' THEN 'money_out'
    WHEN 'customer_refund' THEN 'money_out'
    WHEN 'provider_topup' THEN 'money_out'
    WHEN 'charity_bank_transfer' THEN 'money_out'
    WHEN 'provider_reported_expense' THEN 'cost'
    WHEN 'document_confirmed_expense' THEN 'cost'
    WHEN 'estimated_cost' THEN 'cost'
    WHEN 'internal_credits' THEN 'internal'
    WHEN 'charity_credit_equivalent' THEN 'internal'
  END
$$;

CREATE TABLE public.accounting_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nature text NOT NULL CHECK (public.accounting_nature_class(nature) IS NOT NULL),
  category_id uuid REFERENCES public.accounting_categories(id),
  source_id uuid REFERENCES public.accounting_sources(id),
  source_ref text CHECK (source_ref IS NULL OR length(source_ref) BETWEEN 1 AND 200),
  import_key text CHECK (import_key IS NULL OR length(import_key) BETWEEN 1 AND 200),
  amount numeric,
  currency text CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  credits numeric,
  occurred_at timestamptz NOT NULL,
  origin text NOT NULL CHECK (origin IN ('manual','imported','provider_reported','document','calculated')),
  confirmation text NOT NULL CHECK (confirmation IN ('confirmed','unconfirmed','estimated','unknown')),
  reporting_amount numeric,
  reporting_currency text CHECK (reporting_currency IS NULL OR reporting_currency ~ '^[A-Z]{3}$'),
  exchange_rate numeric CHECK (exchange_rate IS NULL OR exchange_rate > 0),
  exchange_rate_date date,
  exchange_rate_source text CHECK (exchange_rate_source IS NULL OR length(exchange_rate_source) BETWEEN 1 AND 200),
  corrects_id uuid REFERENCES public.accounting_records(id),
  note text CHECK (note IS NULL OR length(note) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  -- An amount always carries its currency; a missing amount is unknown, never 0.
  CONSTRAINT accounting_records_amount_currency CHECK ((amount IS NULL) = (currency IS NULL)),
  -- A converted amount exists only together with its rate, the rate's date and its source.
  CONSTRAINT accounting_records_conversion CHECK (
    (reporting_amount IS NULL AND reporting_currency IS NULL AND exchange_rate IS NULL AND exchange_rate_date IS NULL AND exchange_rate_source IS NULL)
    OR (amount IS NOT NULL AND reporting_amount IS NOT NULL AND reporting_currency IS NOT NULL AND exchange_rate IS NOT NULL
        AND exchange_rate_date IS NOT NULL AND exchange_rate_source IS NOT NULL)),
  CONSTRAINT accounting_records_import_source CHECK (import_key IS NULL OR source_id IS NOT NULL)
);
CREATE UNIQUE INDEX accounting_records_import ON public.accounting_records (source_id, import_key) WHERE import_key IS NOT NULL;
CREATE INDEX accounting_records_occurred ON public.accounting_records (occurred_at DESC, id);
CREATE INDEX accounting_records_source ON public.accounting_records (source_id, occurred_at DESC);
CREATE INDEX accounting_records_category ON public.accounting_records (category_id);
CREATE INDEX accounting_records_corrects ON public.accounting_records (corrects_id) WHERE corrects_id IS NOT NULL;
COMMENT ON COLUMN public.accounting_records.corrects_id IS 'A correction is a new record pointing at the one it corrects; the original stays.';
COMMENT ON COLUMN public.accounting_records.import_key IS 'Stable key of the record in its source: one record per source and key, so an import can be repeated safely.';

CREATE FUNCTION public.accounting_history_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION 'accounting history cannot be changed or removed; record a correction instead';
END $$;
CREATE TRIGGER accounting_records_immutable BEFORE UPDATE OR DELETE ON public.accounting_records
  FOR EACH ROW EXECUTE FUNCTION public.accounting_history_immutable();

-- Links from a record to its supporting documents. The documents themselves arrive with a later order.
CREATE TABLE public.accounting_record_documents (
  record_id uuid NOT NULL REFERENCES public.accounting_records(id),
  document_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  PRIMARY KEY (record_id, document_id)
);
CREATE INDEX accounting_record_documents_document ON public.accounting_record_documents (document_id);

-- Totals per period, kept up to date step by step by a later order, so that pages never add up
-- single records. One row per period, source, nature, category and currency: currencies stay apart.
CREATE TABLE public.accounting_period_totals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  granularity text NOT NULL CHECK (granularity IN ('day','month')),
  period_start date NOT NULL,
  time_zone text NOT NULL,
  nature text NOT NULL CHECK (public.accounting_nature_class(nature) IS NOT NULL),
  source_id uuid REFERENCES public.accounting_sources(id),
  category_id uuid REFERENCES public.accounting_categories(id),
  currency text CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  amount numeric,
  credits numeric,
  records_count bigint NOT NULL DEFAULT 0,
  unknown_count bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX accounting_period_totals_key ON public.accounting_period_totals (
  granularity, period_start, time_zone, nature,
  coalesce(source_id, '00000000-0000-0000-0000-000000000000'::uuid),
  coalesce(category_id, '00000000-0000-0000-0000-000000000000'::uuid),
  coalesce(currency, ''));
CREATE INDEX accounting_period_totals_source ON public.accounting_period_totals (source_id);
CREATE INDEX accounting_period_totals_category ON public.accounting_period_totals (category_id);
COMMENT ON COLUMN public.accounting_period_totals.unknown_count IS 'Records of the period whose amount is unknown; they are counted, never added as 0.';

-- ===== Individual access =====
-- One row per person the Super Admin let in. Rows are never deleted: access is switched off.
CREATE TABLE public.accounting_access (
  user_id uuid PRIMARY KEY,
  permissions text[] NOT NULL DEFAULT '{}',
  active boolean NOT NULL DEFAULT true,
  note text CHECK (note IS NULL OR length(note) <= 200),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);

ALTER TABLE public.accounting_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accounting_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accounting_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accounting_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accounting_record_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accounting_period_totals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accounting_access ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.accounting_settings, public.accounting_categories, public.accounting_sources, public.accounting_records,
  public.accounting_record_documents, public.accounting_period_totals, public.accounting_access FROM public, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.accounting_settings, public.accounting_categories, public.accounting_sources,
  public.accounting_period_totals, public.accounting_access TO service_role;
GRANT SELECT, INSERT ON public.accounting_records, public.accounting_record_documents TO service_role;

-- ===== Rights =====
-- The list of individual permissions. A later subsection adds its key here.
CREATE FUNCTION public.accounting_perms() RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT ARRAY['view_overview','view_income','view_expenses','edit_records','confirm_reconciliations','view_charity',
    'view_documents','upload_documents','export_reports','use_ai_assistant','manage_settings']
$$;

-- The Super Admin: always, whatever the access table says. Anyone else: only an active individual grant
-- of exactly this permission ('any' = at least one). No other role counts.
CREATE FUNCTION public.accounting_can(p_user uuid, p_perm text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT p_user IS NOT NULL AND (
    public.is_super_admin(p_user)
    OR EXISTS (SELECT 1 FROM public.accounting_access a
                WHERE a.user_id = p_user AND a.active
                  AND ((p_perm = 'any' AND cardinality(a.permissions) > 0) OR p_perm = ANY(a.permissions))))
$$;

CREATE FUNCTION public.accounting_rights(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT CASE
    WHEN p_user IS NULL THEN jsonb_build_object('superAdmin', false, 'permissions', '[]'::jsonb)
    WHEN public.is_super_admin(p_user) THEN jsonb_build_object('superAdmin', true, 'permissions', to_jsonb(public.accounting_perms()))
    ELSE jsonb_build_object('superAdmin', false, 'permissions', coalesce(
      (SELECT to_jsonb(ARRAY(SELECT p FROM unnest(public.accounting_perms()) p WHERE p = ANY(a.permissions)))
         FROM public.accounting_access a WHERE a.user_id = p_user AND a.active), '[]'::jsonb))
  END
$$;

-- ===== Settings =====
CREATE FUNCTION public.accounting_settings_save(p_actor uuid, p_value jsonb, p_expected_version integer) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  cur public.accounting_settings;
  nxt public.accounting_settings;
  raw jsonb;
  clean jsonb := '{}'::jsonb;
  k text;
  v text;
BEGIN
  IF NOT public.accounting_can(p_actor, 'manage_settings') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' OR length(p_value::text) > 6000 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  SELECT * INTO cur FROM public.accounting_settings WHERE id FOR UPDATE;
  IF cur.version IS DISTINCT FROM p_expected_version THEN
    RETURN jsonb_build_object('ok', false, 'error', 'conflict');
  END IF;
  nxt := cur;

  IF jsonb_typeof(p_value->'reportingCurrency') IS DISTINCT FROM 'string' OR (p_value->>'reportingCurrency') !~ '^[A-Z]{3}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_currency');
  END IF;
  nxt.reporting_currency := p_value->>'reportingCurrency';

  IF jsonb_typeof(p_value->'timeZone') IS DISTINCT FROM 'string'
     OR NOT EXISTS (SELECT 1 FROM pg_timezone_names z WHERE z.name = p_value->>'timeZone') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_time_zone');
  END IF;
  nxt.time_zone := p_value->>'timeZone';

  IF NOT (p_value ? 'fiscalYearStartMonth') OR jsonb_typeof(p_value->'fiscalYearStartMonth') = 'null' THEN
    nxt.fiscal_year_start_month := NULL;
  ELSIF jsonb_typeof(p_value->'fiscalYearStartMonth') = 'number' AND (p_value->>'fiscalYearStartMonth') ~ '^([1-9]|1[0-2])$' THEN
    nxt.fiscal_year_start_month := (p_value->>'fiscalYearStartMonth')::integer;
  ELSE
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;

  raw := coalesce(p_value->'tax', '{}'::jsonb);
  IF jsonb_typeof(raw) <> 'object' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  FOREACH k IN ARRAY ARRAY['country','taxNumber','vatNumber','vatStatus','note'] LOOP
    IF NOT (raw ? k) OR jsonb_typeof(raw->k) = 'null' THEN CONTINUE; END IF;
    IF jsonb_typeof(raw->k) <> 'string' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_tax');
    END IF;
    v := btrim(raw->>k);
    IF v = '' THEN CONTINUE; END IF;
    IF (k = 'country' AND v !~ '^[A-Z]{2}$')
       OR (k IN ('taxNumber','vatNumber') AND length(v) > 60)
       OR (k = 'vatStatus' AND v NOT IN ('registered','not_registered'))
       OR (k = 'note' AND length(v) > 2000) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_tax');
    END IF;
    clean := clean || jsonb_build_object(k, v);
  END LOOP;
  nxt.tax := clean;

  IF nxt.reporting_currency = cur.reporting_currency AND nxt.time_zone = cur.time_zone
     AND nxt.fiscal_year_start_month IS NOT DISTINCT FROM cur.fiscal_year_start_month AND nxt.tax = cur.tax THEN
    RETURN jsonb_build_object('ok', true, 'version', cur.version);
  END IF;

  UPDATE public.accounting_settings SET reporting_currency = nxt.reporting_currency, time_zone = nxt.time_zone,
    fiscal_year_start_month = nxt.fiscal_year_start_month, tax = nxt.tax,
    version = cur.version + 1, updated_at = now(), updated_by = p_actor WHERE id;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'accounting.settings_updated', 'accounting_settings', 'global',
    jsonb_build_object('reporting_currency', cur.reporting_currency, 'time_zone', cur.time_zone,
      'fiscal_year_start_month', cur.fiscal_year_start_month, 'tax', cur.tax),
    jsonb_build_object('reporting_currency', nxt.reporting_currency, 'time_zone', nxt.time_zone,
      'fiscal_year_start_month', nxt.fiscal_year_start_month, 'tax', nxt.tax));
  RETURN jsonb_build_object('ok', true, 'version', cur.version + 1);
END $$;

-- Creates (p_id null), renames, deactivates or reactivates a category. The kind never changes and a
-- category is never deleted, so records that use it stay valid.
CREATE FUNCTION public.accounting_category_save(p_actor uuid, p_id uuid, p_value jsonb, p_expected_version integer) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  cur public.accounting_categories;
  nxt public.accounting_categories;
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
    IF coalesce(p_value->>'kind', '') NOT IN ('income','expense','financial') THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid');
    END IF;
    BEGIN
      INSERT INTO public.accounting_categories (kind, name, created_by, updated_by)
      VALUES (p_value->>'kind', nm, p_actor, p_actor) RETURNING * INTO nxt;
    EXCEPTION WHEN unique_violation THEN
      RETURN jsonb_build_object('ok', false, 'error', 'duplicate');
    END;
    INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
    VALUES (p_actor, 'accounting.category_created', 'accounting_category', nxt.id::text, NULL,
      jsonb_build_object('kind', nxt.kind, 'name', nxt.name, 'active', nxt.active));
    RETURN jsonb_build_object('ok', true, 'id', nxt.id, 'version', nxt.version);
  END IF;

  SELECT * INTO cur FROM public.accounting_categories WHERE id = p_id FOR UPDATE;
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
  act := CASE WHEN cur.active AND NOT nxt.active THEN 'accounting.category_deactivated'
              WHEN nxt.active AND NOT cur.active THEN 'accounting.category_reactivated'
              ELSE 'accounting.category_renamed' END;
  BEGIN
    UPDATE public.accounting_categories SET name = nxt.name, active = nxt.active,
      deactivated_at = CASE WHEN nxt.active THEN NULL ELSE coalesce(cur.deactivated_at, now()) END,
      version = cur.version + 1, updated_at = now(), updated_by = p_actor WHERE id = p_id;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('ok', false, 'error', 'duplicate');
  END;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, act, 'accounting_category', cur.id::text,
    jsonb_build_object('kind', cur.kind, 'name', cur.name, 'active', cur.active),
    jsonb_build_object('kind', cur.kind, 'name', nxt.name, 'active', nxt.active));
  RETURN jsonb_build_object('ok', true, 'id', cur.id, 'version', cur.version + 1);
END $$;

-- Creates (p_id null), renames, relinks, deactivates or reactivates a financial source. The type
-- never changes and a source is never deleted.
CREATE FUNCTION public.accounting_source_save(p_actor uuid, p_id uuid, p_value jsonb, p_expected_version integer) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  cur public.accounting_sources;
  nxt public.accounting_sources;
  nm text;
  acc uuid;
  ref text;
  act text;
BEGIN
  IF NOT public.accounting_can(p_actor, 'manage_settings') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' OR length(p_value::text) > 2000
     OR (p_value ? 'active' AND jsonb_typeof(p_value->'active') <> 'boolean')
     OR (p_value ? 'providerAccountId' AND jsonb_typeof(p_value->'providerAccountId') NOT IN ('string','null'))
     OR (p_value ? 'externalRef' AND jsonb_typeof(p_value->'externalRef') NOT IN ('string','null')) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  nm := btrim(coalesce(p_value->>'name', ''));
  IF jsonb_typeof(p_value->'name') IS DISTINCT FROM 'string' OR length(nm) NOT BETWEEN 1 AND 80 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_name');
  END IF;
  ref := nullif(btrim(coalesce(p_value->>'externalRef', '')), '');
  IF ref IS NOT NULL AND length(ref) > 200 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  IF nullif(p_value->>'providerAccountId', '') IS NOT NULL THEN
    IF (p_value->>'providerAccountId') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid');
    END IF;
    acc := (p_value->>'providerAccountId')::uuid;
    IF NOT EXISTS (SELECT 1 FROM public.provider_finance_accounts f WHERE f.id = acc) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'account_missing');
    END IF;
  END IF;

  IF p_id IS NULL THEN
    IF coalesce(p_value->>'sourceType', '') !~ '^[a-z][a-z0-9_]{1,39}$' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid');
    END IF;
    BEGIN
      INSERT INTO public.accounting_sources (source_type, name, provider_account_id, external_ref, created_by, updated_by)
      VALUES (p_value->>'sourceType', nm, acc, ref, p_actor, p_actor) RETURNING * INTO nxt;
    EXCEPTION WHEN unique_violation THEN
      RETURN jsonb_build_object('ok', false, 'error', 'duplicate');
    END;
    INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
    VALUES (p_actor, 'accounting.source_created', 'accounting_source', nxt.id::text, NULL,
      jsonb_build_object('source_type', nxt.source_type, 'name', nxt.name, 'provider_account_id', nxt.provider_account_id,
        'external_ref', nxt.external_ref, 'active', nxt.active));
    RETURN jsonb_build_object('ok', true, 'id', nxt.id, 'version', nxt.version);
  END IF;

  SELECT * INTO cur FROM public.accounting_sources WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF cur.version IS DISTINCT FROM p_expected_version THEN
    RETURN jsonb_build_object('ok', false, 'error', 'conflict');
  END IF;
  nxt := cur;
  nxt.name := nm;
  nxt.active := coalesce((p_value->>'active')::boolean, cur.active);
  IF p_value ? 'providerAccountId' THEN nxt.provider_account_id := acc; END IF;
  IF p_value ? 'externalRef' THEN nxt.external_ref := ref; END IF;
  IF nxt.name = cur.name AND nxt.active = cur.active AND nxt.provider_account_id IS NOT DISTINCT FROM cur.provider_account_id
     AND nxt.external_ref IS NOT DISTINCT FROM cur.external_ref THEN
    RETURN jsonb_build_object('ok', true, 'id', cur.id, 'version', cur.version);
  END IF;
  act := CASE WHEN cur.active AND NOT nxt.active THEN 'accounting.source_deactivated'
              WHEN nxt.active AND NOT cur.active THEN 'accounting.source_reactivated'
              ELSE 'accounting.source_updated' END;
  BEGIN
    UPDATE public.accounting_sources SET name = nxt.name, active = nxt.active, provider_account_id = nxt.provider_account_id,
      external_ref = nxt.external_ref,
      deactivated_at = CASE WHEN nxt.active THEN NULL ELSE coalesce(cur.deactivated_at, now()) END,
      version = cur.version + 1, updated_at = now(), updated_by = p_actor WHERE id = p_id;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('ok', false, 'error', 'duplicate');
  END;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, act, 'accounting_source', cur.id::text,
    jsonb_build_object('source_type', cur.source_type, 'name', cur.name, 'provider_account_id', cur.provider_account_id,
      'external_ref', cur.external_ref, 'active', cur.active),
    jsonb_build_object('source_type', cur.source_type, 'name', nxt.name, 'provider_account_id', nxt.provider_account_id,
      'external_ref', nxt.external_ref, 'active', nxt.active));
  RETURN jsonb_build_object('ok', true, 'id', cur.id, 'version', cur.version + 1);
END $$;

-- ===== Access management: the Super Admin only =====
-- Grants, changes, switches off or restores one person's accounting access and records it. A Super
-- Admin is never given a row: their access does not depend on this table.
CREATE FUNCTION public.accounting_access_set(
  p_actor uuid, p_user uuid, p_permissions text[], p_active boolean, p_note text, p_expected_version integer
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  cur public.accounting_access;
  perms text[];
  nt text := nullif(btrim(coalesce(p_note, '')), '');
  act text;
BEGIN
  IF p_actor IS NULL OR NOT public.is_super_admin(p_actor) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_user IS NULL OR p_active IS NULL OR (nt IS NOT NULL AND length(nt) > 200) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p_user) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'no_account');
  END IF;
  IF public.is_super_admin(p_user) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'super_admin_target');
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(coalesce(p_permissions, '{}'::text[])) p WHERE p IS NULL OR NOT (p = ANY(public.accounting_perms()))) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  perms := ARRAY(SELECT p FROM unnest(public.accounting_perms()) p WHERE p = ANY(coalesce(p_permissions, '{}'::text[])));
  IF p_active AND cardinality(perms) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'no_permissions');
  END IF;

  SELECT * INTO cur FROM public.accounting_access WHERE user_id = p_user FOR UPDATE;
  IF NOT FOUND THEN
    IF NOT p_active OR coalesce(p_expected_version, 0) <> 0 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'conflict');
    END IF;
    BEGIN
      INSERT INTO public.accounting_access (user_id, permissions, active, note, created_by, updated_by)
      VALUES (p_user, perms, true, nt, p_actor, p_actor);
    EXCEPTION WHEN unique_violation THEN
      RETURN jsonb_build_object('ok', false, 'error', 'conflict');
    END;
    INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
    VALUES (p_actor, 'accounting.access_granted', 'accounting_access', p_user::text, NULL,
      jsonb_build_object('permissions', perms, 'active', true, 'note', nt));
    RETURN jsonb_build_object('ok', true, 'version', 1);
  END IF;

  IF cur.version IS DISTINCT FROM p_expected_version THEN
    RETURN jsonb_build_object('ok', false, 'error', 'conflict');
  END IF;
  -- Switching access off keeps the stored permissions, so the history shows what was held.
  IF NOT p_active THEN perms := cur.permissions; END IF;
  IF perms = cur.permissions AND p_active = cur.active AND nt IS NOT DISTINCT FROM cur.note THEN
    RETURN jsonb_build_object('ok', true, 'version', cur.version);
  END IF;
  act := CASE WHEN cur.active AND NOT p_active THEN 'accounting.access_revoked'
              WHEN p_active AND NOT cur.active THEN 'accounting.access_restored'
              ELSE 'accounting.access_changed' END;
  UPDATE public.accounting_access SET permissions = perms, active = p_active, note = nt,
    version = cur.version + 1, updated_at = now(), updated_by = p_actor WHERE user_id = p_user;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, act, 'accounting_access', p_user::text,
    jsonb_build_object('permissions', cur.permissions, 'active', cur.active, 'note', cur.note),
    jsonb_build_object('permissions', perms, 'active', p_active, 'note', nt));
  RETURN jsonb_build_object('ok', true, 'version', cur.version + 1);
END $$;

-- Everyone who was ever given accounting access, with the e-mail of the account.
CREATE FUNCTION public.accounting_access_list(p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_actor IS NULL OR NOT public.is_super_admin(p_actor) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  RETURN jsonb_build_object('ok', true, 'rows', coalesce((
    SELECT jsonb_agg(jsonb_build_object('userId', a.user_id, 'email', u.email, 'permissions', to_jsonb(a.permissions),
        'active', a.active, 'note', a.note, 'version', a.version, 'updatedAt', a.updated_at,
        'superAdmin', public.is_super_admin(a.user_id)) ORDER BY a.active DESC, a.updated_at DESC, a.user_id)
      FROM (SELECT * FROM public.accounting_access ORDER BY active DESC, updated_at DESC, user_id LIMIT 500) a
      LEFT JOIN auth.users u ON u.id = a.user_id), '[]'::jsonb));
END $$;

-- Finds one account by its exact e-mail address, for the Super Admin's access form.
CREATE FUNCTION public.accounting_find_user(p_actor uuid, p_email text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid;
  mail text;
BEGIN
  IF p_actor IS NULL OR NOT public.is_super_admin(p_actor) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_email IS NULL OR length(btrim(p_email)) NOT BETWEEN 3 AND 254 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  SELECT u.id, u.email INTO uid, mail FROM auth.users u WHERE lower(u.email) = lower(btrim(p_email)) ORDER BY u.created_at LIMIT 1;
  IF uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'no_account');
  END IF;
  RETURN jsonb_build_object('ok', true, 'userId', uid, 'email', mail, 'superAdmin', public.is_super_admin(uid),
    'listed', EXISTS (SELECT 1 FROM public.accounting_access a WHERE a.user_id = uid));
END $$;

-- ===== The one entry for financial records (prepared; nothing calls it in stage 1) =====
-- A later import or form passes one record here. The same source and import key give the record that
-- already exists instead of a second one. Imported records are refused while imports are off.
CREATE FUNCTION public.accounting_record_add(p_actor uuid, p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  rec public.accounting_records;
  found_id uuid;
BEGIN
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' OR length(p_value::text) > 8000 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  IF p_actor IS NOT NULL AND NOT public.accounting_can(p_actor, 'edit_records') THEN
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
      exchange_rate_source, corrects_id, note, created_by)
    VALUES (rec.nature, rec.category_id, rec.source_id, rec.source_ref, rec.import_key, rec.amount, rec.currency, rec.credits,
      rec.occurred_at, rec.origin, rec.confirmation, rec.reporting_amount, rec.reporting_currency, rec.exchange_rate,
      rec.exchange_rate_date, rec.exchange_rate_source, rec.corrects_id, rec.note, p_actor)
    RETURNING id INTO found_id;
  EXCEPTION WHEN check_violation OR not_null_violation OR foreign_key_violation THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END;
  RETURN jsonb_build_object('ok', true, 'id', found_id, 'duplicate', false);
END $$;

REVOKE ALL ON FUNCTION public.accounting_nature_class(text), public.accounting_history_immutable(), public.accounting_perms(),
  public.accounting_can(uuid, text), public.accounting_rights(uuid),
  public.accounting_settings_save(uuid, jsonb, integer), public.accounting_category_save(uuid, uuid, jsonb, integer),
  public.accounting_source_save(uuid, uuid, jsonb, integer),
  public.accounting_access_set(uuid, uuid, text[], boolean, text, integer), public.accounting_access_list(uuid),
  public.accounting_find_user(uuid, text), public.accounting_record_add(uuid, jsonb) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accounting_nature_class(text), public.accounting_perms(),
  public.accounting_can(uuid, text), public.accounting_rights(uuid),
  public.accounting_settings_save(uuid, jsonb, integer), public.accounting_category_save(uuid, uuid, jsonb, integer),
  public.accounting_source_save(uuid, uuid, jsonb, integer),
  public.accounting_access_set(uuid, uuid, text[], boolean, text, integer), public.accounting_access_list(uuid),
  public.accounting_find_user(uuid, text), public.accounting_record_add(uuid, jsonb) TO service_role;
