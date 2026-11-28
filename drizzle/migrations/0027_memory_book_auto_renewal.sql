CREATE TABLE public.memory_book_auto_renewals (
 book_id uuid PRIMARY KEY REFERENCES public.memory_book_projects(id) ON DELETE CASCADE,
 user_id uuid NOT NULL, enabled boolean NOT NULL DEFAULT false,
 offer_code text REFERENCES public.memory_book_storage_offers(code), quoted_price integer, max_price integer,
 consent_at timestamptz, consent_version uuid, cycle_end timestamptz, next_attempt_at timestamptz,
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 3), last_attempt_at timestamptz,
 last_success_at timestamptz,last_error text,last_charged integer,updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(NOT enabled OR (offer_code IS NOT NULL AND quoted_price>0 AND max_price>=quoted_price AND consent_at IS NOT NULL AND consent_version IS NOT NULL AND cycle_end IS NOT NULL))
);
GRANT SELECT ON public.memory_book_auto_renewals TO authenticated;
GRANT ALL ON public.memory_book_auto_renewals TO service_role;
ALTER TABLE public.memory_book_auto_renewals ENABLE ROW LEVEL SECURITY;
CREATE POLICY renewal_read ON public.memory_book_auto_renewals FOR SELECT TO authenticated USING(user_id=auth.uid() OR public.is_admin(auth.uid()));
CREATE TABLE public.memory_book_renewal_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),book_id uuid NOT NULL REFERENCES public.memory_book_projects(id) ON DELETE CASCADE,user_id uuid NOT NULL,
 kind text NOT NULL,details jsonb NOT NULL DEFAULT '{}',created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.memory_book_renewal_events TO authenticated;
GRANT ALL ON public.memory_book_renewal_events TO service_role;
ALTER TABLE public.memory_book_renewal_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY renewal_event_read ON public.memory_book_renewal_events FOR SELECT TO authenticated USING(user_id=auth.uid() OR public.is_admin(auth.uid()));
CREATE TRIGGER renewal_event_immutable BEFORE UPDATE ON public.memory_book_renewal_events FOR EACH ROW EXECUTE FUNCTION public.memory_book_extension_immutable();
CREATE TABLE public.memory_book_renewal_cycles (
 book_id uuid NOT NULL REFERENCES public.memory_book_projects(id) ON DELETE CASCADE,cycle_end timestamptz NOT NULL,
 user_id uuid NOT NULL,purchase_id uuid NOT NULL REFERENCES public.memory_book_storage_purchases(id),credits integer NOT NULL,new_expires_at timestamptz NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(book_id,cycle_end),UNIQUE(purchase_id)
);
GRANT SELECT ON public.memory_book_renewal_cycles TO authenticated;
GRANT ALL ON public.memory_book_renewal_cycles TO service_role;
ALTER TABLE public.memory_book_renewal_cycles ENABLE ROW LEVEL SECURITY;
CREATE POLICY renewal_cycle_read ON public.memory_book_renewal_cycles FOR SELECT TO authenticated USING(user_id=auth.uid() OR public.is_admin(auth.uid()));
CREATE TABLE public.memory_book_renewal_dispatch_config(id boolean PRIMARY KEY DEFAULT true CHECK(id),secret text NOT NULL,enabled boolean NOT NULL DEFAULT true);
GRANT ALL ON public.memory_book_renewal_dispatch_config TO service_role;
ALTER TABLE public.memory_book_renewal_dispatch_config ENABLE ROW LEVEL SECURITY;
INSERT INTO public.memory_book_renewal_dispatch_config(id,secret) VALUES(true,encode(gen_random_bytes(32),'hex'));
ALTER TABLE public.notification_jobs ADD COLUMN dedupe_key text, ADD COLUMN read_at timestamptz;
CREATE UNIQUE INDEX notification_jobs_dedupe ON public.notification_jobs(dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE INDEX renewal_due ON public.memory_book_auto_renewals(next_attempt_at) WHERE enabled;
CREATE FUNCTION public.memory_book_renewal_notice(_user uuid,_book uuid,_kind text,_key text,_extra jsonb DEFAULT '{}') RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
INSERT INTO public.notification_jobs(user_id,notification_type,channel,payload,status,scheduled_for,sent_at,dedupe_key)
SELECT _user,'memory_book_'||_kind,'in_app',jsonb_build_object('book_id',_book,'title',COALESCE(NULLIF(b.title,''),b.id::text),'expires_at',b.retention_expires_at,'enabled',COALESCE(r.enabled,false),'language',COALESCE(p.preferred_language,'en'))||_extra,'delivered',now(),now(),_key
FROM public.memory_book_projects b LEFT JOIN public.memory_book_auto_renewals r ON r.book_id=b.id LEFT JOIN public.profiles p ON p.id=_user WHERE b.id=_book AND b.user_id=_user
ON CONFLICT(dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
END $$;
REVOKE ALL ON FUNCTION public.memory_book_renewal_notice(uuid,uuid,text,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.memory_book_renewal_notice(uuid,uuid,text,text,jsonb) TO service_role;
CREATE FUNCTION public.save_memory_book_auto_renewal(_user uuid,_book uuid,_enabled boolean,_offer text,_price integer,_confirm boolean,_version uuid,_assets_verified boolean) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE b public.memory_book_projects%ROWTYPE;o public.memory_book_storage_offers%ROWTYPE;r public.memory_book_auto_renewals%ROWTYPE;
BEGIN
IF _enabled THEN SELECT * INTO o FROM public.memory_book_storage_offers WHERE code=_offer FOR SHARE; END IF;
SELECT * INTO b FROM public.memory_book_projects WHERE id=_book AND user_id=_user FOR UPDATE;
IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'error','not_found'); END IF;
SELECT * INTO r FROM public.memory_book_auto_renewals WHERE book_id=_book FOR UPDATE;
IF NOT _enabled THEN
IF r.enabled THEN UPDATE public.memory_book_auto_renewals SET enabled=false,next_attempt_at=NULL,updated_at=now() WHERE book_id=_book;
INSERT INTO public.memory_book_renewal_events(book_id,user_id,kind,details) VALUES(_book,_user,'cancelled',jsonb_build_object('consent_version',r.consent_version));
PERFORM public.memory_book_renewal_notice(_user,_book,'cancelled',_book::text||':cancel:'||r.consent_version::text); END IF;
RETURN jsonb_build_object('ok',true); END IF;
IF NOT COALESCE(_confirm,false) OR _version IS NULL THEN RETURN jsonb_build_object('ok',false,'error','consent_required'); END IF;
IF o.code IS NULL OR NOT o.enabled OR o.credits IS NULL OR o.credits<1 OR o.service<>'completed' OR o.duration_days<>0 OR o.duration_months NOT IN (6,12) THEN RETURN jsonb_build_object('ok',false,'error','offer_unavailable'); END IF;
IF _price IS DISTINCT FROM o.credits THEN RETURN jsonb_build_object('ok',false,'error','price_changed'); END IF;
IF b.status<>'completed' OR b.completed_at IS NULL OR b.retention_expires_at IS NULL OR b.retention_expires_at<=now() THEN RETURN jsonb_build_object('ok',false,'error','expired'); END IF;
IF NOT EXISTS(SELECT 1 FROM public.memory_book_storage_purchases WHERE book_id=b.id AND user_id=_user AND service='completed' AND credits>0 AND new_expires_at>now()) THEN RETURN jsonb_build_object('ok',false,'error','paid_storage_required'); END IF;
IF NOT COALESCE(_assets_verified,false) THEN RETURN jsonb_build_object('ok',false,'error','assets_unavailable'); END IF;
IF r.consent_version=_version THEN
IF r.enabled AND r.offer_code=_offer AND r.max_price=_price THEN RETURN jsonb_build_object('ok',true,'repeated',true); END IF;
RETURN jsonb_build_object('ok',false,'error','consent_required'); END IF;
INSERT INTO public.memory_book_auto_renewals(book_id,user_id,enabled,offer_code,quoted_price,max_price,consent_at,consent_version,cycle_end,next_attempt_at)
VALUES(_book,_user,true,_offer,o.credits,o.credits,now(),_version,b.retention_expires_at,GREATEST(now(),b.retention_expires_at-interval '24 hours'))
ON CONFLICT(book_id) DO UPDATE SET user_id=excluded.user_id,enabled=true,offer_code=excluded.offer_code,quoted_price=excluded.quoted_price,max_price=excluded.max_price,consent_at=now(),consent_version=_version,cycle_end=excluded.cycle_end,next_attempt_at=excluded.next_attempt_at,last_error=NULL,updated_at=now(),attempts=CASE WHEN memory_book_auto_renewals.cycle_end=excluded.cycle_end THEN memory_book_auto_renewals.attempts ELSE 0 END;
INSERT INTO public.memory_book_renewal_events(book_id,user_id,kind,details) VALUES(_book,_user,'consent',jsonb_build_object('offer',_offer,'quoted_price',o.credits,'max_price',o.credits,'consent_version',_version,'cycle_end',b.retention_expires_at));
RETURN jsonb_build_object('ok',true);
END $$;
REVOKE ALL ON FUNCTION public.save_memory_book_auto_renewal(uuid,uuid,boolean,text,integer,boolean,uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.save_memory_book_auto_renewal(uuid,uuid,boolean,text,integer,boolean,uuid,boolean) TO service_role;
CREATE FUNCTION public.renew_memory_book_storage(_book uuid,_cycle timestamptz,_version uuid,_assets_verified boolean) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r public.memory_book_auto_renewals%ROWTYPE;b public.memory_book_projects%ROWTYPE;o public.memory_book_storage_offers%ROWTYPE;w public.credit_wallets%ROWTYPE;c public.memory_book_renewal_cycles%ROWTYPE;result jsonb;err text;available integer;key text;pid uuid;
BEGIN
SELECT * INTO c FROM public.memory_book_renewal_cycles WHERE book_id=_book AND cycle_end=_cycle;
IF FOUND THEN RETURN jsonb_build_object('ok',true,'repeated',true,'expires_at',c.new_expires_at,'charged',0); END IF;
SELECT * INTO r FROM public.memory_book_auto_renewals WHERE book_id=_book;
SELECT * INTO o FROM public.memory_book_storage_offers WHERE code=r.offer_code FOR SHARE;
SELECT * INTO b FROM public.memory_book_projects WHERE id=_book FOR UPDATE;
SELECT * INTO r FROM public.memory_book_auto_renewals WHERE book_id=_book FOR UPDATE;
SELECT * INTO c FROM public.memory_book_renewal_cycles WHERE book_id=_book AND cycle_end=_cycle;
IF FOUND THEN RETURN jsonb_build_object('ok',true,'repeated',true,'expires_at',c.new_expires_at,'charged',0); END IF;
IF r.book_id IS NULL OR NOT r.enabled OR r.consent_version IS DISTINCT FROM _version OR r.offer_code IS DISTINCT FROM o.code OR r.cycle_end IS DISTINCT FROM _cycle THEN RETURN jsonb_build_object('ok',false,'error','stale'); END IF;
IF b.retention_expires_at IS DISTINCT FROM _cycle THEN
UPDATE public.memory_book_auto_renewals SET cycle_end=b.retention_expires_at,next_attempt_at=b.retention_expires_at-interval '24 hours',attempts=0,last_error=NULL WHERE book_id=_book;
RETURN jsonb_build_object('ok',false,'error','stale'); END IF;
IF r.attempts>=3 OR r.next_attempt_at IS NULL OR r.next_attempt_at>now() THEN RETURN jsonb_build_object('ok',false,'error','not_due'); END IF;
IF b.user_id IS DISTINCT FROM r.user_id OR b.status<>'completed' OR b.completed_at IS NULL OR r.consent_at IS NULL OR r.consent_at>=_cycle OR _cycle<now()-interval '24 hours' THEN err:='expired';
ELSIF NOT EXISTS(SELECT 1 FROM public.memory_book_storage_purchases WHERE book_id=_book AND user_id=r.user_id AND service='completed' AND credits>0 AND new_expires_at>=_cycle) THEN err:='paid_storage_required';
ELSIF o.code IS NULL OR NOT o.enabled OR o.credits IS NULL OR o.credits<1 OR o.service<>'completed' OR o.duration_days<>0 OR o.duration_months NOT IN(6,12) THEN err:='offer_unavailable';
ELSIF o.credits>r.max_price THEN err:='price_changed';
ELSIF NOT COALESCE(_assets_verified,false) THEN err:='assets_unavailable'; END IF;
IF err IS NULL THEN
SELECT * INTO w FROM public.credit_wallets WHERE user_id=r.user_id FOR UPDATE;
available:=GREATEST(0,COALESCE(w.balance,0)+COALESCE(w.purchased_balance,0)-COALESCE(w.reserved,0));
IF w.id IS NULL OR available<o.credits THEN err:='insufficient_credits'; END IF; END IF;
UPDATE public.memory_book_auto_renewals SET attempts=attempts+1,last_attempt_at=now(),updated_at=now() WHERE book_id=_book;
IF err IS NULL THEN
key:='auto:'||_book::text||':'||extract(epoch FROM _cycle)::text;
result:=public.purchase_memory_book_storage(r.user_id,_book,o.code,o.credits,key,true);
IF (result->>'ok')::boolean IS DISTINCT FROM true THEN err:=COALESCE(result->>'error','failed'); ELSE
SELECT id INTO pid FROM public.memory_book_storage_purchases WHERE user_id=r.user_id AND purchase_key=key;
INSERT INTO public.memory_book_renewal_cycles(book_id,cycle_end,user_id,purchase_id,credits,new_expires_at) VALUES(_book,_cycle,r.user_id,pid,o.credits,(result->>'expires_at')::timestamptz);
UPDATE public.memory_book_auto_renewals SET cycle_end=(result->>'expires_at')::timestamptz,next_attempt_at=(result->>'expires_at')::timestamptz-interval '24 hours',attempts=0,last_success_at=now(),last_error=NULL,last_charged=o.credits WHERE book_id=_book;
INSERT INTO public.memory_book_renewal_events(book_id,user_id,kind,details) VALUES(_book,r.user_id,'success',jsonb_build_object('cycle_end',_cycle,'purchase_id',pid,'credits',o.credits,'expires_at',result->>'expires_at'));
PERFORM public.memory_book_renewal_notice(r.user_id,_book,'success',key||':success',jsonb_build_object('price',o.credits,'balance',result->'balance'));
RETURN result; END IF; END IF;
UPDATE public.memory_book_auto_renewals SET last_error=err,next_attempt_at=CASE WHEN err IN('insufficient_credits','assets_unavailable','failed') AND attempts<3 THEN now()+interval '1 hour' ELSE NULL END WHERE book_id=_book;
INSERT INTO public.memory_book_renewal_events(book_id,user_id,kind,details) VALUES(_book,r.user_id,err,jsonb_build_object('cycle_end',_cycle,'price',o.credits,'balance',available));
PERFORM public.memory_book_renewal_notice(r.user_id,_book,err,_book::text||':'||_cycle::text||':'||err,jsonb_build_object('price',o.credits,'balance',available));
RETURN jsonb_build_object('ok',false,'error',err,'price',o.credits,'balance',available);
END $$;
REVOKE ALL ON FUNCTION public.renew_memory_book_storage(uuid,timestamptz,uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.renew_memory_book_storage(uuid,timestamptz,uuid,boolean) TO service_role;
CREATE FUNCTION public.memory_book_storage_reminders() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE b record;n integer;total integer:=0;
BEGIN
FOR b IN SELECT p.id,p.user_id,p.retention_expires_at,COALESCE(r.enabled,false) enabled,o.credits FROM public.memory_book_projects p LEFT JOIN public.memory_book_auto_renewals r ON r.book_id=p.id LEFT JOIN public.memory_book_storage_offers o ON o.code=r.offer_code AND o.enabled WHERE p.status='completed' AND p.retention_expires_at>now() AND p.retention_expires_at<=now()+interval '14 days' AND EXISTS(SELECT 1 FROM public.memory_book_storage_purchases s WHERE s.book_id=p.id AND s.user_id=p.user_id AND s.service='completed' AND s.credits>0 AND s.new_expires_at>now()) LIMIT 200 LOOP
n:=CASE WHEN b.retention_expires_at<=now()+interval '3 days' THEN 3 WHEN b.retention_expires_at<=now()+interval '7 days' THEN 7 ELSE 14 END;
PERFORM public.memory_book_renewal_notice(b.user_id,b.id,'reminder',b.id::text||':'||b.retention_expires_at::text||':reminder:'||n,jsonb_build_object('days',n,'price',b.credits));total:=total+1;
END LOOP;RETURN total;
END $$;
REVOKE ALL ON FUNCTION public.memory_book_storage_reminders() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.memory_book_storage_reminders() TO service_role;
CREATE FUNCTION public.read_memory_book_notice(_id uuid) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=public AS $$ UPDATE public.notification_jobs SET read_at=now() WHERE id=_id AND user_id=auth.uid() AND channel='in_app' $$;
REVOKE ALL ON FUNCTION public.read_memory_book_notice(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.read_memory_book_notice(uuid) TO authenticated;