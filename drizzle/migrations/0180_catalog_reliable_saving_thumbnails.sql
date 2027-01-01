CREATE OR REPLACE FUNCTION public.admin_catalog_save_variant(_id uuid, _base jsonb, _junctions jsonb, _translations jsonb, _designs jsonb, _auto text[]) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE r public.catalog_card_variants; d public.catalog_text_designs; t public.catalog_card_translations; j jsonb;
BEGIN
 IF NOT public.staff_section(auth.uid(),'catalog') THEN RAISE EXCEPTION 'forbidden'; END IF;
 SELECT * INTO r FROM public.catalog_card_variants WHERE id=_id FOR UPDATE;
 IF NOT FOUND THEN r:=jsonb_populate_record(NULL::public.catalog_card_variants,_base || jsonb_build_object('id',_id));
 INSERT INTO public.catalog_card_variants(id,background_id,internal_name,primary_occasion_id,style_id,mood_id,orientation,age_group_id,status,is_new,is_popular,is_recommended,is_hidden,is_archived,allow_sharing,allow_downloading,display_order,publication_date,internal_notes,search_keywords) VALUES (_id,r.background_id,r.internal_name,r.primary_occasion_id,r.style_id,r.mood_id,r.orientation,r.age_group_id,r.status,r.is_new,r.is_popular,r.is_recommended,r.is_hidden,r.is_archived,r.allow_sharing,r.allow_downloading,r.display_order,r.publication_date,r.internal_notes,r.search_keywords);
 ELSE
 r:=jsonb_populate_record(r,_base);
 UPDATE public.catalog_card_variants SET background_id=r.background_id,internal_name=r.internal_name,primary_occasion_id=r.primary_occasion_id,style_id=r.style_id,mood_id=r.mood_id,orientation=r.orientation,age_group_id=r.age_group_id,status=r.status,is_new=r.is_new,is_popular=r.is_popular,is_recommended=r.is_recommended,is_hidden=r.is_hidden,is_archived=r.is_archived,allow_sharing=r.allow_sharing,allow_downloading=r.allow_downloading,display_order=r.display_order,publication_date=r.publication_date,internal_notes=r.internal_notes,search_keywords=r.search_keywords WHERE id=_id;
 END IF;
 DELETE FROM public.card_variant_additional_occasions WHERE card_variant_id=_id;
 INSERT INTO public.card_variant_additional_occasions(card_variant_id,occasion_id) SELECT _id,value::uuid FROM jsonb_array_elements_text(_junctions->'additional_occasions') ON CONFLICT DO NOTHING;
 DELETE FROM public.card_variant_categories WHERE card_variant_id=_id;
 INSERT INTO public.card_variant_categories(card_variant_id,category_id) SELECT _id,value::uuid FROM jsonb_array_elements_text(_junctions->'categories') ON CONFLICT DO NOTHING;
 DELETE FROM public.card_variant_recipients WHERE card_variant_id=_id;
 INSERT INTO public.card_variant_recipients(card_variant_id,recipient_id) SELECT _id,value::uuid FROM jsonb_array_elements_text(_junctions->'recipients') ON CONFLICT DO NOTHING;
 DELETE FROM public.card_variant_tags WHERE card_variant_id=_id;
 INSERT INTO public.card_variant_tags(card_variant_id,tag_id) SELECT _id,value::uuid FROM jsonb_array_elements_text(_junctions->'tags') ON CONFLICT DO NOTHING;
 DELETE FROM public.card_variant_visual_objects WHERE card_variant_id=_id;
 INSERT INTO public.card_variant_visual_objects(card_variant_id,visual_object_id) SELECT _id,value::uuid FROM jsonb_array_elements_text(_junctions->'visual_objects') ON CONFLICT DO NOTHING;
 DELETE FROM public.card_variant_themes WHERE card_variant_id=_id;
 INSERT INTO public.card_variant_themes(card_variant_id,theme_id) SELECT _id,value::uuid FROM jsonb_array_elements_text(_junctions->'themes') ON CONFLICT DO NOTHING;
 DELETE FROM public.card_variant_seasons WHERE card_variant_id=_id;
 INSERT INTO public.card_variant_seasons(card_variant_id,season_id) SELECT _id,value::uuid FROM jsonb_array_elements_text(_junctions->'seasons') ON CONFLICT DO NOTHING;
 FOR j IN SELECT value FROM jsonb_array_elements(_translations) LOOP
 t:=jsonb_populate_record(NULL::public.catalog_card_translations,j || jsonb_build_object('card_variant_id',_id));
 INSERT INTO public.catalog_card_translations(card_variant_id,language_code,title,greeting_text,description,search_keywords,translation_status) VALUES(t.card_variant_id,t.language_code,t.title,t.greeting_text,t.description,t.search_keywords,t.translation_status) ON CONFLICT(card_variant_id,language_code) DO UPDATE SET title=EXCLUDED.title,greeting_text=EXCLUDED.greeting_text,description=EXCLUDED.description,search_keywords=EXCLUDED.search_keywords,translation_status=EXCLUDED.translation_status;
 END LOOP;
 FOR j IN SELECT value FROM jsonb_array_elements(_designs) LOOP
 SELECT * INTO d FROM public.catalog_text_designs WHERE card_variant_id=_id AND language_code IS NOT DISTINCT FROM j->>'language_code' LIMIT 1;
 IF FOUND THEN
 d:=jsonb_populate_record(d,j);
 UPDATE public.catalog_text_designs SET text_x=d.text_x,text_y=d.text_y,text_width=d.text_width,alignment=d.alignment,font_family=d.font_family,font_size=d.font_size,font_weight=d.font_weight,line_height=d.line_height,text_color=d.text_color,background_opacity=d.background_opacity,text_shadow=d.text_shadow,rotation=d.rotation,max_lines=d.max_lines WHERE id=d.id;
 ELSE
 d:=jsonb_populate_record(NULL::public.catalog_text_designs,j || jsonb_build_object('card_variant_id',_id));
 INSERT INTO public.catalog_text_designs(card_variant_id,language_code,text_x,text_y,text_width,alignment,font_family,font_size,font_weight,line_height,text_color,background_opacity,text_shadow,rotation,max_lines) VALUES(d.card_variant_id,d.language_code,d.text_x,d.text_y,d.text_width,d.alignment,d.font_family,d.font_size,d.font_weight,d.line_height,d.text_color,d.background_opacity,d.text_shadow,d.rotation,d.max_lines);
 END IF;
 END LOOP;
 DELETE FROM public.catalog_text_designs WHERE card_variant_id=_id AND language_code=ANY(_auto);
 RETURN _id;
END; $$;
REVOKE ALL ON FUNCTION public.admin_catalog_save_variant(uuid,jsonb,jsonb,jsonb,jsonb,text[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.admin_catalog_save_variant(uuid,jsonb,jsonb,jsonb,jsonb,text[]) TO authenticated;

CREATE TABLE public.catalog_thumbnail_jobs (
 source_asset_id uuid PRIMARY KEY REFERENCES public.media_assets(id),
 thumbnail_asset_id uuid REFERENCES public.media_assets(id),
 token uuid NOT NULL, locked_until timestamptz NOT NULL,
 object_key text NOT NULL, completed_at timestamptz
);
CREATE INDEX catalog_thumbnail_asset_idx ON public.catalog_thumbnail_jobs(thumbnail_asset_id);
GRANT ALL ON public.catalog_thumbnail_jobs TO service_role;
ALTER TABLE public.catalog_thumbnail_jobs ENABLE ROW LEVEL SECURITY;
CREATE OR REPLACE FUNCTION public.catalog_claim_thumbnail(_source uuid, _token uuid, _key text) RETURNS public.catalog_thumbnail_jobs
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r public.catalog_thumbnail_jobs;
BEGIN
 INSERT INTO public.catalog_thumbnail_jobs(source_asset_id,token,locked_until,object_key)
 VALUES(_source,_token,now()+interval '10 minutes',_key)
 ON CONFLICT(source_asset_id) DO UPDATE SET token=_token,locked_until=now()+interval '10 minutes'
 WHERE catalog_thumbnail_jobs.completed_at IS NULL AND catalog_thumbnail_jobs.locked_until<now()
 RETURNING * INTO r;
 IF r.source_asset_id IS NULL THEN SELECT * INTO r FROM public.catalog_thumbnail_jobs WHERE source_asset_id=_source; END IF;
 RETURN r;
END; $$;
CREATE OR REPLACE FUNCTION public.catalog_finish_thumbnail(_source uuid,_token uuid,_asset uuid) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r public.catalog_thumbnail_jobs; a public.media_assets; original public.media_assets;
BEGIN
 SELECT * INTO r FROM public.catalog_thumbnail_jobs WHERE source_asset_id=_source FOR UPDATE;
 IF r.completed_at IS NOT NULL AND r.thumbnail_asset_id=_asset THEN RETURN; END IF;
 IF r.token IS DISTINCT FROM _token OR r.locked_until<=now() THEN RAISE EXCEPTION 'lease_lost'; END IF;
 SELECT * INTO a FROM public.media_assets WHERE id=_asset AND deleted_at IS NULL;
 SELECT * INTO original FROM public.media_assets WHERE id=_source AND deleted_at IS NULL;
 IF a.id IS NULL OR original.id IS NULL OR a.storage_bucket<>'r2' OR a.storage_path<>r.object_key
 OR a.width IS NULL OR a.height IS NULL OR a.width<1 OR a.height<1 OR greatest(a.width,a.height)>400
 OR a.file_size IS NULL OR a.file_size>204800 OR a.id=_source
 OR (a.storage_bucket=original.storage_bucket AND a.storage_path=original.storage_path)
 OR NOT EXISTS(SELECT 1 FROM public.storage_placements WHERE object_key=a.storage_path AND provider='r2' AND status='present' AND checksum IS NOT NULL)
 THEN RAISE EXCEPTION 'thumbnail_unverified'; END IF;
 UPDATE public.catalog_thumbnail_jobs SET thumbnail_asset_id=_asset,completed_at=now() WHERE source_asset_id=_source;
 UPDATE public.catalog_backgrounds b SET thumbnail_media_asset_id=_asset WHERE primary_media_asset_id=_source AND deleted_at IS NULL
 AND NOT EXISTS(SELECT 1 FROM public.media_assets old WHERE old.id=b.thumbnail_media_asset_id AND old.id<>_source
 AND old.deleted_at IS NULL AND greatest(old.width,old.height)<=400 AND old.width>0 AND old.height>0 AND old.file_size<=204800
 AND (old.storage_bucket<>original.storage_bucket OR old.storage_path<>original.storage_path));
END; $$;
REVOKE ALL ON FUNCTION public.catalog_claim_thumbnail(uuid,uuid,text),public.catalog_finish_thumbnail(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.catalog_claim_thumbnail(uuid,uuid,text),public.catalog_finish_thumbnail(uuid,uuid,uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.catalog_missing_thumbnails() RETURNS SETOF uuid
 LANGUAGE sql SECURITY DEFINER SET search_path=public AS $$
 SELECT DISTINCT b.primary_media_asset_id FROM public.catalog_backgrounds b
 JOIN public.media_assets a ON a.id=b.primary_media_asset_id AND a.deleted_at IS NULL
 LEFT JOIN public.media_assets t ON t.id=b.thumbnail_media_asset_id AND t.deleted_at IS NULL
 WHERE b.deleted_at IS NULL AND (t.id IS NULL OR t.id=a.id OR (t.storage_bucket=a.storage_bucket AND t.storage_path=a.storage_path)
 OR t.width IS NULL OR t.height IS NULL OR t.file_size IS NULL OR greatest(t.width,t.height)>400 OR t.file_size>204800)
 ORDER BY b.primary_media_asset_id LIMIT 5;
$$;
REVOKE ALL ON FUNCTION public.catalog_missing_thumbnails() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.catalog_missing_thumbnails() TO service_role;
