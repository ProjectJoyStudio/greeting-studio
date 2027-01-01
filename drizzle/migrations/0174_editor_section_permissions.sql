CREATE OR REPLACE FUNCTION public.staff_section(_user_id uuid, _section text)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT _user_id IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role IN ('admin','super_admin'))
    OR (
      EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = 'editor')
      AND EXISTS (
        SELECT 1 FROM public.admin_permissions
         WHERE user_id = _user_id
           AND (permission = 'section_' || _section
                OR (_section = '*' AND left(permission, 8) = 'section_'))
      )
    )
  );
$$;
COMMENT ON FUNCTION public.staff_section(uuid, text) IS
  'Admin or Super Admin always; an Editor only with the individual admin_permissions row section_<name> granted by the Super Admin. Section * = any granted section.';
REVOKE EXECUTE ON FUNCTION public.staff_section(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.staff_section(uuid, text) TO authenticated, service_role;

-- Access rules that accepted every Editor now ask for the section grant, or for Admin / Super Admin only.
DO $$
DECLARE
  r record;
  sec text;
  q text;
  w text;
  repl text;
  body text;
  pat constant text := '(?:public\.)?(?:is_admin|is_editor_or_above)\((auth\.uid\(\)|\( ?SELECT auth\.uid\(\) AS uid\))\)';
  changed integer := 0;
BEGIN
  FOR r IN
    SELECT n.nspname, c.relname, p.polname,
           pg_get_expr(p.polqual, p.polrelid) AS q,
           pg_get_expr(p.polwithcheck, p.polrelid) AS w
      FROM pg_policy p
      JOIN pg_class c ON c.oid = p.polrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname IN ('public','storage')
       AND (coalesce(pg_get_expr(p.polqual, p.polrelid), '') || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), ''))
           ~ '(is_admin|is_editor_or_above)\('
  LOOP
    -- Already narrowed by the restrictive financial rules; left exactly as they are.
    IF r.nspname = 'public' AND r.relname IN ('credit_transactions','credit_wallets','payment_records') THEN CONTINUE; END IF;
    -- Staff keep recording their own actions in the history.
    IF r.nspname = 'public' AND r.relname = 'admin_audit_log' AND r.polname = 'audit_editor_insert' THEN CONTINUE; END IF;

    body := coalesce(r.q, '') || ' ' || coalesce(r.w, '');
    IF r.nspname = 'storage' THEN
      sec := CASE
        WHEN body ~ '''(catalog-images|catalog-animations|public-previews)''' THEN 'catalog'
        WHEN body ~ '''hero-showcase''' THEN 'homepage_hero'
        WHEN body ~ '''studio-promos''' THEN 'studio_promos'
        WHEN body ~ '''music-library''' THEN 'music'
        WHEN body ~ '''(memory-book-demo|memory-book-library|memory-book-decorations)''' THEN 'memory_book'
        WHEN body ~ '''(user-card-drafts|user-greeting-cards)''' THEN 'user_drafts'
        ELSE NULL END;
    ELSE
      sec := CASE
        WHEN r.relname LIKE 'catalog\_%' OR r.relname LIKE 'card\_variant\_%' OR r.relname IN ('media_assets','languages') THEN 'catalog'
        WHEN r.relname IN ('admin_music_drafts','music_tracks') THEN 'music'
        WHEN r.relname = 'hero_showcase_cards' THEN 'homepage_hero'
        WHEN r.relname = 'studio_promo_windows' THEN 'studio_promos'
        WHEN r.relname IN ('voice_library','voice_model_tests','voice_models','voice_previews','voice_profiles') THEN 'voice_settings'
        WHEN r.relname IN ('notification_jobs','notification_logs') THEN 'notifications'
        WHEN r.relname = 'admin_audit_log' THEN 'activity_log'
        WHEN r.relname IN ('memory_book_decorations','memory_book_projects','memory_book_deletion_objects','memory_book_recovery',
                           'memory_book_recovery_events','memory_book_recovery_protections','memory_book_restorations',
                           'memory_book_storage_operations','memory_book_storage_retention','ready_design_visibility') THEN 'memory_book'
        WHEN r.relname IN ('user_card_drafts','user_greeting_cards','create_card_generation_log') THEN 'user_drafts'
        ELSE NULL END;
    END IF;
    repl := CASE WHEN sec IS NULL THEN 'public.is_full_admin(\1)' ELSE format('public.staff_section(\1, %L)', sec) END;
    q := regexp_replace(r.q, pat, repl, 'g');
    w := regexp_replace(r.w, pat, repl, 'g');
    IF (coalesce(q, '') || coalesce(w, '')) ~ '(is_admin|is_editor_or_above)\(' THEN
      RAISE EXCEPTION 'policy % on %.% has an unexpected staff check', r.polname, r.nspname, r.relname;
    END IF;
    EXECUTE format('ALTER POLICY %I ON %I.%I', r.polname, r.nspname, r.relname)
      || coalesce(' USING (' || q || ')', '')
      || coalesce(' WITH CHECK (' || w || ')', '');
    changed := changed + 1;
  END LOOP;
  IF changed = 0 THEN RAISE EXCEPTION 'no access rule was updated'; END IF;
END $$;

-- The same rule inside the four administrative actions that accepted every Editor.
DO $$
DECLARE
  r record;
  def text;
  next_def text;
  seen integer := 0;
BEGIN
  FOR r IN
    SELECT p.oid, p.proname
      FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace
       AND p.proname IN ('admin_voice_model_stats','publish_music_operation_draft','begin_music_generation','retire_card_drafts')
  LOOP
    def := pg_get_functiondef(r.oid);
    next_def := def;
    next_def := replace(next_def, 'public.is_admin(auth.uid())', 'public.staff_section(auth.uid(), ''voice_settings'')');
    next_def := replace(next_def, 'public.is_editor_or_above(_actor)', 'public.staff_section(_actor, ''music'')');
    next_def := replace(next_def, 'public.is_editor_or_above(_user_id)', 'public.staff_section(_user_id, ''music'')');
    next_def := replace(next_def, 'public.is_admin(_actor)', 'public.staff_section(_actor, ''user_drafts'')');
    IF next_def ~ '(is_admin|is_editor_or_above)\(' THEN
      RAISE EXCEPTION 'function % has an unexpected staff check', r.proname;
    END IF;
    IF next_def <> def THEN
      EXECUTE next_def;
      seen := seen + 1;
    END IF;
  END LOOP;
  IF seen < 4 THEN RAISE EXCEPTION 'expected four administrative actions, updated %', seen; END IF;
END $$;