-- Provider Finance Management, stage 2 (order 33.1): top-ups, confirmed balances, reconciliation,
-- expense records read from the existing product tables, and the synchronization bookkeeping.
-- External synchronization stays locked off: provider_finance_sync_config.enabled cannot be true.

ALTER TABLE public.provider_finance_accounts ADD COLUMN receives_operations boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.provider_finance_accounts.receives_operations IS
  'The account the website''s recorded operations of this provider are charged to. At most one per provider; a provider with a single account needs no mark.';
CREATE UNIQUE INDEX provider_finance_accounts_operations ON public.provider_finance_accounts (provider_key) WHERE receives_operations;

-- "Runware" -> "runware", "Lovable AI" -> "lovable-ai": the registry key of a provider name.
CREATE FUNCTION public.provider_finance_key(p text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT nullif(left(btrim(regexp_replace(lower(coalesce(p, '')), '[^a-z0-9]+', '-', 'g'), '-'), 40), '')
$$;

-- ---- Completed external top-ups. Recording one starts no payment and changes no customer credit. ----
CREATE TABLE public.provider_finance_topups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.provider_finance_accounts(id),
  amount numeric NOT NULL CHECK (amount > 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  occurred_at timestamptz NOT NULL,
  transaction_ref text NOT NULL CHECK (length(btrim(transaction_ref)) BETWEEN 1 AND 120),
  receipt_ref text CHECK (receipt_ref IS NULL OR length(receipt_ref) BETWEEN 1 AND 200),
  note text CHECK (note IS NULL OR length(note) BETWEEN 1 AND 500),
  recorded_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  cancelled_by uuid,
  cancel_reason text CHECK (cancel_reason IS NULL OR length(btrim(cancel_reason)) BETWEEN 3 AND 500),
  CONSTRAINT provider_finance_topups_cancel CHECK ((cancelled_at IS NULL) = (cancel_reason IS NULL))
);
CREATE UNIQUE INDEX provider_finance_topups_reference ON public.provider_finance_topups (account_id, lower(btrim(transaction_ref))) WHERE cancelled_at IS NULL;
CREATE INDEX provider_finance_topups_time ON public.provider_finance_topups (account_id, occurred_at DESC);
CREATE INDEX provider_finance_topups_recent ON public.provider_finance_topups (occurred_at DESC, id DESC);

-- ---- Reconciliation adjustments: a permanent history, never changed. ----
CREATE TABLE public.provider_finance_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.provider_finance_accounts(id),
  amount numeric NOT NULL CHECK (amount <> 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 500),
  effective_at timestamptz NOT NULL,
  recorded_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX provider_finance_adjustments_time ON public.provider_finance_adjustments (account_id, effective_at DESC);

-- ---- Provider expense totals for a period (an invoice, or a provider's own usage report). ----
CREATE TABLE public.provider_finance_expense_summaries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.provider_finance_accounts(id),
  period_from timestamptz NOT NULL,
  period_to timestamptz NOT NULL,
  amount numeric NOT NULL CHECK (amount >= 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  source text NOT NULL CHECK (source IN ('provider','manual')),
  reference text CHECK (reference IS NULL OR length(reference) BETWEEN 1 AND 200),
  note text CHECK (note IS NULL OR length(note) BETWEEN 1 AND 500),
  recorded_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  cancelled_by uuid,
  cancel_reason text CHECK (cancel_reason IS NULL OR length(btrim(cancel_reason)) BETWEEN 3 AND 500),
  CONSTRAINT provider_finance_summaries_period CHECK (period_to > period_from),
  CONSTRAINT provider_finance_summaries_cancel CHECK ((cancelled_at IS NULL) = (cancel_reason IS NULL))
);
CREATE UNIQUE INDEX provider_finance_summaries_period_once ON public.provider_finance_expense_summaries (account_id, period_from, period_to) WHERE cancelled_at IS NULL;
CREATE INDEX provider_finance_summaries_time ON public.provider_finance_expense_summaries (account_id, period_from DESC);

-- ---- Synchronization: one global switch (locked off) and the state of each account. ----
CREATE TABLE public.provider_finance_sync_config (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  -- External synchronization is not authorized. This constraint is removed only by a later, separately authorized change.
  enabled boolean NOT NULL DEFAULT false CHECK (enabled = false),
  max_attempts integer NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 10),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.provider_finance_sync_config (id) VALUES (true);

CREATE TABLE public.provider_finance_sync (
  account_id uuid PRIMARY KEY REFERENCES public.provider_finance_accounts(id),
  status text NOT NULL DEFAULT 'never' CHECK (status IN ('never','running','ok','failed')),
  last_trigger text CHECK (last_trigger IS NULL OR last_trigger IN ('manual','schedule')),
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  last_error_at timestamptz,
  last_error_code text CHECK (last_error_code IS NULL OR length(last_error_code) <= 60),
  attempts integer NOT NULL DEFAULT 0,
  errors_total integer NOT NULL DEFAULT 0,
  next_retry_at timestamptz,
  lease_token uuid,
  lease_until timestamptz
);
CREATE TABLE public.provider_finance_sync_errors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.provider_finance_accounts(id),
  code text NOT NULL CHECK (length(code) BETWEEN 1 AND 60),
  trigger text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX provider_finance_sync_errors_time ON public.provider_finance_sync_errors (account_id, created_at DESC);

-- History rules: adjustments and recorded errors never change; a top-up or an expense total can
-- only be cancelled, once, with a reason.
CREATE OR REPLACE FUNCTION public.provider_finance_readings_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION 'provider finance history cannot be changed or removed';
END $$;
CREATE TRIGGER provider_finance_adjustments_immutable BEFORE UPDATE OR DELETE ON public.provider_finance_adjustments
  FOR EACH ROW EXECUTE FUNCTION public.provider_finance_readings_immutable();
CREATE TRIGGER provider_finance_sync_errors_immutable BEFORE UPDATE OR DELETE ON public.provider_finance_sync_errors
  FOR EACH ROW EXECUTE FUNCTION public.provider_finance_readings_immutable();

CREATE FUNCTION public.provider_finance_entry_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'provider finance records are a history and cannot be removed';
  END IF;
  IF OLD.cancelled_at IS NOT NULL OR NEW.cancelled_at IS NULL
     OR (to_jsonb(NEW) - 'cancelled_at' - 'cancelled_by' - 'cancel_reason')
        IS DISTINCT FROM (to_jsonb(OLD) - 'cancelled_at' - 'cancelled_by' - 'cancel_reason') THEN
    RAISE EXCEPTION 'a recorded provider finance entry can only be cancelled, once, with a reason';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER provider_finance_topups_guard BEFORE UPDATE OR DELETE ON public.provider_finance_topups
  FOR EACH ROW EXECUTE FUNCTION public.provider_finance_entry_guard();
CREATE TRIGGER provider_finance_summaries_guard BEFORE UPDATE OR DELETE ON public.provider_finance_expense_summaries
  FOR EACH ROW EXECUTE FUNCTION public.provider_finance_entry_guard();

ALTER TABLE public.provider_finance_topups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_finance_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_finance_expense_summaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_finance_sync_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_finance_sync ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_finance_sync_errors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.provider_finance_topups, public.provider_finance_adjustments, public.provider_finance_expense_summaries,
  public.provider_finance_sync_config, public.provider_finance_sync, public.provider_finance_sync_errors FROM public, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.provider_finance_topups, public.provider_finance_expense_summaries, public.provider_finance_sync TO service_role;
GRANT SELECT, INSERT ON public.provider_finance_adjustments, public.provider_finance_sync_errors TO service_role;
GRANT SELECT ON public.provider_finance_sync_config TO service_role;

-- ---- Connection of an account: its adapter and whether it receives the website's operations. ----
CREATE FUNCTION public.provider_finance_connection_save(
  p_actor uuid, p_id uuid, p_adapter_key text, p_receives boolean, p_expected_version integer
) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  cur public.provider_finance_accounts;
  nxt public.provider_finance_accounts;
  moved uuid;
BEGIN
  IF NOT public.provider_finance_can(p_actor, 'manage') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_id IS NULL OR p_receives IS NULL OR (p_adapter_key IS NOT NULL AND p_adapter_key !~ '^[a-z0-9_-]{1,60}$') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  SELECT * INTO cur FROM public.provider_finance_accounts WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF cur.version IS DISTINCT FROM p_expected_version THEN
    RETURN jsonb_build_object('ok', false, 'error', 'conflict');
  END IF;
  IF p_receives THEN
    UPDATE public.provider_finance_accounts SET receives_operations = false, version = version + 1, updated_at = now(), updated_by = p_actor
     WHERE provider_key = cur.provider_key AND id <> p_id AND receives_operations
    RETURNING id INTO moved;
  END IF;
  UPDATE public.provider_finance_accounts SET adapter_key = p_adapter_key, receives_operations = p_receives,
         version = cur.version + 1, updated_at = now(), updated_by = p_actor
   WHERE id = p_id RETURNING * INTO nxt;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'provider_finance.sync_settings_updated', 'provider_finance_account', nxt.id::text,
          jsonb_build_object('adapter_key', cur.adapter_key, 'receives_operations', cur.receives_operations),
          jsonb_build_object('adapter_key', nxt.adapter_key, 'receives_operations', nxt.receives_operations, 'moved_from', moved));
  RETURN jsonb_build_object('ok', true, 'id', nxt.id, 'version', nxt.version);
END $$;

-- ---- A balance confirmed by an administrator from the provider's dashboard. ----
CREATE FUNCTION public.provider_finance_balance_confirm(
  p_actor uuid, p_account uuid, p_amount numeric, p_observed_at timestamptz, p_note text
) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  acc public.provider_finance_accounts;
  new_id uuid;
  note text := nullif(btrim(coalesce(p_note, '')), '');
BEGIN
  IF NOT public.provider_finance_can(p_actor, 'manage') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_account IS NULL OR p_amount IS NULL OR p_observed_at IS NULL OR p_observed_at > now() + interval '5 minutes'
     OR abs(p_amount) > 1000000000000 OR (note IS NOT NULL AND length(note) > 500) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  SELECT * INTO acc FROM public.provider_finance_accounts WHERE id = p_account FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF EXISTS (SELECT 1 FROM public.provider_finance_readings r
              WHERE r.account_id = p_account AND r.kind = 'manual' AND r.observed_at = p_observed_at) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'duplicate');
  END IF;
  INSERT INTO public.provider_finance_readings (account_id, kind, amount, currency, unit, details, observed_at, source, recorded_by)
  VALUES (p_account, 'manual', p_amount, acc.currency, NULL,
          CASE WHEN note IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('note', note) END, p_observed_at, 'dashboard', p_actor)
  RETURNING id INTO new_id;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'provider_finance.balance_confirmed', 'provider_finance_account', p_account::text, NULL,
          jsonb_build_object('reading_id', new_id, 'amount', p_amount, 'currency', acc.currency, 'observed_at', p_observed_at, 'note', note));
  RETURN jsonb_build_object('ok', true, 'id', new_id);
END $$;

-- ---- A completed external top-up. It starts no payment and touches no customer credit. ----
CREATE FUNCTION public.provider_finance_topup_record(
  p_actor uuid, p_account uuid, p_amount numeric, p_currency text, p_occurred_at timestamptz,
  p_transaction_ref text, p_receipt_ref text, p_note text
) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  new_id uuid;
  ref text := btrim(coalesce(p_transaction_ref, ''));
  receipt text := nullif(btrim(coalesce(p_receipt_ref, '')), '');
  note text := nullif(btrim(coalesce(p_note, '')), '');
BEGIN
  IF NOT public.provider_finance_can(p_actor, 'manage') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_account IS NULL OR p_amount IS NULL OR p_amount <= 0 OR p_amount > 1000000000000
     OR p_currency IS NULL OR p_currency !~ '^[A-Z]{3}$'
     OR p_occurred_at IS NULL OR p_occurred_at > now() + interval '5 minutes'
     OR length(ref) NOT BETWEEN 1 AND 120
     OR (receipt IS NOT NULL AND length(receipt) > 200) OR (note IS NOT NULL AND length(note) > 500) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  PERFORM 1 FROM public.provider_finance_accounts WHERE id = p_account FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF EXISTS (SELECT 1 FROM public.provider_finance_topups t
              WHERE t.account_id = p_account AND t.cancelled_at IS NULL
                AND (lower(btrim(t.transaction_ref)) = lower(ref)
                     OR (t.amount = p_amount AND t.currency = p_currency AND t.occurred_at = p_occurred_at))) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'duplicate');
  END IF;
  INSERT INTO public.provider_finance_topups (account_id, amount, currency, occurred_at, transaction_ref, receipt_ref, note, recorded_by)
  VALUES (p_account, p_amount, p_currency, p_occurred_at, ref, receipt, note, p_actor)
  RETURNING id INTO new_id;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'provider_finance.topup_recorded', 'provider_finance_account', p_account::text, NULL,
          jsonb_build_object('topup_id', new_id, 'amount', p_amount, 'currency', p_currency, 'occurred_at', p_occurred_at,
                             'transaction_ref', ref, 'receipt_ref', receipt, 'note', note));
  RETURN jsonb_build_object('ok', true, 'id', new_id);
END $$;

-- ---- A reconciliation adjustment of the calculated balance, with its reason. ----
CREATE FUNCTION public.provider_finance_adjustment_record(
  p_actor uuid, p_account uuid, p_amount numeric, p_reason text, p_effective_at timestamptz
) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  acc public.provider_finance_accounts;
  new_id uuid;
  reason text := btrim(coalesce(p_reason, ''));
BEGIN
  IF NOT public.provider_finance_can(p_actor, 'manage') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_account IS NULL OR p_amount IS NULL OR p_amount = 0 OR abs(p_amount) > 1000000000000
     OR p_effective_at IS NULL OR p_effective_at > now() + interval '5 minutes' OR length(reason) NOT BETWEEN 3 AND 500 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  SELECT * INTO acc FROM public.provider_finance_accounts WHERE id = p_account FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF EXISTS (SELECT 1 FROM public.provider_finance_adjustments j
              WHERE j.account_id = p_account AND j.amount = p_amount AND j.effective_at = p_effective_at AND j.reason = reason) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'duplicate');
  END IF;
  INSERT INTO public.provider_finance_adjustments (account_id, amount, currency, reason, effective_at, recorded_by)
  VALUES (p_account, p_amount, acc.currency, reason, p_effective_at, p_actor)
  RETURNING id INTO new_id;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'provider_finance.balance_adjusted', 'provider_finance_account', p_account::text, NULL,
          jsonb_build_object('adjustment_id', new_id, 'amount', p_amount, 'currency', acc.currency, 'effective_at', p_effective_at, 'reason', reason));
  RETURN jsonb_build_object('ok', true, 'id', new_id);
END $$;

-- ---- A provider-billed expense total for a period, entered by an administrator. ----
CREATE FUNCTION public.provider_finance_summary_record(
  p_actor uuid, p_account uuid, p_from timestamptz, p_to timestamptz, p_amount numeric, p_currency text, p_reference text, p_note text
) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  new_id uuid;
  ref text := nullif(btrim(coalesce(p_reference, '')), '');
  note text := nullif(btrim(coalesce(p_note, '')), '');
BEGIN
  IF NOT public.provider_finance_can(p_actor, 'manage') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_account IS NULL OR p_from IS NULL OR p_to IS NULL OR p_to <= p_from OR p_to > now() + interval '1 day'
     OR p_amount IS NULL OR p_amount < 0 OR p_amount > 1000000000000 OR p_currency IS NULL OR p_currency !~ '^[A-Z]{3}$'
     OR (ref IS NOT NULL AND length(ref) > 200) OR (note IS NOT NULL AND length(note) > 500) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  PERFORM 1 FROM public.provider_finance_accounts WHERE id = p_account FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  -- Two totals of one account may not cover the same time: that would count the period twice.
  IF EXISTS (SELECT 1 FROM public.provider_finance_expense_summaries s
              WHERE s.account_id = p_account AND s.cancelled_at IS NULL AND s.period_from < p_to AND s.period_to > p_from) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'duplicate');
  END IF;
  INSERT INTO public.provider_finance_expense_summaries (account_id, period_from, period_to, amount, currency, source, reference, note, recorded_by)
  VALUES (p_account, p_from, p_to, p_amount, p_currency, 'manual', ref, note, p_actor)
  RETURNING id INTO new_id;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'provider_finance.expense_recorded', 'provider_finance_account', p_account::text, NULL,
          jsonb_build_object('summary_id', new_id, 'period_from', p_from, 'period_to', p_to, 'amount', p_amount, 'currency', p_currency,
                             'reference', ref, 'note', note));
  RETURN jsonb_build_object('ok', true, 'id', new_id);
END $$;

-- ---- Cancels a mistaken top-up or expense total. The entry stays in the history. ----
CREATE FUNCTION public.provider_finance_entry_cancel(p_actor uuid, p_kind text, p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  reason text := btrim(coalesce(p_reason, ''));
  acc uuid;
  before jsonb;
BEGIN
  IF NOT public.provider_finance_can(p_actor, 'manage') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_id IS NULL OR p_kind IS NULL OR p_kind NOT IN ('topup','summary') OR length(reason) NOT BETWEEN 3 AND 500 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  IF p_kind = 'topup' THEN
    SELECT t.account_id, to_jsonb(t) INTO acc, before FROM public.provider_finance_topups t WHERE t.id = p_id AND t.cancelled_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
    UPDATE public.provider_finance_topups SET cancelled_at = now(), cancelled_by = p_actor, cancel_reason = reason WHERE id = p_id;
  ELSE
    SELECT s.account_id, to_jsonb(s) INTO acc, before FROM public.provider_finance_expense_summaries s WHERE s.id = p_id AND s.cancelled_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
    UPDATE public.provider_finance_expense_summaries SET cancelled_at = now(), cancelled_by = p_actor, cancel_reason = reason WHERE id = p_id;
  END IF;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, CASE WHEN p_kind = 'topup' THEN 'provider_finance.topup_cancelled' ELSE 'provider_finance.expense_cancelled' END,
          'provider_finance_account', acc::text, before, jsonb_build_object('entry_id', p_id, 'reason', reason));
  RETURN jsonb_build_object('ok', true, 'id', p_id);
END $$;

-- ---- The website's existing cost records, read as they are. Nothing is copied or recalculated:
-- an amount is what the product recorded when the operation happened; a missing amount is unknown.
-- p_engines maps a generator key to its provider name (from the generator registry).
CREATE FUNCTION public.provider_finance_operation_costs(p_engines jsonb, p_from timestamptz, p_to timestamptz)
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
    SELECT 'create_card_mp4', 'create_card', NULL, 'RunPod', 'Create Card MP4',
           coalesce(j.completed_at, j.submitted_at, j.created_at), nullif(j.cost_usd, 0)::numeric, 'USD', true,
           round(j.provider_execution_ms / 1000.0, 3), 'second'
      FROM public.create_card_mp4_jobs j
     WHERE j.provider_job_id IS NOT NULL
    UNION ALL
    SELECT 'site_design', 'site_design', d.generation->>'generatorKey', NULL, coalesce(d.generation->>'generator', d.generation->>'generatorKey'),
           d.created_at, nullif(d.provider_cost_usd, 0)::numeric, 'USD', true, NULL::numeric, NULL::text
      FROM public.site_design_assets d
     WHERE d.origin = 'ai'
    UNION ALL
    -- Support assistant: the currency of a request was never recorded, so none is stated here.
    SELECT 'support_ai', 'support', NULL, NULL, 'support_ai:' || r.kind, coalesce(r.finished_at, r.paid_at, r.created_at),
           r.cost::numeric, NULL::text, coalesce(r.cost_source = 'provider', false),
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
    -- Translation: the characters sent are recorded per day; no price was recorded with them.
    SELECT 'translation', 'support', NULL, 'DeepL', 'translation:' || u.area, (u.day::timestamp AT TIME ZONE 'UTC'),
           NULL::numeric, NULL::text, false, u.chars::numeric, 'character'
      FROM public.support_translation_usage u
     WHERE u.chars > 0
  )
  SELECT r.source, r.product,
         coalesce(public.provider_finance_key(coalesce(r.provider, (SELECT e.provider FROM eng e WHERE e.key = r.engine LIMIT 1))), ''),
         coalesce(r.service, ''), r.at,
         CASE WHEN r.amount IS NULL THEN 'unknown' WHEN r.reported THEN 'reported' ELSE 'estimated' END,
         r.amount, CASE WHEN r.amount IS NULL THEN NULL ELSE r.currency END, r.quantity, r.unit
    FROM raw r
   WHERE (p_from IS NULL OR r.at >= p_from) AND (p_to IS NULL OR r.at < p_to)
$$;

-- The account the operations of a provider are charged to: the marked one, or the only one.
CREATE FUNCTION public.provider_finance_operation_accounts() RETURNS TABLE(provider_key text, account_id uuid)
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT a.provider_key,
         CASE WHEN count(*) FILTER (WHERE a.receives_operations) = 1 THEN (array_agg(a.id) FILTER (WHERE a.receives_operations))[1]
              WHEN count(*) = 1 THEN (array_agg(a.id))[1] END
    FROM public.provider_finance_accounts a GROUP BY a.provider_key
$$;

-- ---- Expenses of a period, grouped by provider, service and product. Reported, estimated and
-- unknown stay apart; "covered" marks operations inside a period that already has a provider total.
CREATE FUNCTION public.provider_finance_expenses(p_from timestamptz, p_to timestamptz, p_engines jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = public AS $$
  WITH ops AS (
    SELECT o.*, acct.account_id,
           EXISTS (SELECT 1 FROM public.provider_finance_expense_summaries s
                    WHERE s.account_id = acct.account_id AND s.cancelled_at IS NULL AND o.at >= s.period_from AND o.at < s.period_to) AS covered
      FROM public.provider_finance_operation_costs(p_engines, p_from, p_to) o
      LEFT JOIN public.provider_finance_operation_accounts() acct ON acct.provider_key = o.provider_key
  )
  SELECT jsonb_build_object(
    'rows', coalesce((SELECT jsonb_agg(to_jsonb(g)) FROM (
        SELECT account_id, provider_key, service, product, source, basis, currency, unit, covered,
               count(*) AS operations, sum(amount) AS amount, sum(quantity) AS quantity
          FROM ops GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9
         ORDER BY provider_key, service, product, basis) g), '[]'::jsonb),
    'summaries', coalesce((SELECT jsonb_agg(to_jsonb(s)) FROM (
        SELECT id, account_id, period_from, period_to, amount, currency, source, reference, note, created_at
          FROM public.provider_finance_expense_summaries
         WHERE cancelled_at IS NULL AND (p_to IS NULL OR period_from < p_to) AND (p_from IS NULL OR period_to > p_from)
         ORDER BY period_from DESC LIMIT 500) s), '[]'::jsonb))
$$;

-- ---- Calculated balances: newest confirmed or provider-reported balance, plus later top-ups and
-- adjustments, minus later expenses. Nothing dated at or before that balance is counted again, and
-- an operation inside a period that has a provider total is not counted next to that total.
CREATE FUNCTION public.provider_finance_calculated(p_engines jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = public AS $$
  WITH base AS (
    SELECT DISTINCT ON (r.account_id) r.account_id, r.kind, r.amount, r.observed_at
      FROM public.provider_finance_readings r
      JOIN public.provider_finance_accounts a ON a.id = r.account_id
     WHERE r.kind IN ('manual','reported') AND r.amount IS NOT NULL AND r.currency = a.currency
     ORDER BY r.account_id, r.observed_at DESC, r.created_at DESC
  ), acct AS MATERIALIZED (
    SELECT * FROM public.provider_finance_operation_accounts()
  ), ops AS MATERIALIZED (
    SELECT acct.account_id, o.at, o.basis, o.amount, o.currency
      FROM public.provider_finance_operation_costs(p_engines, (SELECT min(observed_at) FROM base), NULL) o
      JOIN acct ON acct.provider_key = o.provider_key
     WHERE acct.account_id IS NOT NULL
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'account_id', a.id, 'base_kind', b.kind, 'base_amount', b.amount, 'base_at', b.observed_at,
      'linked', EXISTS (SELECT 1 FROM acct WHERE acct.account_id = a.id),
      'topups', t.amount, 'topups_count', t.n, 'topups_other', t.other,
      'adjustments', j.amount, 'adjustments_count', j.n,
      'summaries', s.amount, 'summaries_count', s.n, 'summaries_other', s.other,
      'operations', o.amount, 'operations_count', o.n, 'estimated_count', o.estimated, 'unknown_count', o.unknown, 'other_count', o.other,
      'amount', b.amount + t.amount + j.amount - s.amount - o.amount)), '[]'::jsonb)
    FROM public.provider_finance_accounts a
    JOIN base b ON b.account_id = a.id
    CROSS JOIN LATERAL (
      SELECT coalesce(sum(x.amount) FILTER (WHERE x.currency = a.currency), 0) AS amount,
             count(*) FILTER (WHERE x.currency = a.currency) AS n, count(*) FILTER (WHERE x.currency <> a.currency) AS other
        FROM public.provider_finance_topups x
       WHERE x.account_id = a.id AND x.cancelled_at IS NULL AND x.occurred_at > b.observed_at) t
    CROSS JOIN LATERAL (
      SELECT coalesce(sum(x.amount), 0) AS amount, count(*) AS n
        FROM public.provider_finance_adjustments x
       WHERE x.account_id = a.id AND x.currency = a.currency AND x.effective_at > b.observed_at) j
    CROSS JOIN LATERAL (
      SELECT coalesce(sum(x.amount) FILTER (WHERE x.currency = a.currency), 0) AS amount,
             count(*) FILTER (WHERE x.currency = a.currency) AS n, count(*) FILTER (WHERE x.currency <> a.currency) AS other
        FROM public.provider_finance_expense_summaries x
       WHERE x.account_id = a.id AND x.cancelled_at IS NULL AND x.period_from >= b.observed_at) s
    CROSS JOIN LATERAL (
      SELECT coalesce(sum(x.amount) FILTER (WHERE x.amount IS NOT NULL AND x.currency = a.currency), 0) AS amount,
             count(*) FILTER (WHERE x.amount IS NOT NULL AND x.currency = a.currency) AS n,
             count(*) FILTER (WHERE x.basis = 'estimated' AND x.currency = a.currency) AS estimated,
             count(*) FILTER (WHERE x.amount IS NULL) AS unknown,
             count(*) FILTER (WHERE x.amount IS NOT NULL AND x.currency IS DISTINCT FROM a.currency) AS other
        FROM ops x
       WHERE x.account_id = a.id AND x.at > b.observed_at
         AND NOT EXISTS (SELECT 1 FROM public.provider_finance_expense_summaries y
                          WHERE y.account_id = a.id AND y.cancelled_at IS NULL AND y.period_from >= b.observed_at
                            AND x.at >= y.period_from AND x.at < y.period_to)) o
$$;

-- Bytes and files the website itself recorded as stored with a storage provider.
CREATE FUNCTION public.provider_finance_storage_usage(p_provider text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT jsonb_build_object('files', count(*), 'bytes', sum(size_bytes))
    FROM public.storage_placements WHERE provider = p_provider AND status = 'present'
$$;

-- ---- Synchronization bookkeeping. While the global switch is off, no request is ever claimed. ----
CREATE FUNCTION public.provider_finance_sync_claim(p_account uuid, p_trigger text) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  cfg public.provider_finance_sync_config;
  acc public.provider_finance_accounts;
  st public.provider_finance_sync;
  token uuid := gen_random_uuid();
BEGIN
  SELECT * INTO cfg FROM public.provider_finance_sync_config WHERE id;
  IF NOT FOUND OR cfg.enabled IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', false, 'error', 'disabled');
  END IF;
  IF p_account IS NULL OR p_trigger IS NULL OR p_trigger NOT IN ('manual','schedule') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  SELECT * INTO acc FROM public.provider_finance_accounts WHERE id = p_account;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF acc.data_source <> 'api' THEN RETURN jsonb_build_object('ok', false, 'error', 'not_automatic'); END IF;
  IF NOT acc.monitoring THEN RETURN jsonb_build_object('ok', false, 'error', 'not_monitored'); END IF;
  INSERT INTO public.provider_finance_sync (account_id) VALUES (p_account) ON CONFLICT (account_id) DO NOTHING;
  SELECT * INTO st FROM public.provider_finance_sync WHERE account_id = p_account FOR UPDATE;
  -- One request at a time per account, and never two within a minute.
  IF (st.lease_until IS NOT NULL AND st.lease_until > now())
     OR (st.last_attempt_at IS NOT NULL AND st.last_attempt_at > now() - interval '1 minute') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'busy');
  END IF;
  IF p_trigger = 'schedule' AND NOT (
       (st.next_retry_at IS NOT NULL AND st.next_retry_at <= now())
       OR (st.next_retry_at IS NULL AND (st.last_attempt_at IS NULL
            OR st.last_attempt_at + make_interval(mins => acc.refresh_minutes) <= now()))) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_due');
  END IF;
  UPDATE public.provider_finance_sync SET status = 'running', last_trigger = p_trigger, last_attempt_at = now(),
         lease_token = token, lease_until = now() + interval '2 minutes'
   WHERE account_id = p_account;
  RETURN jsonb_build_object('ok', true, 'token', token);
END $$;

-- Ends a claimed request. A success stores what the provider reported; a failure records the
-- error and schedules a controlled retry (5, 15, 45 … minutes), then waits for the regular interval.
CREATE FUNCTION public.provider_finance_sync_finish(
  p_account uuid, p_token uuid, p_ok boolean, p_error text, p_readings jsonb, p_summaries jsonb
) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  cfg public.provider_finance_sync_config;
  acc public.provider_finance_accounts;
  st public.provider_finance_sync;
  item jsonb;
  code text := left(coalesce(nullif(btrim(coalesce(p_error, '')), ''), 'provider_error'), 60);
BEGIN
  SELECT * INTO st FROM public.provider_finance_sync WHERE account_id = p_account FOR UPDATE;
  IF NOT FOUND OR st.lease_token IS DISTINCT FROM p_token OR p_token IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'stale');
  END IF;
  SELECT * INTO acc FROM public.provider_finance_accounts WHERE id = p_account;
  SELECT * INTO cfg FROM public.provider_finance_sync_config WHERE id;
  IF p_ok IS TRUE THEN
    FOR item IN SELECT * FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_readings) = 'array' THEN p_readings ELSE '[]'::jsonb END) LOOP
      IF item->>'kind' IN ('reported','subscription','quota')
         AND (item->>'kind' <> 'reported' OR jsonb_typeof(item->'amount') = 'number')
         AND coalesce(item->>'currency', 'USD') ~ '^[A-Z]{3}$' THEN
        INSERT INTO public.provider_finance_readings (account_id, kind, amount, currency, unit, details, observed_at, source)
        VALUES (p_account, item->>'kind',
                CASE WHEN jsonb_typeof(item->'amount') = 'number' THEN (item->>'amount')::numeric END,
                item->>'currency', nullif(left(coalesce(item->>'unit', ''), 40), ''),
                CASE WHEN jsonb_typeof(item->'details') = 'object' THEN item->'details' ELSE '{}'::jsonb END,
                coalesce((item->>'observedAt')::timestamptz, now()), left(coalesce(acc.adapter_key, 'adapter'), 80));
      END IF;
    END LOOP;
    -- A provider's own total for a finished period is stored once and never next to an overlapping total.
    FOR item IN SELECT * FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_summaries) = 'array' THEN p_summaries ELSE '[]'::jsonb END) LOOP
      IF jsonb_typeof(item->'amount') = 'number' AND (item->>'amount')::numeric >= 0 AND item->>'currency' ~ '^[A-Z]{3}$'
         AND (item->>'to')::timestamptz > (item->>'from')::timestamptz AND (item->>'to')::timestamptz <= now()
         AND NOT EXISTS (SELECT 1 FROM public.provider_finance_expense_summaries s
                          WHERE s.account_id = p_account AND s.cancelled_at IS NULL
                            AND s.period_from < (item->>'to')::timestamptz AND s.period_to > (item->>'from')::timestamptz) THEN
        INSERT INTO public.provider_finance_expense_summaries (account_id, period_from, period_to, amount, currency, source, reference)
        VALUES (p_account, (item->>'from')::timestamptz, (item->>'to')::timestamptz, (item->>'amount')::numeric, item->>'currency',
                'provider', left(coalesce(acc.adapter_key, 'adapter'), 200));
      END IF;
    END LOOP;
    UPDATE public.provider_finance_sync SET status = 'ok', last_success_at = now(), attempts = 0, next_retry_at = NULL,
           lease_token = NULL, lease_until = NULL
     WHERE account_id = p_account;
    RETURN jsonb_build_object('ok', true);
  END IF;
  INSERT INTO public.provider_finance_sync_errors (account_id, code, trigger) VALUES (p_account, code, st.last_trigger);
  UPDATE public.provider_finance_sync SET status = 'failed', last_error_at = now(), last_error_code = code,
         errors_total = errors_total + 1,
         attempts = CASE WHEN st.attempts + 1 >= coalesce(cfg.max_attempts, 3) THEN 0 ELSE st.attempts + 1 END,
         next_retry_at = CASE WHEN st.attempts + 1 >= coalesce(cfg.max_attempts, 3)
                              THEN now() + make_interval(mins => coalesce(acc.refresh_minutes, 60))
                              ELSE now() + make_interval(mins => (5 * power(3, st.attempts))::integer) END,
         lease_token = NULL, lease_until = NULL
   WHERE account_id = p_account;
  RETURN jsonb_build_object('ok', true, 'recorded', code);
END $$;

REVOKE EXECUTE ON FUNCTION public.provider_finance_key(text) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.provider_finance_entry_guard() FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.provider_finance_connection_save(uuid,uuid,text,boolean,integer) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.provider_finance_balance_confirm(uuid,uuid,numeric,timestamptz,text) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.provider_finance_topup_record(uuid,uuid,numeric,text,timestamptz,text,text,text) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.provider_finance_adjustment_record(uuid,uuid,numeric,text,timestamptz) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.provider_finance_summary_record(uuid,uuid,timestamptz,timestamptz,numeric,text,text,text) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.provider_finance_entry_cancel(uuid,text,uuid,text) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.provider_finance_operation_costs(jsonb,timestamptz,timestamptz) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.provider_finance_operation_accounts() FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.provider_finance_expenses(timestamptz,timestamptz,jsonb) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.provider_finance_calculated(jsonb) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.provider_finance_storage_usage(text) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.provider_finance_sync_claim(uuid,text) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.provider_finance_sync_finish(uuid,uuid,boolean,text,jsonb,jsonb) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.provider_finance_key(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.provider_finance_connection_save(uuid,uuid,text,boolean,integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.provider_finance_balance_confirm(uuid,uuid,numeric,timestamptz,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.provider_finance_topup_record(uuid,uuid,numeric,text,timestamptz,text,text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.provider_finance_adjustment_record(uuid,uuid,numeric,text,timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.provider_finance_summary_record(uuid,uuid,timestamptz,timestamptz,numeric,text,text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.provider_finance_entry_cancel(uuid,text,uuid,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.provider_finance_operation_costs(jsonb,timestamptz,timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.provider_finance_operation_accounts() TO service_role;
GRANT EXECUTE ON FUNCTION public.provider_finance_expenses(timestamptz,timestamptz,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.provider_finance_calculated(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.provider_finance_storage_usage(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.provider_finance_sync_claim(uuid,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.provider_finance_sync_finish(uuid,uuid,boolean,text,jsonb,jsonb) TO service_role;