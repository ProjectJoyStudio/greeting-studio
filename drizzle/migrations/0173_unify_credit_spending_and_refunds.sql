-- Order 69.1: combined purchased + bonus spending and refunds to the original category.

ALTER TABLE public.credit_wallets
  ADD CONSTRAINT credit_wallets_balance_nonnegative CHECK (balance >= 0),
  ADD CONSTRAINT credit_wallets_purchased_nonnegative CHECK (purchased_balance >= 0);

ALTER TABLE public.memory_book_music_claims
  ADD COLUMN IF NOT EXISTS paid_purchased integer,
  ADD COLUMN IF NOT EXISTS paid_bonus integer;
COMMENT ON COLUMN public.memory_book_music_claims.paid_purchased IS 'Credits taken from the purchased balance; NULL for claims made before Order 69.1.';
COMMENT ON COLUMN public.memory_book_music_claims.paid_bonus IS 'Credits taken from the bonus balance; NULL for claims made before Order 69.1.';

-- Whole amount of a charge or refund: its own row plus the linked row of the other category.
CREATE OR REPLACE FUNCTION public.credit_txn_total(_id uuid)
RETURNS integer
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT sum(x.amount)::integer FROM (
    SELECT t.amount FROM public.credit_transactions t WHERE t.id = _id
    UNION ALL
    SELECT s.amount FROM public.credit_transactions p
      JOIN public.credit_transactions s ON s.user_id = p.user_id AND s.metadata->>'split_of' = p.id::text
     WHERE p.id = _id
  ) x
$$;

-- Takes credits purchased-first, bonus-second, and records each part.
-- Returns the id of the main charge row.
CREATE OR REPLACE FUNCTION public.credit_wallet_spend(
  _user_id uuid, _amount integer, _description text, _metadata jsonb,
  _source text DEFAULT NULL, _reference_id text DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  w public.credit_wallets%ROWTYPE;
  fp integer;
  fb integer;
  meta jsonb;
  main uuid;
  second uuid;
BEGIN
  IF _amount IS NULL OR _amount <= 0 THEN RAISE EXCEPTION 'invalid_amount'; END IF;
  SELECT * INTO w FROM public.credit_wallets WHERE user_id = _user_id FOR UPDATE;
  IF NOT FOUND OR w.balance + w.purchased_balance < _amount THEN RAISE EXCEPTION 'insufficient_credits'; END IF;
  fp := LEAST(w.purchased_balance, _amount);
  fb := _amount - fp;
  UPDATE public.credit_wallets
     SET purchased_balance = purchased_balance - fp, balance = balance - fb, lifetime_spent = lifetime_spent + _amount
   WHERE id = w.id;
  meta := COALESCE(_metadata, '{}'::jsonb) || jsonb_build_object('charged_total', _amount, 'from_purchased', fp, 'from_bonus', fb);
  IF fp > 0 THEN
    INSERT INTO public.credit_transactions
      (wallet_id, user_id, txn_type, amount, balance_before, balance_after, description, metadata, bucket, source, reference_id)
    VALUES (w.id, _user_id, 'order_charge', -fp, w.purchased_balance, w.purchased_balance - fp,
      _description, meta, 'purchased', _source, _reference_id)
    RETURNING id INTO main;
  END IF;
  IF fb > 0 THEN
    INSERT INTO public.credit_transactions
      (wallet_id, user_id, txn_type, amount, balance_before, balance_after, description, metadata, bucket, source, reference_id)
    VALUES (w.id, _user_id, 'order_charge', -fb, w.balance, w.balance - fb, _description,
      CASE WHEN main IS NULL THEN meta ELSE meta || jsonb_build_object('split_of', main) END,
      'bonus', _source, _reference_id)
    RETURNING id INTO second;
  END IF;
  RETURN COALESCE(main, second);
END $$;

-- Returns a recorded charge to the categories it was taken from.
-- Callers keep their own eligibility and once-only checks. Returns the main refund row id.
CREATE OR REPLACE FUNCTION public.credit_wallet_refund_charge(
  _charge_id uuid, _description text, _metadata jsonb, _source text, _reference_id text DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  c public.credit_transactions%ROWTYPE;
  part public.credit_transactions%ROWTYPE;
  w public.credit_wallets%ROWTYPE;
  amt integer;
  main uuid;
  made uuid;
  meta jsonb;
BEGIN
  SELECT * INTO c FROM public.credit_transactions WHERE id = _charge_id FOR UPDATE;
  IF NOT FOUND OR c.txn_type <> 'order_charge' OR c.amount >= 0 THEN RAISE EXCEPTION 'invalid_charge'; END IF;
  SELECT * INTO w FROM public.credit_wallets WHERE id = c.wallet_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'wallet_missing'; END IF;
  IF EXISTS (SELECT 1 FROM public.credit_transactions r
              WHERE r.user_id = c.user_id AND r.txn_type = 'refund' AND r.metadata->>'refund_of' = c.id::text) THEN
    RAISE EXCEPTION 'already_refunded';
  END IF;
  FOR part IN
    SELECT t.* FROM public.credit_transactions t
     WHERE t.user_id = c.user_id AND t.txn_type = 'order_charge' AND t.amount < 0
       AND (t.id = c.id OR t.metadata->>'split_of' = c.id::text)
     ORDER BY (t.id = c.id) DESC, t.id
  LOOP
    amt := -part.amount;
    meta := COALESCE(_metadata, '{}'::jsonb) || jsonb_build_object('refund_of', c.id, 'charge_row', part.id);
    IF main IS NOT NULL THEN meta := meta || jsonb_build_object('split_of', main); END IF;
    IF part.bucket = 'purchased' THEN
      INSERT INTO public.credit_transactions
        (wallet_id, user_id, txn_type, amount, balance_before, balance_after, description, metadata, bucket, source, reference_id)
      VALUES (w.id, c.user_id, 'refund', amt, w.purchased_balance, w.purchased_balance + amt, _description, meta,
        'purchased', _source, COALESCE(_reference_id, part.id::text))
      RETURNING id INTO made;
      UPDATE public.credit_wallets
         SET purchased_balance = purchased_balance + amt, lifetime_spent = GREATEST(0, lifetime_spent - amt)
       WHERE id = w.id RETURNING * INTO w;
    ELSE
      INSERT INTO public.credit_transactions
        (wallet_id, user_id, txn_type, amount, balance_before, balance_after, description, metadata, bucket, source, reference_id)
      VALUES (w.id, c.user_id, 'refund', amt, w.balance, w.balance + amt, _description, meta,
        'bonus', _source, COALESCE(_reference_id, part.id::text))
      RETURNING id INTO made;
      UPDATE public.credit_wallets
         SET balance = balance + amt, lifetime_spent = GREATEST(0, lifetime_spent - amt)
       WHERE id = w.id RETURNING * INTO w;
    END IF;
    IF main IS NULL THEN main := made; END IF;
  END LOOP;
  RETURN main;
END $$;

REVOKE ALL ON FUNCTION public.credit_txn_total(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.credit_wallet_spend(uuid, integer, text, jsonb, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.credit_wallet_refund_charge(uuid, text, jsonb, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.credit_txn_total(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.credit_wallet_spend(uuid, integer, text, jsonb, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.credit_wallet_refund_charge(uuid, text, jsonb, text, text) TO service_role;

-- Live Card animation refund: same eligibility, returned to the recorded categories.
CREATE OR REPLACE FUNCTION public.refund_live_card_charge(_user_id uuid, _charge_id uuid, _reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _charge public.credit_transactions%ROWTYPE;
  _amount integer;
BEGIN
  IF _charge_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid_charge'); END IF;
  SELECT * INTO _charge FROM public.credit_transactions WHERE id = _charge_id FOR UPDATE;
  IF NOT FOUND OR _charge.user_id IS DISTINCT FROM _user_id OR _charge.txn_type <> 'order_charge'
     OR _charge.source IS DISTINCT FROM 'live_card_animation_charge' OR _charge.amount >= 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_charge');
  END IF;
  IF EXISTS (SELECT 1 FROM public.credit_transactions WHERE source = 'live_card_refund' AND reference_id = _charge_id::text) THEN
    RETURN jsonb_build_object('ok', true, 'refunded', 0, 'already', true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.credit_wallets WHERE id = _charge.wallet_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'wallet_missing');
  END IF;
  _amount := -public.credit_txn_total(_charge_id);
  PERFORM public.credit_wallet_refund_charge(_charge_id, 'Live greeting card — animation refund',
    jsonb_build_object('reason', left(COALESCE(_reason,''), 80), 'charge_id', _charge_id), 'live_card_refund', NULL);
  RETURN jsonb_build_object('ok', true, 'refunded', _amount);
END $$;
REVOKE ALL ON FUNCTION public.refund_live_card_charge(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refund_live_card_charge(uuid, uuid, text) TO service_role;

-- Memory Book music: return a failed paid creation to the recorded categories.
CREATE OR REPLACE FUNCTION public.release_memory_book_music(_user_id uuid, _book_id uuid, _claim_key text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _claim public.memory_book_music_claims%ROWTYPE;
  _wallet public.credit_wallets%ROWTYPE;
  _to_purchased integer;
  _to_bonus integer;
BEGIN
  SELECT * INTO _claim FROM public.memory_book_music_claims
  WHERE user_id = _user_id AND claim_key = _claim_key AND book_id = _book_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', true, 'released', false);
  END IF;

  IF _claim.mode = 'included' THEN
    UPDATE public.memory_book_projects
    SET music_included_used = GREATEST(COALESCE(music_included_used,0) - 1, 0), updated_at = now()
    WHERE id = _book_id AND user_id = _user_id;
  ELSE
    SELECT * INTO _wallet FROM public.credit_wallets WHERE user_id = _user_id FOR UPDATE;
    IF FOUND AND _claim.credits > 0 THEN
      IF _claim.paid_purchased IS NOT NULL AND _claim.paid_bonus IS NOT NULL
         AND _claim.paid_purchased >= 0 AND _claim.paid_bonus >= 0
         AND _claim.paid_purchased + _claim.paid_bonus = _claim.credits THEN
        _to_purchased := _claim.paid_purchased;
        _to_bonus := _claim.paid_bonus;
      ELSE
        -- A claim made before the split was recorded keeps the earlier rule.
        _to_purchased := _claim.credits;
        _to_bonus := 0;
      END IF;

      UPDATE public.credit_wallets
      SET purchased_balance = purchased_balance + _to_purchased,
          balance = balance + _to_bonus,
          lifetime_spent = GREATEST(COALESCE(lifetime_spent,0) - _claim.credits, 0)
      WHERE id = _wallet.id;

      UPDATE public.memory_book_projects
      SET credits_spent = GREATEST(COALESCE(credits_spent,0) - _claim.credits, 0), updated_at = now()
      WHERE id = _book_id AND user_id = _user_id;

      IF _to_purchased > 0 THEN
        INSERT INTO public.credit_transactions
          (wallet_id, user_id, txn_type, amount, balance_after, description, metadata, bucket)
        VALUES (_wallet.id, _user_id, 'refund', _to_purchased, _wallet.purchased_balance + _to_purchased,
          'Memory Book music creation failed',
          jsonb_build_object('book_id', _book_id, 'kind', 'memory_book_music'), 'purchased');
      END IF;
      IF _to_bonus > 0 THEN
        INSERT INTO public.credit_transactions
          (wallet_id, user_id, txn_type, amount, balance_after, description, metadata, bucket)
        VALUES (_wallet.id, _user_id, 'refund', _to_bonus, _wallet.balance + _to_bonus,
          'Memory Book music creation failed',
          jsonb_build_object('book_id', _book_id, 'kind', 'memory_book_music'), 'bonus');
      END IF;
    END IF;
  END IF;

  DELETE FROM public.memory_book_music_claims WHERE id = _claim.id;
  RETURN jsonb_build_object('ok', true, 'released', true);
END $$;

-- The remaining functions keep every rule they have; only the wallet step changes.
CREATE FUNCTION pg_temp.o691_swap(def text, old text, new text) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  IF position(old in def) = 0 THEN RAISE EXCEPTION 'order 69.1: text not found: %', left(old, 70); END IF;
  RETURN replace(def, old, new);
END $f$;
CREATE FUNCTION pg_temp.o691_cut(def text, a text, b text, new text) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE i integer; j integer;
BEGIN
  i := position(a in def);
  IF i = 0 THEN RAISE EXCEPTION 'order 69.1: start not found: %', left(a, 70); END IF;
  j := position(b in substring(def from i));
  IF j = 0 THEN RAISE EXCEPTION 'order 69.1: end not found: %', left(b, 70); END IF;
  RETURN left(def, i - 1) || new || substring(def from i + j - 1 + length(b));
END $f$;

DO $do$
DECLARE d text;
BEGIN
  -- Create Card music (earlier entry point)
  d := pg_get_functiondef('public.begin_music_generation(uuid,text,uuid,uuid,jsonb,jsonb,integer)'::regprocedure);
  d := pg_temp.o691_swap(d, $a$IF NOT FOUND OR w.balance<p THEN$a$, $a$IF NOT FOUND OR w.balance+w.purchased_balance<p THEN$a$);
  d := pg_temp.o691_cut(d, $a$UPDATE public.credit_wallets SET balance=balance-p$a$, $a$RETURNING id INTO charge; END IF;$a$,
    $a$IF p>0 THEN charge:=public.credit_wallet_spend(_user_id,p,'Create Card music',jsonb_build_object('order_id',_order_id,'request_key',_request_key),'create_card_music_charge',_request_key::text); END IF;$a$);
  EXECUTE d;

  -- Product music (Create Card, Live Cards, Memory Book)
  d := pg_get_functiondef('public.begin_product_music_generation(uuid,text,uuid,uuid,jsonb,jsonb,integer)'::regprocedure);
  d := pg_temp.o691_swap(d, $a$IF NOT FOUND OR w.balance<p THEN$a$, $a$IF NOT FOUND OR w.balance+w.purchased_balance<p THEN$a$);
  d := pg_temp.o691_cut(d, $a$UPDATE public.credit_wallets SET balance=balance-p$a$, $a$RETURNING id INTO charge; END IF;$a$,
    $a$IF p>0 THEN charge:=public.credit_wallet_spend(_user_id,p,'Product music',jsonb_build_object('product',_product,'order_id',_order_id,'repeat',rep,'sequence',seq),'product_music_charge',_request_key::text); END IF;$a$);
  EXECUTE d;

  -- Greeting Card attempt package
  d := pg_get_functiondef('public.buy_card_attempt_pack(uuid,text,integer,integer,boolean)'::regprocedure);
  d := pg_temp.o691_swap(d, $a$COALESCE(_wallet.balance,0)$a$, $a$(COALESCE(_wallet.balance,0)+COALESCE(_wallet.purchased_balance,0))$a$);
  d := pg_temp.o691_swap(d, $a$_wallet.balance < cur_price$a$, $a$_wallet.balance + _wallet.purchased_balance < cur_price$a$);
  d := pg_temp.o691_cut(d, $a$UPDATE public.credit_wallets SET balance = _wallet.balance - cur_price$a$, $a$'card_attempt_pack');$a$,
    $a$PERFORM public.credit_wallet_spend(_user_id, cur_price, 'Greeting card — ' || cur_n || ' more generation attempts', jsonb_build_object('session_key', _session_key, 'attempts', cur_n, 'price', cur_price), 'card_attempt_pack', NULL);$a$);
  d := pg_temp.o691_swap(d, $a$'balance', _wallet.balance - cur_price$a$, $a$'balance', _wallet.balance + _wallet.purchased_balance - cur_price$a$);
  EXECUTE d;

  -- Live Card attempt package
  d := pg_get_functiondef('public.buy_live_card_attempt_pack(uuid,text,integer,integer)'::regprocedure);
  d := pg_temp.o691_swap(d, $a$COALESCE(_wallet.balance,0)$a$, $a$(COALESCE(_wallet.balance,0)+COALESCE(_wallet.purchased_balance,0))$a$);
  d := pg_temp.o691_swap(d, $a$COALESCE(_wallet.balance, 0)$a$, $a$(COALESCE(_wallet.balance,0)+COALESCE(_wallet.purchased_balance,0))$a$);
  d := pg_temp.o691_swap(d, $a$_wallet.balance < cur_price$a$, $a$_wallet.balance + _wallet.purchased_balance < cur_price$a$);
  d := pg_temp.o691_cut(d, $a$UPDATE public.credit_wallets SET balance = _wallet.balance - cur_price$a$, $a$'price', cur_price));$a$,
    $a$PERFORM public.credit_wallet_spend(_user_id, cur_price, 'Live greeting card — image attempt package', jsonb_build_object('session_key', _session_key, 'attempts', cur_n, 'price', cur_price), NULL, NULL);$a$);
  d := pg_temp.o691_swap(d, $a$'balance', _wallet.balance - cur_price$a$, $a$'balance', _wallet.balance + _wallet.purchased_balance - cur_price$a$);
  EXECUTE d;

  -- Personal Video Greeting scene package
  d := pg_get_functiondef('public.buy_pvg_scene_pack(uuid,uuid,integer)'::regprocedure);
  d := pg_temp.o691_swap(d, $a$SELECT balance INTO _balance FROM public.credit_wallets$a$, $a$SELECT balance + purchased_balance INTO _balance FROM public.credit_wallets$a$);
  d := pg_temp.o691_swap(d, $a$COALESCE(_wallet.balance,0)$a$, $a$(COALESCE(_wallet.balance,0)+COALESCE(_wallet.purchased_balance,0))$a$);
  d := pg_temp.o691_swap(d, $a$COALESCE(_wallet.balance, 0)$a$, $a$(COALESCE(_wallet.balance,0)+COALESCE(_wallet.purchased_balance,0))$a$);
  d := pg_temp.o691_swap(d, $a$_wallet.balance < cur_price$a$, $a$_wallet.balance + _wallet.purchased_balance < cur_price$a$);
  d := pg_temp.o691_cut(d, $a$UPDATE public.credit_wallets SET balance = _wallet.balance - cur_price$a$, $a$'price', cur_price));$a$,
    $a$PERFORM public.credit_wallet_spend(_user_id, cur_price, 'Personal video greeting — starting scene attempt package', jsonb_build_object('project_id', _project_id, 'attempts', cur_n, 'price', cur_price), NULL, NULL);$a$);
  d := pg_temp.o691_swap(d, $a$'balance', _wallet.balance - cur_price$a$, $a$'balance', _wallet.balance + _wallet.purchased_balance - cur_price$a$);
  EXECUTE d;

  -- Live Card animation (earlier entry point)
  d := pg_get_functiondef('public.charge_live_card_animation(uuid,integer,integer)'::regprocedure);
  d := pg_temp.o691_swap(d, $a$COALESCE(_wallet.balance, 0)$a$, $a$(COALESCE(_wallet.balance,0)+COALESCE(_wallet.purchased_balance,0))$a$);
  d := pg_temp.o691_swap(d, $a$_wallet.balance < _price$a$, $a$_wallet.balance + _wallet.purchased_balance < _price$a$);
  d := pg_temp.o691_cut(d, $a$UPDATE public.credit_wallets$a$, $a$RETURNING id INTO _txn;$a$,
    $a$_txn := public.credit_wallet_spend(_user_id, _price, 'Live greeting card — animation', jsonb_build_object('duration_seconds', _duration), 'live_card_animation_charge', NULL);$a$);
  d := pg_temp.o691_swap(d, $a$'balance', _wallet.balance - _price$a$, $a$'balance', _wallet.balance + _wallet.purchased_balance - _price$a$);
  EXECUTE d;

  -- Live Card animation
  d := pg_get_functiondef('public.charge_live_card_animation_priced(uuid,integer,boolean,integer)'::regprocedure);
  d := pg_temp.o691_swap(d, $a$COALESCE(_wallet.balance, 0)$a$, $a$(COALESCE(_wallet.balance,0)+COALESCE(_wallet.purchased_balance,0))$a$);
  d := pg_temp.o691_swap(d, $a$_wallet.balance < price$a$, $a$_wallet.balance + _wallet.purchased_balance < price$a$);
  d := pg_temp.o691_cut(d, $a$UPDATE public.credit_wallets SET balance = _wallet.balance - price$a$, $a$RETURNING id INTO _txn;$a$,
    $a$_txn := public.credit_wallet_spend(_user_id, price, 'Live greeting card — animation', jsonb_build_object('duration_seconds', _duration, 'regeneration', _regeneration, 'price', price), 'live_card_animation_charge', NULL);$a$);
  d := pg_temp.o691_swap(d, $a$'balance', _wallet.balance - price$a$, $a$'balance', _wallet.balance + _wallet.purchased_balance - price$a$);
  EXECUTE d;

  -- Live Card animation retry: the agreed price is the whole earlier charge.
  d := pg_get_functiondef('public.retry_live_card_animation_charge(uuid,uuid,text)'::regprocedure);
  d := pg_temp.o691_swap(d, $a$SELECT abs(amount) INTO _agreed FROM public.credit_transactions WHERE id = _row.charge_txn_id;$a$,
    $a$_agreed := abs(public.credit_txn_total(_row.charge_txn_id));$a$);
  EXECUTE d;

  -- Personal Video Greeting film
  d := pg_get_functiondef('public.purchase_pvg_final_video(uuid,uuid,uuid,jsonb,integer)'::regprocedure);
  d := pg_temp.o691_swap(d, $a$w.balance-COALESCE(w.reserved,0)<price$a$, $a$w.balance+w.purchased_balance-COALESCE(w.reserved,0)<price$a$);
  d := pg_temp.o691_swap(d, $a$'balance',COALESCE(w.balance,0));$a$, $a$'balance',COALESCE(w.balance,0)+COALESCE(w.purchased_balance,0));$a$);
  d := pg_temp.o691_cut(d, $a$UPDATE public.credit_wallets SET balance=balance-price$a$, $a$'pvg_final',vid::text);$a$,
    $a$tx:=public.credit_wallet_spend(_user_id,price,'Personal video greeting — the film',jsonb_build_object('project_id',p.id,'video_id',vid,'seconds',seconds,'regeneration',another,'payment_key',k,'price',price),'pvg_final',vid::text);$a$);
  d := pg_temp.o691_swap(d, $a$'balance',w.balance-price);$a$, $a$'balance',w.balance+w.purchased_balance-price);$a$);
  EXECUTE d;

  -- Personal Video Greeting refund: recorded charges go back to their categories;
  -- films charged before charges were recorded keep the earlier rule.
  d := pg_get_functiondef('public.refund_pvg_video_credits(uuid,text)'::regprocedure);
  d := pg_temp.o691_swap(d, $a$amount:=-debit.amount;$a$, $a$amount:=-public.credit_txn_total(debit.id);$a$);
  d := pg_temp.o691_swap(d, $a$ UPDATE public.credit_wallets SET balance=balance+amount,lifetime_spent=GREATEST(0,lifetime_spent-amount) WHERE id=w.id;$a$, $a$$a$);
  d := pg_temp.o691_cut(d, $a$INSERT INTO public.credit_transactions(id,wallet_id$a$, $a$'pvg_final_refund',v.id::text);$a$,
    $a$IF v.charge_txn_id IS NOT NULL THEN
  tx:=public.credit_wallet_refund_charge(debit.id,'Personal video greeting — refund for a film that could not be made',jsonb_build_object('project_id',v.project_id,'video_id',v.id,'charge_txn_id',v.charge_txn_id,'reason',left(_reason,80)),'pvg_final_refund',v.id::text);
 ELSE
  INSERT INTO public.credit_transactions(id,wallet_id,user_id,txn_type,amount,balance_before,balance_after,description,metadata,source,reference_id)
  VALUES(tx,w.id,v.user_id,'refund',amount,w.balance,w.balance+amount,'Personal video greeting — refund for a film that could not be made',jsonb_build_object('project_id',v.project_id,'video_id',v.id,'charge_txn_id',v.charge_txn_id,'reason',left(_reason,80)),'pvg_final_refund',v.id::text);
  UPDATE public.credit_wallets SET balance = balance + amount, lifetime_spent = GREATEST(0, lifetime_spent - amount) WHERE id = w.id;
 END IF;$a$);
  EXECUTE d;

  -- Music refund
  d := pg_get_functiondef('public.refund_music_operation(uuid)'::regprocedure);
  d := pg_temp.o691_cut(d, $a$IF r IS NULL THEN SELECT * INTO w$a$, $a$RETURNING id INTO r; END IF;$a$,
    $a$IF r IS NULL THEN r:=public.credit_wallet_refund_charge(c.id,'Music refund',jsonb_build_object('charge_id',c.id,'operation_id',op.id,'product',op.product),'create_card_music_refund',NULL); END IF;$a$);
  EXECUTE d;

  -- Memory Book music: record where the credits came from.
  d := pg_get_functiondef('public.claim_memory_book_music(uuid,uuid,integer,text,integer)'::regprocedure);
  d := pg_temp.o691_swap(d, $a$VALUES (_book_id, _user_id, 'paid', _price, _claim_key);$a$,
    $a$VALUES (_book_id, _user_id, 'paid', _price, _claim_key);
  UPDATE public.memory_book_music_claims SET paid_purchased = _from_purchased, paid_bonus = _from_bonus
  WHERE user_id = _user_id AND claim_key = _claim_key;$a$);
  EXECUTE d;
END $do$;

DROP FUNCTION pg_temp.o691_swap(text, text, text);
DROP FUNCTION pg_temp.o691_cut(text, text, text, text);