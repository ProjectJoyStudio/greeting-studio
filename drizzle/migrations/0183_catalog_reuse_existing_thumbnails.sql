CREATE OR REPLACE FUNCTION public.catalog_reuse_thumbnail(_source uuid,_asset uuid) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE a public.media_assets; original public.media_assets;
BEGIN
 SELECT * INTO a FROM public.media_assets WHERE id=_asset AND deleted_at IS NULL;
 SELECT * INTO original FROM public.media_assets WHERE id=_source AND deleted_at IS NULL;
 IF a.id IS NULL OR original.id IS NULL OR a.id=_source OR a.width IS NULL OR a.height IS NULL OR a.width<1 OR a.height<1
 OR greatest(a.width,a.height)>400 OR a.file_size IS NULL OR a.file_size<1 OR a.file_size>204800
 OR (a.storage_bucket=original.storage_bucket AND a.storage_path=original.storage_path)
 OR NOT EXISTS(SELECT 1 FROM public.catalog_backgrounds WHERE primary_media_asset_id=_source AND thumbnail_media_asset_id=_asset AND deleted_at IS NULL)
 THEN RAISE EXCEPTION 'thumbnail_not_reusable'; END IF;
 UPDATE public.catalog_backgrounds b SET thumbnail_media_asset_id=_asset WHERE primary_media_asset_id=_source AND deleted_at IS NULL
 AND NOT EXISTS(SELECT 1 FROM public.media_assets old WHERE old.id=b.thumbnail_media_asset_id AND old.id<>_source
 AND old.deleted_at IS NULL AND greatest(old.width,old.height)<=400 AND old.width>0 AND old.height>0 AND old.file_size>0 AND old.file_size<=204800
 AND (old.storage_bucket<>original.storage_bucket OR old.storage_path<>original.storage_path));
END; $$;
REVOKE ALL ON FUNCTION public.catalog_reuse_thumbnail(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.catalog_reuse_thumbnail(uuid,uuid) TO service_role;
