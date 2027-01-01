-- Order 69: unified credit purchase rules, first-purchase bonus removed.

ALTER TABLE public.credit_purchase_orders
  DROP CONSTRAINT IF EXISTS credit_purchase_orders_credits_check;
ALTER TABLE public.credit_purchase_orders
  ADD CONSTRAINT credit_purchase_orders_credits_check CHECK (credits BETWEEN 10 AND 1000),
  ADD CONSTRAINT credit_purchase_orders_currency_check CHECK (currency = 'EUR'),
  ADD CONSTRAINT credit_purchase_orders_amount_check CHECK (amount_cents = credits * 50),
  ADD CONSTRAINT credit_purchase_orders_no_bonus_check CHECK (bonus_credits_granted = 0);

COMMENT ON COLUMN public.credit_purchase_orders.bonus_credits_granted IS
  'DEPRECATED: the first-purchase bonus was removed by Order 69; always 0, kept for history only.';

-- One provider payment can pay for one order only.
CREATE UNIQUE INDEX IF NOT EXISTS credit_purchase_orders_provider_reference_key
  ON public.credit_purchase_orders (provider, provider_reference)
  WHERE provider_reference IS NOT NULL;

CREATE OR REPLACE FUNCTION public.credit_purchase_order_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.credits IS DISTINCT FROM OLD.credits
     OR NEW.amount_cents IS DISTINCT FROM OLD.amount_cents
     OR NEW.currency IS DISTINCT FROM OLD.currency THEN
    RAISE EXCEPTION 'credit_purchase_order_immutable' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND OLD.status <> 'pending' THEN
    RAISE EXCEPTION 'credit_purchase_order_closed' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'paid' AND (NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at
     OR NEW.provider IS DISTINCT FROM OLD.provider
     OR NEW.provider_reference IS DISTINCT FROM OLD.provider_reference) THEN
    RAISE EXCEPTION 'credit_purchase_order_closed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.credit_purchase_order_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS credit_purchase_order_guard ON public.credit_purchase_orders;
CREATE TRIGGER credit_purchase_order_guard
  BEFORE UPDATE ON public.credit_purchase_orders
  FOR EACH ROW EXECUTE FUNCTION public.credit_purchase_order_guard();

-- Confirmation: purchased credits only, once per order, only for a waiting order.
CREATE OR REPLACE FUNCTION public.confirm_credit_purchase(
  _order_id uuid,
  _provider text DEFAULT NULL,
  _provider_reference text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _order public.credit_purchase_orders%ROWTYPE;
  _wallet public.credit_wallets%ROWTYPE;
BEGIN
  SELECT * INTO _order FROM public.credit_purchase_orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'order_not_found');
  END IF;
  IF _order.status = 'paid' THEN
    RETURN jsonb_build_object('ok', true, 'already', true);
  END IF;
  IF _order.status <> 'pending' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'order_not_payable', 'status', _order.status);
  END IF;
  IF _order.credits NOT BETWEEN 10 AND 1000
     OR _order.currency <> 'EUR'
     OR _order.amount_cents <> _order.credits * 50 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'order_invalid');
  END IF;

  SELECT * INTO _wallet FROM public.credit_wallets WHERE user_id = _order.user_id FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO public.credit_wallets (user_id, balance, purchased_balance)
    VALUES (_order.user_id, 0, 0)
    ON CONFLICT DO NOTHING;
    SELECT * INTO _wallet FROM public.credit_wallets WHERE user_id = _order.user_id FOR UPDATE;
  END IF;

  UPDATE public.credit_wallets
  SET purchased_balance = COALESCE(purchased_balance, 0) + _order.credits
  WHERE id = _wallet.id;

  INSERT INTO public.credit_transactions
    (wallet_id, user_id, txn_type, amount, balance_after, description, metadata, bucket)
  VALUES (_wallet.id, _order.user_id, 'purchase', _order.credits,
    COALESCE(_wallet.purchased_balance, 0) + _order.credits,
    'Credit purchase', jsonb_build_object('order_id', _order.id), 'purchased');

  UPDATE public.credit_purchase_orders
  SET status = 'paid', confirmed_at = now(), updated_at = now(),
      provider = COALESCE(_provider, provider),
      provider_reference = COALESCE(_provider_reference, provider_reference)
  WHERE id = _order.id;

  RETURN jsonb_build_object('ok', true, 'credits', _order.credits);
END $$;

REVOKE ALL ON FUNCTION public.confirm_credit_purchase(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_credit_purchase(uuid, text, text) TO service_role;