CREATE TABLE public.create_card_package_purchases(package_id uuid NOT NULL REFERENCES public.user_card_attempt_sessions(id),predecessor_packs integer NOT NULL CHECK(predecessor_packs>=0),user_id uuid NOT NULL,result jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(package_id,predecessor_packs));
CREATE INDEX create_card_package_purchases_owner_idx ON public.create_card_package_purchases(user_id);
GRANT SELECT ON public.create_card_package_purchases TO authenticated; GRANT ALL ON public.create_card_package_purchases TO service_role;
ALTER TABLE public.create_card_package_purchases ENABLE ROW LEVEL SECURITY;
CREATE POLICY owner_read ON public.create_card_package_purchases FOR SELECT TO authenticated USING(user_id=auth.uid());
CREATE FUNCTION public.buy_independent_card_package(_user_id uuid,_session_key text,_price integer,_attempts_per_pack integer,_first_pack_only boolean,_expected_packs integer) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE s public.user_card_attempt_sessions%ROWTYPE;r jsonb;b integer;
BEGIN
IF _expected_packs IS NULL OR _expected_packs<0 THEN RETURN jsonb_build_object('ok',false,'error','purchase_state_changed');END IF;
INSERT INTO public.user_card_attempt_sessions(user_id,session_key) VALUES(_user_id,_session_key) ON CONFLICT(user_id,session_key) DO NOTHING;
SELECT * INTO s FROM public.user_card_attempt_sessions WHERE user_id=_user_id AND session_key=_session_key FOR UPDATE;
IF s.closed_at IS NOT NULL OR s.generation_package_id IS NOT NULL OR s.free_grant THEN RETURN jsonb_build_object('ok',false,'error','session_closed');END IF;
SELECT result INTO r FROM public.create_card_package_purchases WHERE package_id=s.id AND predecessor_packs=_expected_packs AND user_id=_user_id;
IF FOUND THEN SELECT balance+purchased_balance INTO b FROM public.credit_wallets WHERE user_id=_user_id;RETURN r||jsonb_build_object('charged',0,'balance',coalesce(b,0));END IF;
IF s.extra_packs<>_expected_packs THEN RETURN jsonb_build_object('ok',false,'error','purchase_state_changed');END IF;
r:=public.buy_card_attempt_pack(_user_id,_session_key,_price,_attempts_per_pack,_first_pack_only);
IF (r->>'ok')::boolean AND coalesce((r->>'charged')::integer,0)>0 THEN INSERT INTO public.create_card_package_purchases(package_id,predecessor_packs,user_id,result) VALUES(s.id,_expected_packs,_user_id,r);END IF;
RETURN r;
END $$;
REVOKE ALL ON FUNCTION public.buy_independent_card_package(uuid,text,integer,integer,boolean,integer) FROM PUBLIC,anon,authenticated;GRANT EXECUTE ON FUNCTION public.buy_independent_card_package(uuid,text,integer,integer,boolean,integer) TO service_role;
CREATE FUNCTION public.list_customer_greeting_cards(_status text DEFAULT NULL,_offset integer DEFAULT 0) RETURNS SETOF public.user_greeting_cards LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
 SELECT c.* FROM public.user_greeting_cards c WHERE c.user_id=auth.uid() AND c.deleted_at IS NULL AND c.delivered_at IS NULL AND c.permanently_deleted_at IS NULL AND (_status IS NULL OR c.status=_status) AND NOT EXISTS(SELECT 1 FROM public.user_card_attempt_sessions s WHERE s.user_id=c.user_id AND s.session_key=c.attempt_session_key AND s.closed_at IS NOT NULL) ORDER BY c.created_at DESC,c.id DESC LIMIT 25 OFFSET greatest(_offset,0) $$;
REVOKE ALL ON FUNCTION public.list_customer_greeting_cards(text,integer) FROM PUBLIC,anon;GRANT EXECUTE ON FUNCTION public.list_customer_greeting_cards(text,integer) TO authenticated;
CREATE FUNCTION public.list_customer_card_allowances(_offset integer DEFAULT 0) RETURNS TABLE(session_key text,attempts_used integer,paid_attempts integer,paid_credits integer,extra_packs integer,card_id uuid) LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
 SELECT s.session_key,s.attempts_used,s.paid_attempts,s.paid_credits,s.extra_packs,s.card_id FROM public.user_card_attempt_sessions s WHERE s.user_id=auth.uid() AND s.closed_at IS NULL AND s.generation_package_id IS NULL AND NOT s.free_grant AND s.paid_attempts>s.attempts_used ORDER BY s.updated_at DESC,s.id DESC LIMIT 25 OFFSET greatest(_offset,0) $$;
REVOKE ALL ON FUNCTION public.list_customer_card_allowances(integer) FROM PUBLIC,anon;GRANT EXECUTE ON FUNCTION public.list_customer_card_allowances(integer) TO authenticated;