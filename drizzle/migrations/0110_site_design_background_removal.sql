-- Website Design Studio: permanent removal of an unused theme background.
-- Nothing here deletes a file; it only records state and decides eligibility.

ALTER TABLE public.site_design_assets
  ADD COLUMN removal_state text CHECK (removal_state IN ('deleting', 'partial', 'deleted')),
  ADD COLUMN removed_at timestamptz;

COMMENT ON COLUMN public.site_design_assets.removal_state IS
  'NULL = the file is kept. deleting = a removal holds the row; partial = one storage area is not yet proven empty; deleted = proven absent in R2 and B2.';

-- One durable record per background whose permanent removal was requested.
CREATE TABLE public.site_design_asset_removals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id uuid NOT NULL UNIQUE REFERENCES public.site_design_assets (id),
  object_key text NOT NULL CHECK (object_key ~ '^system/site-design/backgrounds/'),
  status text NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'retry_required', 'completed')),
  r2_state text NOT NULL DEFAULT 'pending' CHECK (r2_state IN ('pending', 'verified_absent', 'failed', 'unknown')),
  b2_state text NOT NULL DEFAULT 'pending' CHECK (b2_state IN ('pending', 'verified_absent', 'failed', 'unknown')),
  attempts integer NOT NULL DEFAULT 1,
  last_error text,
  lease_token uuid,
  lease_until timestamptz,
  requested_by uuid NOT NULL,
  last_actor uuid NOT NULL,
  asset_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
GRANT ALL ON public.site_design_asset_removals TO service_role;
ALTER TABLE public.site_design_asset_removals ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER site_design_asset_removals_updated_at
  BEFORE UPDATE ON public.site_design_asset_removals
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Everything that still points at a background: every theme version (drafts,
-- published snapshots, scheduled and removed themes), the shared decoration
-- library and the registry of customer files. _asset NULL = all backgrounds.
CREATE FUNCTION public.site_design_background_references(_asset uuid DEFAULT NULL)
RETURNS TABLE (asset_id uuid, kind text, ref_id text, ref_name text, detail text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH a AS (
    SELECT s.id, s.path FROM public.site_design_assets s
    WHERE s.kind = 'background' AND (_asset IS NULL OR s.id = _asset)
  )
  SELECT a.id, 'theme'::text, t.id::text, t.name,
         CASE WHEN t.deleted_at IS NOT NULL THEN 'removed_draft' ELSE 'draft' END
  FROM a JOIN public.site_design_themes t ON t.draft ->> 'backgroundAssetId' = a.id::text
  UNION ALL
  SELECT a.id, 'theme'::text, t.id::text, t.name,
         CASE WHEN t.deleted_at IS NOT NULL THEN 'removed_published'
              WHEN t.schedule_enabled THEN 'scheduled'
              WHEN EXISTS (SELECT 1 FROM public.site_design_settings g WHERE g.manual_theme_id = t.id) THEN 'on_site'
              ELSE 'published' END
  FROM a JOIN public.site_design_themes t ON t.published IS NOT NULL AND (
    t.published -> 'design' ->> 'backgroundAssetId' = a.id::text
    OR t.published -> 'background' ->> 'path' = a.path
    OR EXISTS (
      SELECT 1 FROM jsonb_each(CASE WHEN jsonb_typeof(t.published -> 'files') = 'object' THEN t.published -> 'files' ELSE '{}'::jsonb END) f
      WHERE f.value ->> 'path' = a.path
    )
  )
  UNION ALL
  SELECT a.id, 'decoration'::text, d.id::text, d.name, 'library'::text
  FROM a JOIN public.memory_book_decorations d ON d.path = a.path
  UNION ALL
  SELECT a.id, 'customer_file'::text, r.file_id::text, r.product::text, r.source_table::text
  FROM a JOIN public.storage_file_refs r ON r.object_path = a.path;
$$;
REVOKE ALL ON FUNCTION public.site_design_background_references(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.site_design_background_references(uuid) TO service_role;

-- Takes the background for removal, or says why it may not be removed. The
-- row lock makes this exclusive with theme saves (see the guard below).
CREATE FUNCTION public.site_design_claim_background_removal(_asset uuid, _actor uuid, _token uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  a public.site_design_assets%ROWTYPE;
  op public.site_design_asset_removals%ROWTYPE;
  refs jsonb;
BEGIN
  SELECT * INTO a FROM public.site_design_assets WHERE id = _asset FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('result', 'not_found'); END IF;
  IF a.removal_state = 'deleted' THEN RETURN jsonb_build_object('result', 'already_deleted'); END IF;
  -- Only a file this studio wrote for exactly this background record.
  IF a.kind <> 'background' OR a.bucket <> 'r2' OR a.status NOT IN ('ready', 'discarded')
     OR a.path !~ ('^system/site-design/backgrounds/' || a.id::text || '\.(png|webp|jpg)$') THEN
    RETURN jsonb_build_object('result', 'ownership_uncertain');
  END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('kind', r.kind, 'id', r.ref_id, 'name', r.ref_name, 'detail', r.detail)), '[]'::jsonb)
    INTO refs FROM public.site_design_background_references(_asset) r;
  IF jsonb_array_length(refs) > 0 THEN
    RETURN jsonb_build_object('result', 'in_use', 'references', refs);
  END IF;
  SELECT * INTO op FROM public.site_design_asset_removals WHERE asset_id = _asset FOR UPDATE;
  IF FOUND THEN
    IF op.status = 'completed' THEN RETURN jsonb_build_object('result', 'already_deleted'); END IF;
    IF op.lease_until IS NOT NULL AND op.lease_until > now() THEN RETURN jsonb_build_object('result', 'busy'); END IF;
    UPDATE public.site_design_asset_removals
       SET status = 'in_progress', attempts = attempts + 1, lease_token = _token,
           lease_until = now() + interval '5 minutes', last_actor = _actor
     WHERE id = op.id RETURNING * INTO op;
  ELSE
    INSERT INTO public.site_design_asset_removals (asset_id, object_key, lease_token, lease_until, requested_by, last_actor, asset_snapshot)
    VALUES (a.id, a.path, _token, now() + interval '5 minutes', _actor, _actor,
            jsonb_build_object('name', a.name, 'mime_type', a.mime_type, 'width', a.width, 'height', a.height, 'byte_size', a.byte_size, 'origin', a.origin, 'created_at', a.created_at))
    RETURNING * INTO op;
  END IF;
  UPDATE public.site_design_assets SET removal_state = CASE WHEN removal_state = 'partial' THEN 'partial' ELSE 'deleting' END WHERE id = a.id;
  RETURN jsonb_build_object('result', 'claimed', 'operation', op.id, 'key', op.object_key, 'r2_state', op.r2_state, 'b2_state', op.b2_state, 'attempts', op.attempts);
END;
$$;
REVOKE ALL ON FUNCTION public.site_design_claim_background_removal(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.site_design_claim_background_removal(uuid, uuid, uuid) TO service_role;

-- Records what the storage areas answered. The background counts as deleted
-- only when BOTH areas were proven empty; anything else stays retryable.
-- _touched = false means no provider was asked to delete anything in this run.
CREATE FUNCTION public.site_design_finish_background_removal(_operation uuid, _token uuid, _r2 text, _b2 text, _error text, _touched boolean)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  op public.site_design_asset_removals%ROWTYPE;
  done boolean := _r2 = 'verified_absent' AND _b2 = 'verified_absent';
BEGIN
  SELECT * INTO op FROM public.site_design_asset_removals WHERE id = _operation AND lease_token = _token FOR UPDATE;
  IF NOT FOUND THEN RETURN 'lease_lost'; END IF;
  UPDATE public.site_design_asset_removals
     SET status = CASE WHEN done THEN 'completed' ELSE 'retry_required' END,
         r2_state = _r2, b2_state = _b2, last_error = CASE WHEN done THEN NULL ELSE left(_error, 300) END,
         lease_token = NULL, lease_until = NULL, completed_at = CASE WHEN done THEN now() ELSE NULL END
   WHERE id = op.id;
  UPDATE public.site_design_assets
     SET removal_state = CASE
           WHEN done THEN 'deleted'
           -- Nothing was sent to a provider and nothing was removed earlier: the file is intact.
           WHEN NOT _touched AND removal_state = 'deleting' THEN NULL
           ELSE 'partial' END,
         status = CASE WHEN done THEN 'discarded' ELSE status END,
         removed_at = CASE WHEN done THEN now() ELSE NULL END
   WHERE id = op.asset_id;
  RETURN CASE WHEN done THEN 'completed' ELSE 'retry_required' END;
END;
$$;
REVOKE ALL ON FUNCTION public.site_design_finish_background_removal(uuid, uuid, text, text, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.site_design_finish_background_removal(uuid, uuid, text, text, text, boolean) TO service_role;

-- A theme draft may not start using a background that is being removed or is
-- gone. The shared row lock waits for a removal claim in progress, and a claim
-- waits for a save in progress, so neither can miss the other.
CREATE FUNCTION public.guard_site_design_theme_background()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  bg text := NEW.draft ->> 'backgroundAssetId';
  state text;
BEGIN
  IF bg IS NULL OR bg !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND bg IS NOT DISTINCT FROM (OLD.draft ->> 'backgroundAssetId') THEN RETURN NEW; END IF;
  SELECT s.removal_state INTO state FROM public.site_design_assets s WHERE s.id = bg::uuid FOR SHARE;
  IF state IS NOT NULL THEN
    RAISE EXCEPTION 'background_removed' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_site_design_theme_background() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER site_design_themes_background_guard
  BEFORE INSERT OR UPDATE OF draft ON public.site_design_themes
  FOR EACH ROW EXECUTE FUNCTION public.guard_site_design_theme_background();