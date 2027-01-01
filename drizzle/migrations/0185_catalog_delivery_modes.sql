CREATE TABLE public.catalog_delivery_settings (scope text PRIMARY KEY CHECK(scope='global'), mode text NOT NULL DEFAULT 'without_advertising' CHECK(mode IN ('without_advertising','with_advertising','disabled')), version integer NOT NULL DEFAULT 1);
GRANT SELECT ON public.catalog_delivery_settings TO authenticated;
GRANT ALL ON public.catalog_delivery_settings TO service_role;
ALTER TABLE public.catalog_delivery_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY catalog_delivery_super_read ON public.catalog_delivery_settings FOR SELECT TO authenticated USING(public.has_role(auth.uid(),'super_admin'));
INSERT INTO public.catalog_delivery_settings(scope) VALUES('global');
CREATE FUNCTION public.admin_save_catalog_delivery_mode(_mode text,_version integer) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE prior public.catalog_delivery_settings; next_version integer;
BEGIN
IF NOT public.has_role(auth.uid(),'super_admin') THEN RAISE EXCEPTION 'forbidden'; END IF;
IF _mode NOT IN ('without_advertising','with_advertising','disabled') OR _mode IS NULL THEN RAISE EXCEPTION 'invalid_mode'; END IF;
SELECT * INTO STRICT prior FROM public.catalog_delivery_settings WHERE scope='global' FOR UPDATE;
IF prior.version<>_version THEN RAISE EXCEPTION 'settings_changed'; END IF;
IF prior.mode=_mode THEN RETURN prior.version; END IF;
UPDATE public.catalog_delivery_settings SET mode=_mode,version=version+1 WHERE scope='global' RETURNING version INTO next_version;
INSERT INTO public.admin_audit_log(actor_user_id,action,entity_type,entity_id,previous_data,new_data) VALUES(auth.uid(),'catalog_delivery_mode_changed','catalog','global',jsonb_build_object('mode',prior.mode,'version',prior.version),jsonb_build_object('mode',_mode,'version',next_version));
RETURN next_version;
END $$;
REVOKE ALL ON FUNCTION public.admin_save_catalog_delivery_mode(text,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.admin_save_catalog_delivery_mode(text,integer) TO authenticated;
CREATE FUNCTION public.catalog_delivery_permission(_card uuid,_action text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE v public.catalog_card_variants; m text;
BEGIN
IF _action NOT IN ('download','share') OR _action IS NULL THEN RETURN jsonb_build_object('allowed',false,'reason','unavailable'); END IF;
SELECT * INTO v FROM catalog_card_variants WHERE id=_card AND status='published' AND NOT is_hidden AND NOT is_archived AND deleted_at IS NULL;
IF NOT FOUND THEN RETURN jsonb_build_object('allowed',false,'reason','unavailable'); END IF;
IF (EXISTS(SELECT 1 FROM card_variant_additional_occasions WHERE card_variant_id=v.id) OR v.primary_occasion_id IS NOT NULL) AND NOT EXISTS(SELECT 1 FROM catalog_occasions o WHERE o.is_active AND o.public_visible AND (o.id=v.primary_occasion_id OR EXISTS(SELECT 1 FROM card_variant_additional_occasions x WHERE x.card_variant_id=v.id AND x.occasion_id=o.id))) THEN RETURN jsonb_build_object('allowed',false,'reason','unavailable'); END IF;
IF (_action='download' AND NOT v.allow_downloading) OR (_action='share' AND NOT v.allow_sharing) THEN RETURN jsonb_build_object('allowed',false,'reason','permission'); END IF;
SELECT mode INTO m FROM catalog_delivery_settings WHERE scope='global';
IF m IS DISTINCT FROM 'without_advertising' THEN RETURN jsonb_build_object('allowed',false,'reason',CASE WHEN m='with_advertising' THEN 'advertisement' ELSE 'disabled' END); END IF;
RETURN jsonb_build_object('allowed',true,'reason',null,'backgroundId',v.background_id);
END $$;
REVOKE ALL ON FUNCTION public.catalog_delivery_permission(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.catalog_delivery_permission(uuid,text) TO service_role;