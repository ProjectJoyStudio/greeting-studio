CREATE FUNCTION public.freeze_catalog_template_backup(_key text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE f public.catalog_template_retired_files; t public.catalog_editable_templates; n integer; replacement text;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.catalog_template_cleanup_config WHERE id AND cleanup_enabled) THEN RETURN false; END IF;
 SELECT * INTO f FROM public.catalog_template_retired_files WHERE storage_path=_key AND permanently_deleted_at IS NULL AND purge_after<=now() FOR UPDATE;
 IF NOT FOUND OR _key LIKE '%..%' OR NOT starts_with(_key,'system/other/site/templates/'||f.template_id::text||'/') THEN RETURN false; END IF;
 SELECT * INTO t FROM public.catalog_editable_templates WHERE id=f.template_id FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF EXISTS (SELECT 1 FROM public.catalog_editable_templates WHERE deleted_at IS NULL AND (image_path=_key OR thumb_path=_key)) THEN RETURN false; END IF;
 IF public.cleanup_object_reference_count('r2',_key,'template_file',f.id)>0
 OR EXISTS (SELECT 1 FROM public.storage_file_refs WHERE bucket='r2' AND object_path=_key AND source_table<>'content_marked_copies')
 OR EXISTS (SELECT 1 FROM public.showcase_works WHERE deleted_at IS NULL AND (storage_path=_key OR cover_storage_path=_key))
 OR EXISTS (SELECT 1 FROM public.hero_showcase_cards WHERE storage_bucket='r2' AND storage_path=_key)
 OR EXISTS (SELECT 1 FROM public.studio_promo_windows WHERE storage_bucket='r2' AND storage_path=_key) THEN RETURN false; END IF;
 IF t.deleted_at IS NULL THEN
  FOREACH replacement IN ARRAY ARRAY[t.image_path,t.thumb_path] LOOP
   IF replacement IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.storage_placements a JOIN public.storage_placements b ON b.object_key=a.object_key AND b.provider='b2'
    WHERE a.object_key=replacement AND a.provider='r2' AND a.status='present' AND b.status='present'
      AND a.verified_at IS NOT NULL AND b.verified_at IS NOT NULL AND a.checksum ~* '^[a-f0-9]{64}$' AND lower(a.checksum)=lower(b.checksum)
   ) THEN RETURN false; END IF;
  END LOOP;
 END IF;
 PERFORM id FROM public.storage_placements WHERE object_key=_key ORDER BY id FOR UPDATE;
 IF NOT EXISTS (SELECT 1 FROM public.storage_placements WHERE object_key=_key AND provider='r2')
 OR EXISTS (SELECT 1 FROM public.storage_placements WHERE object_key=_key AND (status='copying' OR backup_lease_until>now())) THEN RETURN false; END IF;
 UPDATE public.storage_placements SET status='deleting',updated_at=now() WHERE object_key=_key;
 GET DIAGNOSTICS n = ROW_COUNT;
 RETURN n>0;
END $$;
REVOKE ALL ON FUNCTION public.freeze_catalog_template_backup(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.freeze_catalog_template_backup(text) TO service_role;
CREATE FUNCTION public.catalog_template_retired_reference_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 IF EXISTS (SELECT 1 FROM public.catalog_template_retired_files f WHERE f.storage_path IN (NEW.image_path,NEW.thumb_path)
  AND (f.permanently_deleted_at IS NOT NULL OR EXISTS (SELECT 1 FROM public.storage_placements p WHERE p.object_key=f.storage_path AND p.status IN ('deleting','deleted'))))
 THEN RAISE EXCEPTION 'template_file_retired'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER catalog_template_retired_reference_guard BEFORE INSERT OR UPDATE OF image_path,thumb_path ON public.catalog_editable_templates FOR EACH ROW EXECUTE FUNCTION public.catalog_template_retired_reference_guard();