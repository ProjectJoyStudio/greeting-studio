ALTER TYPE public.credit_txn_type ADD VALUE IF NOT EXISTS 'charity_donation';

-- One settings record. Donations work only when enabled AND owner_authorized AND rate_eur is set.
-- owner_authorized is never written by any function: the project owner's separate authorization sets it.
CREATE TABLE public.charity_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled boolean NOT NULL DEFAULT false,
  owner_authorized boolean NOT NULL DEFAULT false,
  rate_eur numeric(12,6) CHECK (rate_eur IS NULL OR (rate_eur > 0 AND rate_eur <= 1000)),
  titles jsonb NOT NULL DEFAULT '{}'::jsonb,
  descriptions jsonb NOT NULL DEFAULT '{}'::jsonb,
  illustration_bucket text,
  illustration_path text,
  illustration_version integer NOT NULL DEFAULT 0,
  reports_path text,
  version integer NOT NULL DEFAULT 1,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.charity_settings TO service_role;
ALTER TABLE public.charity_settings ENABLE ROW LEVEL SECURITY;
INSERT INTO public.charity_settings (id) VALUES (true);

-- The protected charity ledger: one row per successful donation.
CREATE TABLE public.charity_donations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  credits integer NOT NULL CHECK (credits > 0),
  from_purchased integer NOT NULL CHECK (from_purchased >= 0),
  from_bonus integer NOT NULL CHECK (from_bonus >= 0),
  origin jsonb NOT NULL DEFAULT '{}'::jsonb,
  rate_eur numeric(12,6) NOT NULL CHECK (rate_eur > 0),
  amount_eur numeric(14,2) NOT NULL CHECK (amount_eur >= 0),
  currency text NOT NULL DEFAULT 'EUR' CHECK (currency = 'EUR'),
  status text NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'reversed')),
  status_changed_at timestamptz,
  status_note text,
  is_test boolean NOT NULL DEFAULT false,
  purchased_txn_id uuid,
  bonus_txn_id uuid,
  donation_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (from_purchased + from_bonus = credits),
  UNIQUE (user_id, donation_key)
);
CREATE INDEX charity_donations_user_idx ON public.charity_donations (user_id, created_at DESC);
CREATE INDEX charity_donations_created_idx ON public.charity_donations (created_at DESC, id DESC);
GRANT ALL ON public.charity_donations TO service_role;
ALTER TABLE public.charity_donations ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.charity_donations_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  IF TG_OP = 'DELETE' OR TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'charity donation records are never deleted';
  END IF;
  IF (to_jsonb(NEW) - 'status' - 'status_changed_at' - 'status_note')
     IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'status_changed_at' - 'status_note') THEN
    RAISE EXCEPTION 'charity donation records are never rewritten';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER charity_donations_guard_row BEFORE UPDATE OR DELETE ON public.charity_donations
  FOR EACH ROW EXECUTE FUNCTION public.charity_donations_guard();
CREATE TRIGGER charity_donations_guard_truncate BEFORE TRUNCATE ON public.charity_donations
  FOR EACH STATEMENT EXECUTE FUNCTION public.charity_donations_guard();

-- What every visitor may know: the total of donated credits and the box texts. Never money, rates or people.
CREATE FUNCTION public.charity_public_state() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT jsonb_build_object(
    'total_credits', (SELECT COALESCE(sum(d.credits), 0) FROM public.charity_donations d WHERE d.status = 'completed' AND NOT d.is_test),
    'open', s.enabled AND s.owner_authorized AND s.rate_eur IS NOT NULL,
    'titles', s.titles,
    'descriptions', s.descriptions,
    'illustration_version', CASE WHEN s.illustration_path IS NOT NULL THEN s.illustration_version END,
    'reports_path', s.reports_path)
  FROM public.charity_settings s WHERE s.id;
$$;
REVOKE ALL ON FUNCTION public.charity_public_state() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.charity_public_state() TO anon, authenticated, service_role;

-- The donation itself: debit, ledger row and wallet history in one transaction.
CREATE FUNCTION public.charity_donate(_user_id uuid, _credits integer, _donation_key text) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE
  _s public.charity_settings%ROWTYPE;
  _existing public.charity_donations%ROWTYPE;
  _wallet public.credit_wallets%ROWTYPE;
  _total integer;
  _from_purchased integer;
  _from_bonus integer;
  _id uuid := gen_random_uuid();
  _ptx uuid;
  _btx uuid;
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
  IF NOT FOUND OR NOT _s.enabled OR NOT _s.owner_authorized OR _s.rate_eur IS NULL THEN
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

  INSERT INTO public.charity_donations
    (id, user_id, credits, from_purchased, from_bonus, origin, rate_eur, amount_eur, is_test, purchased_txn_id, bonus_txn_id, donation_key)
  VALUES (_id, _user_id, _credits, _from_purchased, _from_bonus,
    jsonb_build_object('purchased', _from_purchased, 'bonus_balance', _from_bonus,
      -- The wallet keeps bonus, gift, promotional and adjustment credits in one balance.
      'bonus_balance_origin', CASE WHEN _from_bonus > 0 THEN 'not_established' END),
    _s.rate_eur, round(_credits::numeric * _s.rate_eur, 2), COALESCE(_wallet.is_test, false), _ptx, _btx, _donation_key);

  RETURN jsonb_build_object('ok', true, 'reused', false, 'donation_id', _id, 'credits', _credits, 'balance', _total - _credits);
END $$;
REVOKE ALL ON FUNCTION public.charity_donate(uuid, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.charity_donate(uuid, integer, text) TO service_role;

-- A customer's own history: date, credits and status only.
CREATE FUNCTION public.charity_my_donations(_user_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT jsonb_build_object(
    'total', (SELECT COALESCE(sum(credits), 0) FROM public.charity_donations WHERE user_id = _user_id AND status = 'completed'),
    'count', (SELECT count(*) FROM public.charity_donations WHERE user_id = _user_id),
    'items', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'credits', x.credits, 'status', x.status, 'created_at', x.created_at)
                                        ORDER BY x.created_at DESC, x.id DESC)
                         FROM (SELECT id, credits, status, created_at FROM public.charity_donations
                                WHERE user_id = _user_id ORDER BY created_at DESC, id DESC LIMIT 50) x), '[]'::jsonb));
$$;
REVOKE ALL ON FUNCTION public.charity_my_donations(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.charity_my_donations(uuid) TO service_role;

-- Prepared for the administrative section (Order 34.1). Admin and Super Admin only.
CREATE FUNCTION public.charity_valid_texts(_value jsonb, _max integer) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $$
  SELECT CASE WHEN jsonb_typeof(_value) = 'object' THEN NOT EXISTS (
    SELECT 1 FROM jsonb_each(_value) e
     WHERE e.key NOT IN ('en', 'ru', 'uk', 'pl', 'de', 'fr')
        OR jsonb_typeof(e.value) <> 'string'
        OR char_length(e.value #>> '{}') > _max) ELSE false END;
$$;

CREATE FUNCTION public.charity_admin_overview(p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path TO 'public' AS $$
DECLARE s public.charity_settings%ROWTYPE;
BEGIN
  IF p_actor IS NULL OR NOT public.is_full_admin(p_actor) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  SELECT * INTO s FROM public.charity_settings WHERE id;
  RETURN jsonb_build_object('ok', true,
    'settings', jsonb_build_object('enabled', s.enabled, 'owner_authorized', s.owner_authorized,
      'rate_eur', s.rate_eur::text, 'titles', s.titles, 'descriptions', s.descriptions,
      'has_illustration', s.illustration_path IS NOT NULL, 'illustration_version', s.illustration_version,
      'reports_path', s.reports_path, 'version', s.version, 'updated_at', s.updated_at),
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
REVOKE ALL ON FUNCTION public.charity_admin_overview(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.charity_admin_overview(uuid) TO service_role;

CREATE FUNCTION public.charity_admin_donations(p_actor uuid, p_limit integer, p_before timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path TO 'public' AS $$
BEGIN
  IF p_actor IS NULL OR NOT public.is_full_admin(p_actor) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  RETURN jsonb_build_object('ok', true, 'items', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id', x.id, 'user_id', x.user_id, 'credits', x.credits,
        'from_purchased', x.from_purchased, 'from_bonus', x.from_bonus, 'origin', x.origin,
        'rate_eur', x.rate_eur::text, 'amount_eur', x.amount_eur::text, 'status', x.status, 'is_test', x.is_test,
        'purchased_txn_id', x.purchased_txn_id, 'bonus_txn_id', x.bonus_txn_id, 'created_at', x.created_at)
      ORDER BY x.created_at DESC, x.id DESC)
    FROM (SELECT * FROM public.charity_donations
           WHERE p_before IS NULL OR created_at < p_before
           ORDER BY created_at DESC, id DESC
           LIMIT LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200)) x), '[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.charity_admin_donations(uuid, integer, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.charity_admin_donations(uuid, integer, timestamptz) TO service_role;

-- Changes only the keys present in p_patch. owner_authorized cannot be changed here.
CREATE FUNCTION public.charity_admin_settings_save(p_actor uuid, p_patch jsonb, p_expected_version integer) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE
  cur public.charity_settings%ROWTYPE;
  nxt public.charity_settings%ROWTYPE;
  v_rate numeric;
  v_path text;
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
  IF p_patch ? 'titles' THEN
    IF NOT public.charity_valid_texts(p_patch->'titles', 120) THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid'); END IF;
    nxt.titles := p_patch->'titles';
  END IF;
  IF p_patch ? 'descriptions' THEN
    IF NOT public.charity_valid_texts(p_patch->'descriptions', 400) THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid'); END IF;
    nxt.descriptions := p_patch->'descriptions';
  END IF;
  IF p_patch ? 'reports_path' THEN
    v_path := NULLIF(btrim(COALESCE(p_patch->>'reports_path', '')), '');
    -- Only a page of this website.
    IF v_path IS NOT NULL AND (v_path !~ '^/[A-Za-z0-9/_-]*$' OR v_path LIKE '//%' OR char_length(v_path) > 200) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid');
    END IF;
    nxt.reports_path := v_path;
  END IF;
  -- Donations cannot be switched on without a value of one credit.
  IF nxt.enabled AND nxt.rate_eur IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'rate_required');
  END IF;

  UPDATE public.charity_settings
     SET enabled = nxt.enabled, rate_eur = nxt.rate_eur, titles = nxt.titles, descriptions = nxt.descriptions,
         reports_path = nxt.reports_path, version = cur.version + 1, updated_by = p_actor, updated_at = now()
   WHERE id RETURNING * INTO nxt;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'charity.settings_updated', 'charity_settings', 'global',
    jsonb_build_object('enabled', cur.enabled, 'rate_eur', cur.rate_eur::text, 'titles', cur.titles,
      'descriptions', cur.descriptions, 'reports_path', cur.reports_path),
    jsonb_build_object('enabled', nxt.enabled, 'rate_eur', nxt.rate_eur::text, 'titles', nxt.titles,
      'descriptions', nxt.descriptions, 'reports_path', nxt.reports_path));
  RETURN jsonb_build_object('ok', true, 'version', nxt.version);
END $$;
REVOKE ALL ON FUNCTION public.charity_admin_settings_save(uuid, jsonb, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.charity_admin_settings_save(uuid, jsonb, integer) TO service_role;