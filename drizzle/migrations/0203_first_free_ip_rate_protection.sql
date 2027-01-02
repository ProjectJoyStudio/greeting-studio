ALTER TABLE public.first_free_protection_config
 ADD COLUMN ip_enabled boolean NOT NULL DEFAULT false,
 ADD COLUMN ip_block_minutes integer NOT NULL DEFAULT 60 CHECK (ip_block_minutes BETWEEN 1 AND 1440);
COMMENT ON COLUMN public.first_free_protection_config.ip_limit IS 'Free-card requests allowed per protected network address within ip_window_minutes; enforced only while ip_enabled.';
COMMENT ON COLUMN public.first_free_protection_config.ip_enabled IS 'Off by default; switched on only by admin_save_first_free_protection_checked after the server confirms a trusted address source is configured.';

CREATE TABLE public.first_free_ip_activity (
 ip_hash text PRIMARY KEY CHECK (ip_hash ~ '^[0-9a-f]{64}$'),
 window_start timestamptz NOT NULL DEFAULT now(),
 requests integer NOT NULL DEFAULT 0 CHECK (requests >= 0),
 blocked_until timestamptz,
 updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.first_free_ip_activity TO service_role;
ALTER TABLE public.first_free_ip_activity ENABLE ROW LEVEL SECURITY;
CREATE INDEX first_free_ip_activity_updated ON public.first_free_ip_activity(updated_at);
COMMENT ON TABLE public.first_free_ip_activity IS 'Keyed HMAC of the network address only (IPv6 reduced to /64); never the address itself. Rows are removed two days after their last use once any restriction has ended.';

CREATE OR REPLACE FUNCTION public.claim_first_free_card_atomic(_user_id uuid,_session_key text,_language text DEFAULT 'en',_title text DEFAULT NULL,_recipient_data jsonb DEFAULT '{}',_customer_text text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE c public.first_free_protection_config%ROWTYPE; s public.user_card_attempt_sessions%ROWTYPE; e public.user_entitlements%ROWTYPE; i public.first_free_identities%ROWTYPE; h text; o uuid; num text; stamp timestamptz:=now(); d date:=(now() AT TIME ZONE 'UTC')::date; err text; result jsonb;
BEGIN
 SELECT * INTO c FROM public.first_free_protection_config WHERE id FOR UPDATE;
 INSERT INTO public.first_free_claim_days(day) VALUES(d) ON CONFLICT DO NOTHING;
 BEGIN
  -- The IP gate lives in claim_first_free_card_checked; a call that skipped it is refused while the gate is on.
  IF c.ip_enabled AND coalesce(current_setting('app.first_free_ip_gate',true),'')<>'passed' THEN RAISE EXCEPTION 'ip_unavailable'; END IF;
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
  IF c.captcha_enabled THEN
   -- One server-verified Turnstile pass is consumed with the grant; a later failure in this block returns it.
   UPDATE public.first_free_captcha_passes SET consumed_at=stamp WHERE token_hash=(
    SELECT p.token_hash FROM public.first_free_captcha_passes p WHERE p.user_id=_user_id AND p.consumed_at IS NULL AND p.expires_at>stamp ORDER BY p.verified_at DESC LIMIT 1 FOR UPDATE);
   IF NOT FOUND THEN RAISE EXCEPTION 'captcha_required'; END IF;
  END IF;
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
  RETURN jsonb_build_object('ok',false,'errorCode',CASE WHEN err IN ('already_used','email_not_verified','session_closed','session_required','not_authenticated','captcha_required','daily_limit_reached','ip_unavailable') THEN err ELSE 'claim_failed' END);
 END;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.claim_first_free_card_atomic(uuid,text,text,text,jsonb,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_first_free_card_atomic(uuid,text,text,text,jsonb,text) TO service_role;

CREATE OR REPLACE FUNCTION public.claim_first_free_card_checked(_user_id uuid,_session_key text,_language text DEFAULT 'en',_title text DEFAULT NULL,_recipient_data jsonb DEFAULT '{}',_customer_text text DEFAULT NULL,_ip text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE c public.first_free_protection_config%ROWTYPE; a public.first_free_ip_activity%ROWTYPE; addr inet; h text; stamp timestamptz:=now(); d date:=(now() AT TIME ZONE 'UTC')::date; exempt boolean; refusal text;
BEGIN
 -- The settings row lock serializes concurrent claims, so two submissions can never share one count.
 SELECT * INTO c FROM public.first_free_protection_config WHERE id FOR UPDATE;
 IF c.ip_enabled THEN
  -- A repeat of an already granted session and the recovery of a returned free card were counted when first granted.
  exempt := EXISTS(SELECT 1 FROM public.user_card_attempt_sessions WHERE user_id=_user_id AND session_key=_session_key AND free_grant AND closed_at IS NULL)
   OR EXISTS(SELECT 1 FROM public.first_free_identities WHERE allowed_user=_user_id AND NOT used);
  IF NOT exempt THEN
   BEGIN
    IF _ip IS NULL OR _ip !~ '^[0-9A-Fa-f:.]{2,45}$' THEN addr:=NULL; ELSE addr:=_ip::inet; END IF;
   EXCEPTION WHEN OTHERS THEN addr:=NULL;
   END;
   IF addr IS NULL THEN
    refusal:='ip_unavailable';
   ELSE
    h:=encode(extensions.hmac(host(network(set_masklen(addr,CASE WHEN family(addr)=6 THEN 64 ELSE 32 END))),c.identity_salt,'sha256'),'hex');
    DELETE FROM public.first_free_ip_activity WHERE updated_at<stamp-interval '2 days' AND (blocked_until IS NULL OR blocked_until<stamp);
    INSERT INTO public.first_free_ip_activity(ip_hash,window_start) VALUES(h,stamp) ON CONFLICT DO NOTHING;
    SELECT * INTO a FROM public.first_free_ip_activity WHERE ip_hash=h FOR UPDATE;
    IF a.blocked_until IS NOT NULL AND a.blocked_until>stamp THEN
     refusal:='ip_limited';
    ELSE
     IF a.blocked_until IS NOT NULL OR a.window_start<=stamp-make_interval(mins=>c.ip_window_minutes) THEN a.window_start:=stamp; a.requests:=0; END IF;
     a.requests:=a.requests+1;
     IF a.requests>greatest(c.ip_limit,1) THEN
      refusal:='ip_limited';
      UPDATE public.first_free_ip_activity SET blocked_until=stamp+make_interval(mins=>c.ip_block_minutes),window_start=stamp,requests=0,updated_at=stamp WHERE ip_hash=h;
     ELSE
      UPDATE public.first_free_ip_activity SET blocked_until=NULL,window_start=a.window_start,requests=a.requests,updated_at=stamp WHERE ip_hash=h;
     END IF;
    END IF;
   END IF;
   IF refusal IS NOT NULL THEN
    INSERT INTO public.first_free_claim_days(day) VALUES(d) ON CONFLICT DO NOTHING;
    UPDATE public.first_free_claim_days SET rejected=rejected+1 WHERE day=d;
    RETURN jsonb_build_object('ok',false,'errorCode',refusal);
   END IF;
  END IF;
 END IF;
 PERFORM set_config('app.first_free_ip_gate','passed',true);
 RETURN public.claim_first_free_card_atomic(_user_id,_session_key,_language,_title,_recipient_data,_customer_text);
END $$;
REVOKE ALL ON FUNCTION public.claim_first_free_card_checked(uuid,text,text,text,jsonb,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_first_free_card_checked(uuid,text,text,text,jsonb,text,text) TO service_role;

CREATE OR REPLACE FUNCTION public.admin_first_free_protection() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE c public.first_free_protection_config%ROWTYPE; d public.first_free_claim_days%ROWTYPE;
BEGIN
 IF NOT public.is_super_admin(auth.uid()) THEN RAISE EXCEPTION 'forbidden'; END IF;
 SELECT * INTO c FROM public.first_free_protection_config WHERE id;
 SELECT * INTO d FROM public.first_free_claim_days WHERE day=(now() AT TIME ZONE 'UTC')::date;
 RETURN jsonb_build_object('dailyLimit',c.daily_limit,'captchaEnabled',c.captcha_enabled,'captchaReady',false,'ipLimit',c.ip_limit,'ipWindowMinutes',c.ip_window_minutes,'ipBlockMinutes',c.ip_block_minutes,'ipEnforced',c.ip_enabled,'ipReady',false,
  'ipRestricted',(SELECT count(*) FROM public.first_free_ip_activity WHERE blocked_until>now()),
  'day',(now() AT TIME ZONE 'UTC')::date,'accepted',coalesce(d.accepted,0),'rejected',coalesce(d.rejected,0),'remaining',CASE WHEN c.daily_limit IS NULL THEN NULL ELSE greatest(0,c.daily_limit-coalesce(d.accepted,0)) END);
END $$;
REVOKE ALL ON FUNCTION public.admin_first_free_protection() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.admin_first_free_protection() TO authenticated,service_role;

DROP FUNCTION public.admin_save_first_free_protection_checked(uuid,integer,integer,integer,boolean,boolean,text);
CREATE FUNCTION public.admin_save_first_free_protection_checked(_actor uuid,_daily_limit integer,_ip_enabled boolean,_ip_limit integer,_ip_window_minutes integer,_ip_block_minutes integer,_ip_source_ready boolean,_captcha_enabled boolean,_captcha_keys_ready boolean,_reason text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE prior jsonb; captcha_on boolean:=coalesce(_captcha_enabled,false); ip_on boolean:=coalesce(_ip_enabled,false);
BEGIN
 IF _actor IS NULL OR NOT public.is_super_admin(_actor) THEN RAISE EXCEPTION 'forbidden'; END IF;
 IF _reason IS NULL OR length(btrim(_reason))<3 OR length(_reason)>500 THEN RAISE EXCEPTION 'reason_required'; END IF;
 IF captcha_on AND NOT coalesce(_captcha_keys_ready,false) THEN RAISE EXCEPTION 'captcha_not_configured'; END IF;
 IF ip_on AND NOT coalesce(_ip_source_ready,false) THEN RAISE EXCEPTION 'ip_not_configured'; END IF;
 IF _daily_limit IS NOT NULL AND (_daily_limit<0 OR _daily_limit>1000000) OR _ip_limit IS NULL OR _ip_limit<0 OR _ip_limit>10000 OR (ip_on AND _ip_limit<1) OR _ip_window_minutes IS NULL OR _ip_window_minutes NOT BETWEEN 1 AND 1440 OR _ip_block_minutes IS NULL OR _ip_block_minutes NOT BETWEEN 1 AND 1440 THEN RAISE EXCEPTION 'invalid_settings'; END IF;
 SELECT jsonb_build_object('daily_limit',daily_limit,'ip_enabled',ip_enabled,'ip_limit',ip_limit,'ip_window_minutes',ip_window_minutes,'ip_block_minutes',ip_block_minutes,'captcha_enabled',captcha_enabled) INTO prior FROM public.first_free_protection_config WHERE id FOR UPDATE;
 UPDATE public.first_free_protection_config SET daily_limit=_daily_limit,ip_enabled=ip_on,ip_limit=_ip_limit,ip_window_minutes=_ip_window_minutes,ip_block_minutes=_ip_block_minutes,captcha_enabled=captcha_on,updated_at=now() WHERE id;
 INSERT INTO public.admin_audit_log(actor_user_id,action,entity_type,entity_id,previous_data,new_data,request_metadata) VALUES(_actor,'first_free_greeting.protection_changed','settings','first_free_greeting',prior,jsonb_build_object('daily_limit',_daily_limit,'ip_enabled',ip_on,'ip_limit',_ip_limit,'ip_window_minutes',_ip_window_minutes,'ip_block_minutes',_ip_block_minutes,'captcha_enabled',captcha_on,'reason',btrim(_reason)),'{}');
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.admin_save_first_free_protection_checked(uuid,integer,boolean,integer,integer,integer,boolean,boolean,boolean,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_save_first_free_protection_checked(uuid,integer,boolean,integer,integer,integer,boolean,boolean,boolean,text) TO service_role;
