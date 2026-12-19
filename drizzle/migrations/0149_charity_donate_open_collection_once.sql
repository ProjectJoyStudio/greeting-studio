-- The donation function, unchanged except that a missing collection is opened exactly once.
CREATE OR REPLACE FUNCTION public.charity_donate(_user_id uuid, _credits integer, _donation_key text) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE
  _s public.charity_settings%ROWTYPE;
  _existing public.charity_donations%ROWTYPE;
  _wallet public.credit_wallets%ROWTYPE;
  _col public.charity_collections%ROWTYPE;
  _col_id uuid;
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
      -- Opened once, into a variable: the opening function must never run per scanned row.
      _col_id := public.charity_collection_open(_s.collection_target);
      SELECT * INTO _col FROM public.charity_collections WHERE id = _col_id FOR UPDATE;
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
