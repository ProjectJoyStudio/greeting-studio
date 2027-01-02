CREATE TABLE public.first_free_protection_config (
 id boolean PRIMARY KEY DEFAULT true CHECK (id), daily_limit integer CHECK(daily_limit BETWEEN 0 AND 1000000), captcha_enabled boolean NOT NULL DEFAULT false CHECK(captcha_enabled=false), ip_limit integer NOT NULL DEFAULT 0 CHECK(ip_limit BETWEEN 0 AND 10000), ip_window_minutes integer NOT NULL DEFAULT 60 CHECK(ip_window_minutes BETWEEN 1 AND 1440), identity_salt text NOT NULL DEFAULT encode(extensions.gen_random_bytes(32),'hex'), updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.first_free_protection_config TO service_role;
ALTER TABLE public.first_free_protection_config ENABLE ROW LEVEL SECURITY;
INSERT INTO public.first_free_protection_config(id) VALUES(true);
COMMENT ON COLUMN public.first_free_protection_config.captcha_enabled IS 'Prepared, deliberately constrained off until Turnstile verification and client activation are authorized.';
COMMENT ON COLUMN public.first_free_protection_config.ip_limit IS 'Prepared configuration only; IP enforcement requires approval of the custom-limiter tradeoff.';
CREATE TABLE public.first_free_identities (
 email_hash text PRIMARY KEY, used boolean NOT NULL, allowed_user uuid NOT NULL, order_id uuid, updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.first_free_identities TO service_role;
ALTER TABLE public.first_free_identities ENABLE ROW LEVEL SECURITY;
CREATE INDEX first_free_identity_user ON public.first_free_identities(allowed_user);
COMMENT ON TABLE public.first_free_identities IS 'Protected HMAC email tombstones intentionally have no account FK and survive deletion; recovery is restricted to the recorded account unless Super Admin restores it.';
CREATE TABLE public.first_free_claim_days (
 day date PRIMARY KEY, accepted integer NOT NULL DEFAULT 0 CHECK(accepted>=0), rejected integer NOT NULL DEFAULT 0 CHECK(rejected>=0)
);
GRANT ALL ON public.first_free_claim_days TO service_role;
ALTER TABLE public.first_free_claim_days ENABLE ROW LEVEL SECURITY;
CREATE OR REPLACE FUNCTION public.first_free_email_hash(_user_id uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT encode(extensions.hmac(lower(btrim(u.email)),c.identity_salt,'sha256'),'hex') FROM auth.users u CROSS JOIN public.first_free_protection_config c WHERE u.id=_user_id AND u.email IS NOT NULL AND btrim(u.email)<>'' AND c.id
$$;
REVOKE ALL ON FUNCTION public.first_free_email_hash(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.first_free_email_hash(uuid) TO service_role;
INSERT INTO public.first_free_identities(email_hash,used,allowed_user,order_id)
 SELECT public.first_free_email_hash(e.user_id),e.first_free_greeting_used,e.user_id,e.first_free_greeting_order_id
 FROM public.user_entitlements e JOIN auth.users u ON u.id=e.user_id
 WHERE public.first_free_email_hash(e.user_id) IS NOT NULL AND (e.first_free_greeting_used OR EXISTS(SELECT 1 FROM public.orders o WHERE o.user_id=e.user_id AND o.configuration->>'first_free_greeting'='true'))
 ORDER BY e.first_free_greeting_used DESC,e.first_free_greeting_used_at DESC NULLS LAST ON CONFLICT(email_hash) DO NOTHING;
CREATE OR REPLACE FUNCTION public.first_free_recovery_identity() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NOT NEW.first_free_greeting_used AND (OLD.first_free_greeting_used OR public.is_super_admin(auth.uid())) THEN
  UPDATE public.first_free_identities SET used=false,allowed_user=NEW.user_id,order_id=NULL,updated_at=now()
   WHERE email_hash=public.first_free_email_hash(NEW.user_id) OR (allowed_user=NEW.user_id AND order_id=OLD.first_free_greeting_order_id);
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.first_free_recovery_identity() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER first_free_recovery_identity AFTER UPDATE ON public.user_entitlements FOR EACH ROW EXECUTE FUNCTION public.first_free_recovery_identity();
REVOKE ALL ON FUNCTION public.claim_first_free_greeting(text,text,text,jsonb,jsonb,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_first_free_greeting(text,text,text,jsonb,jsonb,text) TO service_role;
CREATE OR REPLACE FUNCTION public.claim_first_free_card_atomic(_user_id uuid,_session_key text,_language text DEFAULT 'en',_title text DEFAULT NULL,_recipient_data jsonb DEFAULT '{}',_customer_text text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE c public.first_free_protection_config%ROWTYPE; s public.user_card_attempt_sessions%ROWTYPE; e public.user_entitlements%ROWTYPE; i public.first_free_identities%ROWTYPE; h text; o uuid; num text; stamp timestamptz:=now(); d date:=(now() AT TIME ZONE 'UTC')::date; err text; result jsonb;
BEGIN
 SELECT * INTO c FROM public.first_free_protection_config WHERE id FOR UPDATE;
 INSERT INTO public.first_free_claim_days(day) VALUES(d) ON CONFLICT DO NOTHING;
 BEGIN
  IF _user_id IS NULL OR NOT EXISTS(SELECT 1 FROM auth.users WHERE id=_user_id) THEN RAISE EXCEPTION 'not_authenticated'; END IF;
  IF _session_key IS NULL OR length(_session_key) NOT BETWEEN 1 AND 64 THEN RAISE EXCEPTION 'session_required'; END IF;
  IF NOT EXISTS(SELECT 1 FROM auth.users WHERE id=_user_id AND email_confirmed_at IS NOT NULL AND email IS NOT NULL AND btrim(email)<>'') THEN RAISE EXCEPTION 'email_not_verified'; END IF;
  INSERT INTO public.user_card_attempt_sessions(user_id,session_key) VALUES(_user_id,_session_key) ON CONFLICT(user_id,session_key) DO NOTHING;
  SELECT * INTO s FROM public.user_card_attempt_sessions WHERE user_id=_user_id AND session_key=_session_key FOR UPDATE;
  IF s.closed_at IS NOT NULL THEN RAISE EXCEPTION 'session_closed'; END IF;
  IF s.free_grant THEN
   RETURN jsonb_build_object('ok',true,'idempotent',true,'orderId',s.free_order_id,'attemptsUsed',s.attempts_used,'extraPacks',s.extra_packs,'paidAttempts',s.paid_attempts,'paidCredits',s.paid_credits);
  END IF;
  INSERT INTO public.user_entitlements(user_id) VALUES(_user_id) ON CONFLICT(user_id) DO NOTHING;
  SELECT * INTO e FROM public.user_entitlements WHERE user_id=_user_id FOR UPDATE;
  IF e.first_free_greeting_used OR EXISTS(SELECT 1 FROM public.orders WHERE user_id=_user_id AND configuration->>'first_free_greeting'='true' AND status NOT IN ('cancelled','failed','refunded')) THEN RAISE EXCEPTION 'already_used'; END IF;
  h:=public.first_free_email_hash(_user_id);
  IF h IS NULL THEN RAISE EXCEPTION 'email_not_verified'; END IF;
  INSERT INTO public.first_free_identities(email_hash,used,allowed_user) VALUES(h,false,_user_id) ON CONFLICT DO NOTHING;
  SELECT * INTO i FROM public.first_free_identities WHERE email_hash=h FOR UPDATE;
  IF i.used OR i.allowed_user IS DISTINCT FROM _user_id THEN RAISE EXCEPTION 'already_used'; END IF;
  IF c.captcha_enabled THEN RAISE EXCEPTION 'captcha_not_configured'; END IF;
  IF c.daily_limit IS NOT NULL AND (SELECT accepted FROM public.first_free_claim_days WHERE day=d)>=c.daily_limit THEN RAISE EXCEPTION 'daily_limit_reached'; END IF;
  num:='JOY-FREE-'||to_char(stamp,'YYYYMMDD')||'-'||upper(substr(md5(gen_random_uuid()::text),1,6));
  INSERT INTO public.orders(user_id,order_number,product_type,title,requested_language,source_language,customer_text,status,recipient_data,configuration,credits_reserved,credits_charged,monetary_amount)
   VALUES(_user_id,num,'card',_title,_language,_language,_customer_text,'queued',coalesce(_recipient_data,'{}'),jsonb_build_object('first_free_greeting',true,'source','create_card_free_first','product_type','card','session_key',_session_key),0,0,0) RETURNING id INTO o;
  UPDATE public.user_entitlements SET first_free_greeting_used=true,first_free_greeting_used_at=stamp,first_free_greeting_order_id=o,first_free_greeting_product_type='card' WHERE user_id=_user_id;
  UPDATE public.user_card_attempt_sessions SET free_grant=true,free_order_id=o,updated_at=stamp WHERE id=s.id;
  UPDATE public.first_free_identities SET used=true,allowed_user=_user_id,order_id=o,updated_at=stamp WHERE email_hash=h;
  UPDATE public.first_free_claim_days SET accepted=accepted+1 WHERE day=d;
  INSERT INTO public.admin_audit_log(actor_user_id,action,entity_type,entity_id,new_data,request_metadata) VALUES(_user_id,'first_free_greeting.consumed','user_entitlement',_user_id::text,jsonb_build_object('order_id',o,'product_type','card','used_at',stamp),'{}');
  result:=jsonb_build_object('ok',true,'orderId',o,'orderNumber',num,'usedAt',stamp,'attemptsUsed',s.attempts_used,'extraPacks',s.extra_packs,'paidAttempts',s.paid_attempts,'paidCredits',s.paid_credits);
 EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS err=MESSAGE_TEXT;
  UPDATE public.first_free_claim_days SET rejected=rejected+1 WHERE day=d;
  RETURN jsonb_build_object('ok',false,'errorCode',CASE WHEN err IN ('already_used','email_not_verified','session_closed','session_required','not_authenticated','captcha_not_configured','daily_limit_reached') THEN err ELSE 'claim_failed' END);
 END;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.claim_first_free_card_atomic(uuid,text,text,text,jsonb,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_first_free_card_atomic(uuid,text,text,text,jsonb,text) TO service_role;
CREATE OR REPLACE FUNCTION public.admin_first_free_protection() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE c public.first_free_protection_config%ROWTYPE; d public.first_free_claim_days%ROWTYPE;
BEGIN
 IF NOT public.is_super_admin(auth.uid()) THEN RAISE EXCEPTION 'forbidden'; END IF;
 SELECT * INTO c FROM public.first_free_protection_config WHERE id;
 SELECT * INTO d FROM public.first_free_claim_days WHERE day=(now() AT TIME ZONE 'UTC')::date;
 RETURN jsonb_build_object('dailyLimit',c.daily_limit,'captchaEnabled',c.captcha_enabled,'captchaReady',false,'ipLimit',c.ip_limit,'ipWindowMinutes',c.ip_window_minutes,'ipEnforced',false,'day',(now() AT TIME ZONE 'UTC')::date,'accepted',coalesce(d.accepted,0),'rejected',coalesce(d.rejected,0),'remaining',CASE WHEN c.daily_limit IS NULL THEN NULL ELSE greatest(0,c.daily_limit-coalesce(d.accepted,0)) END);
END $$;
REVOKE ALL ON FUNCTION public.admin_first_free_protection() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.admin_first_free_protection() TO authenticated,service_role;
CREATE OR REPLACE FUNCTION public.admin_save_first_free_protection(_daily_limit integer,_ip_limit integer,_ip_window_minutes integer,_captcha_enabled boolean,_reason text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE prior jsonb;
BEGIN
 IF NOT public.is_super_admin(auth.uid()) THEN RAISE EXCEPTION 'forbidden'; END IF;
 IF _reason IS NULL OR length(btrim(_reason))<3 OR length(_reason)>500 THEN RAISE EXCEPTION 'reason_required'; END IF;
 IF _captcha_enabled THEN RAISE EXCEPTION 'captcha_not_configured'; END IF;
 IF _daily_limit IS NOT NULL AND (_daily_limit<0 OR _daily_limit>1000000) OR _ip_limit IS NULL OR _ip_limit<0 OR _ip_limit>10000 OR _ip_window_minutes IS NULL OR _ip_window_minutes NOT BETWEEN 1 AND 1440 THEN RAISE EXCEPTION 'invalid_settings'; END IF;
 SELECT jsonb_build_object('daily_limit',daily_limit,'ip_limit',ip_limit,'ip_window_minutes',ip_window_minutes,'captcha_enabled',captcha_enabled) INTO prior FROM public.first_free_protection_config WHERE id FOR UPDATE;
 UPDATE public.first_free_protection_config SET daily_limit=_daily_limit,ip_limit=_ip_limit,ip_window_minutes=_ip_window_minutes,captcha_enabled=false,updated_at=now() WHERE id;
 INSERT INTO public.admin_audit_log(actor_user_id,action,entity_type,entity_id,previous_data,new_data,request_metadata) VALUES(auth.uid(),'first_free_greeting.protection_changed','settings','first_free_greeting',prior,jsonb_build_object('daily_limit',_daily_limit,'ip_limit',_ip_limit,'ip_window_minutes',_ip_window_minutes,'captcha_enabled',false,'reason',btrim(_reason)),'{}');
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.admin_save_first_free_protection(integer,integer,integer,boolean,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.admin_save_first_free_protection(integer,integer,integer,boolean,text) TO authenticated,service_role;