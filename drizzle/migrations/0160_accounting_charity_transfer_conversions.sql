-- Project Joy Accounting (Order 35.5): charity bank transfers in another currency carry their documented
-- conversions in the summary, like income and expenses do. Nothing else of the function changes.
CREATE OR REPLACE FUNCTION public.accounting_charity_summary(p_actor uuid, p_period text, p_from date, p_to date) RETURNS jsonb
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
  SELECT coalesce(jsonb_agg(jsonb_build_object('currency', g.currency, 'amount', g.amt::text, 'count', g.n, 'unknown', g.unk,
      'reporting', g.rep::text, 'converted', g.conv)), '[]'::jsonb) INTO v_transfers
  FROM (
    SELECT c.currency, sum(c.records_count) AS n, sum(c.unknown_count) AS unk,
      CASE WHEN sum(c.records_count - c.unknown_count) > 0 THEN sum(c.amount) END AS amt,
      CASE WHEN sum(c.converted_count) > 0 THEN sum(c.reporting_amount) END AS rep, sum(c.converted_count) AS conv
    FROM public.accounting_period_cells(s.time_zone, v_from, v_to, ARRAY['charity_bank_transfer']) c
    WHERE c.confirmed GROUP BY c.currency HAVING sum(c.records_count) > 0
  ) g;
  SELECT coalesce(jsonb_agg(jsonb_build_object('currency', g.currency, 'amount', g.amt::text, 'count', g.n, 'unknown', g.unk,
      'reporting', g.rep::text, 'converted', g.conv)), '[]'::jsonb) INTO v_lifetime
  FROM (
    SELECT t.currency, sum(t.records_count) AS n, sum(t.unknown_count) AS unk,
      CASE WHEN sum(t.records_count - t.unknown_count) > 0 THEN sum(t.amount) END AS amt,
      CASE WHEN sum(t.converted_count) > 0 THEN sum(t.reporting_amount) END AS rep, sum(t.converted_count) AS conv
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
