ALTER TABLE public.pvg_projects ADD COLUMN IF NOT EXISTS scene_paid_credits integer NOT NULL DEFAULT 0;
UPDATE public.pvg_projects SET scene_paid_credits=scene_packs*5 WHERE scene_packs>0 AND scene_paid_credits=0;

CREATE OR REPLACE FUNCTION public.guard_pvg_project_write()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.is_client_write() THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'protected_field' USING ERRCODE = '42501'; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.generations_used := 0; NEW.generations_limit := 5; NEW.scene_packs := 0; NEW.credits_charged := 0;
    NEW.credit_history := '[]'::jsonb; NEW.permanently_deleted := false; NEW.restored_at := NULL;
    NEW.restored_by := NULL; NEW.delivered_at := NULL; NEW.status := 'draft'; NEW.scene_paid_attempts := 0; NEW.scene_paid_credits := 0;
    RETURN NEW;
  END IF;
  IF (NEW.user_id, NEW.generations_used, NEW.generations_limit, NEW.scene_packs, NEW.credits_charged, NEW.credit_history,
      NEW.permanently_deleted, NEW.restored_at, NEW.restored_by, NEW.delivered_at, NEW.scene_paid_attempts, NEW.scene_paid_credits)
     IS DISTINCT FROM
     (OLD.user_id, OLD.generations_used, OLD.generations_limit, OLD.scene_packs, OLD.credits_charged, OLD.credit_history,
      OLD.permanently_deleted, OLD.restored_at, OLD.restored_by, OLD.delivered_at, OLD.scene_paid_attempts, OLD.scene_paid_credits)
     OR (NEW.status IS DISTINCT FROM OLD.status AND NEW.status NOT IN ('draft','scene_selected','deleted_by_user')) THEN
    RAISE EXCEPTION 'protected_field' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.buy_pvg_scene_pack(_user_id uuid, _project_id uuid, _price integer)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _wallet public.credit_wallets%ROWTYPE;
  _project public.pvg_projects%ROWTYPE;
  _balance integer;
  cur_price integer := public.product_tariff('pvg','scene_pack_credits');
  cur_n integer := public.product_tariff('pvg','scene_attempts_per_pack');
BEGIN
  SELECT * INTO _project FROM public.pvg_projects WHERE id = _project_id AND user_id = _user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'project_not_found', 'balance', 0); END IF;
  IF _project.generations_used < _project.scene_paid_attempts THEN
    SELECT balance INTO _balance FROM public.credit_wallets WHERE user_id = _user_id;
    RETURN jsonb_build_object('ok', true, 'balance', COALESCE(_balance, 0),
      'packs', _project.scene_packs, 'used', _project.generations_used, 'charged', 0);
  END IF;
  IF cur_price IS NULL OR cur_n IS NULL OR cur_price <= 0 OR cur_n <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'price_unavailable', 'balance', 0);
  END IF;
  SELECT * INTO _wallet FROM public.credit_wallets WHERE user_id = _user_id FOR UPDATE;
  IF _price IS DISTINCT FROM cur_price THEN
    RETURN jsonb_build_object('ok', false, 'error', 'price_changed', 'price', cur_price, 'attempts', cur_n, 'balance', COALESCE(_wallet.balance,0));
  END IF;
  IF _wallet.id IS NULL OR _wallet.balance < cur_price THEN
    RETURN jsonb_build_object('ok', false, 'error', 'insufficient_credits', 'balance', COALESCE(_wallet.balance, 0));
  END IF;
  UPDATE public.credit_wallets SET balance = _wallet.balance - cur_price, lifetime_spent = _wallet.lifetime_spent + cur_price WHERE id = _wallet.id;
  INSERT INTO public.credit_transactions (wallet_id, user_id, txn_type, amount, balance_after, description, metadata)
  VALUES (_wallet.id, _user_id, 'order_charge', -cur_price, _wallet.balance - cur_price,
    'Personal video greeting — starting scene attempt package',
    jsonb_build_object('project_id', _project_id, 'attempts', cur_n, 'price', cur_price));
  UPDATE public.pvg_projects SET scene_packs = _project.scene_packs + 1, scene_paid_attempts = _project.scene_paid_attempts + cur_n,
    scene_paid_credits = _project.scene_paid_credits + cur_price,
    credits_charged = _project.credits_charged + cur_price WHERE id = _project_id;
  RETURN jsonb_build_object('ok', true, 'balance', _wallet.balance - cur_price,
    'packs', _project.scene_packs + 1, 'used', _project.generations_used, 'charged', cur_price);
END;
$function$;