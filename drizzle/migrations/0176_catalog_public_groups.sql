ALTER TABLE public.catalog_categories ADD COLUMN is_public_group boolean NOT NULL DEFAULT false;
ALTER TABLE public.catalog_occasions ADD COLUMN public_visible boolean NOT NULL DEFAULT true;
UPDATE public.catalog_occasions SET public_visible=false WHERE slug='welcome';
CREATE TABLE public.catalog_public_group_occasions (category_id uuid NOT NULL REFERENCES public.catalog_categories(id), occasion_id uuid NOT NULL REFERENCES public.catalog_occasions(id), PRIMARY KEY(category_id,occasion_id));
CREATE INDEX catalog_public_group_occasion_idx ON public.catalog_public_group_occasions(occasion_id);
GRANT SELECT ON public.catalog_public_group_occasions TO anon,authenticated;
GRANT ALL ON public.catalog_public_group_occasions TO service_role;
ALTER TABLE public.catalog_public_group_occasions ENABLE ROW LEVEL SECURITY;
CREATE POLICY public_groups_read ON public.catalog_public_group_occasions FOR SELECT TO anon,authenticated USING (EXISTS(SELECT 1 FROM public.catalog_categories c WHERE c.id=category_id AND c.is_public_group AND c.is_active));
CREATE FUNCTION public.catalog_public_taxonomy(_admin boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
IF _admin AND NOT public.has_role(auth.uid(),'super_admin') THEN RAISE EXCEPTION 'forbidden'; END IF;
RETURN jsonb_build_object('groups',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',c.id,'slug',regexp_replace(c.slug,'^public_',''),'active',c.is_active,'order',c.sort_order,'names',COALESCE((SELECT jsonb_object_agg(t.language_code,t.name) FROM catalog_category_translations t WHERE t.category_id=c.id),'{}'::jsonb),'members',COALESCE((SELECT jsonb_agg(o.slug ORDER BY o.sort_order,o.id) FROM catalog_public_group_occasions l JOIN catalog_occasions o ON o.id=l.occasion_id WHERE l.category_id=c.id AND (_admin OR (o.is_active AND o.public_visible))),'[]'::jsonb)) ORDER BY c.sort_order,c.id) FROM catalog_categories c WHERE c.is_public_group AND (_admin OR c.is_active)),'[]'::jsonb),'occasions',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',o.id,'slug',o.slug,'visible',o.public_visible,'active',o.is_active,'names',COALESCE((SELECT jsonb_object_agg(t.language_code,t.name) FROM catalog_occasion_translations t WHERE t.occasion_id=o.id),'{}'::jsonb)) ORDER BY o.sort_order,o.id) FROM catalog_occasions o WHERE _admin OR (o.is_active AND o.public_visible)),'[]'::jsonb));
END $$;
GRANT EXECUTE ON FUNCTION public.catalog_public_taxonomy(boolean) TO anon,authenticated;
CREATE FUNCTION public.admin_save_catalog_public_group(_id uuid,_names jsonb,_members text[],_active boolean,_order integer) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE prior jsonb;
BEGIN
IF NOT public.has_role(auth.uid(),'super_admin') THEN RAISE EXCEPTION 'forbidden'; END IF;
IF _order < 0 OR _order > 10000 OR jsonb_typeof(_names) <> 'object' OR EXISTS(SELECT 1 FROM unnest(ARRAY['en','ru','uk','pl','de','fr']) l WHERE length(trim(COALESCE(_names->>l,''))) NOT BETWEEN 1 AND 200) THEN RAISE EXCEPTION 'invalid_group'; END IF;
SELECT to_jsonb(c) INTO prior FROM catalog_categories c WHERE id=_id AND is_public_group FOR UPDATE;
IF prior IS NULL THEN RAISE EXCEPTION 'group_missing'; END IF;
IF EXISTS(SELECT 1 FROM unnest(_members) m WHERE NOT EXISTS(SELECT 1 FROM catalog_occasions o WHERE o.slug=m)) THEN RAISE EXCEPTION 'occasion_missing'; END IF;
UPDATE catalog_categories SET is_active=_active,sort_order=_order,updated_at=now() WHERE id=_id;
INSERT INTO catalog_category_translations(category_id,language_code,name) SELECT _id,l,_names->>l FROM unnest(ARRAY['en','ru','uk','pl','de','fr']) l ON CONFLICT(category_id,language_code) DO UPDATE SET name=EXCLUDED.name,updated_at=now();
DELETE FROM catalog_public_group_occasions WHERE category_id=_id;
INSERT INTO catalog_public_group_occasions(category_id,occasion_id) SELECT _id,id FROM catalog_occasions WHERE slug=ANY(_members);
INSERT INTO admin_audit_log(admin_user_id,action_type,previous_value,new_value) VALUES(auth.uid(),'catalog_public_group_updated',prior,jsonb_build_object('id',_id,'names',_names,'members',_members,'active',_active,'order',_order));
END $$;
REVOKE ALL ON FUNCTION public.admin_save_catalog_public_group(uuid,jsonb,text[],boolean,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.admin_save_catalog_public_group(uuid,jsonb,text[],boolean,integer) TO authenticated;
CREATE FUNCTION public.admin_set_catalog_occasion_visibility(_id uuid,_visible boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE prior boolean;
BEGIN
IF NOT public.has_role(auth.uid(),'super_admin') THEN RAISE EXCEPTION 'forbidden'; END IF;
SELECT public_visible INTO prior FROM catalog_occasions WHERE id=_id FOR UPDATE;
IF NOT FOUND THEN RAISE EXCEPTION 'occasion_missing'; END IF;
UPDATE catalog_occasions SET public_visible=_visible,updated_at=now() WHERE id=_id;
INSERT INTO admin_audit_log(admin_user_id,action_type,previous_value,new_value) VALUES(auth.uid(),'catalog_public_occasion_visibility_updated',jsonb_build_object('id',_id,'visible',prior),jsonb_build_object('id',_id,'visible',_visible));
END $$;
REVOKE ALL ON FUNCTION public.admin_set_catalog_occasion_visibility(uuid,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.admin_set_catalog_occasion_visibility(uuid,boolean) TO authenticated;