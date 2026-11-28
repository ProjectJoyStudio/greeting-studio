INSERT INTO public.memory_book_storage_offers(code,service,duration_days,duration_months,credits,enabled,sort_order) VALUES ('completed_half_year','completed',0,6,NULL,false,25) ON CONFLICT(code) DO NOTHING;
CREATE TABLE public.memory_book_admin_extensions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),request_key uuid NOT NULL UNIQUE,actor_user_id uuid NOT NULL,user_id uuid NOT NULL,book_id uuid NOT NULL,service text NOT NULL CHECK(service IN ('working','completed')),previous_expires_at timestamptz NOT NULL,new_expires_at timestamptz NOT NULL,duration_days integer NOT NULL,duration_months integer NOT NULL,reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 500),kind text NOT NULL DEFAULT 'free_admin_extension' CHECK(kind='free_admin_extension'),created_at timestamptz NOT NULL DEFAULT now(),CHECK(new_expires_at>previous_expires_at));
GRANT SELECT ON public.memory_book_admin_extensions TO authenticated;
GRANT ALL ON public.memory_book_admin_extensions TO service_role;
ALTER TABLE public.memory_book_admin_extensions ENABLE ROW LEVEL SECURITY;
CREATE POLICY extension_read ON public.memory_book_admin_extensions FOR SELECT TO authenticated USING(user_id=auth.uid() OR public.is_admin(auth.uid()));
CREATE FUNCTION public.memory_book_extension_immutable() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$ BEGIN RAISE EXCEPTION 'immutable_admin_extension' USING ERRCODE='42501'; END $$;
CREATE TRIGGER immutable_extension BEFORE UPDATE OR DELETE ON public.memory_book_admin_extensions FOR EACH ROW EXECUTE FUNCTION public.memory_book_extension_immutable();
CREATE FUNCTION public.admin_extend_memory_book(_actor uuid,_book uuid,_request uuid,_period text,_reason text,_confirm boolean,_expected timestamptz,_assets_verified boolean) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE b public.memory_book_projects%ROWTYPE; prior public.memory_book_admin_extensions%ROWTYPE; old_date timestamptz; new_date timestamptz; d integer:=0; m integer:=0; svc text;
BEGIN
IF NOT public.is_admin(_actor) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
IF _request IS NULL OR _period NOT IN ('week','month','half_year','year') OR length(trim(COALESCE(_reason,''))) NOT BETWEEN 3 AND 500 THEN RETURN jsonb_build_object('ok',false,'error','invalid'); END IF;
PERFORM pg_advisory_xact_lock(hashtextextended(_request::text,0));
SELECT * INTO prior FROM public.memory_book_admin_extensions WHERE request_key=_request;
IF FOUND THEN
IF (prior.actor_user_id,prior.book_id,prior.reason) IS DISTINCT FROM (_actor,_book,trim(_reason)) OR (_period='week' AND prior.duration_days<>7) OR (_period='month' AND prior.duration_months<>1) OR (_period='half_year' AND prior.duration_months<>6) OR (_period='year' AND prior.duration_months<>12) THEN RETURN jsonb_build_object('ok',false,'error','request_conflict'); END IF;
RETURN jsonb_build_object('ok',true,'repeated',true,'previous',prior.previous_expires_at,'expiresAt',prior.new_expires_at); END IF;
SELECT * INTO b FROM public.memory_book_projects WHERE id=_book FOR UPDATE;
IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'error','not_found'); END IF;
IF b.status NOT IN ('active','completed') THEN RETURN jsonb_build_object('ok',false,'error','unsafe_state'); END IF;
svc:=CASE WHEN b.status='completed' THEN 'completed' ELSE 'working' END;
IF svc='working' AND _period NOT IN ('week','month') THEN RETURN jsonb_build_object('ok',false,'error','invalid'); END IF;
old_date:=CASE WHEN svc='completed' THEN b.retention_expires_at ELSE b.expires_at END;
IF old_date IS NULL OR old_date<=now() THEN RETURN jsonb_build_object('ok',false,'error','expired'); END IF;
IF svc='completed' AND (NOT COALESCE(_assets_verified,false) OR EXISTS(SELECT 1 FROM public.memory_book_storage_operations WHERE book_id=b.id AND (activated_at IS NULL OR emergency_until>now() OR stage NOT IN ('cleanup_pending','cleanup_completed','cleanup_running','cleanup_failed')))) THEN RETURN jsonb_build_object('ok',false,'error','assets_unavailable'); END IF;
CASE _period WHEN 'week' THEN d:=7; WHEN 'month' THEN m:=1; WHEN 'half_year' THEN m:=6; WHEN 'year' THEN m:=12; END CASE;
new_date:=GREATEST(old_date,now())+make_interval(months=>m,days=>d);
IF NOT COALESCE(_confirm,false) THEN RETURN jsonb_build_object('ok',true,'previous',old_date,'expiresAt',new_date,'service',svc); END IF;
IF _expected IS DISTINCT FROM old_date THEN RETURN jsonb_build_object('ok',false,'error','date_changed'); END IF;
IF svc='working' THEN UPDATE public.memory_book_projects SET expires_at=new_date,updated_at=now() WHERE id=b.id; ELSE UPDATE public.memory_book_projects SET retention_expires_at=new_date,updated_at=now() WHERE id=b.id; END IF;
INSERT INTO public.memory_book_admin_extensions(request_key,actor_user_id,user_id,book_id,service,previous_expires_at,new_expires_at,duration_days,duration_months,reason) VALUES(_request,_actor,b.user_id,b.id,svc,old_date,new_date,d,m,trim(_reason));
INSERT INTO public.admin_audit_log(actor_user_id,action,entity_type,entity_id,previous_data,new_data) VALUES(_actor,'memory_book.access_extended','memory_book',b.id,jsonb_build_object('expiresAt',old_date),jsonb_build_object('customerId',b.user_id,'administratorId',_actor,'previous',old_date,'expiresAt',new_date,'durationDays',d,'durationMonths',m,'reason',trim(_reason),'kind','free_admin_extension','requestKey',_request));
RETURN jsonb_build_object('ok',true,'previous',old_date,'expiresAt',new_date,'service',svc);
END $$;
REVOKE ALL ON FUNCTION public.admin_extend_memory_book(uuid,uuid,uuid,text,text,boolean,timestamptz,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_extend_memory_book(uuid,uuid,uuid,text,text,boolean,timestamptz,boolean) TO service_role;
CREATE FUNCTION public.admin_save_memory_book_tariffs(_prices jsonb) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE k text; v jsonb; before_value jsonb;
BEGIN
IF NOT public.is_admin(auth.uid()) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
IF jsonb_typeof(_prices)<>'object' OR _prices='{}'::jsonb THEN RAISE EXCEPTION 'invalid'; END IF;
SELECT jsonb_object_agg(key,credits) INTO before_value FROM public.tariff_settings WHERE product='memory_book';
FOR k,v IN SELECT * FROM jsonb_each(_prices) LOOP
IF k NOT IN ('package_mb_5','package_mb_10','package_mb_15','extra_leaf_standard','extra_leaf_video','improve_pack') OR jsonb_typeof(v)<>'number' OR (v::text)::numeric NOT BETWEEN 0 AND 100000 OR trunc((v::text)::numeric)<>(v::text)::numeric THEN RAISE EXCEPTION 'invalid'; END IF;
INSERT INTO public.tariff_settings(product,key,credits,updated_by,updated_at) VALUES('memory_book',k,(v::text)::integer,auth.uid(),now()) ON CONFLICT(product,key) DO UPDATE SET credits=excluded.credits,updated_by=excluded.updated_by,updated_at=excluded.updated_at;
END LOOP;
INSERT INTO public.admin_audit_log(actor_user_id,action,entity_type,previous_data,new_data) VALUES(auth.uid(),'memory_book.tariffs_updated','tariff_settings',before_value,_prices);
END $$;
REVOKE ALL ON FUNCTION public.admin_save_memory_book_tariffs(jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.admin_save_memory_book_tariffs(jsonb) TO authenticated;
CREATE FUNCTION public.admin_save_memory_book_offer(_code text,_credits integer,_enabled boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE b public.memory_book_storage_offers%ROWTYPE;
BEGIN
IF NOT public.is_super_admin(auth.uid()) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
IF (_credits IS NOT NULL AND _credits NOT BETWEEN 1 AND 100000) OR (_enabled AND _credits IS NULL) THEN RAISE EXCEPTION 'invalid'; END IF;
SELECT * INTO b FROM public.memory_book_storage_offers WHERE code=_code FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;
UPDATE public.memory_book_storage_offers SET credits=_credits,enabled=_enabled,updated_at=now(),updated_by=auth.uid() WHERE code=_code;
INSERT INTO public.memory_book_storage_offer_audit(code,old_credits,new_credits,old_enabled,new_enabled,changed_by) VALUES(_code,b.credits,_credits,b.enabled,_enabled,auth.uid());
INSERT INTO public.admin_audit_log(actor_user_id,action,entity_type,previous_data,new_data) VALUES(auth.uid(),'memory_book.offer_updated','memory_book_storage_offers',to_jsonb(b),jsonb_build_object('code',_code,'credits',_credits,'enabled',_enabled));
END $$;
REVOKE ALL ON FUNCTION public.admin_save_memory_book_offer(text,integer,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.admin_save_memory_book_offer(text,integer,boolean) TO authenticated;
CREATE FUNCTION public.admin_save_memory_book_retention(_days integer) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE old_value jsonb;
BEGIN
IF NOT public.is_admin(auth.uid()) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
IF _days IS NULL OR _days NOT BETWEEN 1 AND 3650 THEN RAISE EXCEPTION 'invalid'; END IF;
SELECT value INTO old_value FROM public.app_settings WHERE key='memory_book.completed_retention_days' FOR UPDATE;
INSERT INTO public.app_settings(key,value,updated_by,updated_at) VALUES('memory_book.completed_retention_days',to_jsonb(_days),auth.uid(),now()) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_by=excluded.updated_by,updated_at=excluded.updated_at;
INSERT INTO public.admin_audit_log(actor_user_id,action,entity_type,previous_data,new_data) VALUES(auth.uid(),'memory_book.default_retention_updated','app_settings',old_value,to_jsonb(_days));
END $$;
REVOKE ALL ON FUNCTION public.admin_save_memory_book_retention(integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.admin_save_memory_book_retention(integer) TO authenticated;