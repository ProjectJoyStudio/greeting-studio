CREATE OR REPLACE FUNCTION public.site_media_readable(_bucket text, _path text) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE viewer uuid := (select auth.uid()); section_name text;
BEGIN
 IF _bucket IS NULL OR _path IS NULL OR _path = '' OR position('..' in _path)>0 THEN RETURN false; END IF;
 IF _bucket NOT IN ('r2','studio-promos','hero-showcase','catalog-images','catalog-animations','public-previews') THEN RETURN false; END IF;
 IF _bucket='r2' AND NOT (_path LIKE 'system/catalog/%' OR _path LIKE 'system/other/site/%') THEN RETURN false; END IF;
 section_name := CASE WHEN _bucket='hero-showcase' OR _path LIKE 'system/other/site/hero/%' THEN 'homepage_hero'
 WHEN _bucket='studio-promos' OR _path LIKE 'system/other/site/promos/%' THEN 'studio_promos'
 WHEN _bucket IN ('catalog-images','catalog-animations','public-previews') OR _path LIKE 'system/catalog/%' OR _path LIKE 'system/other/site/templates/%' THEN 'catalog' ELSE NULL END;
 IF viewer IS NOT NULL AND section_name IS NOT NULL AND public.staff_section(viewer,section_name) THEN RETURN true; END IF;
 IF viewer IS NOT NULL AND _bucket='r2' AND _path LIKE 'system/other/site/showcase/%' AND public.is_super_admin(viewer) THEN RETURN true; END IF;
 IF EXISTS(SELECT 1 FROM public.hero_showcase_cards h WHERE coalesce(h.storage_bucket,'hero-showcase')=_bucket AND h.storage_path=_path AND h.is_enabled) THEN RETURN true; END IF;
 IF EXISTS(SELECT 1 FROM public.studio_promo_windows p WHERE coalesce(p.storage_bucket,'studio-promos')=_bucket AND p.storage_path=_path AND p.is_enabled) THEN RETURN true; END IF;
 IF _bucket='r2' AND EXISTS(SELECT 1 FROM public.catalog_editable_templates t WHERE t.status='published' AND t.deleted_at IS NULL AND _path IN (t.image_path,t.thumb_path)) THEN RETURN true; END IF;
 IF _bucket='r2' AND EXISTS(SELECT 1 FROM public.showcase_works w WHERE w.published AND w.deleted_at IS NULL AND _path IN(w.storage_path,w.cover_storage_path) AND (w.source_kind<>'customer' OR (w.permission_recorded_at IS NOT NULL AND nullif(btrim(w.permission_note),'') IS NOT NULL))) THEN RETURN true; END IF;
 RETURN EXISTS(SELECT 1 FROM public.media_assets a WHERE a.storage_bucket=_bucket AND a.storage_path=_path AND a.deleted_at IS NULL AND
  ((viewer IS NOT NULL AND a.owner_user_id=viewer) OR
   (a.visibility='public' AND a.processing_status='ready' AND a.moderation_status='approved' AND EXISTS(
    SELECT 1 FROM public.catalog_backgrounds b JOIN public.catalog_card_variants v ON v.background_id=b.id
    WHERE a.id IN(b.primary_media_asset_id,b.thumbnail_media_asset_id) AND b.status='active' AND NOT b.is_hidden AND NOT b.is_archived AND b.deleted_at IS NULL
      AND v.status='published' AND NOT v.is_hidden AND NOT v.is_archived AND v.deleted_at IS NULL
      AND ((v.primary_occasion_id IS NULL AND NOT EXISTS(SELECT 1 FROM public.card_variant_additional_occasions x WHERE x.card_variant_id=v.id))
        OR EXISTS(SELECT 1 FROM public.catalog_occasions o WHERE o.is_active AND o.public_visible AND (o.id=v.primary_occasion_id OR EXISTS(SELECT 1 FROM public.card_variant_additional_occasions x WHERE x.card_variant_id=v.id AND x.occasion_id=o.id))))))));
END $$;
REVOKE ALL ON FUNCTION public.site_media_readable(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.site_media_readable(text,text) TO anon,authenticated,service_role;
COMMENT ON FUNCTION public.site_media_readable(text,text) IS 'Exact stored publication/owner references and existing section grants; prefixes only bound the namespace, never public authorization.';
DROP POLICY "Anyone signed in can read studio promos" ON storage.objects;
DROP POLICY "Anyone can read hero showcase images" ON storage.objects;
DROP POLICY "catalog-images_public_read" ON storage.objects;
DROP POLICY "catalog-animations_public_read" ON storage.objects;
DROP POLICY "public-previews_public_read" ON storage.objects;
CREATE POLICY "Published site media or authorized staff and owners" ON storage.objects FOR SELECT TO anon,authenticated USING (bucket_id IN ('studio-promos','hero-showcase','catalog-images','catalog-animations','public-previews') AND public.site_media_readable(bucket_id,name));
DROP POLICY "Signed in users can listen to library music" ON storage.objects;
CREATE POLICY "Active library tracks or music staff" ON storage.objects FOR SELECT TO authenticated USING (bucket_id='music-library' AND ((select public.staff_section((select auth.uid()),'music')) OR EXISTS(SELECT 1 FROM public.music_tracks t WHERE t.storage_bucket=bucket_id AND t.storage_path=name AND t.is_active)));
DROP POLICY "Signed-in people can read voice previews" ON public.voice_previews;
COMMENT ON TABLE public.voice_previews IS 'Raw preparation records are voice-staff only; customers receive active voice playback DTOs through existing authenticated server functions.';
DROP POLICY "recovery_settings_read" ON public.memory_book_recovery_settings;
CREATE POLICY "Full administrators read recovery settings" ON public.memory_book_recovery_settings FOR SELECT TO authenticated USING ((select public.is_full_admin((select auth.uid()))));
COMMENT ON TABLE public.memory_book_recovery_settings IS 'Customer server function exposes restoration_enabled and restoration_credits only; reserve/deletion administration stays private.';
DROP POLICY "Tariffs are readable" ON public.tariff_settings;
COMMENT ON TABLE public.tariff_settings IS 'Raw records are full-administrator only; customer prices are projected by existing product and Memory Book server functions. No price values changed.';
DROP POLICY "catalog_occasions_public_read" ON public.catalog_occasions;
DROP POLICY "catalog_occasions_editor_manage" ON public.catalog_occasions;
DROP POLICY "catalog_categories_public_read" ON public.catalog_categories;
DROP POLICY "catalog_categories_editor_manage" ON public.catalog_categories;
CREATE POLICY "catalog_occasions_public_read" ON public.catalog_occasions FOR SELECT TO anon USING (is_active AND public_visible);
CREATE POLICY "catalog_categories_public_read" ON public.catalog_categories FOR SELECT TO anon USING (is_active);
CREATE POLICY "catalog_occasions_authorized_read" ON public.catalog_occasions FOR SELECT TO authenticated USING ((is_active AND public_visible) OR (select public.staff_section((select auth.uid()),'catalog')));
CREATE POLICY "catalog_categories_authorized_read" ON public.catalog_categories FOR SELECT TO authenticated USING (is_active OR (select public.staff_section((select auth.uid()),'catalog')));
CREATE POLICY "catalog_occasions_staff_insert" ON public.catalog_occasions FOR INSERT TO authenticated WITH CHECK ((select public.staff_section((select auth.uid()),'catalog')));
CREATE POLICY "catalog_occasions_staff_update" ON public.catalog_occasions FOR UPDATE TO authenticated USING ((select public.staff_section((select auth.uid()),'catalog'))) WITH CHECK ((select public.staff_section((select auth.uid()),'catalog')));
CREATE POLICY "catalog_occasions_staff_delete" ON public.catalog_occasions FOR DELETE TO authenticated USING ((select public.staff_section((select auth.uid()),'catalog')));
CREATE POLICY "catalog_categories_staff_insert" ON public.catalog_categories FOR INSERT TO authenticated WITH CHECK ((select public.staff_section((select auth.uid()),'catalog')));
CREATE POLICY "catalog_categories_staff_update" ON public.catalog_categories FOR UPDATE TO authenticated USING ((select public.staff_section((select auth.uid()),'catalog'))) WITH CHECK ((select public.staff_section((select auth.uid()),'catalog')));
CREATE POLICY "catalog_categories_staff_delete" ON public.catalog_categories FOR DELETE TO authenticated USING ((select public.staff_section((select auth.uid()),'catalog')));