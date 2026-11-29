INSERT INTO public.tariff_settings(product,key,credits) VALUES
 ('create_card','attempt_pack_credits',4),('create_card','attempts_per_pack',3),
 ('live_card','attempt_pack_credits',4),('live_card','attempts_per_pack',3),
 ('live_card','animation_3s',2),('live_card','animation_5s',4),('live_card','animation_7s',6),
 ('live_card','animation_regeneration',2),('live_card','max_regenerations',5),
 ('pvg','scene_pack_credits',5),('pvg','scene_attempts_per_pack',3),
 ('pvg','final_per_second',1),('pvg','final_regeneration',5)
ON CONFLICT (product,key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.product_tariff(_product text, _key text)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$ SELECT credits FROM public.tariff_settings WHERE product=_product AND key=_key $$;
REVOKE ALL ON FUNCTION public.product_tariff(text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.product_tariff(text,text) TO service_role;

ALTER TABLE public.user_card_attempt_sessions ADD COLUMN IF NOT EXISTS paid_attempts integer NOT NULL DEFAULT 0;
ALTER TABLE public.user_card_attempt_sessions ADD COLUMN IF NOT EXISTS paid_credits integer NOT NULL DEFAULT 0;
ALTER TABLE public.live_card_attempt_sessions ADD COLUMN IF NOT EXISTS paid_attempts integer NOT NULL DEFAULT 0;
ALTER TABLE public.live_card_attempt_sessions ADD COLUMN IF NOT EXISTS paid_credits integer NOT NULL DEFAULT 0;
ALTER TABLE public.pvg_projects ADD COLUMN IF NOT EXISTS scene_paid_attempts integer NOT NULL DEFAULT 0;
UPDATE public.user_card_attempt_sessions SET paid_attempts=extra_packs*3, paid_credits=extra_packs*4 WHERE extra_packs>0 AND paid_attempts=0;
UPDATE public.live_card_attempt_sessions SET paid_attempts=packs_purchased*3, paid_credits=packs_purchased*4 WHERE packs_purchased>0 AND paid_attempts=0;
UPDATE public.pvg_projects SET scene_paid_attempts=scene_packs*3 WHERE scene_packs>0 AND scene_paid_attempts=0;

CREATE OR REPLACE FUNCTION public.guard_card_attempt_session_write()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.is_client_write() THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'protected_field' USING ERRCODE = '42501'; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.attempts_used := 0; NEW.extra_packs := 0; NEW.free_grant := false;
    NEW.free_order_id := NULL; NEW.card_id := NULL; NEW.closed_at := NULL;
    NEW.paid_attempts := 0; NEW.paid_credits := 0;
    RETURN NEW;
  END IF;
  IF (NEW.user_id, NEW.session_key, NEW.attempts_used, NEW.extra_packs, NEW.free_grant, NEW.free_order_id, NEW.card_id, NEW.paid_attempts, NEW.paid_credits)
     IS DISTINCT FROM (OLD.user_id, OLD.session_key, OLD.attempts_used, OLD.extra_packs, OLD.free_grant, OLD.free_order_id, OLD.card_id, OLD.paid_attempts, OLD.paid_credits)
     OR (OLD.closed_at IS NOT NULL AND NEW.closed_at IS DISTINCT FROM OLD.closed_at) THEN
    RAISE EXCEPTION 'protected_field' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.guard_pvg_project_write()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.is_client_write() THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'protected_field' USING ERRCODE = '42501'; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.generations_used := 0; NEW.generations_limit := 5; NEW.scene_packs := 0; NEW.credits_charged := 0;
    NEW.credit_history := '[]'::jsonb; NEW.permanently_deleted := false; NEW.restored_at := NULL;
    NEW.restored_by := NULL; NEW.delivered_at := NULL; NEW.status := 'draft'; NEW.scene_paid_attempts := 0;
    RETURN NEW;
  END IF;
  IF (NEW.user_id, NEW.generations_used, NEW.generations_limit, NEW.scene_packs, NEW.credits_charged, NEW.credit_history,
      NEW.permanently_deleted, NEW.restored_at, NEW.restored_by, NEW.delivered_at, NEW.scene_paid_attempts)
     IS DISTINCT FROM
     (OLD.user_id, OLD.generations_used, OLD.generations_limit, OLD.scene_packs, OLD.credits_charged, OLD.credit_history,
      OLD.permanently_deleted, OLD.restored_at, OLD.restored_by, OLD.delivered_at, OLD.scene_paid_attempts)
     OR (NEW.status IS DISTINCT FROM OLD.status AND NEW.status NOT IN ('draft','scene_selected','deleted_by_user')) THEN
    RAISE EXCEPTION 'protected_field' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.buy_card_attempt_pack(_user_id uuid, _session_key text, _price integer, _attempts_per_pack integer, _first_pack_only boolean)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _s public.user_card_attempt_sessions%ROWTYPE;
  _wallet public.credit_wallets%ROWTYPE;
  cur_price integer := public.product_tariff('create_card','attempt_pack_credits');
  cur_n integer := public.product_tariff('create_card','attempts_per_pack');
BEGIN
  IF _session_key IS NULL OR _session_key = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_request', 'balance', 0);
  END IF;
  IF cur_price IS NULL OR cur_n IS NULL OR cur_price <= 0 OR cur_n <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'price_unavailable', 'balance', 0);
  END IF;
  INSERT INTO public.user_card_attempt_sessions (user_id, session_key) VALUES (_user_id, _session_key)
  ON CONFLICT (user_id, session_key) DO NOTHING;
  SELECT * INTO _s FROM public.user_card_attempt_sessions WHERE user_id = _user_id AND session_key = _session_key FOR UPDATE;
  SELECT * INTO _wallet FROM public.credit_wallets WHERE user_id = _user_id FOR UPDATE;
  IF _s.closed_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'session_closed', 'balance', COALESCE(_wallet.balance,0));
  END IF;
  IF (_first_pack_only AND _s.extra_packs > 0) OR _s.attempts_used < _s.paid_attempts + _s.free_grant::integer THEN
    RETURN jsonb_build_object('ok', true, 'charged', 0, 'balance', COALESCE(_wallet.balance,0), 'packs', _s.extra_packs, 'used', _s.attempts_used, 'paid_attempts', _s.paid_attempts);
  END IF;
  IF _price IS DISTINCT FROM cur_price OR _attempts_per_pack IS DISTINCT FROM cur_n THEN
    RETURN jsonb_build_object('ok', false, 'error', 'price_changed', 'price', cur_price, 'attempts', cur_n, 'balance', COALESCE(_wallet.balance,0));
  END IF;
  IF _wallet.id IS NULL OR _wallet.balance < cur_price THEN
    RETURN jsonb_build_object('ok', false, 'error', 'insufficient_credits', 'balance', COALESCE(_wallet.balance,0));
  END IF;
  UPDATE public.credit_wallets SET balance = _wallet.balance - cur_price, lifetime_spent = _wallet.lifetime_spent + cur_price WHERE id = _wallet.id;
  INSERT INTO public.credit_transactions (wallet_id, user_id, txn_type, amount, balance_after, description, metadata, source)
  VALUES (_wallet.id, _user_id, 'order_charge', -cur_price, _wallet.balance - cur_price,
    'Greeting card — ' || cur_n || ' more generation attempts', jsonb_build_object('session_key', _session_key, 'attempts', cur_n, 'price', cur_price), 'card_attempt_pack');
  UPDATE public.user_card_attempt_sessions SET extra_packs = _s.extra_packs + 1, paid_attempts = _s.paid_attempts + cur_n,
    paid_credits = _s.paid_credits + cur_price, updated_at = now() WHERE id = _s.id;
  RETURN jsonb_build_object('ok', true, 'charged', cur_price, 'balance', _wallet.balance - cur_price, 'packs', _s.extra_packs + 1, 'used', _s.attempts_used, 'paid_attempts', _s.paid_attempts + cur_n);
END;
$function$;

CREATE OR REPLACE FUNCTION public.consume_card_attempt(_user_id uuid, _session_key text, _card_id uuid, _attempts_per_pack integer, _free_attempts integer)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _s public.user_card_attempt_sessions%ROWTYPE;
  _allowed integer;
BEGIN
  SELECT * INTO _s FROM public.user_card_attempt_sessions WHERE user_id = _user_id AND session_key = _session_key FOR UPDATE;
  IF NOT FOUND OR _s.closed_at IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'attempt_limit'); END IF;
  _allowed := _s.paid_attempts + _s.free_grant::integer * _free_attempts;
  IF _s.attempts_used >= _allowed THEN RETURN jsonb_build_object('ok', false, 'error', 'attempt_limit', 'used', _s.attempts_used); END IF;
  UPDATE public.user_card_attempt_sessions
  SET attempts_used = _s.attempts_used + 1, card_id = COALESCE(_card_id, card_id), updated_at = now() WHERE id = _s.id;
  RETURN jsonb_build_object('ok', true, 'used', _s.attempts_used + 1, 'allowed', _allowed);
END;
$function$;

CREATE OR REPLACE FUNCTION public.buy_live_card_attempt_pack(_user_id uuid, _session_key text, _price integer, _attempts_per_pack integer)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _wallet public.credit_wallets%ROWTYPE;
  _s public.live_card_attempt_sessions%ROWTYPE;
  cur_price integer := public.product_tariff('live_card','attempt_pack_credits');
  cur_n integer := public.product_tariff('live_card','attempts_per_pack');
BEGIN
  IF _session_key IS NULL OR _session_key = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_request', 'balance', 0);
  END IF;
  IF cur_price IS NULL OR cur_n IS NULL OR cur_price <= 0 OR cur_n <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'price_unavailable', 'balance', 0);
  END IF;
  INSERT INTO public.live_card_attempt_sessions (user_id, session_key, packs_purchased) VALUES (_user_id, _session_key, 0)
  ON CONFLICT (user_id, session_key) DO NOTHING;
  SELECT * INTO _s FROM public.live_card_attempt_sessions WHERE user_id = _user_id AND session_key = _session_key FOR UPDATE;
  SELECT * INTO _wallet FROM public.credit_wallets WHERE user_id = _user_id FOR UPDATE;
  IF _s.attempts_used < _s.paid_attempts THEN
    RETURN jsonb_build_object('ok', true, 'charged', 0, 'balance', COALESCE(_wallet.balance,0), 'packs', _s.packs_purchased, 'used', _s.attempts_used, 'paid_attempts', _s.paid_attempts);
  END IF;
  IF _price IS DISTINCT FROM cur_price OR _attempts_per_pack IS DISTINCT FROM cur_n THEN
    RETURN jsonb_build_object('ok', false, 'error', 'price_changed', 'price', cur_price, 'attempts', cur_n, 'balance', COALESCE(_wallet.balance,0));
  END IF;
  IF _wallet.id IS NULL OR _wallet.balance < cur_price THEN
    RETURN jsonb_build_object('ok', false, 'error', 'insufficient_credits', 'balance', COALESCE(_wallet.balance, 0));
  END IF;
  UPDATE public.credit_wallets SET balance = _wallet.balance - cur_price, lifetime_spent = _wallet.lifetime_spent + cur_price WHERE id = _wallet.id;
  INSERT INTO public.credit_transactions (wallet_id, user_id, txn_type, amount, balance_after, description, metadata)
  VALUES (_wallet.id, _user_id, 'order_charge', -cur_price, _wallet.balance - cur_price,
    'Live greeting card — image attempt package',
    jsonb_build_object('session_key', _session_key, 'attempts', cur_n, 'price', cur_price));
  UPDATE public.live_card_attempt_sessions SET packs_purchased = _s.packs_purchased + 1, paid_attempts = _s.paid_attempts + cur_n,
    paid_credits = _s.paid_credits + cur_price, updated_at = now() WHERE id = _s.id;
  RETURN jsonb_build_object('ok', true, 'charged', cur_price, 'balance', _wallet.balance - cur_price,
    'packs', _s.packs_purchased + 1, 'used', _s.attempts_used, 'paid_attempts', _s.paid_attempts + cur_n);
END;
$function$;

CREATE OR REPLACE FUNCTION public.consume_live_card_attempt(_user_id uuid, _session_key text, _attempts_per_pack integer)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _row public.live_card_attempt_sessions%ROWTYPE;
BEGIN
  SELECT * INTO _row FROM public.live_card_attempt_sessions WHERE user_id = _user_id AND session_key = _session_key FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'used', 0, 'packs', 0); END IF;
  IF _row.attempts_used >= _row.paid_attempts THEN
    RETURN jsonb_build_object('ok', false, 'used', _row.attempts_used, 'packs', _row.packs_purchased);
  END IF;
  UPDATE public.live_card_attempt_sessions SET attempts_used = _row.attempts_used + 1, updated_at = now() WHERE id = _row.id;
  RETURN jsonb_build_object('ok', true, 'used', _row.attempts_used + 1, 'packs', _row.packs_purchased);
END;
$function$;

CREATE OR REPLACE FUNCTION public.charge_live_card_animation_priced(_user_id uuid, _duration integer, _regeneration boolean, _expected_price integer)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _wallet public.credit_wallets%ROWTYPE;
  _txn uuid;
  price integer;
BEGIN
  IF _duration NOT IN (3,5,7) THEN RETURN jsonb_build_object('ok', false, 'error', 'invalid_duration'); END IF;
  IF _regeneration THEN
    price := public.product_tariff('live_card','animation_regeneration');
  ELSE
    price := public.product_tariff('live_card','animation_' || _duration || 's');
  END IF;
  IF price IS NULL OR price <= 0 THEN RETURN jsonb_build_object('ok', false, 'error', 'price_unavailable'); END IF;
  IF _expected_price IS DISTINCT FROM price THEN
    RETURN jsonb_build_object('ok', false, 'error', 'price_changed', 'price', price);
  END IF;
  SELECT * INTO _wallet FROM public.credit_wallets WHERE user_id = _user_id FOR UPDATE;
  IF NOT FOUND OR _wallet.balance < price THEN
    RETURN jsonb_build_object('ok', false, 'error', 'insufficient_credits', 'balance', COALESCE(_wallet.balance, 0));
  END IF;
  UPDATE public.credit_wallets SET balance = _wallet.balance - price, lifetime_spent = _wallet.lifetime_spent + price WHERE id = _wallet.id;
  INSERT INTO public.credit_transactions (wallet_id, user_id, txn_type, amount, balance_after, description, metadata, source)
  VALUES (_wallet.id, _user_id, 'order_charge', -price, _wallet.balance - price,
    'Live greeting card — animation', jsonb_build_object('duration_seconds', _duration, 'regeneration', _regeneration, 'price', price), 'live_card_animation_charge')
  RETURNING id INTO _txn;
  RETURN jsonb_build_object('ok', true, 'balance', _wallet.balance - price, 'charge_id', _txn, 'price', price);
END;
$function$;
REVOKE ALL ON FUNCTION public.charge_live_card_animation_priced(uuid,integer,boolean,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.charge_live_card_animation_priced(uuid,integer,boolean,integer) TO service_role;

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
    credits_charged = _project.credits_charged + cur_price WHERE id = _project_id;
  RETURN jsonb_build_object('ok', true, 'balance', _wallet.balance - cur_price,
    'packs', _project.scene_packs + 1, 'used', _project.generations_used, 'charged', cur_price);
END;
$function$;

CREATE OR REPLACE FUNCTION public.claim_pvg_scene_attempt(_user_id uuid, _project_id uuid, _variation_index integer, _prompt text, _attempts_per_pack integer, _included integer)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _p public.pvg_projects%ROWTYPE; _used integer; _scene uuid;
BEGIN
  SELECT * INTO _p FROM public.pvg_projects WHERE id = _project_id AND user_id = _user_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'project_not_found'); END IF;
  IF EXISTS (SELECT 1 FROM public.pvg_scenes WHERE project_id = _project_id AND status IN ('pending','processing')) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'busy');
  END IF;
  SELECT count(*) INTO _used FROM public.pvg_scenes WHERE project_id = _project_id AND status <> 'failed';
  IF _used >= COALESCE(_p.scene_paid_attempts, 0) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'attempts_empty');
  END IF;
  INSERT INTO public.pvg_scenes (project_id, user_id, variation_index, status, prompt)
  VALUES (_project_id, _user_id, _variation_index, 'pending', _prompt) RETURNING id INTO _scene;
  UPDATE public.pvg_projects SET generations_used = _used + 1, generations_limit = _included, status = 'generating' WHERE id = _project_id;
  RETURN jsonb_build_object('ok', true, 'scene_id', _scene, 'used', _used + 1);
END;
$function$;

CREATE OR REPLACE FUNCTION public.pvg_final_price(_seconds integer, _another boolean)
 RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$ SELECT CASE WHEN _another THEN public.product_tariff('pvg','final_regeneration')
  ELSE LEAST(15,GREATEST(5,COALESCE(_seconds,10))) * public.product_tariff('pvg','final_per_second') END $function$;

DROP FUNCTION IF EXISTS public.purchase_pvg_final_video(uuid, uuid, uuid, jsonb);
CREATE FUNCTION public.purchase_pvg_final_video(_user_id uuid, _project_id uuid, _previous_video_id uuid, _snapshot jsonb, _expected_price integer DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE p public.pvg_projects%ROWTYPE; w public.credit_wallets%ROWTYPE; v public.pvg_videos%ROWTYPE; latest uuid; k text; price integer; seconds integer; another boolean; vid uuid:=gen_random_uuid(); tx uuid:=gen_random_uuid();
BEGIN
 SELECT * INTO p FROM public.pvg_projects WHERE id=_project_id AND user_id=_user_id AND deleted_at IS NULL AND NOT permanently_deleted FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'error','unauthorized'); END IF;
 k:=COALESCE(_previous_video_id::text,'initial');
 SELECT * INTO v FROM public.pvg_videos WHERE project_id=p.id AND payment_key=k;
 IF FOUND THEN RETURN jsonb_build_object('ok',true,'created',false,'video_id',v.id); END IF;
 SELECT id INTO latest FROM public.pvg_videos WHERE project_id=p.id ORDER BY created_at DESC,id DESC LIMIT 1;
 IF latest IS DISTINCT FROM _previous_video_id THEN RETURN jsonb_build_object('ok',false,'error','stale_operation'); END IF;
 SELECT * INTO v FROM public.pvg_videos WHERE project_id=p.id AND status IN ('pending','processing','lipsync','assets') ORDER BY created_at DESC LIMIT 1;
 IF FOUND THEN RETURN jsonb_build_object('ok',true,'created',false,'video_id',v.id); END IF;
 IF _previous_video_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.pvg_videos WHERE id=_previous_video_id AND status='failed' AND credits_charged>0) THEN RETURN jsonb_build_object('ok',false,'error','refund_pending'); END IF;
 seconds:=LEAST(15,GREATEST(5,COALESCE(p.video_duration_seconds,10)));
 IF NOT EXISTS(SELECT 1 FROM public.pvg_scenes WHERE id=(_snapshot->>'scene_id')::uuid AND project_id=p.id AND user_id=_user_id AND status='ready') OR NOT ((COALESCE(_snapshot->>'route','person')='person' AND COALESCE(_snapshot->>'speaker_id','')<>'' AND EXISTS(SELECT 1 FROM public.pvg_people WHERE id=NULLIF(_snapshot->>'speaker_id','')::uuid AND project_id=p.id AND user_id=_user_id AND COALESCE(role,'speaker')='speaker')) OR (_snapshot->>'route'='scene' AND COALESCE(_snapshot->>'speaker_id','')='' AND NOT EXISTS(SELECT 1 FROM public.pvg_people WHERE project_id=p.id AND COALESCE(role,'speaker')='speaker') AND EXISTS(SELECT 1 FROM public.pvg_people WHERE project_id=p.id AND user_id=_user_id AND role='narrator'))) OR COALESCE((_snapshot->>'duration')::integer,0)<>seconds OR (p.selected_scene_id IS NOT NULL AND (_snapshot->>'scene_id') IS DISTINCT FROM p.selected_scene_id::text) OR (p.single_speaker_person_id IS NOT NULL AND COALESCE(_snapshot->>'speaker_id','')<>'' AND (_snapshot->>'speaker_id') IS DISTINCT FROM p.single_speaker_person_id::text) OR COALESCE(_snapshot->>'prompt','')='' OR COALESCE(_snapshot->>'audioUrl','')='' OR COALESCE(_snapshot->>'imageUrl','')='' THEN RETURN jsonb_build_object('ok',false,'error','invalid_operation'); END IF;
 another:=EXISTS(SELECT 1 FROM public.pvg_videos WHERE project_id=p.id AND status='ready'); price:=public.pvg_final_price(seconds,another);
 IF price IS NULL OR price<=0 THEN RETURN jsonb_build_object('ok',false,'error','price_unavailable'); END IF;
 IF _expected_price IS DISTINCT FROM price THEN RETURN jsonb_build_object('ok',false,'error','price_changed','price',price); END IF;
 SELECT * INTO w FROM public.credit_wallets WHERE user_id=_user_id FOR UPDATE;
 IF NOT FOUND OR w.balance-COALESCE(w.reserved,0)<price THEN RETURN jsonb_build_object('ok',false,'error','insufficient_credits','balance',COALESCE(w.balance,0)); END IF;
 UPDATE public.credit_wallets SET balance=balance-price,lifetime_spent=lifetime_spent+price WHERE id=w.id;
 INSERT INTO public.credit_transactions(id,wallet_id,user_id,txn_type,amount,balance_before,balance_after,description,metadata,source,reference_id)
 VALUES(tx,w.id,_user_id,'order_charge',-price,w.balance,w.balance-price,'Personal video greeting — the film',jsonb_build_object('project_id',p.id,'video_id',vid,'seconds',seconds,'regeneration',another,'payment_key',k,'price',price),'pvg_final',vid::text);
 INSERT INTO public.pvg_videos(id,project_id,user_id,job_id,status,duration_seconds,scene_sounds,credits_charged,variant_index,action_description,seed,audio_seconds,speaker_person_id,payment_key,charge_txn_id,submission_state,request_snapshot)
 VALUES(vid,p.id,_user_id,'pvg-'||vid::text,'pending',seconds,false,price,COALESCE((SELECT MAX(variant_index) FROM public.pvg_videos WHERE project_id=p.id),0)+1,p.action_description,(_snapshot->>'seed')::bigint,(_snapshot->>'audioSeconds')::numeric,NULLIF(_snapshot->>'speaker_id','')::uuid,k,tx,'paid',_snapshot);
 UPDATE public.pvg_projects SET credits_charged=credits_charged+price,status='video_generating' WHERE id=p.id;
 RETURN jsonb_build_object('ok',true,'created',true,'video_id',vid,'balance',w.balance-price);
END $function$;
REVOKE ALL ON FUNCTION public.purchase_pvg_final_video(uuid,uuid,uuid,jsonb,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purchase_pvg_final_video(uuid,uuid,uuid,jsonb,integer) TO service_role;

CREATE TABLE public.product_retention_settings (
  product text NOT NULL CHECK (product IN ('create_card','live_card','pvg')),
  key text NOT NULL CHECK (key IN ('drafts_days','temporary_days','delivered_days','delivery_safety_hours')),
  value integer NULL CHECK (value IS NULL OR value BETWEEN 1 AND 3650),
  enforced boolean NOT NULL DEFAULT false CHECK (enforced = false),
  updated_by uuid NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (product, key)
);
GRANT SELECT ON public.product_retention_settings TO authenticated;
GRANT ALL ON public.product_retention_settings TO service_role;
ALTER TABLE public.product_retention_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins read retention settings" ON public.product_retention_settings FOR SELECT TO authenticated USING (public.is_admin(auth.uid()));
INSERT INTO public.product_retention_settings(product,key)
SELECT p,k FROM unnest(ARRAY['create_card','live_card','pvg']) p, unnest(ARRAY['drafts_days','temporary_days','delivered_days','delivery_safety_hours']) k;

CREATE OR REPLACE FUNCTION public.admin_save_product_tariffs(_product text, _prices jsonb)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE k text; v jsonb; n numeric; before_value jsonb; allowed text[]; lo integer; hi integer;
BEGIN
  IF NOT public.is_admin(auth.uid()) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
  IF _product = 'create_card' THEN allowed := ARRAY['attempt_pack_credits','attempts_per_pack'];
  ELSIF _product = 'live_card' THEN allowed := ARRAY['attempt_pack_credits','attempts_per_pack','animation_3s','animation_5s','animation_7s','animation_regeneration','max_regenerations'];
  ELSIF _product = 'pvg' THEN allowed := ARRAY['scene_pack_credits','scene_attempts_per_pack','final_per_second','final_regeneration'];
  END IF;
  IF allowed IS NULL OR jsonb_typeof(_prices)<>'object' OR _prices='{}'::jsonb THEN RAISE EXCEPTION 'invalid'; END IF;
  SELECT jsonb_object_agg(key,credits) INTO before_value FROM public.tariff_settings WHERE product=_product;
  FOR k,v IN SELECT * FROM jsonb_each(_prices) LOOP
    IF NOT (k = ANY(allowed)) OR jsonb_typeof(v)<>'number' THEN RAISE EXCEPTION 'invalid'; END IF;
    n := (v::text)::numeric;
    lo := 1; hi := 10000;
    IF k IN ('attempts_per_pack','scene_attempts_per_pack') THEN hi := 20; END IF;
    IF k = 'max_regenerations' THEN lo := 0; hi := 50; END IF;
    IF trunc(n)<>n OR n<lo OR n>hi THEN RAISE EXCEPTION 'invalid'; END IF;
    INSERT INTO public.tariff_settings(product,key,credits,updated_by,updated_at) VALUES(_product,k,n::integer,auth.uid(),now())
    ON CONFLICT(product,key) DO UPDATE SET credits=excluded.credits,updated_by=excluded.updated_by,updated_at=excluded.updated_at;
  END LOOP;
  INSERT INTO public.admin_audit_log(actor_user_id,action,entity_type,entity_id,previous_data,new_data)
  VALUES(auth.uid(),'product.tariffs_updated','tariff_settings',_product,before_value,_prices);
END $function$;
REVOKE ALL ON FUNCTION public.admin_save_product_tariffs(text,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_save_product_tariffs(text,jsonb) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_save_product_retention(_product text, _values jsonb)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE k text; v jsonb; n numeric; before_value jsonb; hi integer;
BEGIN
  IF NOT public.is_admin(auth.uid()) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
  IF _product NOT IN ('create_card','live_card','pvg') OR jsonb_typeof(_values)<>'object' OR _values='{}'::jsonb THEN RAISE EXCEPTION 'invalid'; END IF;
  SELECT jsonb_object_agg(key,value) INTO before_value FROM public.product_retention_settings WHERE product=_product;
  FOR k,v IN SELECT * FROM jsonb_each(_values) LOOP
    IF k NOT IN ('drafts_days','temporary_days','delivered_days','delivery_safety_hours') THEN RAISE EXCEPTION 'invalid'; END IF;
    IF jsonb_typeof(v)='null' THEN
      UPDATE public.product_retention_settings SET value=NULL,updated_by=auth.uid(),updated_at=now() WHERE product=_product AND key=k;
      CONTINUE;
    END IF;
    IF jsonb_typeof(v)<>'number' THEN RAISE EXCEPTION 'invalid'; END IF;
    n := (v::text)::numeric;
    hi := 3650;
    IF k = 'delivery_safety_hours' THEN hi := 720; END IF;
    IF trunc(n)<>n OR n<1 OR n>hi THEN RAISE EXCEPTION 'invalid'; END IF;
    UPDATE public.product_retention_settings SET value=n::integer,updated_by=auth.uid(),updated_at=now() WHERE product=_product AND key=k;
  END LOOP;
  INSERT INTO public.admin_audit_log(actor_user_id,action,entity_type,entity_id,previous_data,new_data)
  VALUES(auth.uid(),'product.retention_updated','product_retention_settings',_product,before_value,_values);
END $function$;
REVOKE ALL ON FUNCTION public.admin_save_product_retention(text,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_save_product_retention(text,jsonb) TO authenticated, service_role;