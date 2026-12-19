ALTER TABLE public.admin_permissions DROP CONSTRAINT admin_permissions_permission_check;
ALTER TABLE public.admin_permissions ADD CONSTRAINT admin_permissions_permission_check CHECK (
  permission = 'card_recovery' OR permission = 'manage_announcement_ticker' OR permission = 'manage_site_design'
  OR permission = 'manage_gift_card_designs' OR permission = 'view_greeting_calendar' OR permission = 'view_ai_marking'
  OR permission = 'view_provider_finance' OR permission = 'manage_provider_finance'
  OR permission ~ '^(generator|incident|live|pvg)_[a-z_]{2,40}$');

-- One financial account of a provider. Several accounts per provider are allowed (for example
-- Runware Models API and Runware Serverless). Rows are never deleted: monitoring is switched off instead.
CREATE TABLE public.provider_finance_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_key text NOT NULL CHECK (provider_key ~ '^[a-z0-9][a-z0-9_-]{0,39}$'),
  provider_name text NOT NULL CHECK (length(btrim(provider_name)) BETWEEN 1 AND 80),
  service_name text NOT NULL CHECK (length(btrim(service_name)) BETWEEN 1 AND 80),
  dashboard_url text CHECK (dashboard_url IS NULL OR dashboard_url ~ '^https://[^[:space:]]{1,300}$'),
  account_ref text CHECK (account_ref IS NULL OR length(account_ref) BETWEEN 1 AND 120),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  billing_unit text NOT NULL CHECK (length(btrim(billing_unit)) BETWEEN 1 AND 40),
  billing_method text NOT NULL CHECK (billing_method IN ('prepaid','subscription','usage','quota')),
  data_source text NOT NULL CHECK (data_source IN ('api','manual','calculated')),
  adapter_key text CHECK (adapter_key IS NULL OR adapter_key ~ '^[a-z0-9_-]{1,60}$'),
  reference_amount numeric CHECK (reference_amount IS NULL OR reference_amount > 0),
  warning_percent numeric NOT NULL DEFAULT 50 CHECK (warning_percent > 0 AND warning_percent < 100),
  urgent_percent numeric NOT NULL DEFAULT 25 CHECK (urgent_percent > 0),
  refresh_minutes integer NOT NULL DEFAULT 60 CHECK (refresh_minutes BETWEEN 5 AND 10080),
  monitoring boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  CONSTRAINT provider_finance_accounts_thresholds CHECK (urgent_percent < warning_percent)
);
CREATE UNIQUE INDEX provider_finance_accounts_service ON public.provider_finance_accounts (provider_key, lower(btrim(service_name)));

-- Recorded financial information of an account. Nothing writes here in stage 1: the data
-- connections belong to Order 33.1. Readings are a history: never changed, never removed.
CREATE TABLE public.provider_finance_readings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.provider_finance_accounts(id),
  kind text NOT NULL CHECK (kind IN ('reported','manual','calculated','subscription','quota')),
  amount numeric,
  currency text CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  unit text CHECK (unit IS NULL OR length(unit) BETWEEN 1 AND 40),
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  observed_at timestamptz NOT NULL,
  source text CHECK (source IS NULL OR length(source) <= 80),
  recorded_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT provider_finance_readings_amount CHECK (kind IN ('subscription','quota') OR amount IS NOT NULL)
);
CREATE INDEX provider_finance_readings_latest ON public.provider_finance_readings (account_id, kind, observed_at DESC);

CREATE FUNCTION public.provider_finance_readings_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION 'provider finance readings are a history and cannot be changed or removed';
END $$;
CREATE TRIGGER provider_finance_readings_immutable BEFORE UPDATE OR DELETE ON public.provider_finance_readings
  FOR EACH ROW EXECUTE FUNCTION public.provider_finance_readings_immutable();

ALTER TABLE public.provider_finance_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_finance_readings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.provider_finance_accounts, public.provider_finance_readings FROM public, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.provider_finance_accounts TO service_role;
GRANT SELECT, INSERT ON public.provider_finance_readings TO service_role;

-- Super Admin: everything. An Admin: only with the individual permission. Nobody else.
CREATE FUNCTION public.provider_finance_can(p_user uuid, p_need text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT p_user IS NOT NULL AND (
    public.is_super_admin(p_user)
    OR (public.has_role(p_user, 'admin'::public.app_role) AND EXISTS (
          SELECT 1 FROM public.admin_permissions ap
           WHERE ap.user_id = p_user
             AND (ap.permission = 'manage_provider_finance'
                  OR (p_need = 'view' AND ap.permission = 'view_provider_finance')))))
$$;

-- Creates an account (p_id null, part 'identity') or changes one part of it. Checks the
-- administrator, the values and the version, and writes the audit record in the same transaction.
-- Changing the reference amount changes only that setting: no top-up, no balance.
CREATE FUNCTION public.provider_finance_account_save(
  p_actor uuid, p_id uuid, p_part text, p_value jsonb, p_expected_version integer
) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  cur public.provider_finance_accounts;
  nxt public.provider_finance_accounts;
  txt text;
BEGIN
  IF NOT public.provider_finance_can(p_actor, 'manage') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_part IS NULL OR p_part NOT IN ('identity','settings') OR p_value IS NULL
     OR jsonb_typeof(p_value) <> 'object' OR length(p_value::text) > 4000 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;

  IF p_id IS NOT NULL THEN
    SELECT * INTO cur FROM public.provider_finance_accounts WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
    IF cur.version IS DISTINCT FROM p_expected_version THEN
      RETURN jsonb_build_object('ok', false, 'error', 'conflict');
    END IF;
  ELSIF p_part <> 'identity' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  nxt := cur;

  IF p_part = 'identity' THEN
    FOREACH txt IN ARRAY ARRAY['providerName','serviceName','currency','billingUnit','billingMethod','dataSource'] LOOP
      IF jsonb_typeof(p_value->txt) IS DISTINCT FROM 'string' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'invalid');
      END IF;
    END LOOP;
    FOREACH txt IN ARRAY ARRAY['dashboardUrl','accountRef'] LOOP
      IF p_value ? txt AND jsonb_typeof(p_value->txt) NOT IN ('string','null') THEN
        RETURN jsonb_build_object('ok', false, 'error', 'invalid');
      END IF;
    END LOOP;
    nxt.provider_name := btrim(p_value->>'providerName');
    nxt.service_name := btrim(p_value->>'serviceName');
    nxt.dashboard_url := nullif(btrim(coalesce(p_value->>'dashboardUrl', '')), '');
    nxt.account_ref := nullif(btrim(coalesce(p_value->>'accountRef', '')), '');
    nxt.currency := p_value->>'currency';
    nxt.billing_unit := btrim(p_value->>'billingUnit');
    nxt.billing_method := p_value->>'billingMethod';
    nxt.data_source := p_value->>'dataSource';
    IF p_id IS NULL THEN
      IF jsonb_typeof(p_value->'providerKey') IS DISTINCT FROM 'string' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'invalid');
      END IF;
      nxt.provider_key := p_value->>'providerKey';
    END IF;
    IF length(nxt.provider_name) NOT BETWEEN 1 AND 80 OR length(nxt.service_name) NOT BETWEEN 1 AND 80
       OR nxt.provider_key IS NULL OR nxt.provider_key !~ '^[a-z0-9][a-z0-9_-]{0,39}$'
       OR (nxt.dashboard_url IS NOT NULL AND nxt.dashboard_url !~ '^https://[^[:space:]]{1,300}$')
       OR (nxt.account_ref IS NOT NULL AND length(nxt.account_ref) > 120)
       OR nxt.currency !~ '^[A-Z]{3}$' OR length(nxt.billing_unit) NOT BETWEEN 1 AND 40
       OR nxt.billing_method NOT IN ('prepaid','subscription','usage','quota')
       OR nxt.data_source NOT IN ('api','manual','calculated') THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid');
    END IF;
    IF EXISTS (SELECT 1 FROM public.provider_finance_accounts a
                WHERE a.provider_key = nxt.provider_key AND lower(btrim(a.service_name)) = lower(nxt.service_name)
                  AND (p_id IS NULL OR a.id <> p_id)) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'duplicate');
    END IF;
  ELSE
    IF jsonb_typeof(p_value->'referenceAmount') NOT IN ('number','null')
       OR jsonb_typeof(p_value->'warningPercent') IS DISTINCT FROM 'number'
       OR jsonb_typeof(p_value->'urgentPercent') IS DISTINCT FROM 'number'
       OR jsonb_typeof(p_value->'refreshMinutes') IS DISTINCT FROM 'number'
       OR jsonb_typeof(p_value->'monitoring') IS DISTINCT FROM 'boolean' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid');
    END IF;
    nxt.reference_amount := CASE WHEN jsonb_typeof(p_value->'referenceAmount') = 'number' THEN (p_value->>'referenceAmount')::numeric END;
    nxt.warning_percent := (p_value->>'warningPercent')::numeric;
    nxt.urgent_percent := (p_value->>'urgentPercent')::numeric;
    nxt.monitoring := (p_value->>'monitoring')::boolean;
    IF (nxt.reference_amount IS NOT NULL AND nxt.reference_amount <= 0)
       OR nxt.warning_percent <= 0 OR nxt.warning_percent >= 100
       OR nxt.urgent_percent <= 0 OR nxt.urgent_percent >= nxt.warning_percent
       OR (p_value->>'refreshMinutes')::numeric <> trunc((p_value->>'refreshMinutes')::numeric)
       OR (p_value->>'refreshMinutes')::numeric NOT BETWEEN 5 AND 10080 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid');
    END IF;
    nxt.refresh_minutes := (p_value->>'refreshMinutes')::integer;
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.provider_finance_accounts
      (provider_key, provider_name, service_name, dashboard_url, account_ref, currency, billing_unit, billing_method, data_source, created_by, updated_by)
    VALUES (nxt.provider_key, nxt.provider_name, nxt.service_name, nxt.dashboard_url, nxt.account_ref, nxt.currency, nxt.billing_unit,
            nxt.billing_method, nxt.data_source, p_actor, p_actor)
    RETURNING * INTO nxt;
  ELSE
    UPDATE public.provider_finance_accounts SET
      provider_name = nxt.provider_name, service_name = nxt.service_name, dashboard_url = nxt.dashboard_url,
      account_ref = nxt.account_ref, currency = nxt.currency, billing_unit = nxt.billing_unit,
      billing_method = nxt.billing_method, data_source = nxt.data_source,
      reference_amount = nxt.reference_amount, warning_percent = nxt.warning_percent, urgent_percent = nxt.urgent_percent,
      refresh_minutes = nxt.refresh_minutes, monitoring = nxt.monitoring,
      version = cur.version + 1, updated_at = now(), updated_by = p_actor
    WHERE id = p_id
    RETURNING * INTO nxt;
  END IF;

  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor,
          CASE WHEN p_id IS NULL THEN 'provider_finance.account_created'
               WHEN p_part = 'identity' THEN 'provider_finance.account_updated'
               ELSE 'provider_finance.settings_updated' END,
          'provider_finance_account', nxt.id::text,
          CASE WHEN p_id IS NULL THEN NULL ELSE to_jsonb(cur) END, to_jsonb(nxt));
  RETURN jsonb_build_object('ok', true, 'id', nxt.id, 'version', nxt.version);
END $$;

-- Every account with its newest reading of each kind.
CREATE FUNCTION public.provider_finance_overview() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(a) || jsonb_build_object('readings', coalesce((
      SELECT jsonb_agg(to_jsonb(r))
        FROM (SELECT DISTINCT ON (kind) kind, amount, currency, unit, details, observed_at, source
                FROM public.provider_finance_readings WHERE account_id = a.id
               ORDER BY kind, observed_at DESC) r), '[]'::jsonb))
    ORDER BY lower(a.provider_name), lower(a.service_name)), '[]'::jsonb)
  FROM public.provider_finance_accounts a
$$;

REVOKE EXECUTE ON FUNCTION public.provider_finance_can(uuid,text) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.provider_finance_account_save(uuid,uuid,text,jsonb,integer) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.provider_finance_overview() FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.provider_finance_readings_immutable() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.provider_finance_can(uuid,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.provider_finance_account_save(uuid,uuid,text,jsonb,integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.provider_finance_overview() TO service_role;