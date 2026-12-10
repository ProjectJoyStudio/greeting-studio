DO $$
DECLARE d text;
BEGIN
  SELECT rtrim(pg_get_viewdef('public.storage_file_refs'::regclass, true), E'; \n\t') INTO d;
  IF d LIKE '%extra_photo%' THEN RETURN; END IF;
  EXECUTE 'CREATE OR REPLACE VIEW public.storage_file_refs AS ' || d || $v$
 UNION ALL
 SELECT 'pvg'::text, pe.project_id, pe.user_id, pe.id, 'pvg_people'::text, 'extra_photo'::text, 'source'::text,
    e.value ->> 'bucket', e.value ->> 'path', pe.created_at,
    NULL::timestamp with time zone, NULL::text, p.purge_after, p.deleted_at, COALESCE(p.permanently_deleted, false)
   FROM public.pvg_people pe
     LEFT JOIN public.pvg_projects p ON p.id = pe.project_id
     CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(pe.extra_photos) = 'array' THEN pe.extra_photos ELSE '[]'::jsonb END) e(value)
  WHERE (e.value ->> 'path') IS NOT NULL AND (e.value ->> 'bucket') IS NOT NULL
 UNION ALL
 SELECT 'pvg'::text, v.project_id, v.user_id, v.id, 'pvg_videos'::text, 'film_sound'::text, 'temporary'::text,
    v.request_snapshot -> 'audio' ->> 'bucket', v.request_snapshot -> 'audio' ->> 'path', v.created_at,
    NULL::timestamp with time zone, NULL::text, p.purge_after, p.deleted_at, COALESCE(p.permanently_deleted, false)
   FROM public.pvg_videos v
     LEFT JOIN public.pvg_projects p ON p.id = v.project_id
  WHERE (v.request_snapshot -> 'audio' ->> 'path') IS NOT NULL AND (v.request_snapshot -> 'audio' ->> 'bucket') IS NOT NULL
 UNION ALL
 SELECT 'pvg'::text, p.id, p.user_id, p.id, 'pvg_projects'::text, 'customer_music'::text, 'source'::text,
    p.music_settings ->> 'uploadBucket', p.music_settings ->> 'uploadPath', p.created_at,
    NULL::timestamp with time zone, NULL::text, p.purge_after, p.deleted_at, COALESCE(p.permanently_deleted, false)
   FROM public.pvg_projects p
  WHERE (p.music_settings ->> 'uploadPath') IS NOT NULL AND (p.music_settings ->> 'uploadBucket') IS NOT NULL
$v$;
END $$;