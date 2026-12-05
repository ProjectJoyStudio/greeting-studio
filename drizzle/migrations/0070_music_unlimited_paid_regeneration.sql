ALTER TABLE public.music_generation_operations ADD COLUMN IF NOT EXISTS price_snapshot integer, ADD COLUMN IF NOT EXISTS is_repeat boolean, ADD COLUMN IF NOT EXISTS sequence_no integer;
COMMENT ON COLUMN public.music_generation_operations.price_snapshot IS 'Credits charged at confirmation; later tariff edits never change it.';

CREATE OR REPLACE FUNCTION public.begin_product_music_generation(_user_id uuid, _product text, _order_id uuid, _request_key uuid, _request jsonb, _providers jsonb, _expected_price integer)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$ DECLARE op public.music_generation_operations%ROWTYPE; w public.credit_wallets%ROWTYPE; p integer; first_p integer; repeat_p integer; dur integer; charge uuid; k text; state jsonb; tariff_product text; rep boolean; seq integer; BEGIN
IF _product NOT IN ('create_card','live_cards','memory_book') THEN RAISE EXCEPTION 'music_product_not_supported'; END IF;
PERFORM pg_advisory_xact_lock(hashtextextended(_product||_order_id::text,0));
SELECT * INTO op FROM public.music_generation_operations WHERE owner_user_id=_user_id AND request_key=_request_key;
IF FOUND THEN IF op.product<>_product OR op.product_order_id IS DISTINCT FROM _order_id OR op.request IS DISTINCT FROM _request THEN RAISE EXCEPTION 'idempotency_conflict'; END IF; RETURN op.id; END IF;
state:=public.music_order_state(_user_id,_product,_order_id); IF coalesce((state->>'closed')::boolean,true) THEN RAISE EXCEPTION 'order_not_open'; END IF;
IF NOT EXISTS(SELECT 1 FROM public.music_runtime_state WHERE id AND generation_enabled AND customer_enabled AND dispatch_enabled) THEN RAISE EXCEPTION 'music_processing_not_activated'; END IF;
IF _request->>'kind' NOT IN ('instrumental','vocal') OR jsonb_array_length(_providers)<1 OR (_request->>'kind'='vocal' AND coalesce(_request->>'lyrics','')='') THEN RAISE EXCEPTION 'music_unavailable'; END IF;
tariff_product:=CASE WHEN _product='live_cards' THEN 'live_card' ELSE _product END; k:='music_'||(_request->>'kind')||'_';
first_p:=public.product_tariff(tariff_product,k||'credits'); repeat_p:=public.product_tariff(tariff_product,k||'repeat_credits'); dur:=public.product_tariff(tariff_product,k||'max_seconds');
IF public.product_tariff(tariff_product,k||'enabled') IS DISTINCT FROM 1 OR first_p IS NULL OR repeat_p IS NULL OR dur IS NULL THEN RAISE EXCEPTION 'music_tariff_unavailable'; END IF;
rep:=EXISTS(SELECT 1 FROM public.music_generation_operations WHERE product=_product AND product_order_id=_order_id AND origin='customer' AND request->>'kind'=_request->>'kind' AND status<>'failed');
p:=CASE WHEN rep THEN repeat_p ELSE first_p END;
IF p IS DISTINCT FROM _expected_price THEN RAISE EXCEPTION 'price_changed'; END IF;
IF (_request->>'seconds')::numeric<=0 OR (_request->>'seconds')::numeric>dur THEN RAISE EXCEPTION 'music_duration_limit'; END IF;
SELECT count(*)+1 INTO seq FROM public.music_generation_operations WHERE product=_product AND product_order_id=_order_id AND origin='customer';
SELECT * INTO w FROM public.credit_wallets WHERE user_id=_user_id FOR UPDATE; IF NOT FOUND OR w.balance<p THEN RAISE EXCEPTION 'insufficient_credits'; END IF;
UPDATE public.credit_wallets SET balance=balance-p,lifetime_spent=lifetime_spent+p WHERE id=w.id;
IF p>0 THEN INSERT INTO public.credit_transactions(wallet_id,user_id,txn_type,amount,balance_after,source,reference_id,description,metadata) VALUES(w.id,_user_id,'order_charge',-p,w.balance-p,'product_music_charge',_request_key::text,'Product music',jsonb_build_object('product',_product,'order_id',_order_id,'repeat',rep,'sequence',seq)) RETURNING id INTO charge; END IF;
INSERT INTO public.music_generation_operations(owner_user_id,origin,product,product_order_id,order_id,request_key,request,provider_order,charge_txn_id,price_snapshot,is_repeat,sequence_no) VALUES(_user_id,'customer',_product,_order_id,CASE WHEN _product='create_card' THEN _order_id ELSE NULL END,_request_key,_request,_providers,charge,p,rep,seq) RETURNING id INTO charge; RETURN charge; END $function$;

CREATE OR REPLACE FUNCTION public.admin_save_product_music_pricing(_product text, _kind text, _price integer, _repeat_price integer, _seconds integer, _enabled boolean)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$ DECLARE previous jsonb; k text; p text; BEGIN
IF NOT(public.has_role(auth.uid(),'admin') OR public.has_role(auth.uid(),'super_admin')) THEN RAISE EXCEPTION 'forbidden'; END IF;
IF _product NOT IN ('create_card','live_cards','memory_book') OR _kind NOT IN ('instrumental','vocal') OR _price<0 OR _repeat_price<0 OR _price>10000 OR _repeat_price>10000 OR _seconds<1 OR _seconds>3600 OR (_enabled AND (_price IS NULL OR _repeat_price IS NULL OR _seconds IS NULL)) THEN RAISE EXCEPTION 'invalid_music_tariff'; END IF;
p:=CASE WHEN _product='live_cards' THEN 'live_card' ELSE _product END; k:='music_'||_kind||'_';
SELECT jsonb_object_agg(key,credits) INTO previous FROM public.tariff_settings WHERE product=p AND key LIKE k||'%';
IF _price IS NOT NULL THEN INSERT INTO public.tariff_settings(product,key,credits,updated_by) VALUES(p,k||'credits',_price,auth.uid()) ON CONFLICT(product,key) DO UPDATE SET credits=excluded.credits,updated_by=excluded.updated_by,updated_at=now(); END IF;
IF _repeat_price IS NOT NULL THEN INSERT INTO public.tariff_settings(product,key,credits,updated_by) VALUES(p,k||'repeat_credits',_repeat_price,auth.uid()) ON CONFLICT(product,key) DO UPDATE SET credits=excluded.credits,updated_by=excluded.updated_by,updated_at=now(); END IF;
IF _seconds IS NOT NULL THEN INSERT INTO public.tariff_settings(product,key,credits,updated_by) VALUES(p,k||'max_seconds',_seconds,auth.uid()) ON CONFLICT(product,key) DO UPDATE SET credits=excluded.credits,updated_by=excluded.updated_by,updated_at=now(); END IF;
INSERT INTO public.tariff_settings(product,key,credits,updated_by) VALUES(p,k||'enabled',CASE WHEN _enabled THEN 1 ELSE 0 END,auth.uid()) ON CONFLICT(product,key) DO UPDATE SET credits=excluded.credits,updated_by=excluded.updated_by,updated_at=now();
INSERT INTO public.admin_audit_log(actor_user_id,action,entity_type,entity_id,previous_data,new_data) VALUES(auth.uid(),'music.tariffs_updated','tariff_settings',p,previous,jsonb_build_object('kind',_kind,'price',_price,'repeat_price',_repeat_price,'seconds',_seconds,'enabled',_enabled)); END $function$;
REVOKE EXECUTE ON FUNCTION public.admin_save_product_music_pricing(text,text,integer,integer,integer,boolean) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.admin_save_product_music_pricing(text,text,integer,integer,integer,boolean) TO authenticated, service_role;
COMMENT ON FUNCTION public.admin_save_product_music_tariffs(text,text,integer,integer,integer,boolean) IS 'DEPRECATED: replaced by admin_save_product_music_pricing; per-order attempt limits are no longer enforced.';