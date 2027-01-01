CREATE FUNCTION public.catalog_public_slug(_v text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path=public AS $$
  SELECT regexp_replace(regexp_replace(lower(btrim(COALESCE(_v,''))),'[\s-]+','_','g'),'^(ev|occ|cat)_','')
$$;
REVOKE ALL ON FUNCTION public.catalog_public_slug(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.catalog_public_slug(text) TO service_role;

CREATE FUNCTION public.public_catalog_page(_category text,_query text,_lang text,_after jsonb,_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE
  cat text := NULLIF(public.catalog_public_slug(_category),'');
  q text := lower(btrim(COALESCE(_query,'')));
  lng text := CASE WHEN _lang IN ('en','ru','uk','pl','de','fr') THEN _lang ELSE 'en' END;
  lim integer := LEAST(GREATEST(COALESCE(_limit,24),1),48);
  grp uuid;
  a_o integer; a_c timestamptz; a_id uuid;
  found jsonb; n integer;
BEGIN
  IF cat = 'all' THEN cat := NULL; END IF;
  IF cat IS NOT NULL THEN
    SELECT c.id INTO grp FROM catalog_categories c
    WHERE c.is_public_group AND c.is_active AND regexp_replace(c.slug,'^public_','') = cat
    ORDER BY c.sort_order,c.id LIMIT 1;
  END IF;
  IF _after IS NOT NULL AND jsonb_typeof(_after) = 'object' THEN
    a_o := (_after->>'o')::integer; a_c := (_after->>'c')::timestamptz; a_id := (_after->>'id')::uuid;
    IF a_o IS NULL OR a_c IS NULL OR a_id IS NULL THEN RAISE EXCEPTION 'invalid_cursor'; END IF;
  END IF;

  WITH vis AS (
    SELECT o.id, o.slug, public.catalog_public_slug(o.slug) AS key
    FROM catalog_occasions o WHERE o.is_active AND o.public_visible
  ), page AS (
    SELECT v.id, v.display_order, v.created_at
    FROM catalog_card_variants v
    CROSS JOIN LATERAL (SELECT ARRAY(
      SELECT v.primary_occasion_id WHERE v.primary_occasion_id IS NOT NULL
      UNION SELECT x.occasion_id FROM card_variant_additional_occasions x WHERE x.card_variant_id = v.id) AS linked) l
    CROSS JOIN LATERAL (SELECT COALESCE(array_agg(vis.id),'{}'::uuid[]) AS ids, COALESCE(array_agg(vis.key),'{}'::text[]) AS keys
      FROM vis WHERE vis.id = ANY(l.linked)) oc
    WHERE v.status = 'published' AND NOT v.is_hidden AND NOT v.is_archived AND v.deleted_at IS NULL
      AND (cardinality(l.linked) = 0 OR cardinality(oc.ids) > 0)
      AND (cat IS NULL OR CASE WHEN grp IS NOT NULL
        THEN EXISTS(SELECT 1 FROM catalog_public_group_occasions g WHERE g.category_id = grp AND g.occasion_id = ANY(oc.ids))
        ELSE cat = ANY(oc.keys)
          OR EXISTS(SELECT 1 FROM card_variant_categories f JOIN catalog_categories t ON t.id = f.category_id WHERE f.card_variant_id = v.id AND cat IN (public.catalog_public_slug(t.slug), public.catalog_public_slug(t.id::text)))
          OR EXISTS(SELECT 1 FROM card_variant_themes f JOIN catalog_themes t ON t.id = f.theme_id WHERE f.card_variant_id = v.id AND cat IN (public.catalog_public_slug(t.slug), public.catalog_public_slug(t.id::text)))
          OR EXISTS(SELECT 1 FROM card_variant_seasons f JOIN catalog_seasons t ON t.id = f.season_id WHERE f.card_variant_id = v.id AND cat IN (public.catalog_public_slug(t.slug), public.catalog_public_slug(t.id::text)))
          OR EXISTS(SELECT 1 FROM card_variant_recipients f JOIN catalog_recipients t ON t.id = f.recipient_id WHERE f.card_variant_id = v.id AND cat IN (public.catalog_public_slug(t.slug), public.catalog_public_slug(t.id::text)))
        END)
      AND (q = ''
        OR position(q in lower(COALESCE(v.internal_name,''))) > 0
        OR EXISTS(SELECT 1 FROM catalog_card_translations t WHERE t.card_variant_id = v.id
            AND (t.language_code = lng OR NOT EXISTS(SELECT 1 FROM catalog_card_translations t2 WHERE t2.card_variant_id = v.id AND t2.language_code = lng))
            AND position(q in lower(COALESCE(t.title,'') || ' ' || COALESCE(t.greeting_text,''))) > 0)
        OR EXISTS(SELECT 1 FROM vis o WHERE o.id = ANY(oc.ids) AND position(q in lower(COALESCE(
            NULLIF((SELECT t.name FROM catalog_occasion_translations t WHERE t.occasion_id = o.id AND t.language_code = lng LIMIT 1),''),
            NULLIF((SELECT t.name FROM catalog_occasion_translations t WHERE t.occasion_id = o.id AND t.language_code = 'en' LIMIT 1),''),
            o.slug))) > 0))
      AND (a_id IS NULL OR v.display_order > a_o
        OR (v.display_order = a_o AND (v.created_at < a_c OR (v.created_at = a_c AND v.id > a_id))))
    ORDER BY v.display_order, v.created_at DESC, v.id
    LIMIT lim + 1
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id',p.id,'o',p.display_order,'c',p.created_at) ORDER BY p.display_order, p.created_at DESC, p.id),'[]'::jsonb), count(*)
  INTO found, n FROM page p;

  RETURN jsonb_build_object(
    'ids', COALESCE((SELECT jsonb_agg(e->'id' ORDER BY ord) FROM jsonb_array_elements(found) WITH ORDINALITY t(e,ord) WHERE ord <= lim),'[]'::jsonb),
    'next', CASE WHEN n > lim THEN found->(lim - 1) ELSE NULL END);
END $$;
REVOKE ALL ON FUNCTION public.public_catalog_page(text,text,text,jsonb,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.public_catalog_page(text,text,text,jsonb,integer) TO service_role;