CREATE OR REPLACE FUNCTION public.catalog_finish_thumbnail(_source uuid,_token uuid,_asset uuid) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r public.catalog_thumbnail_jobs; a public.media_assets; original public.media_assets;
BEGIN
 SELECT * INTO r FROM public.catalog_thumbnail_jobs WHERE source_asset_id=_source FOR UPDATE;
 IF NOT (r.completed_at IS NOT NULL AND r.thumbnail_asset_id=_asset) AND (r.token IS DISTINCT FROM _token OR r.locked_until<=now()) THEN RAISE EXCEPTION 'lease_lost'; END IF;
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
CREATE OR REPLACE FUNCTION public.catalog_missing_thumbnails() RETURNS SETOF uuid
 LANGUAGE sql SECURITY DEFINER SET search_path=public AS $$
 SELECT DISTINCT b.primary_media_asset_id FROM public.catalog_backgrounds b
 JOIN public.media_assets a ON a.id=b.primary_media_asset_id AND a.deleted_at IS NULL
 LEFT JOIN public.media_assets t ON t.id=b.thumbnail_media_asset_id AND t.deleted_at IS NULL
 WHERE b.deleted_at IS NULL AND (t.id IS NULL OR t.id=a.id OR (t.storage_bucket=a.storage_bucket AND t.storage_path=a.storage_path)
 OR t.width IS NULL OR t.height IS NULL OR t.file_size IS NULL OR greatest(t.width,t.height)>400 OR t.file_size>204800 OR t.width<1 OR t.height<1 OR t.file_size<1)
 ORDER BY b.primary_media_asset_id LIMIT 5;
$$;
REVOKE ALL ON FUNCTION public.catalog_missing_thumbnails() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.catalog_missing_thumbnails() TO service_role;
