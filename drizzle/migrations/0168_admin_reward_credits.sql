CREATE UNIQUE INDEX credit_transactions_admin_reward_once
  ON public.credit_transactions (reference_id)
  WHERE source = 'admin_reward';

CREATE FUNCTION public.admin_award_reward_credits(
  _actor uuid, _user_id uuid, _amount integer, _reason text, _operation_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  _wallet public.credit_wallets%ROWTYPE;
  _existing public.credit_transactions%ROWTYPE;
  _why text := btrim(COALESCE(_reason, ''));
BEGIN
  IF _actor IS NULL OR NOT public.has_role(_actor, 'super_admin') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF _user_id IS NULL OR _operation_id IS NULL OR _amount IS NULL OR _amount <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_amount');
  END IF;
  IF length(_why) = 0 OR length(_why) > 500 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'reason_required');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('admin_reward:' || _operation_id::text, 0));
  SELECT * INTO _existing FROM public.credit_transactions
   WHERE source = 'admin_reward' AND reference_id = _operation_id::text;
  IF FOUND THEN
    IF _existing.user_id = _user_id AND _existing.amount = _amount
       AND _existing.description = _why
       AND _existing.metadata->>'admin_id' = _actor::text THEN
      RETURN jsonb_build_object('ok', true, 'reused', true, 'transaction_id', _existing.id,
                                'balance_after', _existing.balance_after);
    END IF;
    RETURN jsonb_build_object('ok', false, 'error', 'operation_mismatch');
  END IF;

  -- Only active customer accounts: no suspended or deleted accounts, no staff of any kind.
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _user_id AND account_status = 'active')
     OR EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role <> 'customer')
     OR EXISTS (SELECT 1 FROM public.support_operators WHERE user_id = _user_id AND active)
     OR EXISTS (SELECT 1 FROM public.accounting_access WHERE user_id = _user_id AND active)
     OR EXISTS (SELECT 1 FROM public.admin_permissions WHERE user_id = _user_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_eligible');
  END IF;

  INSERT INTO public.credit_wallets (user_id, balance, purchased_balance)
  VALUES (_user_id, 0, 0) ON CONFLICT (user_id) DO NOTHING;
  SELECT * INTO _wallet FROM public.credit_wallets WHERE user_id = _user_id FOR UPDATE;

  UPDATE public.credit_wallets SET balance = balance + _amount WHERE id = _wallet.id;

  INSERT INTO public.credit_transactions
    (wallet_id, user_id, txn_type, amount, balance_before, balance_after,
     description, metadata, bucket, source, reference_id)
  VALUES (_wallet.id, _user_id, 'promotional_bonus', _amount, _wallet.balance, _wallet.balance + _amount,
     _why, jsonb_build_object('kind', 'admin_reward', 'admin_id', _actor, 'operation_id', _operation_id),
     'bonus', 'admin_reward', _operation_id::text)
  RETURNING * INTO _existing;

  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (_actor, 'reward_credits.awarded', 'credit_wallet', _wallet.id::text,
     jsonb_build_object('balance', _wallet.balance),
     jsonb_build_object('balance', _wallet.balance + _amount, 'amount', _amount, 'reason', _why,
                        'user_id', _user_id, 'operation_id', _operation_id));

  RETURN jsonb_build_object('ok', true, 'reused', false, 'transaction_id', _existing.id,
                            'balance_after', _wallet.balance + _amount);
END; $$;

REVOKE ALL ON FUNCTION public.admin_award_reward_credits(uuid, uuid, integer, text, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_award_reward_credits(uuid, uuid, integer, text, uuid)
  TO service_role;