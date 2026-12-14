-- Step 10: the sharing-message language is saved at preparation, and a prepared
-- gift is redeemed exactly once by a signed-in recipient. No existing gift,
-- wallet or link is changed by this migration.
ALTER TYPE public.credit_txn_type ADD VALUE IF NOT EXISTS 'gift_redemption';

ALTER TABLE public.gift_cards DROP CONSTRAINT gift_cards_status_check;
ALTER TABLE public.gift_cards ADD CONSTRAINT gift_cards_status_check
  CHECK (status IN ('awaiting_customization', 'customized', 'prepared', 'redeemed'));

ALTER TABLE public.gift_cards
  ADD COLUMN share_language text CHECK (share_language IS NULL OR share_language IN ('ru', 'uk', 'en', 'pl', 'de', 'fr')),
  ADD COLUMN redeemed_by uuid,
  ADD COLUMN redeemed_at timestamptz;
ALTER TABLE public.gift_cards ADD CONSTRAINT gift_cards_redeemed_is_complete
  CHECK (status <> 'redeemed' OR (redeemed_by IS NOT NULL AND redeemed_at IS NOT NULL AND reserved_credits = 0 AND redeemed_by <> user_id));
ALTER TABLE public.gift_cards ADD CONSTRAINT gift_cards_reserve_until_redeemed
  CHECK (status = 'redeemed' OR reserved_credits = amount);

COMMENT ON COLUMN public.gift_cards.share_language IS
  'The buyer''s website language when the gift was prepared. The sharing message is written in it and never follows later interface changes.';
COMMENT ON COLUMN public.gift_cards.redeemed_by IS
  'The account that activated the gift and received its reserved credits. Never the buyer. Not shown to the buyer or on the recipient page.';

-- The recipient's credit entry exists at most once per gift.
CREATE UNIQUE INDEX credit_transactions_gift_card_redeem_once
  ON public.credit_transactions (reference_id) WHERE source = 'gift_card_redeem';

-- Preparation now also records the buyer's language. Same rules as before.
DROP FUNCTION public.gift_card_prepare_share(uuid, uuid, integer, text, text);
CREATE FUNCTION public.gift_card_prepare_share(
  _user_id uuid, _gift_id uuid, _revision integer, _nonce text, _token_hash text, _language text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  g public.gift_cards%ROWTYPE;
  _front jsonb;
  _back jsonb;
BEGIN
  IF _nonce IS NULL OR char_length(_nonce) NOT BETWEEN 16 AND 100
     OR _token_hash IS NULL OR _token_hash !~ '^[0-9a-f]{64}$'
     OR _language IS NULL OR _language NOT IN ('ru', 'uk', 'en', 'pl', 'de', 'fr') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_request');
  END IF;
  SELECT * INTO g FROM public.gift_cards WHERE id = _gift_id AND user_id = _user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF g.status IN ('prepared', 'redeemed') THEN
    -- The language saved at the first preparation stays.
    RETURN jsonb_build_object('ok', true, 'reused', true, 'nonce', g.share_nonce, 'token_hash', g.share_token_hash,
      'disabled', g.share_disabled_at IS NOT NULL, 'language', g.share_language);
  END IF;
  IF g.status <> 'customized' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_customized');
  END IF;
  IF g.revision IS DISTINCT FROM _revision THEN
    RETURN jsonb_build_object('ok', false, 'error', 'conflict', 'revision', g.revision);
  END IF;

  IF g.design_id IS NOT NULL THEN
    SELECT jsonb_build_object('design_id', d.id, 'bucket', d.bucket, 'path', d.path, 'mime_type', d.mime_type, 'layout', g.design_layout)
      INTO _front FROM public.gift_card_designs d WHERE d.id = g.design_id AND d.removal_state IS NULL FOR SHARE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'error', 'design_unavailable');
    END IF;
  END IF;
  IF g.back_design_id IS NOT NULL THEN
    SELECT jsonb_build_object('design_id', d.id, 'bucket', d.bucket, 'path', d.path, 'mime_type', d.mime_type, 'layout', g.back_layout)
      INTO _back FROM public.gift_card_designs d WHERE d.id = g.back_design_id AND d.removal_state IS NULL FOR SHARE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'error', 'design_unavailable');
    END IF;
  END IF;

  UPDATE public.gift_cards
     SET status = 'prepared', prepared_at = now(), share_nonce = _nonce, share_token_hash = _token_hash,
         share_language = _language,
         share_snapshot = jsonb_build_object(
           'version', 1, 'amount', g.amount, 'greeting_text', g.greeting_text, 'greeting_font', g.greeting_font,
           'front', _front, 'back', _back, 'revision', g.revision),
         updated_at = now()
   WHERE id = g.id;
  RETURN jsonb_build_object('ok', true, 'reused', false, 'nonce', _nonce, 'token_hash', _token_hash, 'disabled', false, 'language', _language);
END;
$$;
REVOKE ALL ON FUNCTION public.gift_card_prepare_share(uuid, uuid, integer, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gift_card_prepare_share(uuid, uuid, integer, text, text, text) TO service_role;

-- Redeems one prepared gift, once. The gift row is locked first, so repeated
-- clicks, retries and concurrent requests see the finished redemption and add
-- nothing. The credits issued are exactly the gift's reserve, which the buyer
-- paid at purchase: nothing is debited again and no new value is created.
CREATE FUNCTION public.gift_card_redeem(_user_id uuid, _token_hash text) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  g public.gift_cards%ROWTYPE;
  _wallet public.credit_wallets%ROWTYPE;
BEGIN
  IF _user_id IS NULL OR _token_hash IS NULL OR _token_hash !~ '^[0-9a-f]{64}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  SELECT * INTO g FROM public.gift_cards WHERE share_token_hash = _token_hash FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF g.status = 'redeemed' THEN
    IF g.redeemed_by = _user_id THEN
      RETURN jsonb_build_object('ok', true, 'reused', true, 'credited', g.amount);
    END IF;
    RETURN jsonb_build_object('ok', false, 'error', 'already_redeemed');
  END IF;
  IF g.status <> 'prepared' OR g.share_disabled_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF g.user_id = _user_id THEN
    RETURN jsonb_build_object('ok', false, 'error', 'own_gift');
  END IF;
  IF g.amount <= 0 OR g.reserved_credits <> g.amount THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_eligible');
  END IF;

  INSERT INTO public.credit_wallets (user_id, balance, purchased_balance) VALUES (_user_id, 0, 0)
    ON CONFLICT (user_id) DO NOTHING;
  SELECT * INTO _wallet FROM public.credit_wallets WHERE user_id = _user_id FOR UPDATE;

  UPDATE public.gift_cards
     SET status = 'redeemed', reserved_credits = 0, redeemed_by = _user_id, redeemed_at = now(), updated_at = now()
   WHERE id = g.id;
  UPDATE public.credit_wallets SET balance = balance + g.amount WHERE id = _wallet.id;
  INSERT INTO public.credit_transactions
    (wallet_id, user_id, txn_type, amount, balance_before, balance_after, description, metadata, bucket, source, reference_id)
  VALUES (_wallet.id, _user_id, 'gift_redemption', g.amount, _wallet.balance, _wallet.balance + g.amount,
    'JOY gift card received', jsonb_build_object('kind', 'gift_card_redeem', 'gift_credits', g.amount),
    'bonus', 'gift_card_redeem', g.id::text);

  RETURN jsonb_build_object('ok', true, 'reused', false, 'credited', g.amount);
END;
$$;
REVOKE ALL ON FUNCTION public.gift_card_redeem(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gift_card_redeem(uuid, text) TO service_role;