CREATE TABLE public.memory_book_recovery_settings (
 id boolean PRIMARY KEY DEFAULT true CHECK(id), reserve_enabled boolean NOT NULL DEFAULT false,
 deletion_enabled boolean NOT NULL DEFAULT false, deletion_paused boolean NOT NULL DEFAULT true,
 restoration_enabled boolean NOT NULL DEFAULT false, restoration_credits integer CHECK(restoration_credits BETWEEN 1 AND 100000),
 version integer NOT NULL DEFAULT 0, updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(NOT restoration_enabled OR restoration_credits IS NOT NULL)
);
GRANT SELECT ON public.memory_book_recovery_settings TO authenticated;
GRANT ALL ON public.memory_book_recovery_settings TO service_role;
ALTER TABLE public.memory_book_recovery_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY recovery_settings_read ON public.memory_book_recovery_settings FOR SELECT TO authenticated USING(true);
INSERT INTO public.memory_book_recovery_settings(id) VALUES(true);
CREATE TABLE public.memory_book_recovery (
 book_id uuid PRIMARY KEY REFERENCES public.memory_book_projects(id) ON DELETE CASCADE,user_id uuid NOT NULL,
 state text NOT NULL DEFAULT 'active' CHECK(state IN('active','reserve','deleting','deleted','review')),
 effective_expires_at timestamptz, reserve_started_at timestamptz,reserve_until timestamptz,
 protected boolean NOT NULL DEFAULT false, protection_reason text, deletion_approved boolean NOT NULL DEFAULT false,
 disposable boolean NOT NULL DEFAULT false, lease_token uuid,lease_until timestamptz,
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 6),next_attempt_at timestamptz,
 last_error text, inventory jsonb NOT NULL DEFAULT '[]', inventory_ready boolean NOT NULL DEFAULT false,
 deleted_at timestamptz,updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(reserve_until IS NULL OR reserve_until=reserve_started_at+interval '720 hours')
);
GRANT SELECT ON public.memory_book_recovery TO authenticated;
GRANT ALL ON public.memory_book_recovery TO service_role;
ALTER TABLE public.memory_book_recovery ENABLE ROW LEVEL SECURITY;
CREATE POLICY recovery_read ON public.memory_book_recovery FOR SELECT TO authenticated USING(user_id=auth.uid() OR public.is_admin(auth.uid()));
CREATE TABLE public.memory_book_recovery_protections(book_id uuid PRIMARY KEY,reason text NOT NULL);
GRANT SELECT ON public.memory_book_recovery_protections TO authenticated;
GRANT ALL ON public.memory_book_recovery_protections TO service_role;
ALTER TABLE public.memory_book_recovery_protections ENABLE ROW LEVEL SECURITY;
CREATE POLICY permanent_protection_read ON public.memory_book_recovery_protections FOR SELECT TO authenticated USING(public.is_admin(auth.uid()));
INSERT INTO public.memory_book_recovery_protections VALUES('8ce42f28-414a-4c21-ae45-3eddaf2d418a','Protected family book'),('cb891cbc-a2b6-4fd1-b530-ecb4a41332f3','Protected completed test book');
CREATE TABLE public.memory_book_recovery_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),book_id uuid,user_id uuid,actor_id uuid,kind text NOT NULL,details jsonb NOT NULL DEFAULT '{}',created_at timestamptz NOT NULL DEFAULT now());
GRANT SELECT ON public.memory_book_recovery_events TO authenticated;
GRANT ALL ON public.memory_book_recovery_events TO service_role;
ALTER TABLE public.memory_book_recovery_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY recovery_event_read ON public.memory_book_recovery_events FOR SELECT TO authenticated USING(user_id=auth.uid() OR public.is_admin(auth.uid()));
CREATE TRIGGER recovery_events_immutable BEFORE UPDATE OR DELETE ON public.memory_book_recovery_events FOR EACH ROW EXECUTE FUNCTION public.memory_book_extension_immutable();
CREATE TABLE public.memory_book_restorations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),book_id uuid NOT NULL REFERENCES public.memory_book_projects(id),user_id uuid NOT NULL,
 request_key uuid NOT NULL,offer_code text NOT NULL REFERENCES public.memory_book_storage_offers(code),
 quoted_fee integer NOT NULL,quoted_storage integer NOT NULL,consent_at timestamptz NOT NULL DEFAULT now(),
 state text NOT NULL DEFAULT 'checking' CHECK(state IN('checking','failed','completed')),
 lease_until timestamptz NOT NULL DEFAULT now()+interval '10 minutes', verified_at timestamptz,
 result jsonb,last_error text,created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(user_id,request_key)
);
GRANT SELECT ON public.memory_book_restorations TO authenticated;
GRANT ALL ON public.memory_book_restorations TO service_role;
ALTER TABLE public.memory_book_restorations ENABLE ROW LEVEL SECURITY;
CREATE POLICY restoration_read ON public.memory_book_restorations FOR SELECT TO authenticated USING(user_id=auth.uid() OR public.is_admin(auth.uid()));
CREATE TABLE public.memory_book_deletion_objects (
 book_id uuid NOT NULL REFERENCES public.memory_book_projects(id),object_key text NOT NULL,provider text NOT NULL CHECK(provider IN('r2','b2')),
 state text NOT NULL DEFAULT 'intent' CHECK(state IN('intent','verified_absent','retry','not_verified','protected')),
 versions jsonb NOT NULL DEFAULT '[]',attempts integer NOT NULL DEFAULT 0,last_error text,verified_at timestamptz,
 PRIMARY KEY(book_id,object_key,provider)
);
GRANT SELECT ON public.memory_book_deletion_objects TO authenticated;
GRANT ALL ON public.memory_book_deletion_objects TO service_role;
ALTER TABLE public.memory_book_deletion_objects ENABLE ROW LEVEL SECURITY;
CREATE POLICY deletion_admin_read ON public.memory_book_deletion_objects FOR SELECT TO authenticated USING(public.is_admin(auth.uid()));
CREATE FUNCTION public.memory_book_effective_expiration(_book uuid) RETURNS timestamptz LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT max(deadline) FROM (
 SELECT retention_expires_at deadline FROM public.memory_book_projects WHERE id=_book AND status='completed'
 UNION ALL SELECT new_expires_at FROM public.memory_book_storage_purchases s JOIN public.memory_book_projects b ON b.id=s.book_id AND b.user_id=s.user_id WHERE s.book_id=_book AND s.service='completed' AND s.credits>0
 UNION ALL SELECT new_expires_at FROM public.memory_book_admin_extensions e JOIN public.memory_book_projects b ON b.id=e.book_id AND b.user_id=e.user_id WHERE e.book_id=_book AND e.service='completed'
 UNION ALL SELECT c.new_expires_at FROM public.memory_book_renewal_cycles c JOIN public.memory_book_projects b ON b.id=c.book_id AND b.user_id=c.user_id WHERE c.book_id=_book
 ) x
$$;
REVOKE ALL ON FUNCTION public.memory_book_effective_expiration(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.memory_book_effective_expiration(uuid) TO service_role;
CREATE FUNCTION public.memory_book_lifecycle_access(_book uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT jsonb_build_object('allowed',CASE WHEN b.status='completed' THEN COALESCE(r.state,'active')='active' AND public.memory_book_effective_expiration(b.id)>now() ELSE b.status='active' AND b.expires_at>now() END,'expires_at',public.memory_book_effective_expiration(b.id),'state',COALESCE(r.state,'active')) FROM public.memory_book_projects b LEFT JOIN public.memory_book_recovery r ON r.book_id=b.id WHERE b.id=_book
$$;
REVOKE ALL ON FUNCTION public.memory_book_lifecycle_access(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.memory_book_lifecycle_access(uuid) TO service_role;
CREATE FUNCTION public.guard_memory_book_recovery_deadline() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 IF NEW.retention_expires_at IS DISTINCT FROM OLD.retention_expires_at AND EXISTS(SELECT 1 FROM public.memory_book_recovery WHERE book_id=OLD.id AND state IN('reserve','deleting','deleted','review')) AND COALESCE(current_setting('app.memory_book_restoring',true),'')<>OLD.id::text THEN RAISE EXCEPTION 'recovery_required'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER memory_book_recovery_deadline BEFORE UPDATE ON public.memory_book_projects FOR EACH ROW EXECUTE FUNCTION public.guard_memory_book_recovery_deadline();
CREATE FUNCTION public.enter_memory_book_reserve(_book uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE b public.memory_book_projects%ROWTYPE;r public.memory_book_recovery%ROWTYPE;s public.memory_book_recovery_settings%ROWTYPE;deadline timestamptz;
BEGIN
 SELECT * INTO b FROM public.memory_book_projects WHERE id=_book FOR UPDATE;
 IF b.id IS NULL OR b.status<>'completed' OR b.completed_at IS NULL THEN RETURN jsonb_build_object('ok',false,'error','not_completed'); END IF;
 IF EXISTS(SELECT 1 FROM public.memory_book_recovery_protections WHERE book_id=_book) THEN RETURN jsonb_build_object('ok',false,'error','protected'); END IF;
 SELECT * INTO r FROM public.memory_book_recovery WHERE book_id=_book FOR UPDATE;
 IF r.state IS NOT NULL AND r.state<>'active' THEN RETURN jsonb_build_object('ok',true,'repeated',true,'state',r.state); END IF;
 deadline:=public.memory_book_effective_expiration(_book);
 IF deadline IS NULL OR deadline>now() THEN RETURN jsonb_build_object('ok',false,'error','valid_storage'); END IF;
 IF EXISTS(SELECT 1 FROM public.memory_book_auto_renewals WHERE book_id=_book AND enabled AND attempts<3 AND next_attempt_at IS NOT NULL AND cycle_end>=deadline AND deadline>now()-interval '24 hours') THEN RETURN jsonb_build_object('ok',false,'error','renewal_pending'); END IF;
 IF EXISTS(SELECT 1 FROM public.memory_book_restorations WHERE book_id=_book AND state='checking' AND lease_until>now()) THEN RETURN jsonb_build_object('ok',false,'error','restoration_pending'); END IF;
 SELECT * INTO s FROM public.memory_book_recovery_settings WHERE id;
 IF NOT s.reserve_enabled AND NOT COALESCE(r.disposable,false) THEN RETURN jsonb_build_object('ok',true,'dry_run',true,'expires_at',deadline,'reserve_until',deadline+interval '720 hours'); END IF;
 INSERT INTO public.memory_book_recovery(book_id,user_id,state,effective_expires_at,reserve_started_at,reserve_until) VALUES(_book,b.user_id,'reserve',deadline,deadline,deadline+interval '720 hours') ON CONFLICT(book_id) DO UPDATE SET state='reserve',effective_expires_at=deadline,reserve_started_at=deadline,reserve_until=deadline+interval '720 hours',updated_at=now();
 INSERT INTO public.memory_book_recovery_events(book_id,user_id,kind,details) VALUES(_book,b.user_id,'reserve',jsonb_build_object('expires_at',deadline,'reserve_until',deadline+interval '720 hours'));
 PERFORM public.memory_book_renewal_notice(b.user_id,_book,'reserve',_book::text||':'||deadline::text||':reserve',jsonb_build_object('reserve_until',deadline+interval '720 hours'));
 RETURN jsonb_build_object('ok',true,'state','reserve');
END $$;
REVOKE ALL ON FUNCTION public.enter_memory_book_reserve(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.enter_memory_book_reserve(uuid) TO service_role;
CREATE FUNCTION public.admin_save_memory_book_recovery(_version integer,_fee integer,_restoration boolean,_reserve boolean,_deletion boolean,_paused boolean,_reason text,_confirmation text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE old public.memory_book_recovery_settings%ROWTYPE;
BEGIN
 IF NOT public.is_super_admin(auth.uid()) THEN RAISE EXCEPTION 'forbidden'; END IF;
 IF length(trim(_reason))<3 THEN RAISE EXCEPTION 'reason_required'; END IF;
 SELECT * INTO old FROM public.memory_book_recovery_settings WHERE id FOR UPDATE;
 IF old.version<>_version THEN RAISE EXCEPTION 'state_changed'; END IF;
 IF _deletion AND NOT old.deletion_enabled AND _confirmation<>'ACTIVATE COMPLETED BOOK DELETION' THEN RAISE EXCEPTION 'confirmation_required'; END IF;
 UPDATE public.memory_book_recovery_settings SET restoration_credits=_fee,restoration_enabled=_restoration,reserve_enabled=_reserve,deletion_enabled=_deletion,deletion_paused=_paused,version=version+1,updated_at=now() WHERE id;
 INSERT INTO public.memory_book_recovery_events(actor_id,kind,details) VALUES(auth.uid(),'settings',jsonb_build_object('before',to_jsonb(old),'fee',_fee,'restoration',_restoration,'reserve',_reserve,'deletion',_deletion,'paused',_paused,'reason',_reason));
END $$;
REVOKE ALL ON FUNCTION public.admin_save_memory_book_recovery(integer,integer,boolean,boolean,boolean,boolean,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.admin_save_memory_book_recovery(integer,integer,boolean,boolean,boolean,boolean,text,text) TO authenticated;
CREATE FUNCTION public.admin_protect_memory_book(_book uuid,_protected boolean,_approved boolean,_reason text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE b public.memory_book_projects%ROWTYPE;
BEGIN
 IF NOT public.is_admin(auth.uid()) THEN RAISE EXCEPTION 'forbidden'; END IF;
 IF length(trim(_reason))<3 THEN RAISE EXCEPTION 'reason_required'; END IF;
 SELECT * INTO b FROM public.memory_book_projects WHERE id=_book FOR UPDATE;
 IF b.id IS NULL OR EXISTS(SELECT 1 FROM public.memory_book_recovery_protections WHERE book_id=_book) THEN RAISE EXCEPTION 'protected'; END IF;
 IF EXISTS(SELECT 1 FROM public.memory_book_recovery WHERE book_id=_book AND state IN('deleting','deleted')) THEN RAISE EXCEPTION 'deletion_in_progress'; END IF;
 IF _approved AND (b.storage_version<>2 OR NOT EXISTS(SELECT 1 FROM public.memory_book_storage_operations WHERE book_id=_book AND stage='cleanup_completed' AND activated_at IS NOT NULL)) THEN RAISE EXCEPTION 'legacy_protected'; END IF;
 INSERT INTO public.memory_book_recovery(book_id,user_id,protected,protection_reason,deletion_approved) VALUES(_book,b.user_id,_protected,_reason,_approved) ON CONFLICT(book_id) DO UPDATE SET protected=_protected,protection_reason=_reason,deletion_approved=_approved,updated_at=now();
 INSERT INTO public.memory_book_recovery_events(book_id,user_id,actor_id,kind,details) VALUES(_book,b.user_id,auth.uid(),'protection',jsonb_build_object('protected',_protected,'approved',_approved,'reason',_reason));
END $$;
REVOKE ALL ON FUNCTION public.admin_protect_memory_book(uuid,boolean,boolean,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.admin_protect_memory_book(uuid,boolean,boolean,text) TO authenticated;
CREATE FUNCTION public.begin_memory_book_restoration(_user uuid,_book uuid,_key uuid,_offer text,_fee integer,_storage integer,_confirm boolean) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE b public.memory_book_projects%ROWTYPE;r public.memory_book_recovery%ROWTYPE;s public.memory_book_recovery_settings%ROWTYPE;o public.memory_book_storage_offers%ROWTYPE;p public.memory_book_restorations%ROWTYPE;
BEGIN
 SELECT * INTO s FROM public.memory_book_recovery_settings WHERE id FOR SHARE;
 SELECT * INTO o FROM public.memory_book_storage_offers WHERE code=_offer FOR SHARE;
 SELECT * INTO b FROM public.memory_book_projects WHERE id=_book AND user_id=_user FOR UPDATE;
 IF b.id IS NULL THEN RETURN jsonb_build_object('ok',false,'error','not_found'); END IF;
 SELECT * INTO p FROM public.memory_book_restorations WHERE user_id=_user AND request_key=_key FOR UPDATE;
 IF p.id IS NOT NULL THEN
 IF p.book_id<>_book OR p.offer_code<>_offer THEN RETURN jsonb_build_object('ok',false,'error','stale'); END IF;
 RETURN jsonb_build_object('ok',p.state<>'failed','operation_id',p.id,'state',p.state,'result',p.result,'repeated',true); END IF;
 IF NOT COALESCE(_confirm,false) THEN RETURN jsonb_build_object('ok',false,'error','consent_required'); END IF;
 IF NOT s.restoration_enabled OR s.restoration_credits IS NULL OR NOT COALESCE(o.enabled,false) OR o.credits IS NULL OR o.service<>'completed' THEN RETURN jsonb_build_object('ok',false,'error','offer_unavailable'); END IF;
 IF _fee IS DISTINCT FROM s.restoration_credits OR _storage IS DISTINCT FROM o.credits THEN RETURN jsonb_build_object('ok',false,'error','price_changed'); END IF;
 SELECT * INTO r FROM public.memory_book_recovery WHERE book_id=_book FOR UPDATE;
 IF r.state IS DISTINCT FROM 'reserve' OR r.reserve_until<=now() OR b.status<>'completed' THEN RETURN jsonb_build_object('ok',false,'error','expired'); END IF;
 IF EXISTS(SELECT 1 FROM public.memory_book_restorations WHERE book_id=_book AND state='checking' AND lease_until>now()) THEN RETURN jsonb_build_object('ok',false,'error','busy'); END IF;
 INSERT INTO public.memory_book_restorations(book_id,user_id,request_key,offer_code,quoted_fee,quoted_storage) VALUES(_book,_user,_key,_offer,_fee,_storage) RETURNING * INTO p;
 INSERT INTO public.memory_book_recovery_events(book_id,user_id,actor_id,kind,details) VALUES(_book,_user,_user,'restoration_consent',jsonb_build_object('operation',p.id,'fee',_fee,'storage',_storage,'offer',_offer));
 RETURN jsonb_build_object('ok',true,'operation_id',p.id,'state','checking');
END $$;
REVOKE ALL ON FUNCTION public.begin_memory_book_restoration(uuid,uuid,uuid,text,integer,integer,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.begin_memory_book_restoration(uuid,uuid,uuid,text,integer,integer,boolean) TO service_role;
CREATE FUNCTION public.finish_memory_book_restoration(_operation uuid,_verified boolean) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE p public.memory_book_restorations%ROWTYPE;b public.memory_book_projects%ROWTYPE;r public.memory_book_recovery%ROWTYPE;s public.memory_book_recovery_settings%ROWTYPE;o public.memory_book_storage_offers%ROWTYPE;w public.credit_wallets%ROWTYPE;result jsonb;err text;paid integer;bonus integer;
BEGIN
 SELECT * INTO p FROM public.memory_book_restorations WHERE id=_operation;
 SELECT * INTO s FROM public.memory_book_recovery_settings WHERE id FOR SHARE;
 SELECT * INTO o FROM public.memory_book_storage_offers WHERE code=p.offer_code FOR SHARE;
 SELECT * INTO b FROM public.memory_book_projects WHERE id=p.book_id FOR UPDATE;
 SELECT * INTO r FROM public.memory_book_recovery WHERE book_id=p.book_id FOR UPDATE;
 SELECT * INTO p FROM public.memory_book_restorations WHERE id=_operation FOR UPDATE;
 IF p.id IS NULL THEN RETURN jsonb_build_object('ok',false,'error','not_found'); END IF;
 IF p.state='completed' THEN RETURN p.result||jsonb_build_object('repeated',true); END IF;
 IF p.state='failed' THEN RETURN jsonb_build_object('ok',false,'error',p.last_error); END IF;
 IF NOT COALESCE(_verified,false) THEN err:='assets_unavailable';
 ELSIF p.lease_until<=now() OR r.state<>'reserve' OR r.reserve_until<=now() OR b.user_id<>p.user_id THEN err:='expired';
 ELSIF NOT s.restoration_enabled OR s.restoration_credits IS DISTINCT FROM p.quoted_fee OR NOT o.enabled OR o.credits IS DISTINCT FROM p.quoted_storage THEN err:='price_changed'; END IF;
 SELECT * INTO w FROM public.credit_wallets WHERE user_id=p.user_id FOR UPDATE;
 IF err IS NULL AND (w.id IS NULL OR COALESCE(w.balance,0)+COALESCE(w.purchased_balance,0)-COALESCE(w.reserved,0)<p.quoted_fee+p.quoted_storage) THEN err:='insufficient_credits'; END IF;
 IF err IS NOT NULL THEN
 UPDATE public.memory_book_restorations SET state='failed',last_error=err WHERE id=p.id;
 INSERT INTO public.memory_book_recovery_events(book_id,user_id,kind,details) VALUES(p.book_id,p.user_id,'restoration_failed',jsonb_build_object('operation',p.id,'error',err));
 PERFORM public.memory_book_renewal_notice(p.user_id,p.book_id,'restoration_failed',p.id::text||':failed',jsonb_build_object('error',err));
 RETURN jsonb_build_object('ok',false,'error',err); END IF;
 PERFORM set_config('app.memory_book_restoring',p.book_id::text,true);
 paid:=LEAST(COALESCE(w.purchased_balance,0),p.quoted_fee);bonus:=p.quoted_fee-paid;
 UPDATE public.credit_wallets SET purchased_balance=purchased_balance-paid,balance=balance-bonus,lifetime_spent=lifetime_spent+p.quoted_fee WHERE id=w.id;
 IF paid>0 THEN INSERT INTO public.credit_transactions(wallet_id,user_id,txn_type,amount,balance_after,description,metadata,bucket) VALUES(w.id,p.user_id,'storage_extension',-paid,w.purchased_balance-paid,'Memory Book restoration',jsonb_build_object('book_id',p.book_id,'operation',p.id,'kind','restoration'),'purchased'); END IF;
 IF bonus>0 THEN INSERT INTO public.credit_transactions(wallet_id,user_id,txn_type,amount,balance_after,description,metadata,bucket) VALUES(w.id,p.user_id,'storage_extension',-bonus,w.balance-bonus,'Memory Book restoration',jsonb_build_object('book_id',p.book_id,'operation',p.id,'kind','restoration'),'bonus'); END IF;
 -- Same wallet/book transaction; any failure rolls the fee back too.
 result:=public.purchase_memory_book_storage(p.user_id,p.book_id,p.offer_code,p.quoted_storage,'restore:'||p.id::text,true);
 IF (result->>'ok')::boolean IS DISTINCT FROM true THEN RAISE EXCEPTION 'restoration_purchase_failed'; END IF;
 UPDATE public.memory_book_recovery SET state='active',effective_expires_at=(result->>'expires_at')::timestamptz,reserve_started_at=NULL,reserve_until=NULL,attempts=0,next_attempt_at=NULL,last_error=NULL,inventory='[]',inventory_ready=false,updated_at=now() WHERE book_id=p.book_id;
 result:=result||jsonb_build_object('restoration_fee',p.quoted_fee);
 UPDATE public.memory_book_restorations SET state='completed',verified_at=now(),result=result WHERE id=p.id;
 INSERT INTO public.memory_book_recovery_events(book_id,user_id,kind,details) VALUES(p.book_id,p.user_id,'restored',jsonb_build_object('operation',p.id,'fee',p.quoted_fee,'storage',p.quoted_storage,'expires_at',result->'expires_at'));
 PERFORM public.memory_book_renewal_notice(p.user_id,p.book_id,'restored',p.id::text||':success',jsonb_build_object('expires_at',result->'expires_at','price',p.quoted_fee+p.quoted_storage));
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.finish_memory_book_restoration(uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.finish_memory_book_restoration(uuid,boolean) TO service_role;