-- Order 33.1.1: expense fields for operations whose own records are readable by customers or Editors.
-- Kept in one service-only table so no financial figure becomes readable through those records.
CREATE TABLE public.provider_operation_expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source text NOT NULL CHECK (source IN ('live_card_image','voice','translation','create_card_mp4')),
  operation_key text NOT NULL CHECK (length(operation_key) BETWEEN 1 AND 200),
  product text NOT NULL DEFAULT '',
  provider text,
  engine text,
  service text,
  operation_id text,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  amount numeric CHECK (amount IS NULL OR amount >= 0),
  currency text CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  basis text CHECK (basis IS NULL OR basis IN ('reported','estimated')),
  rate numeric,
  rate_unit text,
  quantity numeric,
  unit text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source, operation_key),
  CHECK ((amount IS NULL) = (currency IS NULL) AND (amount IS NULL) = (basis IS NULL))
);
CREATE INDEX provider_operation_expenses_at_idx ON public.provider_operation_expenses (occurred_at);
REVOKE ALL ON public.provider_operation_expenses FROM public, anon, authenticated;
GRANT SELECT, INSERT ON public.provider_operation_expenses TO service_role;
ALTER TABLE public.provider_operation_expenses ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.provider_operation_expenses_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION 'operation expenses are a history and cannot be changed or removed';
END $$;
REVOKE EXECUTE ON FUNCTION public.provider_operation_expenses_immutable() FROM public, anon, authenticated;
CREATE TRIGGER provider_operation_expenses_immutable BEFORE UPDATE OR DELETE ON public.provider_operation_expenses
  FOR EACH ROW EXECUTE FUNCTION public.provider_operation_expenses_immutable();

-- Price per second of compute of an account (optional). Used only to estimate time-billed operations.
ALTER TABLE public.provider_finance_accounts
  ADD COLUMN rate_per_second numeric CHECK (rate_per_second IS NULL OR (rate_per_second > 0 AND rate_per_second <= 1000));

-- Currency of the cost of one assistant request. NULL for earlier requests: none was recorded.
ALTER TABLE public.support_ai_runs
  ADD COLUMN cost_currency text CHECK (cost_currency IS NULL OR cost_currency ~ '^[A-Z]{3}$');

-- The moment these records began. Earlier operations have no recorded cost and stay unknown.
DO $do$
BEGIN
  EXECUTE format(
    'CREATE FUNCTION public.provider_finance_expense_recording_since() RETURNS timestamptz LANGUAGE sql IMMUTABLE SET search_path = public AS %L',
    format('SELECT %L::timestamptz', now()));
END $do$;
REVOKE EXECUTE ON FUNCTION public.provider_finance_expense_recording_since() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.provider_finance_expense_recording_since() TO service_role;

-- Records the expense of one operation exactly once. The rate in force is saved with it.
-- price_from = 'translation_settings': characters x the DeepL price an administrator entered.
-- price_from = 'account_second': seconds x the price per second of the provider's account.
-- Otherwise the caller states the amount (provider-reported, or estimated from a rate it names).
CREATE FUNCTION public.provider_finance_operation_note(p jsonb) RETURNS boolean
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_source text := p->>'source';
  v_key text := p->>'key';
  v_from text := p->>'price_from';
  v_quantity numeric := CASE WHEN jsonb_typeof(p->'quantity') = 'number' THEN (p->>'quantity')::numeric END;
  v_amount numeric;
  v_currency text;
  v_basis text;
  v_rate numeric;
  v_rate_unit text;
  v_done integer;
BEGIN
  IF v_source IS NULL OR v_key IS NULL OR length(v_key) NOT BETWEEN 1 AND 200
     OR v_source NOT IN ('live_card_image','voice','translation','create_card_mp4') THEN
    RETURN false;
  END IF;
  IF v_from = 'translation_settings' THEN
    SELECT s.price_per_million, upper(btrim(s.price_currency)) INTO v_rate, v_currency
      FROM public.support_translation_settings s WHERE s.id;
    v_rate_unit := '1000000 characters';
    IF v_rate IS NOT NULL AND v_rate >= 0 AND v_currency ~ '^[A-Z]{3}$' AND v_quantity IS NOT NULL AND v_quantity >= 0 THEN
      v_amount := round(v_quantity * v_rate / 1000000.0, 6);
      v_basis := 'estimated';
    END IF;
  ELSIF v_from = 'account_second' THEN
    SELECT a.rate_per_second, a.currency INTO v_rate, v_currency
      FROM public.provider_finance_operation_accounts() oa
      JOIN public.provider_finance_accounts a ON a.id = oa.account_id
     WHERE oa.provider_key = public.provider_finance_key(p->>'provider');
    v_rate_unit := 'second';
    IF v_rate IS NOT NULL AND v_currency ~ '^[A-Z]{3}$' AND v_quantity IS NOT NULL AND v_quantity >= 0 THEN
      v_amount := round(v_quantity * v_rate, 6);
      v_basis := 'estimated';
    END IF;
  ELSE
    IF jsonb_typeof(p->'amount') = 'number' AND (p->>'amount')::numeric >= 0
       AND upper(coalesce(p->>'currency', '')) ~ '^[A-Z]{3}$' AND p->>'basis' IN ('reported','estimated') THEN
      v_amount := round((p->>'amount')::numeric, 6);
      v_currency := upper(p->>'currency');
      v_basis := p->>'basis';
      v_rate := CASE WHEN jsonb_typeof(p->'rate') = 'number' THEN (p->>'rate')::numeric END;
      v_rate_unit := CASE WHEN v_rate IS NOT NULL THEN left(p->>'rate_unit', 60) END;
    END IF;
  END IF;
  IF v_amount IS NULL THEN
    -- No reliable rate or amount: the cost stays unknown, never zero.
    v_currency := NULL; v_basis := NULL; v_rate := NULL; v_rate_unit := NULL;
  END IF;
  INSERT INTO public.provider_operation_expenses
    (source, operation_key, product, provider, engine, service, operation_id, occurred_at,
     amount, currency, basis, rate, rate_unit, quantity, unit)
  VALUES (v_source, v_key, left(coalesce(p->>'product', ''), 40), nullif(left(p->>'provider', 80), ''), nullif(left(p->>'engine', 120), ''),
          nullif(left(p->>'service', 160), ''), nullif(left(p->>'operation_id', 200), ''),
          coalesce((p->>'at')::timestamptz, now()),
          v_amount, v_currency, v_basis, v_rate, v_rate_unit, v_quantity, nullif(left(p->>'unit', 40), ''))
  ON CONFLICT (source, operation_key) DO NOTHING;
  GET DIAGNOSTICS v_done = ROW_COUNT;
  RETURN v_done > 0;
END $$;
REVOKE EXECUTE ON FUNCTION public.provider_finance_operation_note(jsonb) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.provider_finance_operation_note(jsonb) TO service_role;

-- Support assistant: the currency is stored with the cost. A provider-reported amount keeps the
-- currency the provider stated (none = not recorded); an estimate keeps the currency of the price
-- an administrator entered, as it was at that moment.
DROP FUNCTION public.support_ai_cost(uuid, integer, integer, integer, numeric);
CREATE FUNCTION public.support_ai_cost(_run uuid, _chars_out integer, _tokens_in integer, _tokens_out integer, _cost numeric, _currency text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_price numeric;
  v_price_currency text;
  v_reported text := upper(btrim(coalesce(_currency, '')));
BEGIN
  SELECT price_per_million, upper(btrim(price_currency)) INTO v_price, v_price_currency FROM public.support_ai_settings WHERE id;
  UPDATE public.support_ai_runs SET
    tokens_in = _tokens_in, tokens_out = _tokens_out,
    cost = CASE WHEN _cost IS NOT NULL AND _cost >= 0 THEN round(_cost, 6)
                WHEN v_price IS NULL THEN NULL
                ELSE round((chars_in + greatest(coalesce(_chars_out, 0), 0)) * v_price / 1000000.0, 6) END,
    cost_source = CASE WHEN _cost IS NOT NULL AND _cost >= 0 THEN 'provider' WHEN v_price IS NULL THEN NULL ELSE 'estimate' END,
    cost_currency = CASE WHEN _cost IS NOT NULL AND _cost >= 0 THEN CASE WHEN v_reported ~ '^[A-Z]{3}$' THEN v_reported END
                         WHEN v_price IS NULL THEN NULL
                         WHEN v_price_currency ~ '^[A-Z]{3}$' THEN v_price_currency END
  WHERE id = _run AND paid;
END $$;
REVOKE EXECUTE ON FUNCTION public.support_ai_cost(uuid, integer, integer, integer, numeric, text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.support_ai_cost(uuid, integer, integer, integer, numeric, text) TO service_role;

-- Financial settings: the optional price per second of compute is saved with the other settings.
CREATE OR REPLACE FUNCTION public.provider_finance_account_save(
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
       OR jsonb_typeof(p_value->'monitoring') IS DISTINCT FROM 'boolean'
       OR (p_value ? 'ratePerSecond' AND jsonb_typeof(p_value->'ratePerSecond') NOT IN ('number','null')) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid');
    END IF;
    nxt.reference_amount := CASE WHEN jsonb_typeof(p_value->'referenceAmount') = 'number' THEN (p_value->>'referenceAmount')::numeric END;
    nxt.warning_percent := (p_value->>'warningPercent')::numeric;
    nxt.urgent_percent := (p_value->>'urgentPercent')::numeric;
    nxt.monitoring := (p_value->>'monitoring')::boolean;
    -- A setting only: it prices future operations and never changes an expense already recorded.
    IF p_value ? 'ratePerSecond' THEN
      nxt.rate_per_second := CASE WHEN jsonb_typeof(p_value->'ratePerSecond') = 'number' THEN (p_value->>'ratePerSecond')::numeric END;
    END IF;
    IF (nxt.reference_amount IS NOT NULL AND nxt.reference_amount <= 0)
       OR nxt.warning_percent <= 0 OR nxt.warning_percent >= 100
       OR nxt.urgent_percent <= 0 OR nxt.urgent_percent >= nxt.warning_percent
       OR (nxt.rate_per_second IS NOT NULL AND (nxt.rate_per_second <= 0 OR nxt.rate_per_second > 1000))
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
      refresh_minutes = nxt.refresh_minutes, monitoring = nxt.monitoring, rate_per_second = nxt.rate_per_second,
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

-- The Expenses page source, with the five corrected services.
CREATE OR REPLACE FUNCTION public.provider_finance_operation_costs(p_engines jsonb, p_from timestamptz, p_to timestamptz)
RETURNS TABLE(source text, product text, provider_key text, service text, at timestamptz, basis text,
              amount numeric, currency text, quantity numeric, unit text)
LANGUAGE sql STABLE SET search_path = public AS $$
  WITH eng AS (
    SELECT e.key, e.value AS provider FROM jsonb_each_text(coalesce(p_engines, '{}'::jsonb)) e
    UNION ALL
    SELECT m.key, m.provider FROM public.generator_custom_models m WHERE NOT (coalesce(p_engines, '{}'::jsonb) ? m.key)
  ), est AS MATERIALIZED (
    SELECT e.record_id, min(e.currency) AS currency, sum(e.amount) AS amount
      FROM public.content_marking_estimates() e GROUP BY e.record_id HAVING count(DISTINCT e.currency) = 1
  ), since AS (
    SELECT public.provider_finance_expense_recording_since() AS at
  ), raw AS (
    -- Video greetings: the film. The amount was calculated when the film finished, from the rate then in force.
    SELECT 'pvg_video'::text AS source, 'pvg'::text AS product, coalesce(v.video_generator_key, v.generator_key) AS engine, NULL::text AS provider,
           coalesce(v.video_generator_model, v.generator_model, v.video_generator_key, v.generator_key) AS service,
           coalesce(v.completed_at, v.updated_at, v.created_at) AS at,
           nullif(v.video_cost_usd, 0)::numeric AS amount, 'USD'::text AS currency, false AS reported,
           v.video_predict_seconds::numeric AS quantity, 'second'::text AS unit
      FROM public.pvg_videos v
     WHERE coalesce(v.video_prediction_id, v.prediction_id) IS NOT NULL OR v.video_cost_usd > 0
    UNION ALL
    SELECT 'pvg_lipsync', 'pvg', v.lipsync_generator_key, NULL, coalesce(v.lipsync_generator_model, v.lipsync_generator_key),
           coalesce(v.completed_at, v.updated_at, v.created_at), nullif(v.lipsync_cost_usd, 0)::numeric, 'USD', false,
           v.lipsync_predict_seconds::numeric, 'second'
      FROM public.pvg_videos v
     WHERE v.lipsync_prediction_id IS NOT NULL OR v.lipsync_cost_usd > 0
    UNION ALL
    -- Music: one row per provider attempt (the operation's own total is not added a second time).
    SELECT 'music', coalesce(o.product, 'music'), NULL, a.provider, coalesce(a.model, a.generator_key),
           coalesce(a.completed_at, a.created_at), nullif(a.cost_usd, 0)::numeric, 'USD', true, NULL::numeric, NULL::text
      FROM public.music_provider_attempts a
      LEFT JOIN public.music_generation_operations o ON o.id = a.operation_id
     WHERE a.provider_task_id IS NOT NULL OR a.cost_usd IS NOT NULL
    UNION ALL
    -- Create Card film: a cost the provider stated wins; otherwise the estimate saved when the job
    -- ended (recorded rendering time x the price per second then in force); otherwise unknown.
    SELECT 'create_card_mp4', 'create_card', NULL, 'RunPod', 'Create Card MP4',
           coalesce(j.completed_at, j.submitted_at, j.created_at),
           CASE WHEN j.cost_usd > 0 THEN j.cost_usd ELSE x.amount END::numeric,
           CASE WHEN j.cost_usd > 0 THEN 'USD' ELSE x.currency END, coalesce(j.cost_usd > 0, false),
           round(j.provider_execution_ms / 1000.0, 3), 'second'
      FROM public.create_card_mp4_jobs j
      LEFT JOIN public.provider_operation_expenses x ON x.source = 'create_card_mp4' AND x.operation_key = j.id::text
     WHERE j.provider_job_id IS NOT NULL
    UNION ALL
    SELECT 'site_design', 'site_design', d.generation->>'generatorKey', NULL, coalesce(d.generation->>'generator', d.generation->>'generatorKey'),
           d.created_at, nullif(d.provider_cost_usd, 0)::numeric, 'USD', true, NULL::numeric, NULL::text
      FROM public.site_design_assets d
     WHERE d.origin = 'ai'
    UNION ALL
    -- Support assistant: the currency stored with the request; earlier requests recorded none.
    SELECT 'support_ai', 'support', NULL, NULL, 'support_ai:' || r.kind, coalesce(r.finished_at, r.paid_at, r.created_at),
           r.cost::numeric, r.cost_currency, coalesce(r.cost_source = 'provider', false),
           (coalesce(r.chars_in, 0) + coalesce(r.chars_out, 0))::numeric, 'character'
      FROM public.support_ai_runs r
     WHERE r.paid
    UNION ALL
    SELECT 'content_marking', coalesce(m.product, ''), 'marking:' || (
             SELECT s->>'engine' FROM jsonb_array_elements(
               CASE WHEN jsonb_typeof(m.processing->'steps') = 'array' THEN m.processing->'steps' ELSE '[]'::jsonb END) s
              WHERE s->>'result' = 'applied' AND s->>'engine' IS NOT NULL LIMIT 1),
           NULL, 'content_marking', coalesce(m.applied_at, m.verified_at, m.updated_at),
           coalesce(m.cost, est.amount)::numeric, CASE WHEN m.cost IS NOT NULL THEN m.cost_currency ELSE est.currency END,
           m.cost IS NOT NULL, NULL::numeric, NULL::text
      FROM public.content_marking_records m
      LEFT JOIN est ON est.record_id = m.id
     WHERE m.attempts > 0
    UNION ALL
    -- Translation: one row per provider request, with the price in force at that moment.
    SELECT 'translation', x.product, NULL, 'DeepL', coalesce(x.service, 'translation'), x.occurred_at,
           x.amount, x.currency, false, x.quantity, 'character'
      FROM public.provider_operation_expenses x
     WHERE x.source = 'translation'
    UNION ALL
    -- Translation before these records began: characters per day, no price was recorded with them.
    SELECT 'translation', 'support', NULL, 'DeepL', 'translation:' || u.area, (u.day::timestamp AT TIME ZONE 'UTC'),
           NULL::numeric, NULL::text, false, u.chars::numeric, 'character'
      FROM public.support_translation_usage u, since
     WHERE u.chars > 0 AND u.day < (since.at AT TIME ZONE 'UTC')::date
    UNION ALL
    -- Live Cards pictures: what was recorded when the picture was made.
    SELECT 'live_card_image', 'live_card', x.engine, x.provider, coalesce(x.service, x.engine, 'live_card_image'), x.occurred_at,
           x.amount, x.currency, coalesce(x.basis = 'reported', false), coalesce(x.quantity, 1), coalesce(x.unit, 'picture')
      FROM public.provider_operation_expenses x
     WHERE x.source = 'live_card_image'
    UNION ALL
    -- Live Cards pictures without a recorded cost (made before these records began): unknown.
    SELECT 'live_card_image', 'live_card', c.generator_key, NULL, coalesce(c.generator_model, c.generator_key, 'live_card_image'), c.created_at,
           NULL::numeric, NULL::text, false, 1::numeric, 'picture'
      FROM public.live_greeting_cards c
     WHERE c.source = 'generated'
       AND NOT EXISTS (SELECT 1 FROM public.provider_operation_expenses x
                        WHERE x.source = 'live_card_image' AND x.operation_key = c.id::text)
    UNION ALL
    -- Voice generation: one row per provider request.
    SELECT 'voice', coalesce(nullif(x.product, ''), 'voice'), x.engine, x.provider, coalesce(x.service, x.engine, 'voice'), x.occurred_at,
           x.amount, x.currency, coalesce(x.basis = 'reported', false), x.quantity, x.unit
      FROM public.provider_operation_expenses x
     WHERE x.source = 'voice'
    UNION ALL
    -- Voice requests before these records began: the request is known, its cost is not.
    SELECT 'voice', 'pvg', l.provider, CASE WHEN l.provider = 'elevenlabs' THEN 'ElevenLabs' END, l.provider, l.created_at,
           NULL::numeric, NULL::text, false, l.character_count::numeric, 'character'
      FROM public.pvg_voice_logs l, since
     WHERE l.success AND l.created_at < since.at
    UNION ALL
    SELECT 'voice', 'voice', NULL, vl.provider, coalesce(vp.model_key, 'voice_sample'), coalesce(vp.generated_at, vp.created_at),
           NULL::numeric, NULL::text, false, vp.character_count::numeric, 'character'
      FROM public.voice_previews vp
      LEFT JOIN public.voice_library vl ON vl.id = vp.voice_id, since
     WHERE coalesce(vp.generated_at, vp.created_at) < since.at
  )
  SELECT r.source, r.product,
         coalesce(public.provider_finance_key(coalesce(r.provider, (SELECT e.provider FROM eng e WHERE e.key = r.engine LIMIT 1))), ''),
         coalesce(r.service, ''), r.at,
         CASE WHEN r.amount IS NULL THEN 'unknown' WHEN r.reported THEN 'reported' ELSE 'estimated' END,
         r.amount, CASE WHEN r.amount IS NULL THEN NULL ELSE r.currency END, r.quantity, r.unit
    FROM raw r
   WHERE (p_from IS NULL OR r.at >= p_from) AND (p_to IS NULL OR r.at < p_to)
$$;