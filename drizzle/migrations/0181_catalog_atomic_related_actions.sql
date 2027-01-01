CREATE OR REPLACE FUNCTION public.admin_catalog_bulk_patch(_ids uuid[],_patch jsonb) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE r public.catalog_card_variants; n integer:=0;
BEGIN
 IF NOT public.staff_section(auth.uid(),'catalog') THEN RAISE EXCEPTION 'forbidden'; END IF;
 IF cardinality(_ids)>20 OR cardinality(_ids)<1 THEN RAISE EXCEPTION 'bad_batch'; END IF;
 FOR r IN SELECT * FROM public.catalog_card_variants WHERE id=ANY(_ids) AND deleted_at IS NULL ORDER BY id FOR UPDATE LOOP
  r:=jsonb_populate_record(r,_patch);
  UPDATE public.catalog_card_variants SET status=r.status,is_new=r.is_new,is_popular=r.is_popular,is_recommended=r.is_recommended,
  is_hidden=r.is_hidden,is_archived=r.is_archived,allow_sharing=r.allow_sharing,allow_downloading=r.allow_downloading,
  display_order=r.display_order,internal_name=r.internal_name,internal_notes=r.internal_notes,publication_date=r.publication_date,
  primary_occasion_id=r.primary_occasion_id,background_id=r.background_id WHERE id=r.id;
  n:=n+1;
 END LOOP;
 IF n<>(SELECT count(DISTINCT x) FROM unnest(_ids) x) THEN RAISE EXCEPTION 'catalog_bulk_incomplete'; END IF;
END; $$;
REVOKE ALL ON FUNCTION public.admin_catalog_bulk_patch(uuid[],jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.admin_catalog_bulk_patch(uuid[],jsonb) TO authenticated;
CREATE OR REPLACE FUNCTION public.admin_catalog_taxonomy_write(_kind text,_id uuid,_patch jsonb,_names jsonb,_new boolean DEFAULT false,_order uuid[] DEFAULT NULL) RETURNS uuid
 LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE tbl text; tr text; fk text; old jsonb; merged jsonb; item record; changed integer; rowid uuid; idx integer:=0;
BEGIN
 IF NOT public.staff_section(auth.uid(),'catalog') THEN RAISE EXCEPTION 'forbidden'; END IF;
 SELECT v.t,v.tr,v.fk INTO tbl,tr,fk FROM (VALUES
 ('occasion','catalog_occasions','catalog_occasion_translations','occasion_id'),
 ('recipient','catalog_recipients','catalog_recipient_translations','recipient_id'),
 ('category','catalog_categories','catalog_category_translations','category_id'),
 ('tag','catalog_tags','catalog_tag_translations','tag_id'),
 ('style','catalog_styles','catalog_style_translations','style_id'),
 ('mood','catalog_moods','catalog_mood_translations','mood_id'),
 ('visual_object','catalog_visual_objects','catalog_visual_object_translations','visual_object_id'),
 ('age_group','catalog_age_groups','catalog_age_group_translations','age_group_id'),
 ('season','catalog_seasons','catalog_season_translations','season_id'),
 ('theme','catalog_themes','catalog_theme_translations','theme_id')) v(k,t,tr,fk) WHERE v.k=_kind;
 IF tbl IS NULL THEN RAISE EXCEPTION 'bad_kind'; END IF;
 IF _order IS NOT NULL THEN
  FOREACH rowid IN ARRAY _order LOOP
   idx:=idx+1;
   EXECUTE format('UPDATE public.%I SET sort_order=$1 WHERE id=$2',tbl) USING idx,rowid;
   GET DIAGNOSTICS changed=ROW_COUNT;
   IF changed<>1 THEN RAISE EXCEPTION 'taxonomy_not_found'; END IF;
  END LOOP;
  RETURN _id;
 END IF;
 EXECUTE format('SELECT to_jsonb(t) FROM public.%I t WHERE id=$1 FOR UPDATE',tbl) INTO old USING _id;
 IF old IS NULL THEN
  IF NOT _new THEN RAISE EXCEPTION 'taxonomy_not_found'; END IF;
  EXECUTE format('INSERT INTO public.%I(id,slug,sort_order,is_active) VALUES($1,$2,$3,$4)',tbl)
   USING _id,_patch->>'slug',(_patch->>'sort_order')::integer,(_patch->>'is_active')::boolean;
  old:=_patch;
 END IF;
 merged:=old || _patch;
 EXECUTE format('UPDATE public.%I SET sort_order=$1,is_active=$2 WHERE id=$3',tbl) USING (merged->>'sort_order')::integer,(merged->>'is_active')::boolean,_id;
 IF _kind IN ('occasion','recipient','category') AND _patch ? 'icon' THEN
  EXECUTE format('UPDATE public.%I SET icon=$1 WHERE id=$2',tbl) USING _patch->>'icon',_id;
 END IF;
 FOR item IN SELECT key,value FROM jsonb_each_text(_names) LOOP
  IF item.key NOT IN ('en','ru','uk','pl','de','fr') THEN RAISE EXCEPTION 'bad_language'; END IF;
  EXECUTE format('INSERT INTO public.%I(%I,language_code,name) VALUES($1,$2,$3) ON CONFLICT(%I,language_code) DO UPDATE SET name=EXCLUDED.name',tr,fk,fk) USING _id,item.key,item.value;
 END LOOP;
 RETURN _id;
END; $$;
REVOKE ALL ON FUNCTION public.admin_catalog_taxonomy_write(text,uuid,jsonb,jsonb,boolean,uuid[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.admin_catalog_taxonomy_write(text,uuid,jsonb,jsonb,boolean,uuid[]) TO authenticated;
