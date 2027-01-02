DO $mig$
DECLARE d text; n text;
  PROCEDURE_GUARD constant text := 'live_card_photos';
BEGIN
  -- Order details: photographs and their files.
  SELECT pg_get_functiondef('public.admin_live_order_details(uuid,uuid)'::regprocedure) INTO d;
  IF position(PROCEDURE_GUARD in d) = 0 THEN
    n := replace(d,
      $a$UNION ALL SELECT 'music', a.id, a.music_storage_bucket, a.music_storage_path, a.permanently_deleted_at IS NOT NULL FROM anims a$a$,
      $b$UNION ALL SELECT 'music', a.id, a.music_storage_bucket, a.music_storage_path, a.permanently_deleted_at IS NOT NULL FROM anims a
  UNION ALL SELECT 'photo', ph.id, ph.storage_bucket, ph.storage_path, ph.files_deleted_at IS NOT NULL FROM public.live_card_photos ph JOIN sess s ON s.id = ph.order_id WHERE ph.user_id = _user AND ph.status = 'ready'$b$);
    IF n = d THEN RAISE EXCEPTION 'details_files_not_patched'; END IF; d := n;
    n := replace(d,
      $a$'cards', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'status', c.status, 'prompt', c.prompt,$a$,
      $b$'photos', coalesce((SELECT jsonb_agg(jsonb_build_object('id', ph.id, 'status', ph.status, 'active', ph.active,
      'faces', coalesce(ph.verified_face_count, ph.face_count), 'created_at', ph.created_at, 'removed_at', ph.files_deleted_at) ORDER BY ph.created_at)
      FROM public.live_card_photos ph JOIN sess s ON s.id = ph.order_id WHERE ph.user_id = _user AND ph.status = 'ready'), '[]'::jsonb),
  'cards', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'status', c.status, 'prompt', c.prompt,$b$);
    IF n = d THEN RAISE EXCEPTION 'details_photos_not_patched'; END IF;
    EXECUTE n;
  END IF;

  -- Order list: a project with photographs is one order, with or without pictures.
  SELECT pg_get_functiondef('public.admin_live_orders(uuid,text,uuid,text,integer,integer)'::regprocedure) INTO d;
  IF position(PROCEDURE_GUARD in d) = 0 THEN
    n := replace(d, $a$), orders AS ($a$,
      $b$), photo_agg AS (
  SELECT ph.user_id,
         CASE WHEN s.session_key ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN s.session_key::uuid END AS okey,
         count(*) FILTER (WHERE ph.files_deleted_at IS NULL) AS photos,
         min(ph.created_at) AS created_at, max(ph.created_at) AS updated_at,
         array_agg(ph.storage_path) FILTER (WHERE ph.files_deleted_at IS NULL) AS r2_keys
  FROM public.live_card_photos ph JOIN public.live_card_attempt_sessions s ON s.id = ph.order_id
  WHERE ph.status = 'ready' AND s.session_key ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  GROUP BY 1, 2
), orders AS ($b$);
    IF n = d THEN RAISE EXCEPTION 'list_cte_not_patched'; END IF; d := n;
    n := replace(d, $a$SELECT coalesce(c.user_id, a.user_id) AS user_id, coalesce(c.okey, a.okey) AS okey,$a$,
      $b$SELECT coalesce(c.user_id, a.user_id, ph.user_id) AS user_id, coalesce(c.okey, a.okey, ph.okey) AS okey, coalesce(ph.photos, 0) AS photos,$b$);
    IF n = d THEN RAISE EXCEPTION 'list_key_not_patched'; END IF; d := n;
    n := replace(d, $a$least(c.created_at, a.created_at) AS created_at, greatest(c.updated_at, a.updated_at) AS updated_at,$a$,
      $b$least(c.created_at, a.created_at, ph.created_at) AS created_at, greatest(c.updated_at, a.updated_at, ph.updated_at) AS updated_at,$b$);
    IF n = d THEN RAISE EXCEPTION 'list_dates_not_patched'; END IF; d := n;
    n := replace(d, $a$unnest(coalesce(c.providers, '{}') || coalesce(a.providers, '{}')) p)$a$,
      $b$unnest(coalesce(c.providers, '{}') || coalesce(a.providers, '{}') || CASE WHEN coalesce(ph.photos, 0) > 0 THEN ARRAY['r2'] ELSE '{}'::text[] END) p)$b$);
    IF n = d THEN RAISE EXCEPTION 'list_providers_not_patched'; END IF; d := n;
    n := replace(d, $a$unnest(coalesce(c.r2_keys, '{}') || coalesce(a.r2_keys, '{}')) k)$a$,
      $b$unnest(coalesce(c.r2_keys, '{}') || coalesce(a.r2_keys, '{}') || coalesce(ph.r2_keys, '{}')) k)$b$);
    IF n = d THEN RAISE EXCEPTION 'list_keys_not_patched'; END IF; d := n;
    n := replace(d, $a$FROM card_agg c FULL JOIN anim_agg a ON a.user_id = c.user_id AND a.okey = c.okey$a$,
      $b$FROM card_agg c FULL JOIN anim_agg a ON a.user_id = c.user_id AND a.okey = c.okey
       FULL JOIN photo_agg ph ON ph.user_id = coalesce(c.user_id, a.user_id) AND ph.okey = coalesce(c.okey, a.okey)$b$);
    IF n = d THEN RAISE EXCEPTION 'list_join_not_patched'; END IF; d := n;
    n := replace(d, $a$(_stage = 'deleted_any' AND t.deleted_items > 0)$a$,
      $b$(_stage = 'deleted_any' AND (t.deleted_items > 0 OR t.order_deleted_at IS NOT NULL))$b$);
    IF n = d THEN RAISE EXCEPTION 'list_filter_not_patched'; END IF; d := n;
    n := replace(d, $a$'images', p.images, 'animations', p.animations, 'created_at', p.created_at,$a$,
      $b$'images', p.images, 'animations', p.animations, 'photos', p.photos, 'created_at', p.created_at,$b$);
    IF n = d THEN RAISE EXCEPTION 'list_output_not_patched'; END IF;
    EXECUTE n;
  END IF;
END $mig$;