-- Purchased JOY gift cards. The gift's value leaves the buyer's wallet at
-- purchase and is held here (reserved_credits) for the recipient's future
-- activation; nothing in this stage ever returns it to the buyer.
CREATE TABLE public.gift_cards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  amount integer NOT NULL CHECK (amount > 0 AND amount <= 1000),
  status text NOT NULL DEFAULT 'awaiting_customization' CHECK (status IN ('awaiting_customization', 'customized')),
  reserved_credits integer NOT NULL CHECK (reserved_credits >= 0),
  paid_purchased integer NOT NULL CHECK (paid_purchased >= 0),
  paid_bonus integer NOT NULL CHECK (paid_bonus >= 0),
  design_id uuid REFERENCES public.gift_card_designs (id),
  design_layout jsonb,
  back_design_id uuid REFERENCES public.gift_card_designs (id),
  back_layout jsonb,
  greeting_text text NOT NULL DEFAULT '' CHECK (char_length(greeting_text) <= 600),
  greeting_font text CHECK (greeting_font IS NULL OR char_length(greeting_font) <= 200),
  editor jsonb NOT NULL DEFAULT '{}'::jsonb,
  revision integer NOT NULL DEFAULT 1,
  purchase_key text NOT NULL CHECK (char_length(purchase_key) BETWEEN 8 AND 100),
  purchased_at timestamptz NOT NULL DEFAULT now(),
  customized_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT gift_cards_paid_in_full CHECK (paid_purchased + paid_bonus = amount),
  CONSTRAINT gift_cards_reserve_is_value CHECK (reserved_credits IN (0, amount)),
  CONSTRAINT gift_cards_one_per_purchase_key UNIQUE (user_id, purchase_key)
);
CREATE INDEX gift_cards_owner_idx ON public.gift_cards (user_id, purchased_at DESC);
CREATE INDEX gift_cards_design_idx ON public.gift_cards (design_id);
CREATE INDEX gift_cards_back_design_idx ON public.gift_cards (back_design_id);
GRANT ALL ON public.gift_cards TO service_role;
ALTER TABLE public.gift_cards ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.gift_cards IS
  'Purchased gift cards. Closed to browsers: read and changed only by server functions for the signed-in owner. design_layout / back_layout are the text layouts as they were when the design was chosen.';
COMMENT ON COLUMN public.gift_cards.reserved_credits IS
  'Credits held for the recipient. Already debited from the buyer; not part of any wallet balance until a later activation stage issues them.';

-- A gift's debit is written at most once per wallet bucket.
CREATE UNIQUE INDEX credit_transactions_gift_card_purchase_once
  ON public.credit_transactions (reference_id, bucket) WHERE source = 'gift_card_purchase';

-- Buys one gift card: debit, gift record, wallet history and design use in
-- one transaction. The same customer key never buys twice.
CREATE FUNCTION public.gift_card_purchase(
  _user_id uuid, _amount integer, _design_id uuid, _purchase_key text, _greeting text, _font text, _editor jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  _existing public.gift_cards%ROWTYPE;
  _wallet public.credit_wallets%ROWTYPE;
  _layout jsonb;
  _back_id uuid;
  _back_layout jsonb;
  _from_purchased integer;
  _from_bonus integer;
  _gift uuid := gen_random_uuid();
  _total integer;
BEGIN
  IF _user_id IS NULL OR _purchase_key IS NULL OR char_length(_purchase_key) NOT BETWEEN 8 AND 100
     OR _amount IS NULL OR _amount <= 0 OR _amount > 1000 OR char_length(COALESCE(_greeting, '')) > 600 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_request');
  END IF;

  -- Serialize every purchase of the same customer key.
  PERFORM pg_advisory_xact_lock(hashtextextended(_user_id::text || ':gift:' || _purchase_key, 0));
  SELECT * INTO _existing FROM public.gift_cards WHERE user_id = _user_id AND purchase_key = _purchase_key;
  IF FOUND THEN
    RETURN jsonb_build_object('ok', true, 'reused', true, 'charged', 0, 'gift_id', _existing.id);
  END IF;

  IF _design_id IS NOT NULL THEN
    SELECT d.layout INTO _layout FROM public.gift_card_designs d
     WHERE d.id = _design_id AND d.role = 'front' AND d.published AND d.deleted_at IS NULL AND d.removal_state IS NULL
       FOR SHARE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'error', 'design_unavailable');
    END IF;
  END IF;
  -- The common reverse side as it is published now, when there is one.
  SELECT d.id, d.layout INTO _back_id, _back_layout FROM public.gift_card_designs d
   WHERE d.role = 'back' AND d.published AND d.deleted_at IS NULL AND d.removal_state IS NULL
   LIMIT 1 FOR SHARE;

  SELECT * INTO _wallet FROM public.credit_wallets WHERE user_id = _user_id FOR UPDATE;
  _total := COALESCE(_wallet.balance, 0) + COALESCE(_wallet.purchased_balance, 0);
  IF _wallet.id IS NULL OR _total < _amount THEN
    RETURN jsonb_build_object('ok', false, 'error', 'insufficient_credits', 'balance', _total);
  END IF;

  _from_purchased := LEAST(COALESCE(_wallet.purchased_balance, 0), _amount);
  _from_bonus := _amount - _from_purchased;

  UPDATE public.credit_wallets
     SET purchased_balance = COALESCE(purchased_balance, 0) - _from_purchased,
         balance = balance - _from_bonus,
         lifetime_spent = lifetime_spent + _amount
   WHERE id = _wallet.id;

  INSERT INTO public.gift_cards
    (id, user_id, amount, reserved_credits, paid_purchased, paid_bonus, design_id, design_layout, back_design_id, back_layout,
     greeting_text, greeting_font, editor, purchase_key)
  VALUES (_gift, _user_id, _amount, _amount, _from_purchased, _from_bonus, _design_id, _layout, _back_id, _back_layout,
     COALESCE(_greeting, ''), _font, COALESCE(_editor, '{}'::jsonb), _purchase_key);

  -- A design a purchased gift uses is never physically deleted.
  IF _design_id IS NOT NULL THEN
    INSERT INTO public.gift_card_design_uses (design_id, gift_ref) VALUES (_design_id, _gift::text) ON CONFLICT DO NOTHING;
  END IF;
  IF _back_id IS NOT NULL THEN
    INSERT INTO public.gift_card_design_uses (design_id, gift_ref) VALUES (_back_id, _gift::text) ON CONFLICT DO NOTHING;
  END IF;

  IF _from_purchased > 0 THEN
    INSERT INTO public.credit_transactions
      (wallet_id, user_id, txn_type, amount, balance_before, balance_after, description, metadata, bucket, source, reference_id)
    VALUES (_wallet.id, _user_id, 'order_charge', -_from_purchased,
      COALESCE(_wallet.purchased_balance, 0), COALESCE(_wallet.purchased_balance, 0) - _from_purchased,
      'JOY gift card', jsonb_build_object('gift_id', _gift, 'kind', 'gift_card_purchase', 'gift_credits', _amount),
      'purchased', 'gift_card_purchase', _gift::text);
  END IF;
  IF _from_bonus > 0 THEN
    INSERT INTO public.credit_transactions
      (wallet_id, user_id, txn_type, amount, balance_before, balance_after, description, metadata, bucket, source, reference_id)
    VALUES (_wallet.id, _user_id, 'order_charge', -_from_bonus, _wallet.balance, _wallet.balance - _from_bonus,
      'JOY gift card', jsonb_build_object('gift_id', _gift, 'kind', 'gift_card_purchase', 'gift_credits', _amount),
      'bonus', 'gift_card_purchase', _gift::text);
  END IF;

  RETURN jsonb_build_object('ok', true, 'reused', false, 'charged', _amount, 'gift_id', _gift, 'balance', _total - _amount);
END;
$$;
REVOKE ALL ON FUNCTION public.gift_card_purchase(uuid, integer, uuid, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gift_card_purchase(uuid, integer, uuid, text, text, text, jsonb) TO service_role;

-- Saves the owner's customization of a purchased gift. The credit amount is
-- never touched. A save made from an older copy (another device, an old
-- browser draft) is refused instead of overwriting newer data.
CREATE FUNCTION public.gift_card_save_customization(
  _user_id uuid, _gift_id uuid, _revision integer, _design_id uuid, _greeting text, _font text, _editor jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  g public.gift_cards%ROWTYPE;
  _layout jsonb;
BEGIN
  IF char_length(COALESCE(_greeting, '')) > 600 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_request');
  END IF;
  SELECT * INTO g FROM public.gift_cards WHERE id = _gift_id AND user_id = _user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF g.status NOT IN ('awaiting_customization', 'customized') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'locked');
  END IF;
  IF g.revision IS DISTINCT FROM _revision THEN
    RETURN jsonb_build_object('ok', false, 'error', 'conflict', 'revision', g.revision);
  END IF;

  _layout := g.design_layout;
  IF _design_id IS DISTINCT FROM g.design_id THEN
    _layout := NULL;
    IF _design_id IS NOT NULL THEN
      SELECT d.layout INTO _layout FROM public.gift_card_designs d
       WHERE d.id = _design_id AND d.role = 'front' AND d.published AND d.deleted_at IS NULL AND d.removal_state IS NULL
         FOR SHARE;
      IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'error', 'design_unavailable');
      END IF;
      INSERT INTO public.gift_card_design_uses (design_id, gift_ref) VALUES (_design_id, g.id::text) ON CONFLICT DO NOTHING;
    END IF;
    IF g.design_id IS NOT NULL THEN
      DELETE FROM public.gift_card_design_uses WHERE design_id = g.design_id AND gift_ref = g.id::text;
    END IF;
  END IF;

  UPDATE public.gift_cards
     SET design_id = _design_id, design_layout = _layout,
         greeting_text = COALESCE(_greeting, ''), greeting_font = _font, editor = COALESCE(_editor, '{}'::jsonb),
         status = 'customized', customized_at = now(), revision = g.revision + 1, updated_at = now()
   WHERE id = g.id;
  RETURN jsonb_build_object('ok', true, 'revision', g.revision + 1);
END;
$$;
REVOKE ALL ON FUNCTION public.gift_card_save_customization(uuid, uuid, integer, uuid, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gift_card_save_customization(uuid, uuid, integer, uuid, text, text, jsonb) TO service_role;