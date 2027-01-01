CREATE INDEX catalog_admin_bg_created_idx ON public.catalog_backgrounds(created_at DESC,id) WHERE deleted_at IS NULL;
CREATE INDEX catalog_admin_cv_created_idx ON public.catalog_card_variants(created_at DESC,id) WHERE deleted_at IS NULL;
CREATE INDEX catalog_admin_cv_order_idx ON public.catalog_card_variants(display_order,id) WHERE deleted_at IS NULL;
CREATE FUNCTION public.catalog_admin_translation_state(_id uuid,_lang text) RETURNS integer LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$ SELECT COALESCE((SELECT (length(trim(COALESCE(title,'')))>0)::int+(length(trim(COALESCE(greeting_text,'')))>0)::int+(length(trim(COALESCE(description,'')))>0)::int FROM catalog_card_translations WHERE card_variant_id=_id AND language_code=_lang),0) $$;
REVOKE ALL ON FUNCTION public.catalog_admin_translation_state(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.catalog_admin_translation_state(uuid,text) TO authenticated;
CREATE FUNCTION public.catalog_admin_missing(_id uuid,_lang text DEFAULT '',_field text DEFAULT '') RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
SELECT EXISTS(SELECT 1 FROM unnest(ARRAY['en','ru','uk','pl','de','fr']) l LEFT JOIN catalog_card_translations t ON t.card_variant_id=_id AND t.language_code=l WHERE (CASE _field WHEN 'catalogTitle' THEN length(trim(COALESCE(t.title,'')))=0 WHEN 'textOnCard' THEN length(trim(COALESCE(t.greeting_text,'')))=0 WHEN 'shortDescription' THEN length(trim(COALESCE(t.description,'')))=0 WHEN 'searchKeywords' THEN cardinality(COALESCE(t.search_keywords,ARRAY[]::text[]))=0 ELSE public.catalog_admin_translation_state(_id,l)<3 OR cardinality(COALESCE(t.search_keywords,ARRAY[]::text[]))=0 END)) AND (_lang='' OR public.catalog_admin_translation_state(_id,_lang)<3)
$$;
REVOKE ALL ON FUNCTION public.catalog_admin_missing(uuid,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.catalog_admin_missing(uuid,text,text) TO authenticated;
CREATE FUNCTION public.admin_catalog_page(_kind text,_page integer DEFAULT 1,_filters jsonb DEFAULT '{}'::jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE result jsonb; q text := trim(COALESCE(_filters->>'q','')); sort_key text:=COALESCE(_filters->>'sort','newest');
BEGIN
IF NOT COALESCE(public.staff_section(auth.uid(),'catalog'),false) THEN RAISE EXCEPTION 'forbidden'; END IF;
IF _kind NOT IN ('background','variant','picker') THEN RAISE EXCEPTION 'invalid_kind'; END IF;
IF _kind IN ('background','picker') THEN
WITH filtered AS MATERIALIZED (
SELECT b.* FROM catalog_backgrounds b WHERE b.deleted_at IS NULL
AND (_kind<>'picker' OR b.status::text<>'archived')
AND (q='' OR strpos(lower(b.internal_name||' '||b.metadata::text),lower(q))>0)
AND (COALESCE(_filters->>'status','')='' OR b.status::text=_filters->>'status')
AND (COALESCE(_filters->>'orientation','')='' OR b.orientation::text=_filters->>'orientation')
AND (COALESCE(_filters->>'style','')='' OR COALESCE(b.metadata->'visualStyles','[]'::jsonb) ? (_filters->>'style'))
AND (COALESCE(_filters->>'mood','')='' OR COALESCE(b.metadata->'mood','[]'::jsonb) ? (_filters->>'mood'))
AND (COALESCE(_filters->>'obj','')='' OR COALESCE(b.metadata->'visualObjects','[]'::jsonb) ? (_filters->>'obj'))
), ranked AS (SELECT id,row_number() OVER(ORDER BY CASE WHEN sort_key='name' THEN lower(internal_name) END ASC,CASE WHEN sort_key='oldest' THEN created_at END ASC,CASE WHEN sort_key NOT IN ('name','oldest') THEN created_at END DESC,id) AS rn FROM filtered), cnt AS (SELECT count(*) n FROM filtered), pg AS (SELECT greatest(1,least(greatest(1,_page),greatest(1,ceil(n/20.0)::integer))) p,n FROM cnt)
SELECT jsonb_build_object('total',pg.n,'page',pg.p,'ids',COALESCE((SELECT jsonb_agg(r.id ORDER BY r.rn) FROM ranked r WHERE r.rn>(pg.p-1)*20 AND r.rn<=pg.p*20),'[]'::jsonb)) INTO result FROM pg;
ELSE
WITH filtered AS MATERIALIZED (
SELECT v.* FROM catalog_card_variants v WHERE v.deleted_at IS NULL
AND (q='' OR strpos(lower(v.internal_name||' '||array_to_string(COALESCE(v.search_keywords,ARRAY[]::text[]),' ')),lower(q))>0 OR EXISTS(SELECT 1 FROM catalog_card_translations t WHERE t.card_variant_id=v.id AND strpos(lower(COALESCE(t.title,'')||' '||COALESCE(t.greeting_text,'')||' '||array_to_string(COALESCE(t.search_keywords,ARRAY[]::text[]),' ')),lower(q))>0))
AND (COALESCE(_filters->>'status','')='' OR v.status::text=_filters->>'status')
AND (COALESCE(jsonb_array_length(_filters->'statuses'),0)=0 OR (_filters->'statuses') ? v.status::text)
AND (COALESCE(_filters->>'orientation','')='' OR v.orientation::text=_filters->>'orientation')
AND (COALESCE(_filters->>'occasion','')='' OR EXISTS(SELECT 1 FROM catalog_occasions o WHERE o.slug=_filters->>'occasion' AND (o.id=v.primary_occasion_id OR EXISTS(SELECT 1 FROM card_variant_additional_occasions a WHERE a.card_variant_id=v.id AND a.occasion_id=o.id))))
AND (COALESCE(_filters->>'recipient','')='' OR EXISTS(SELECT 1 FROM card_variant_recipients a JOIN catalog_recipients r ON r.id=a.recipient_id WHERE a.card_variant_id=v.id AND r.slug=_filters->>'recipient'))
AND (COALESCE(_filters->>'category','')='' OR EXISTS(SELECT 1 FROM card_variant_categories a JOIN catalog_categories c ON c.id=a.category_id WHERE a.card_variant_id=v.id AND c.slug=_filters->>'category'))
AND (COALESCE(_filters->>'style','')='' OR EXISTS(SELECT 1 FROM catalog_styles s WHERE s.id=v.style_id AND s.slug=_filters->>'style'))
AND (COALESCE(_filters->>'mood','')='' OR EXISTS(SELECT 1 FROM catalog_moods m WHERE m.id=v.mood_id AND m.slug=_filters->>'mood'))
AND (COALESCE(_filters->>'langFilter','')<>'incomplete' OR EXISTS(SELECT 1 FROM unnest(ARRAY['en','ru','uk','pl','de','fr']) l WHERE catalog_admin_translation_state(v.id,l)<3))
AND (NOT COALESCE((_filters->>'flagNew')::boolean,false) OR v.is_new)
AND (NOT COALESCE((_filters->>'flagPop')::boolean,false) OR v.is_popular)
AND (NOT COALESCE((_filters->>'flagRec')::boolean,false) OR v.is_recommended)
AND (NOT COALESCE((_filters->>'missing')::boolean,false) OR catalog_admin_missing(v.id,COALESCE(_filters->>'missingLang',''),COALESCE(_filters->>'fieldFilter','')))
), ranked AS (SELECT id,row_number() OVER(ORDER BY CASE WHEN sort_key='name' THEN lower(internal_name) END ASC,CASE WHEN sort_key='order' THEN display_order END ASC,CASE WHEN sort_key='oldest' THEN created_at END ASC,CASE WHEN sort_key NOT IN ('name','oldest','order') THEN created_at END DESC,id) rn FROM filtered), cnt AS (SELECT count(*) n FROM filtered), pg AS (SELECT greatest(1,least(greatest(1,_page),greatest(1,ceil(n/20.0)::integer))) p,n FROM cnt)
SELECT jsonb_build_object('total',pg.n,'page',pg.p,'ids',COALESCE((SELECT jsonb_agg(r.id ORDER BY r.rn) FROM ranked r WHERE r.rn>(pg.p-1)*20 AND r.rn<=pg.p*20),'[]'::jsonb)) INTO result FROM pg;
END IF;
RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.admin_catalog_page(text,integer,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.admin_catalog_page(text,integer,jsonb) TO authenticated;
CREATE FUNCTION public.admin_catalog_statistics() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE result jsonb;
BEGIN
IF NOT COALESCE(public.staff_section(auth.uid(),'catalog'),false) THEN RAISE EXCEPTION 'forbidden'; END IF;
WITH v AS MATERIALIZED (SELECT * FROM catalog_card_variants WHERE deleted_at IS NULL), b AS MATERIALIZED (SELECT * FROM catalog_backgrounds WHERE deleted_at IS NULL), usage_rows AS (
SELECT 'occasion' kind,o.slug,'v:'||x.id::text ref FROM catalog_occasions o JOIN catalog_card_variants x ON x.primary_occasion_id=o.id
UNION SELECT 'occasion',o.slug,'v:'||a.card_variant_id::text FROM card_variant_additional_occasions a JOIN catalog_occasions o ON o.id=a.occasion_id
UNION SELECT 'recipient',r.slug,'v:'||a.card_variant_id::text FROM card_variant_recipients a JOIN catalog_recipients r ON r.id=a.recipient_id
UNION SELECT 'style',s.slug,'v:'||x.id::text FROM catalog_styles s JOIN catalog_card_variants x ON x.style_id=s.id
UNION SELECT 'mood',m.slug,'v:'||x.id::text FROM catalog_moods m JOIN catalog_card_variants x ON x.mood_id=m.id
UNION SELECT 'ageGroup',a.slug,'v:'||x.id::text FROM catalog_age_groups a JOIN catalog_card_variants x ON x.age_group_id=a.id
UNION SELECT 'visualObject',o.slug,'v:'||a.card_variant_id::text FROM card_variant_visual_objects a JOIN catalog_visual_objects o ON o.id=a.visual_object_id
UNION SELECT 'theme',t.slug,'v:'||a.card_variant_id::text FROM card_variant_themes a JOIN catalog_themes t ON t.id=a.theme_id
UNION SELECT 'season',s.slug,'v:'||a.card_variant_id::text FROM card_variant_seasons a JOIN catalog_seasons s ON s.id=a.season_id
UNION SELECT 'category',c.slug,'v:'||a.card_variant_id::text FROM card_variant_categories a JOIN catalog_categories c ON c.id=a.category_id
UNION SELECT 'orientation',orientation::text,'v:'||id::text FROM catalog_card_variants
UNION SELECT 'orientation',orientation::text,'b:'||id::text FROM catalog_backgrounds
UNION SELECT 'style',s.slug,'b:'||x.id::text FROM catalog_styles s JOIN catalog_backgrounds x ON COALESCE(x.metadata->'visualStyles','[]'::jsonb) ? s.slug
UNION SELECT 'mood',m.slug,'b:'||x.id::text FROM catalog_moods m JOIN catalog_backgrounds x ON COALESCE(x.metadata->'mood','[]'::jsonb) ? m.slug
UNION SELECT 'visualObject',o.slug,'b:'||x.id::text FROM catalog_visual_objects o JOIN catalog_backgrounds x ON COALESCE(x.metadata->'visualObjects','[]'::jsonb) ? o.slug
), usage_counts AS (SELECT kind||':'||slug k,count(*) n FROM usage_rows GROUP BY kind,slug), lc AS (SELECT l, count(*) FILTER(WHERE catalog_admin_translation_state(v.id,l)=3) complete,count(*) FILTER(WHERE catalog_admin_translation_state(v.id,l) IN (1,2)) partial,count(*) FILTER(WHERE catalog_admin_translation_state(v.id,l)=0) missing FROM unnest(ARRAY['en','ru','uk','pl','de','fr']) l LEFT JOIN v ON true GROUP BY l)
SELECT jsonb_build_object('totalBackgrounds',(SELECT count(*) FROM b),'totalVariants',(SELECT count(*) FROM v),'publishedN',(SELECT count(*) FROM v WHERE status='published'),'draftsN',(SELECT count(*) FROM v WHERE status='draft'),'hiddenN',(SELECT count(*) FROM v WHERE status='hidden'),'missingTr',(SELECT count(*) FROM v WHERE EXISTS(SELECT 1 FROM unnest(ARRAY['en','ru','uk','pl','de','fr']) l WHERE catalog_admin_translation_state(v.id,l)<3)),'noKeywords',(SELECT count(*) FROM v WHERE NOT EXISTS(SELECT 1 FROM catalog_card_translations t WHERE t.card_variant_id=v.id AND cardinality(COALESCE(t.search_keywords,ARRAY[]::text[]))>0)),'bgNoVariant',(SELECT count(*) FROM b WHERE NOT EXISTS(SELECT 1 FROM v WHERE v.background_id=b.id)),'usage',COALESCE((SELECT jsonb_object_agg(k,n) FROM usage_counts),'{}'::jsonb),'byOccasion',COALESCE((SELECT jsonb_agg(jsonb_build_array(slug,n)) FROM (SELECT COALESCE(o.slug,'') slug,count(*) n FROM v LEFT JOIN catalog_occasions o ON o.id=v.primary_occasion_id GROUP BY o.slug ORDER BY count(*) DESC,o.slug LIMIT 8)s),'[]'::jsonb),'byRecipient',COALESCE((SELECT jsonb_agg(jsonb_build_array(slug,n)) FROM (SELECT r.slug,count(*) n FROM v JOIN card_variant_recipients a ON a.card_variant_id=v.id JOIN catalog_recipients r ON r.id=a.recipient_id GROUP BY r.slug ORDER BY count(*) DESC,r.slug LIMIT 8)s),'[]'::jsonb),'languages',COALESCE((SELECT jsonb_object_agg(l,jsonb_build_object('complete',complete,'partial',partial,'missing',missing)) FROM lc),'{}'::jsonb),'recentIds',COALESCE((SELECT jsonb_agg(id ORDER BY updated_at DESC,id) FROM (SELECT id,updated_at FROM v ORDER BY updated_at DESC,id LIMIT 6)s),'[]'::jsonb),'reused',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',id,'n',n) ORDER BY n DESC,id) FROM (SELECT b.id,count(v.id) n FROM b LEFT JOIN v ON v.background_id=b.id GROUP BY b.id ORDER BY count(v.id) DESC,b.id LIMIT 4)s),'[]'::jsonb)) INTO result;
RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.admin_catalog_statistics() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.admin_catalog_statistics() TO authenticated;