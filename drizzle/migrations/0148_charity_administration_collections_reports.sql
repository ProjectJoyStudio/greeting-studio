-- ===== Settings additions =====
ALTER TABLE public.charity_settings
  ADD COLUMN collection_target integer CHECK (collection_target IS NULL OR (collection_target > 0 AND collection_target <= 1000000000)),
  ADD COLUMN infos jsonb NOT NULL DEFAULT '{}'::jsonb;
COMMENT ON COLUMN public.charity_settings.reports_path IS 'DEPRECATED: the public reports page has the fixed address /charity-reports (Order 34.1)';

-- ===== Collection cycles =====
CREATE TABLE public.charity_collections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number integer NOT NULL UNIQUE CHECK (number > 0),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'awaiting_transfer', 'partially_transferred', 'transferred')),
  target_credits integer CHECK (target_credits IS NULL OR target_credits > 0),
  collected_credits integer NOT NULL DEFAULT 0 CHECK (collected_credits >= 0),
  donations_count integer NOT NULL DEFAULT 0 CHECK (donations_count >= 0),
  amount_eur numeric(16,2) NOT NULL DEFAULT 0 CHECK (amount_eur >= 0),
  transferred_credits integer NOT NULL DEFAULT 0 CHECK (transferred_credits >= 0),
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  close_kind text CHECK (close_kind IN ('target_reached', 'early')),
  close_reason text,
  closed_by uuid,
  CHECK (transferred_credits <= collected_credits),
  CHECK ((status = 'active') = (closed_at IS NULL))
);
-- Never more than one active real collection.
CREATE UNIQUE INDEX charity_collections_one_active ON public.charity_collections ((true)) WHERE status = 'active';
CREATE INDEX charity_collections_closed_idx ON public.charity_collections (closed_at DESC);
GRANT ALL ON public.charity_collections TO service_role;
ALTER TABLE public.charity_collections ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.charity_collections_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  IF TG_OP = 'DELETE' OR TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'charity collections are never deleted';
  END IF;
  IF NEW.id <> OLD.id OR NEW.number <> OLD.number OR NEW.opened_at <> OLD.opened_at THEN
    RAISE EXCEPTION 'charity collection identity never changes';
  END IF;
  IF OLD.status <> 'active' THEN
    -- A completed collection keeps what it collected; only the transfer coverage may grow.
    IF NEW.status = 'active'
       OR NEW.target_credits IS DISTINCT FROM OLD.target_credits
       OR NEW.collected_credits <> OLD.collected_credits
       OR NEW.donations_count <> OLD.donations_count
       OR NEW.amount_eur <> OLD.amount_eur
       OR NEW.closed_at IS DISTINCT FROM OLD.closed_at
       OR NEW.close_kind IS DISTINCT FROM OLD.close_kind
       OR NEW.close_reason IS DISTINCT FROM OLD.close_reason
       OR NEW.closed_by IS DISTINCT FROM OLD.closed_by
       OR NEW.transferred_credits < OLD.transferred_credits THEN
      RAISE EXCEPTION 'completed charity collections are never rewritten';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER charity_collections_guard_row BEFORE UPDATE OR DELETE ON public.charity_collections
  FOR EACH ROW EXECUTE FUNCTION public.charity_collections_guard();
CREATE TRIGGER charity_collections_guard_truncate BEFORE TRUNCATE ON public.charity_collections
  FOR EACH STATEMENT EXECUTE FUNCTION public.charity_collections_guard();

-- Records that are written once and never changed.
CREATE FUNCTION public.charity_immutable_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  RAISE EXCEPTION 'charity accounting records are never changed or deleted';
END $$;

-- Which collection a real donation belongs to. The donation record itself is not touched.
CREATE TABLE public.charity_collection_donations (
  donation_id uuid PRIMARY KEY REFERENCES public.charity_donations(id),
  collection_id uuid NOT NULL REFERENCES public.charity_collections(id),
  assigned_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX charity_collection_donations_collection_idx ON public.charity_collection_donations (collection_id);
GRANT ALL ON public.charity_collection_donations TO service_role;
ALTER TABLE public.charity_collection_donations ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER charity_collection_donations_guard_row BEFORE UPDATE OR DELETE ON public.charity_collection_donations
  FOR EACH ROW EXECUTE FUNCTION public.charity_immutable_guard();
CREATE TRIGGER charity_collection_donations_guard_truncate BEFORE TRUNCATE ON public.charity_collection_donations
  FOR EACH STATEMENT EXECUTE FUNCTION public.charity_immutable_guard();

-- ===== Public reports =====
CREATE TABLE public.charity_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'unpublished', 'archived')),
  content jsonb NOT NULL,
  -- What visitors read: the content as it was at the last publication.
  published jsonb,
  first_published_at timestamptz,
  published_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX charity_reports_status_idx ON public.charity_reports (status, published_at DESC);
GRANT ALL ON public.charity_reports TO service_role;
ALTER TABLE public.charity_reports ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION public.charity_reports_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  RAISE EXCEPTION 'charity reports are archived, never deleted';
END $$;
CREATE TRIGGER charity_reports_guard_row BEFORE DELETE ON public.charity_reports
  FOR EACH ROW EXECUTE FUNCTION public.charity_reports_guard();
CREATE TRIGGER charity_reports_guard_truncate BEFORE TRUNCATE ON public.charity_reports
  FOR EACH STATEMENT EXECUTE FUNCTION public.charity_reports_guard();

CREATE TABLE public.charity_report_collections (
  report_id uuid NOT NULL REFERENCES public.charity_reports(id),
  collection_id uuid NOT NULL REFERENCES public.charity_collections(id),
  added_by uuid,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (report_id, collection_id)
);
CREATE INDEX charity_report_collections_collection_idx ON public.charity_report_collections (collection_id);
GRANT ALL ON public.charity_report_collections TO service_role;
ALTER TABLE public.charity_report_collections ENABLE ROW LEVEL SECURITY;

-- Manual confirmations that an external transfer covered credits of a completed collection.
CREATE TABLE public.charity_transfer_confirmations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  collection_id uuid NOT NULL REFERENCES public.charity_collections(id),
  report_id uuid NOT NULL REFERENCES public.charity_reports(id),
  credits integer NOT NULL CHECK (credits > 0),
  note text,
  request_key text NOT NULL UNIQUE,
  confirmed_by uuid NOT NULL,
  confirmed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX charity_transfer_confirmations_collection_idx ON public.charity_transfer_confirmations (collection_id, confirmed_at);
CREATE INDEX charity_transfer_confirmations_report_idx ON public.charity_transfer_confirmations (report_id);
GRANT ALL ON public.charity_transfer_confirmations TO service_role;
ALTER TABLE public.charity_transfer_confirmations ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER charity_transfer_confirmations_guard_row BEFORE UPDATE OR DELETE ON public.charity_transfer_confirmations
  FOR EACH ROW EXECUTE FUNCTION public.charity_immutable_guard();
CREATE TRIGGER charity_transfer_confirmations_guard_truncate BEFORE TRUNCATE ON public.charity_transfer_confirmations
  FOR EACH STATEMENT EXECUTE FUNCTION public.charity_immutable_guard();

-- ===== The first collection, with every real donation recorded so far =====
INSERT INTO public.charity_collections (number, target_credits)
  SELECT 1, s.collection_target FROM public.charity_settings s WHERE s.id;
INSERT INTO public.charity_collection_donations (donation_id, collection_id, assigned_at)
  SELECT d.id, c.id, d.created_at FROM public.charity_donations d, public.charity_collections c
   WHERE c.status = 'active' AND d.status = 'completed' AND NOT d.is_test;
UPDATE public.charity_collections c
   SET collected_credits = x.credits, donations_count = x.donations, amount_eur = x.amount_eur
  FROM (SELECT COALESCE(sum(d.credits), 0)::integer AS credits, count(*)::integer AS donations, COALESCE(sum(d.amount_eur), 0) AS amount_eur
          FROM public.charity_collection_donations l JOIN public.charity_donations d ON d.id = l.donation_id) x
 WHERE c.status = 'active';

-- Opens the next collection. Callers hold the collection-cycle lock.
CREATE FUNCTION public.charity_collection_open(p_target integer) RETURNS uuid
LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE v_id uuid;
BEGIN
  INSERT INTO public.charity_collections (number, target_credits)
  VALUES ((SELECT COALESCE(max(number), 0) + 1 FROM public.charity_collections), p_target)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public.charity_collection_open(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.charity_collection_open(integer) TO service_role;

-- ===== What every visitor may know: the current collection in credits and the box texts =====
CREATE OR REPLACE FUNCTION public.charity_public_state() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT jsonb_build_object(
    'total_credits', (SELECT COALESCE(sum(d.credits), 0) FROM public.charity_donations d WHERE d.status = 'completed' AND NOT d.is_test),
    'collection_credits', COALESCE((SELECT c.collected_credits FROM public.charity_collections c WHERE c.status = 'active'), 0),
    'collection_target', COALESCE((SELECT c.target_credits FROM public.charity_collections c WHERE c.status = 'active'), s.collection_target),
    'open', s.enabled AND s.owner_authorized AND s.rate_eur IS NOT NULL AND s.collection_target IS NOT NULL,
    'titles', s.titles,
    'descriptions', s.descriptions,
    'infos', s.infos,
    'illustration_version', CASE WHEN s.illustration_path IS NOT NULL THEN s.illustration_version END)
  FROM public.charity_settings s WHERE s.id;
$$;

-- ===== The donation: as before, plus the collection it belongs to =====
CREATE OR REPLACE FUNCTION public.charity_donate(_user_id uuid, _credits integer, _donation_key text) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE
  _s public.charity_settings%ROWTYPE;
  _existing public.charity_donations%ROWTYPE;
  _wallet public.credit_wallets%ROWTYPE;
  _col public.charity_collections%ROWTYPE;
  _total integer;
  _from_purchased integer;
  _from_bonus integer;
  _id uuid := gen_random_uuid();
  _ptx uuid;
  _btx uuid;
  _amount numeric(14,2);
BEGIN
  IF _user_id IS NULL OR _donation_key IS NULL OR char_length(_donation_key) NOT BETWEEN 8 AND 100
     OR _credits IS NULL OR _credits <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_request');
  END IF;

  -- Serialize every attempt with the same customer key.
  PERFORM pg_advisory_xact_lock(hashtextextended(_user_id::text || ':charity:' || _donation_key, 0));
  SELECT * INTO _existing FROM public.charity_donations WHERE user_id = _user_id AND donation_key = _donation_key;
  IF FOUND THEN
    IF _existing.credits <> _credits THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_request');
    END IF;
    SELECT COALESCE(balance, 0) + COALESCE(purchased_balance, 0) INTO _total FROM public.credit_wallets WHERE user_id = _user_id;
    RETURN jsonb_build_object('ok', true, 'reused', true, 'donation_id', _existing.id, 'credits', _existing.credits,
      'balance', COALESCE(_total, 0));
  END IF;

  SELECT * INTO _s FROM public.charity_settings WHERE id FOR SHARE;
  IF NOT FOUND OR NOT _s.enabled OR NOT _s.owner_authorized OR _s.rate_eur IS NULL OR _s.collection_target IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'unavailable');
  END IF;

  SELECT * INTO _wallet FROM public.credit_wallets WHERE user_id = _user_id FOR UPDATE;
  _total := COALESCE(_wallet.balance, 0) + COALESCE(_wallet.purchased_balance, 0);
  IF _wallet.id IS NULL OR _total < _credits THEN
    RETURN jsonb_build_object('ok', false, 'error', 'insufficient_credits', 'balance', _total);
  END IF;

  -- The same order as every other deduction: purchased credits first, then the bonus balance.
  _from_purchased := LEAST(GREATEST(COALESCE(_wallet.purchased_balance, 0), 0), _credits);
  _from_bonus := _credits - _from_purchased;
  IF _from_bonus > COALESCE(_wallet.balance, 0) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'insufficient_credits', 'balance', _total);
  END IF;

  UPDATE public.credit_wallets
     SET purchased_balance = COALESCE(purchased_balance, 0) - _from_purchased,
         balance = balance - _from_bonus,
         lifetime_spent = lifetime_spent + _credits
   WHERE id = _wallet.id;

  IF _from_purchased > 0 THEN
    INSERT INTO public.credit_transactions
      (wallet_id, user_id, txn_type, amount, balance_before, balance_after, description, metadata, bucket, source, reference_id)
    VALUES (_wallet.id, _user_id, 'charity_donation', -_from_purchased,
      COALESCE(_wallet.purchased_balance, 0), COALESCE(_wallet.purchased_balance, 0) - _from_purchased,
      'Charity donation', jsonb_build_object('donation_id', _id, 'kind', 'charity_donation', 'donated_credits', _credits),
      'purchased', 'charity_donation', _id::text)
    RETURNING id INTO _ptx;
  END IF;
  IF _from_bonus > 0 THEN
    INSERT INTO public.credit_transactions
      (wallet_id, user_id, txn_type, amount, balance_before, balance_after, description, metadata, bucket, source, reference_id)
    VALUES (_wallet.id, _user_id, 'charity_donation', -_from_bonus, _wallet.balance, _wallet.balance - _from_bonus,
      'Charity donation', jsonb_build_object('donation_id', _id, 'kind', 'charity_donation', 'donated_credits', _credits),
      'bonus', 'charity_donation', _id::text)
    RETURNING id INTO _btx;
  END IF;

  _amount := round(_credits::numeric * _s.rate_eur, 2);
  INSERT INTO public.charity_donations
    (id, user_id, credits, from_purchased, from_bonus, origin, rate_eur, amount_eur, is_test, purchased_txn_id, bonus_txn_id, donation_key)
  VALUES (_id, _user_id, _credits, _from_purchased, _from_bonus,
    jsonb_build_object('purchased', _from_purchased, 'bonus_balance', _from_bonus,
      -- The wallet keeps bonus, gift, promotional and adjustment credits in one balance.
      'bonus_balance_origin', CASE WHEN _from_bonus > 0 THEN 'not_established' END),
    _s.rate_eur, _amount, COALESCE(_wallet.is_test, false), _ptx, _btx, _donation_key);

  -- A real donation joins the current collection, whole: the target is a threshold, not a limit.
  IF NOT COALESCE(_wallet.is_test, false) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('charity:collection-cycle', 0));
    SELECT * INTO _col FROM public.charity_collections WHERE status = 'active' FOR UPDATE;
    IF NOT FOUND THEN
      SELECT * INTO _col FROM public.charity_collections WHERE id = public.charity_collection_open(_s.collection_target) FOR UPDATE;
    END IF;
    INSERT INTO public.charity_collection_donations (donation_id, collection_id) VALUES (_id, _col.id);
    UPDATE public.charity_collections
       SET collected_credits = collected_credits + _credits,
           donations_count = donations_count + 1,
           amount_eur = amount_eur + _amount,
           target_credits = COALESCE(target_credits, _s.collection_target)
     WHERE id = _col.id
     RETURNING * INTO _col;
    IF _col.collected_credits >= _col.target_credits THEN
      UPDATE public.charity_collections
         SET status = 'awaiting_transfer', closed_at = now(), close_kind = 'target_reached'
       WHERE id = _col.id;
      PERFORM public.charity_collection_open(_s.collection_target);
      INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
      VALUES (NULL, 'charity.collection_completed', 'charity_collection', _col.id::text, NULL,
        jsonb_build_object('number', _col.number, 'target_credits', _col.target_credits, 'collected_credits', _col.collected_credits,
          'donations', _col.donations_count, 'amount_eur', _col.amount_eur::text, 'closed', 'target_reached',
          'next_target_credits', _s.collection_target));
    END IF;
  END IF;

  RETURN jsonb_build_object('ok', true, 'reused', false, 'donation_id', _id, 'credits', _credits, 'balance', _total - _credits);
END $$;

-- ===== Administration: Admin and Super Admin only =====
CREATE OR REPLACE FUNCTION public.charity_admin_overview(p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path TO 'public' AS $$
DECLARE s public.charity_settings%ROWTYPE;
BEGIN
  IF p_actor IS NULL OR NOT public.is_full_admin(p_actor) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  SELECT * INTO s FROM public.charity_settings WHERE id;
  RETURN jsonb_build_object('ok', true,
    'settings', jsonb_build_object('enabled', s.enabled, 'owner_authorized', s.owner_authorized,
      'rate_eur', s.rate_eur::text, 'collection_target', s.collection_target,
      'titles', s.titles, 'descriptions', s.descriptions, 'infos', s.infos,
      'has_illustration', s.illustration_path IS NOT NULL, 'illustration_version', s.illustration_version,
      'version', s.version, 'updated_at', s.updated_at),
    'current', (SELECT jsonb_build_object('id', c.id, 'number', c.number, 'target_credits', c.target_credits,
        'collected_credits', c.collected_credits, 'opened_at', c.opened_at)
      FROM public.charity_collections c WHERE c.status = 'active'),
    'stats', (SELECT jsonb_build_object(
        'donations', count(*) FILTER (WHERE status = 'completed' AND NOT is_test),
        'donors', count(DISTINCT user_id) FILTER (WHERE status = 'completed' AND NOT is_test),
        'credits', COALESCE(sum(credits) FILTER (WHERE status = 'completed' AND NOT is_test), 0),
        'from_purchased', COALESCE(sum(from_purchased) FILTER (WHERE status = 'completed' AND NOT is_test), 0),
        'from_bonus', COALESCE(sum(from_bonus) FILTER (WHERE status = 'completed' AND NOT is_test), 0),
        'amount_eur', COALESCE(sum(amount_eur) FILTER (WHERE status = 'completed' AND NOT is_test), 0)::text,
        'reversed', count(*) FILTER (WHERE status = 'reversed'),
        'test_donations', count(*) FILTER (WHERE is_test),
        'test_credits', COALESCE(sum(credits) FILTER (WHERE is_test AND status = 'completed'), 0))
      FROM public.charity_donations));
END $$;

-- Lifetime accounting plus the figures of one period. EUR comes only from the values saved with each donation.
CREATE FUNCTION public.charity_admin_stats(p_actor uuid, p_from timestamptz, p_to timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path TO 'public' AS $$
DECLARE s public.charity_settings%ROWTYPE;
BEGIN
  IF p_actor IS NULL OR NOT public.is_full_admin(p_actor) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  SELECT * INTO s FROM public.charity_settings WHERE id;
  RETURN jsonb_build_object('ok', true,
    'settings', jsonb_build_object('enabled', s.enabled, 'owner_authorized', s.owner_authorized,
      'rate_eur', s.rate_eur::text, 'collection_target', s.collection_target),
    'current', (SELECT jsonb_build_object('id', c.id, 'number', c.number, 'target_credits', c.target_credits,
        'collected_credits', c.collected_credits, 'opened_at', c.opened_at)
      FROM public.charity_collections c WHERE c.status = 'active'),
    'lifetime', jsonb_build_object(
      'current_credits', (SELECT COALESCE(sum(collected_credits), 0) FROM public.charity_collections WHERE status = 'active'),
      'awaiting_credits', (SELECT COALESCE(sum(collected_credits - transferred_credits), 0) FROM public.charity_collections WHERE status <> 'active'),
      'transferred_credits', (SELECT COALESCE(sum(transferred_credits), 0) FROM public.charity_collections),
      'completed_collections', (SELECT count(*) FROM public.charity_collections WHERE status <> 'active'),
      'total_credits', (SELECT COALESCE(sum(credits), 0) FROM public.charity_donations WHERE status = 'completed' AND NOT is_test),
      'total_donations', (SELECT count(*) FROM public.charity_donations WHERE status = 'completed' AND NOT is_test),
      'total_donors', (SELECT count(DISTINCT user_id) FROM public.charity_donations WHERE status = 'completed' AND NOT is_test),
      'total_amount_eur', (SELECT COALESCE(sum(amount_eur), 0)::text FROM public.charity_donations WHERE status = 'completed' AND NOT is_test)),
    'period', (SELECT jsonb_build_object(
        'donations', count(*),
        'donors', count(DISTINCT user_id),
        'credits', COALESCE(sum(credits), 0),
        'from_purchased', COALESCE(sum(from_purchased), 0),
        'from_bonus', COALESCE(sum(from_bonus), 0),
        'amount_eur', COALESCE(sum(amount_eur), 0)::text,
        'purchased_eur', COALESCE(sum(round(from_purchased::numeric * rate_eur, 2)), 0)::text,
        'bonus_eur', COALESCE(sum(amount_eur - round(from_purchased::numeric * rate_eur, 2)), 0)::text)
      FROM public.charity_donations
      WHERE status = 'completed' AND NOT is_test
        AND (p_from IS NULL OR created_at >= p_from) AND (p_to IS NULL OR created_at < p_to)),
    'test', (SELECT jsonb_build_object(
        'donations', count(*),
        'credits', COALESCE(sum(credits), 0),
        'amount_eur', COALESCE(sum(amount_eur), 0)::text)
      FROM public.charity_donations
      WHERE status = 'completed' AND is_test
        AND (p_from IS NULL OR created_at >= p_from) AND (p_to IS NULL OR created_at < p_to)));
END $$;
REVOKE ALL ON FUNCTION public.charity_admin_stats(uuid, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.charity_admin_stats(uuid, timestamptz, timestamptz) TO service_role;

-- The protected ledger with filters and pages. Nothing here changes a donation.
CREATE FUNCTION public.charity_admin_donation_list(p_actor uuid, p_filters jsonb, p_limit integer, p_offset integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path TO 'public' AS $$
DECLARE
  v_q text := lower(NULLIF(btrim(COALESCE(p_filters->>'q', '')), ''));
  v_from timestamptz;
  v_to timestamptz;
  v_status text := NULLIF(p_filters->>'status', '');
  v_scope text := COALESCE(NULLIF(p_filters->>'scope', ''), 'real');
  v_collection text := NULLIF(p_filters->>'collection', '');
  v_collection_id uuid;
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 500);
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
  v_result jsonb;
BEGIN
  IF p_actor IS NULL OR NOT public.is_full_admin(p_actor) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  BEGIN
    v_from := NULLIF(p_filters->>'from', '')::timestamptz;
    v_to := NULLIF(p_filters->>'to', '')::timestamptz;
    IF v_collection IS NOT NULL AND v_collection <> 'none' THEN v_collection_id := v_collection::uuid; END IF;
  EXCEPTION WHEN others THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END;
  IF v_scope NOT IN ('real', 'test', 'all') OR (v_status IS NOT NULL AND v_status NOT IN ('completed', 'reversed')) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;

  WITH matched AS (
    SELECT d.*, l.collection_id, c.number AS collection_number
      FROM public.charity_donations d
      LEFT JOIN public.charity_collection_donations l ON l.donation_id = d.id
      LEFT JOIN public.charity_collections c ON c.id = l.collection_id
     WHERE (v_from IS NULL OR d.created_at >= v_from)
       AND (v_to IS NULL OR d.created_at < v_to)
       AND (v_status IS NULL OR d.status = v_status)
       AND (v_scope = 'all' OR d.is_test = (v_scope = 'test'))
       AND (v_collection IS NULL OR (v_collection = 'none' AND l.collection_id IS NULL) OR l.collection_id = v_collection_id)
       AND (v_q IS NULL
            OR left(d.id::text, char_length(v_q)) = v_q
            OR left(d.user_id::text, char_length(v_q)) = v_q
            OR d.purchased_txn_id::text = v_q
            OR d.bonus_txn_id::text = v_q)
  )
  SELECT jsonb_build_object('ok', true,
    'total', (SELECT count(*) FROM matched),
    'credits', (SELECT COALESCE(sum(credits), 0) FROM matched WHERE status = 'completed'),
    'amount_eur', (SELECT COALESCE(sum(amount_eur), 0)::text FROM matched WHERE status = 'completed'),
    'items', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'user_id', x.user_id, 'credits', x.credits,
          'from_purchased', x.from_purchased, 'from_bonus', x.from_bonus, 'origin', x.origin,
          'rate_eur', x.rate_eur::text, 'amount_eur', x.amount_eur::text, 'status', x.status, 'is_test', x.is_test,
          'purchased_txn_id', x.purchased_txn_id, 'bonus_txn_id', x.bonus_txn_id, 'created_at', x.created_at,
          'collection_id', x.collection_id, 'collection_number', x.collection_number)
        ORDER BY x.created_at DESC, x.id DESC)
      FROM (SELECT * FROM matched ORDER BY created_at DESC, id DESC LIMIT v_limit OFFSET v_offset) x), '[]'::jsonb))
  INTO v_result;
  RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION public.charity_admin_donation_list(uuid, jsonb, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.charity_admin_donation_list(uuid, jsonb, integer, integer) TO service_role;
COMMENT ON FUNCTION public.charity_admin_donations(uuid, integer, timestamptz) IS 'DEPRECATED: replaced by charity_admin_donation_list (Order 34.1)';

-- Changes only the keys present in p_patch. owner_authorized cannot be changed here.
CREATE OR REPLACE FUNCTION public.charity_admin_settings_save(p_actor uuid, p_patch jsonb, p_expected_version integer) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE
  cur public.charity_settings%ROWTYPE;
  nxt public.charity_settings%ROWTYPE;
  v_rate numeric;
  v_target numeric;
BEGIN
  IF p_actor IS NULL OR NOT public.is_full_admin(p_actor) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  SELECT * INTO cur FROM public.charity_settings WHERE id FOR UPDATE;
  IF cur.version IS DISTINCT FROM p_expected_version THEN
    RETURN jsonb_build_object('ok', false, 'error', 'conflict');
  END IF;
  nxt := cur;

  IF p_patch ? 'enabled' THEN
    IF jsonb_typeof(p_patch->'enabled') <> 'boolean' THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid'); END IF;
    nxt.enabled := (p_patch->>'enabled')::boolean;
  END IF;
  IF p_patch ? 'rate_eur' THEN
    IF jsonb_typeof(p_patch->'rate_eur') = 'null' THEN
      nxt.rate_eur := NULL;
    ELSE
      BEGIN
        v_rate := (p_patch->>'rate_eur')::numeric;
      EXCEPTION WHEN others THEN
        RETURN jsonb_build_object('ok', false, 'error', 'invalid_rate');
      END;
      IF v_rate IS NULL OR v_rate <= 0 OR v_rate > 1000 OR round(v_rate, 6) <> v_rate THEN
        RETURN jsonb_build_object('ok', false, 'error', 'invalid_rate');
      END IF;
      nxt.rate_eur := v_rate;
    END IF;
  END IF;
  IF p_patch ? 'collection_target' THEN
    IF jsonb_typeof(p_patch->'collection_target') = 'null' THEN
      nxt.collection_target := NULL;
    ELSE
      BEGIN
        v_target := (p_patch->>'collection_target')::numeric;
      EXCEPTION WHEN others THEN
        RETURN jsonb_build_object('ok', false, 'error', 'invalid_target');
      END;
      IF v_target IS NULL OR v_target < 1 OR v_target > 1000000000 OR trunc(v_target) <> v_target THEN
        RETURN jsonb_build_object('ok', false, 'error', 'invalid_target');
      END IF;
      nxt.collection_target := v_target::integer;
    END IF;
  END IF;
  IF p_patch ? 'titles' THEN
    IF NOT public.charity_valid_texts(p_patch->'titles', 120) THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid'); END IF;
    nxt.titles := p_patch->'titles';
  END IF;
  IF p_patch ? 'descriptions' THEN
    IF NOT public.charity_valid_texts(p_patch->'descriptions', 400) THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid'); END IF;
    nxt.descriptions := p_patch->'descriptions';
  END IF;
  IF p_patch ? 'infos' THEN
    IF NOT public.charity_valid_texts(p_patch->'infos', 1500) THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid'); END IF;
    nxt.infos := p_patch->'infos';
  END IF;
  -- Donations cannot be switched on without a value of one credit and a collection target.
  IF nxt.enabled AND nxt.rate_eur IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'rate_required');
  END IF;
  IF nxt.enabled AND nxt.collection_target IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'target_required');
  END IF;

  UPDATE public.charity_settings
     SET enabled = nxt.enabled, rate_eur = nxt.rate_eur, collection_target = nxt.collection_target,
         titles = nxt.titles, descriptions = nxt.descriptions, infos = nxt.infos,
         version = cur.version + 1, updated_by = p_actor, updated_at = now()
   WHERE id RETURNING * INTO nxt;
  -- A new target belongs to the next collection; the current one takes it only while it is empty.
  IF nxt.collection_target IS DISTINCT FROM cur.collection_target THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('charity:collection-cycle', 0));
    UPDATE public.charity_collections
       SET target_credits = nxt.collection_target
     WHERE status = 'active' AND (collected_credits = 0 OR (target_credits IS NULL AND nxt.collection_target IS NOT NULL));
  END IF;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'charity.settings_updated', 'charity_settings', 'global',
    jsonb_build_object('enabled', cur.enabled, 'rate_eur', cur.rate_eur::text, 'collection_target', cur.collection_target,
      'titles', cur.titles, 'descriptions', cur.descriptions, 'infos', cur.infos),
    jsonb_build_object('enabled', nxt.enabled, 'rate_eur', nxt.rate_eur::text, 'collection_target', nxt.collection_target,
      'titles', nxt.titles, 'descriptions', nxt.descriptions, 'infos', nxt.infos));
  RETURN jsonb_build_object('ok', true, 'version', nxt.version);
END $$;

-- Replaces the box illustration with a stored picture, or restores the drawn chest (p_path null).
CREATE FUNCTION public.charity_admin_illustration_set(p_actor uuid, p_bucket text, p_path text, p_expected_version integer) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE
  cur public.charity_settings%ROWTYPE;
  nxt public.charity_settings%ROWTYPE;
BEGIN
  IF p_actor IS NULL OR NOT public.is_full_admin(p_actor) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF (p_path IS NULL) <> (p_bucket IS NULL)
     OR (p_path IS NOT NULL AND (p_bucket <> 'r2' OR p_path !~ '^system/charity/illustration/[A-Za-z0-9_.-]+$' OR p_path LIKE '%..%')) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  SELECT * INTO cur FROM public.charity_settings WHERE id FOR UPDATE;
  IF cur.version IS DISTINCT FROM p_expected_version THEN
    RETURN jsonb_build_object('ok', false, 'error', 'conflict');
  END IF;
  UPDATE public.charity_settings
     SET illustration_bucket = p_bucket, illustration_path = p_path, illustration_version = cur.illustration_version + 1,
         version = cur.version + 1, updated_by = p_actor, updated_at = now()
   WHERE id RETURNING * INTO nxt;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, CASE WHEN p_path IS NULL THEN 'charity.illustration_restored' ELSE 'charity.illustration_replaced' END,
    'charity_settings', 'global',
    jsonb_build_object('bucket', cur.illustration_bucket, 'path', cur.illustration_path),
    jsonb_build_object('bucket', nxt.illustration_bucket, 'path', nxt.illustration_path));
  RETURN jsonb_build_object('ok', true, 'version', nxt.version);
END $$;
REVOKE ALL ON FUNCTION public.charity_admin_illustration_set(uuid, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.charity_admin_illustration_set(uuid, text, text, integer) TO service_role;

-- Collection Management: the current collection, the completed ones, their confirmations and reports.
CREATE FUNCTION public.charity_admin_collections(p_actor uuid, p_limit integer, p_offset integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path TO 'public' AS $$
DECLARE
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 100);
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
BEGIN
  IF p_actor IS NULL OR NOT public.is_full_admin(p_actor) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  RETURN jsonb_build_object('ok', true,
    'next_target', (SELECT collection_target FROM public.charity_settings WHERE id),
    'current', (SELECT jsonb_build_object('id', c.id, 'number', c.number, 'opened_at', c.opened_at, 'target_credits', c.target_credits,
        'collected_credits', c.collected_credits, 'donations', c.donations_count, 'amount_eur', c.amount_eur::text)
      FROM public.charity_collections c WHERE c.status = 'active'),
    'total', (SELECT count(*) FROM public.charity_collections WHERE status <> 'active'),
    'completed', COALESCE((SELECT jsonb_agg(jsonb_build_object(
          'id', c.id, 'number', c.number, 'status', c.status, 'opened_at', c.opened_at, 'closed_at', c.closed_at,
          'close_kind', c.close_kind, 'close_reason', c.close_reason,
          'target_credits', c.target_credits, 'collected_credits', c.collected_credits, 'transferred_credits', c.transferred_credits,
          'donations', c.donations_count, 'amount_eur', c.amount_eur::text,
          'reports', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'status', r.status, 'titles', r.content->'titles',
                'foundation', r.content->>'foundation') ORDER BY r.created_at)
              FROM public.charity_report_collections rc JOIN public.charity_reports r ON r.id = rc.report_id
             WHERE rc.collection_id = c.id), '[]'::jsonb),
          'confirmations', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'credits', t.credits, 'report_id', t.report_id,
                'note', t.note, 'confirmed_at', t.confirmed_at, 'confirmed_by', t.confirmed_by) ORDER BY t.confirmed_at)
              FROM public.charity_transfer_confirmations t WHERE t.collection_id = c.id), '[]'::jsonb))
        ORDER BY c.number DESC)
      FROM (SELECT * FROM public.charity_collections WHERE status <> 'active' ORDER BY number DESC LIMIT v_limit OFFSET v_offset) c), '[]'::jsonb),
    'report_options', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'status', r.status, 'titles', r.content->'titles',
          'foundation', r.content->>'foundation', 'transfer_date', r.content->>'transfer_date') ORDER BY r.created_at DESC)
      FROM public.charity_reports r WHERE r.status <> 'archived'), '[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.charity_admin_collections(uuid, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.charity_admin_collections(uuid, integer, integer) TO service_role;

-- Closes a non-empty current collection before its target and opens the next one. No balance changes.
CREATE FUNCTION public.charity_admin_collection_close(p_actor uuid, p_collection_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE
  s public.charity_settings%ROWTYPE;
  col public.charity_collections%ROWTYPE;
  v_reason text := btrim(COALESCE(p_reason, ''));
  v_next uuid;
BEGIN
  IF p_actor IS NULL OR NOT public.is_full_admin(p_actor) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_collection_id IS NULL OR char_length(v_reason) NOT BETWEEN 3 AND 500 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_reason');
  END IF;
  SELECT * INTO s FROM public.charity_settings WHERE id FOR SHARE;
  PERFORM pg_advisory_xact_lock(hashtextextended('charity:collection-cycle', 0));
  SELECT * INTO col FROM public.charity_collections WHERE id = p_collection_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF col.status <> 'active' THEN RETURN jsonb_build_object('ok', false, 'error', 'not_active'); END IF;
  IF col.collected_credits <= 0 THEN RETURN jsonb_build_object('ok', false, 'error', 'empty'); END IF;
  UPDATE public.charity_collections
     SET status = 'awaiting_transfer', closed_at = now(), close_kind = 'early', close_reason = v_reason, closed_by = p_actor
   WHERE id = col.id;
  v_next := public.charity_collection_open(s.collection_target);
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'charity.collection_closed_early', 'charity_collection', col.id::text,
    jsonb_build_object('status', 'active'),
    jsonb_build_object('number', col.number, 'target_credits', col.target_credits, 'collected_credits', col.collected_credits,
      'donations', col.donations_count, 'amount_eur', col.amount_eur::text, 'reason', v_reason,
      'next_collection_id', v_next, 'next_target_credits', s.collection_target));
  RETURN jsonb_build_object('ok', true);
END $$;
REVOKE ALL ON FUNCTION public.charity_admin_collection_close(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.charity_admin_collection_close(uuid, uuid, text) TO service_role;

-- Records that an external transfer covered credits of a completed collection. Never a payment.
CREATE FUNCTION public.charity_admin_transfer_confirm(p_actor uuid, p_collection_id uuid, p_report_id uuid, p_credits integer, p_note text, p_request_key text) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE
  col public.charity_collections%ROWTYPE;
  prev public.charity_transfer_confirmations%ROWTYPE;
  v_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
  v_remaining integer;
  v_status text;
  v_id uuid;
BEGIN
  IF p_actor IS NULL OR NOT public.is_full_admin(p_actor) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_collection_id IS NULL OR p_report_id IS NULL OR p_credits IS NULL OR p_credits <= 0
     OR p_request_key IS NULL OR char_length(p_request_key) NOT BETWEEN 8 AND 100 OR char_length(COALESCE(v_note, '')) > 500 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('charity:collection-cycle', 0));
  -- A repeated click or retry of the same confirmation is answered from the record.
  SELECT * INTO prev FROM public.charity_transfer_confirmations WHERE request_key = p_request_key;
  IF FOUND THEN
    IF prev.collection_id <> p_collection_id OR prev.credits <> p_credits OR prev.report_id <> p_report_id THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid');
    END IF;
    RETURN jsonb_build_object('ok', true, 'reused', true);
  END IF;
  SELECT * INTO col FROM public.charity_collections WHERE id = p_collection_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF col.status NOT IN ('awaiting_transfer', 'partially_transferred') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_awaiting');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.charity_reports WHERE id = p_report_id AND status <> 'archived') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'report_missing');
  END IF;
  v_remaining := col.collected_credits - col.transferred_credits;
  IF p_credits > v_remaining THEN
    RETURN jsonb_build_object('ok', false, 'error', 'over_remaining', 'remaining', v_remaining);
  END IF;
  INSERT INTO public.charity_transfer_confirmations (collection_id, report_id, credits, note, request_key, confirmed_by)
  VALUES (col.id, p_report_id, p_credits, v_note, p_request_key, p_actor) RETURNING id INTO v_id;
  v_status := CASE WHEN p_credits = v_remaining THEN 'transferred' ELSE 'partially_transferred' END;
  UPDATE public.charity_collections SET transferred_credits = transferred_credits + p_credits, status = v_status WHERE id = col.id;
  INSERT INTO public.charity_report_collections (report_id, collection_id, added_by)
  VALUES (p_report_id, col.id, p_actor) ON CONFLICT DO NOTHING;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'charity.transfer_confirmed', 'charity_collection', col.id::text,
    jsonb_build_object('status', col.status, 'transferred_credits', col.transferred_credits),
    jsonb_build_object('number', col.number, 'status', v_status, 'transferred_credits', col.transferred_credits + p_credits,
      'collected_credits', col.collected_credits, 'confirmed_credits', p_credits, 'report_id', p_report_id,
      'confirmation_id', v_id, 'note', v_note));
  RETURN jsonb_build_object('ok', true, 'reused', false);
END $$;
REVOKE ALL ON FUNCTION public.charity_admin_transfer_confirm(uuid, uuid, uuid, integer, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.charity_admin_transfer_confirm(uuid, uuid, uuid, integer, text, text) TO service_role;

-- ===== Reports =====
-- The shape of a report's content. Empty fields are allowed in a draft.
CREATE FUNCTION public.charity_report_valid(p jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path TO 'public' AS $$
DECLARE v_date date;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p) k
              WHERE k NOT IN ('titles', 'foundation', 'country', 'transfer_date', 'amount', 'currency', 'purposes', 'results', 'website', 'photos')) THEN
    RETURN false;
  END IF;
  IF NOT public.charity_valid_texts(COALESCE(p->'titles', '{}'::jsonb), 200)
     OR NOT public.charity_valid_texts(COALESCE(p->'purposes', '{}'::jsonb), 2000)
     OR NOT public.charity_valid_texts(COALESCE(p->'results', '{}'::jsonb), 2000) THEN
    RETURN false;
  END IF;
  IF jsonb_typeof(COALESCE(p->'foundation', '""'::jsonb)) <> 'string' OR char_length(COALESCE(p->>'foundation', '')) > 200 THEN RETURN false; END IF;
  IF COALESCE(p->>'country', '') !~ '^([A-Z]{2})?$' THEN RETURN false; END IF;
  IF COALESCE(p->>'currency', '') !~ '^([A-Z]{3})?$' THEN RETURN false; END IF;
  IF COALESCE(p->>'amount', '') !~ '^(\d{1,12}(\.\d{1,2})?)?$' THEN RETURN false; END IF;
  IF COALESCE(p->>'website', '') <> '' AND (p->>'website' !~ '^https://[^\s<>"'']{3,300}$') THEN RETURN false; END IF;
  IF COALESCE(p->>'transfer_date', '') <> '' THEN
    IF p->>'transfer_date' !~ '^\d{4}-\d{2}-\d{2}$' THEN RETURN false; END IF;
    BEGIN
      v_date := (p->>'transfer_date')::date;
    EXCEPTION WHEN others THEN
      RETURN false;
    END;
  END IF;
  IF p ? 'photos' THEN
    IF jsonb_typeof(p->'photos') <> 'array' OR jsonb_array_length(p->'photos') > 8 THEN RETURN false; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p->'photos') e
                WHERE jsonb_typeof(e) <> 'object' OR e->>'bucket' IS DISTINCT FROM 'r2'
                   OR COALESCE(e->>'path', '') !~ '^system/charity/reports/[A-Za-z0-9_.-]+$' OR e->>'path' LIKE '%..%') THEN
      RETURN false;
    END IF;
  END IF;
  RETURN true;
END $$;

-- What a report must hold before visitors may read it.
CREATE FUNCTION public.charity_report_ready(p jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $$
  SELECT public.charity_report_valid(p)
     AND EXISTS (SELECT 1 FROM jsonb_each_text(COALESCE(p->'titles', '{}'::jsonb)) e WHERE btrim(e.value) <> '')
     AND EXISTS (SELECT 1 FROM jsonb_each_text(COALESCE(p->'purposes', '{}'::jsonb)) e WHERE btrim(e.value) <> '')
     AND btrim(COALESCE(p->>'foundation', '')) <> ''
     AND COALESCE(p->>'country', '') <> ''
     AND COALESCE(p->>'transfer_date', '') <> ''
     AND COALESCE(p->>'currency', '') <> ''
     AND COALESCE(p->>'amount', '') <> '' AND (p->>'amount')::numeric > 0;
$$;

CREATE FUNCTION public.charity_admin_reports(p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path TO 'public' AS $$
BEGIN
  IF p_actor IS NULL OR NOT public.is_full_admin(p_actor) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  RETURN jsonb_build_object('ok', true,
    'reports', COALESCE((SELECT jsonb_agg(jsonb_build_object(
          'id', r.id, 'status', r.status, 'content', r.content, 'version', r.version,
          'has_published', r.published IS NOT NULL,
          'changed', r.published IS NOT NULL AND (r.published - 'collections') IS DISTINCT FROM r.content,
          'ready', public.charity_report_ready(r.content),
          'first_published_at', r.first_published_at, 'published_at', r.published_at,
          'created_at', r.created_at, 'updated_at', r.updated_at,
          'collections', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'number', c.number,
                'confirmed_credits', (SELECT COALESCE(sum(t.credits), 0) FROM public.charity_transfer_confirmations t
                                       WHERE t.report_id = r.id AND t.collection_id = c.id)) ORDER BY c.number)
              FROM public.charity_report_collections rc JOIN public.charity_collections c ON c.id = rc.collection_id
             WHERE rc.report_id = r.id), '[]'::jsonb))
        ORDER BY r.created_at DESC)
      FROM (SELECT * FROM public.charity_reports ORDER BY created_at DESC LIMIT 500) r), '[]'::jsonb),
    'collection_options', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'number', c.number, 'status', c.status,
          'collected_credits', c.collected_credits, 'closed_at', c.closed_at) ORDER BY c.number DESC)
      FROM public.charity_collections c WHERE c.status <> 'active'), '[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.charity_admin_reports(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.charity_admin_reports(uuid) TO service_role;

-- Creates a draft (p_id null) or saves the working text of a report. Visitors keep reading the last publication.
CREATE FUNCTION public.charity_admin_report_save(p_actor uuid, p_id uuid, p_content jsonb, p_collections uuid[], p_expected_version integer) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE
  cur public.charity_reports%ROWTYPE;
  v_id uuid;
  v_version integer;
  v_collections uuid[] := COALESCE(p_collections, ARRAY[]::uuid[]);
BEGIN
  IF p_actor IS NULL OR NOT public.is_full_admin(p_actor) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF NOT public.charity_report_valid(p_content) OR cardinality(v_collections) > 200 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  -- Only completed collections can be named in a report.
  IF EXISTS (SELECT 1 FROM unnest(v_collections) x
              WHERE NOT EXISTS (SELECT 1 FROM public.charity_collections c WHERE c.id = x AND c.status <> 'active')) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_collection');
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.charity_reports (content, created_by, updated_by) VALUES (p_content, p_actor, p_actor)
    RETURNING id, version INTO v_id, v_version;
    INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
    VALUES (p_actor, 'charity.report_created', 'charity_report', v_id::text, NULL, jsonb_build_object('content', p_content, 'collections', to_jsonb(v_collections)));
  ELSE
    SELECT * INTO cur FROM public.charity_reports WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
    IF cur.version IS DISTINCT FROM p_expected_version THEN RETURN jsonb_build_object('ok', false, 'error', 'conflict'); END IF;
    IF cur.status = 'archived' THEN RETURN jsonb_build_object('ok', false, 'error', 'archived'); END IF;
    v_id := cur.id;
    UPDATE public.charity_reports SET content = p_content, version = cur.version + 1, updated_by = p_actor, updated_at = now()
     WHERE id = cur.id RETURNING version INTO v_version;
    INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
    VALUES (p_actor, 'charity.report_edited', 'charity_report', v_id::text,
      jsonb_build_object('content', cur.content, 'status', cur.status),
      jsonb_build_object('content', p_content, 'status', cur.status, 'collections', to_jsonb(v_collections)));
  END IF;
  -- A collection whose transfer was confirmed with this report stays linked to it.
  DELETE FROM public.charity_report_collections rc
   WHERE rc.report_id = v_id AND NOT (rc.collection_id = ANY (v_collections))
     AND NOT EXISTS (SELECT 1 FROM public.charity_transfer_confirmations t WHERE t.report_id = v_id AND t.collection_id = rc.collection_id);
  INSERT INTO public.charity_report_collections (report_id, collection_id, added_by)
  SELECT v_id, x, p_actor FROM unnest(v_collections) x ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'version', v_version);
END $$;
REVOKE ALL ON FUNCTION public.charity_admin_report_save(uuid, uuid, jsonb, uuid[], integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.charity_admin_report_save(uuid, uuid, jsonb, uuid[], integer) TO service_role;

-- publish (also an update of a published report), unpublish, archive, restore. Never touches collections or confirmations.
CREATE FUNCTION public.charity_admin_report_action(p_actor uuid, p_id uuid, p_action text, p_expected_version integer) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE
  cur public.charity_reports%ROWTYPE;
  v_status text;
  v_published jsonb;
  v_audit text;
BEGIN
  IF p_actor IS NULL OR NOT public.is_full_admin(p_actor) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  SELECT * INTO cur FROM public.charity_reports WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  IF cur.version IS DISTINCT FROM p_expected_version THEN RETURN jsonb_build_object('ok', false, 'error', 'conflict'); END IF;
  v_published := cur.published;
  IF p_action = 'publish' THEN
    IF cur.status = 'archived' THEN RETURN jsonb_build_object('ok', false, 'error', 'archived'); END IF;
    IF NOT public.charity_report_ready(cur.content) THEN RETURN jsonb_build_object('ok', false, 'error', 'incomplete'); END IF;
    v_status := 'published';
    v_published := cur.content || jsonb_build_object('collections', COALESCE((
      SELECT jsonb_agg(c.number ORDER BY c.number) FROM public.charity_report_collections rc
        JOIN public.charity_collections c ON c.id = rc.collection_id WHERE rc.report_id = cur.id), '[]'::jsonb));
    v_audit := CASE WHEN cur.status = 'published' THEN 'charity.report_update_published' ELSE 'charity.report_published' END;
  ELSIF p_action = 'unpublish' THEN
    IF cur.status <> 'published' THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid'); END IF;
    v_status := 'unpublished';
    v_audit := 'charity.report_unpublished';
  ELSIF p_action = 'archive' THEN
    IF cur.status = 'archived' THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid'); END IF;
    v_status := 'archived';
    v_audit := 'charity.report_archived';
  ELSIF p_action = 'restore' THEN
    IF cur.status <> 'archived' THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid'); END IF;
    v_status := CASE WHEN cur.published IS NULL THEN 'draft' ELSE 'unpublished' END;
    v_audit := 'charity.report_restored';
  ELSE
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  UPDATE public.charity_reports
     SET status = v_status, published = v_published,
         published_at = CASE WHEN p_action = 'publish' THEN now() ELSE published_at END,
         first_published_at = CASE WHEN p_action = 'publish' THEN COALESCE(first_published_at, now()) ELSE first_published_at END,
         version = cur.version + 1, updated_by = p_actor, updated_at = now()
   WHERE id = cur.id;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, v_audit, 'charity_report', cur.id::text,
    jsonb_build_object('status', cur.status, 'published', cur.published),
    jsonb_build_object('status', v_status, 'published', v_published));
  RETURN jsonb_build_object('ok', true, 'version', cur.version + 1);
END $$;
REVOKE ALL ON FUNCTION public.charity_admin_report_action(uuid, uuid, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.charity_admin_report_action(uuid, uuid, text, integer) TO service_role;

-- The public reports page: published reports only, and lifetime totals in credits. No money equivalents, no people.
CREATE FUNCTION public.charity_public_reports() RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT jsonb_build_object(
    'total_credits', (SELECT COALESCE(sum(d.credits), 0) FROM public.charity_donations d WHERE d.status = 'completed' AND NOT d.is_test),
    'completed_collections', (SELECT count(*) FROM public.charity_collections WHERE status <> 'active'),
    'infos', (SELECT s.infos FROM public.charity_settings s WHERE s.id),
    'reports', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'content', r.published,
          'first_published_at', r.first_published_at, 'published_at', r.published_at)
        ORDER BY r.published->>'transfer_date' DESC, r.published_at DESC)
      FROM (SELECT * FROM public.charity_reports WHERE status = 'published' AND published IS NOT NULL
             ORDER BY published->>'transfer_date' DESC, published_at DESC LIMIT 200) r), '[]'::jsonb));
$$;
REVOKE ALL ON FUNCTION public.charity_public_reports() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.charity_public_reports() TO service_role;