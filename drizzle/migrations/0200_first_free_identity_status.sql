CREATE OR REPLACE FUNCTION public.get_first_free_greeting_status(_user_id uuid DEFAULT auth.uid()) RETURNS TABLE(user_id uuid,first_free_greeting_used boolean,first_free_greeting_used_at timestamptz,first_free_greeting_order_id uuid,first_free_greeting_product_type text) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF _user_id IS NULL THEN RETURN; END IF;
 IF auth.uid() IS DISTINCT FROM _user_id AND NOT public.is_full_admin(auth.uid()) THEN RAISE EXCEPTION 'forbidden'; END IF;
 RETURN QUERY SELECT _user_id,coalesce(e.first_free_greeting_used,false) OR coalesce(i.used OR i.allowed_user IS DISTINCT FROM _user_id,false),e.first_free_greeting_used_at,e.first_free_greeting_order_id,e.first_free_greeting_product_type
 FROM (SELECT 1) base LEFT JOIN public.user_entitlements e ON e.user_id=_user_id LEFT JOIN public.first_free_identities i ON i.email_hash=public.first_free_email_hash(_user_id);
END $$;
CREATE OR REPLACE FUNCTION public.is_first_free_eligible_product(_product_type text) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=public AS $$ SELECT _product_type='card' $$;