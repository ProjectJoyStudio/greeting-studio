DO $$
DECLARE n text;
BEGIN
 FOR n IN SELECT conname FROM pg_constraint WHERE conrelid='public.first_free_protection_config'::regclass AND contype='c' AND pg_get_constraintdef(oid) ILIKE '%captcha_enabled%' LOOP
  EXECUTE format('ALTER TABLE public.first_free_protection_config DROP CONSTRAINT %I', n);
 END LOOP;
END $$;
COMMENT ON COLUMN public.first_free_protection_config.captcha_enabled IS 'Turnstile requirement for free-card claims. Off by default; switched on only by admin_save_first_free_protection_checked after the server confirms both keys are configured.';

CREATE TABLE public.first_free_captcha_passes (
 token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
 user_id uuid NOT NULL,
 verified_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL,
 consumed_at timestamptz
);
GRANT ALL ON public.first_free_captcha_passes TO service_role;
ALTER TABLE public.first_free_captcha_passes ENABLE ROW LEVEL SECURITY;
CREATE INDEX first_free_captcha_pass_user ON public.first_free_captcha_passes(user_id, verified_at DESC) WHERE consumed_at IS NULL;
COMMENT ON TABLE public.first_free_captcha_passes IS 'Server-verified Turnstile tokens (SHA-256 only). One pass is consumed by one free-card grant; a token hash can be recorded once.';

CREATE OR REPLACE FUNCTION public.record_first_free_captcha_pass(_user_id uuid,_token_hash text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF _user_id IS NULL OR _token_hash IS NULL OR _token_hash !~ '^[0-9a-f]{64}$' THEN RETURN false; END IF;
 DELETE FROM public.first_free_captcha_passes WHERE expires_at < now() - interval '1 day';
 INSERT INTO public.first_free_captcha_passes(token_hash,user_id,expires_at) VALUES(_token_hash,_user_id,now()+interval '5 minutes') ON CONFLICT DO NOTHING;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.record_first_free_captcha_pass(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_first_free_captcha_pass(uuid,text) TO service_role;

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
  RETURN jsonb_build_object('ok',false,'errorCode',CASE WHEN err IN ('already_used','email_not_verified','session_closed','session_required','not_authenticated','captcha_required','daily_limit_reached') THEN err ELSE 'claim_failed' END);
 END;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.claim_first_free_card_atomic(uuid,text,text,text,jsonb,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_first_free_card_atomic(uuid,text,text,text,jsonb,text) TO service_role;

CREATE OR REPLACE FUNCTION public.admin_save_first_free_protection_checked(_actor uuid,_daily_limit integer,_ip_limit integer,_ip_window_minutes integer,_captcha_enabled boolean,_captcha_keys_ready boolean,_reason text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE prior jsonb; on_now boolean:=coalesce(_captcha_enabled,false);
BEGIN
 IF _actor IS NULL OR NOT public.is_super_admin(_actor) THEN RAISE EXCEPTION 'forbidden'; END IF;
 IF _reason IS NULL OR length(btrim(_reason))<3 OR length(_reason)>500 THEN RAISE EXCEPTION 'reason_required'; END IF;
 IF on_now AND NOT coalesce(_captcha_keys_ready,false) THEN RAISE EXCEPTION 'captcha_not_configured'; END IF;
 IF _daily_limit IS NOT NULL AND (_daily_limit<0 OR _daily_limit>1000000) OR _ip_limit IS NULL OR _ip_limit<0 OR _ip_limit>10000 OR _ip_window_minutes IS NULL OR _ip_window_minutes NOT BETWEEN 1 AND 1440 THEN RAISE EXCEPTION 'invalid_settings'; END IF;
 SELECT jsonb_build_object('daily_limit',daily_limit,'ip_limit',ip_limit,'ip_window_minutes',ip_window_minutes,'captcha_enabled',captcha_enabled) INTO prior FROM public.first_free_protection_config WHERE id FOR UPDATE;
 UPDATE public.first_free_protection_config SET daily_limit=_daily_limit,ip_limit=_ip_limit,ip_window_minutes=_ip_window_minutes,captcha_enabled=on_now,updated_at=now() WHERE id;
 INSERT INTO public.admin_audit_log(actor_user_id,action,entity_type,entity_id,previous_data,new_data,request_metadata) VALUES(_actor,'first_free_greeting.protection_changed','settings','first_free_greeting',prior,jsonb_build_object('daily_limit',_daily_limit,'ip_limit',_ip_limit,'ip_window_minutes',_ip_window_minutes,'captcha_enabled',on_now,'reason',btrim(_reason)),'{}');
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.admin_save_first_free_protection_checked(uuid,integer,integer,integer,boolean,boolean,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_save_first_free_protection_checked(uuid,integer,integer,integer,boolean,boolean,text) TO service_role;

REVOKE ALL ON FUNCTION public.admin_save_first_free_protection(integer,integer,integer,boolean,text) FROM PUBLIC,anon,authenticated;
COMMENT ON FUNCTION public.admin_save_first_free_protection(integer,integer,integer,boolean,text) IS 'DEPRECATED: replaced by admin_save_first_free_protection_checked (service-only, verifies Turnstile key readiness).';