CREATE FUNCTION public.admin_catalog_background_usage(_ids uuid[]) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
BEGIN
IF NOT COALESCE(public.staff_section(auth.uid(),'catalog'),false) THEN RAISE EXCEPTION 'forbidden'; END IF;
IF cardinality(_ids)>40 THEN RAISE EXCEPTION 'too_many_ids'; END IF;
RETURN COALESCE((SELECT jsonb_object_agg(id,n) FROM (SELECT b.id,count(v.id) n FROM catalog_backgrounds b LEFT JOIN catalog_card_variants v ON v.background_id=b.id WHERE b.id=ANY(_ids) GROUP BY b.id)s),'{}'::jsonb);
END $$;
REVOKE ALL ON FUNCTION public.admin_catalog_background_usage(uuid[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.admin_catalog_background_usage(uuid[]) TO authenticated;
DO $$ DECLARE definition text; BEGIN SELECT pg_get_functiondef('public.admin_catalog_statistics()'::regprocedure) INTO definition; EXECUTE replace(definition,'count(*) FILTER(WHERE catalog_admin_translation_state(v.id,l)','count(v.id) FILTER(WHERE catalog_admin_translation_state(v.id,l)'); END $$;