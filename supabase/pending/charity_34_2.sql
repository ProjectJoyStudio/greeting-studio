-- ===== 1. Corrections of mistaken transfer confirmations =====
-- The confirmation itself is never changed or deleted: a correction is a separate record linked to it.
CREATE TABLE public.charity_transfer_corrections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  confirmation_id uuid NOT NULL UNIQUE REFERENCES public.charity_transfer_confirmations(id),
  collection_id uuid NOT NULL REFERENCES public.charity_collections(id),
  credits integer NOT NULL CHECK (credits > 0),
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 500),
  corrected_by uuid NOT NULL,
  corrected_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX charity_transfer_corrections_collection_idx ON public.charity_transfer_corrections (collection_id);
GRANT ALL ON public.charity_transfer_corrections TO service_role;
ALTER TABLE public.charity_transfer_corrections ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER charity_transfer_corrections_guard_row BEFORE UPDATE OR DELETE ON public.charity_transfer_corrections
  FOR EACH ROW EXECUTE FUNCTION public.charity_immutable_guard();
CREATE TRIGGER charity_transfer_corrections_guard_truncate BEFORE TRUNCATE ON public.charity_transfer_corrections
  FOR EACH STATEMENT EXECUTE FUNCTION public.charity_immutable_guard();

-- A completed collection keeps what it collected. Its transfer coverage may change only so that it equals
-- the confirmations that were not corrected, and its status must say the same.
CREATE OR REPLACE FUNCTION public.charity_collections_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE
  v_effective integer;
  v_expected text;
BEGIN
  IF TG_OP = 'DELETE' OR TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'charity collections are never deleted';
  END IF;
  IF NEW.id <> OLD.id OR NEW.number <> OLD.number OR NEW.opened_at <> OLD.opened_at THEN
    RAISE EXCEPTION 'charity collection identity never changes';
  END IF;
  IF OLD.status <> 'active' THEN
    IF NEW.status = 'active'
       OR NEW.target_credits IS DISTINCT FROM OLD.target_credits
       OR NEW.collected_credits <> OLD.collected_credits
       OR NEW.donations_count <> OLD.donations_count
       OR NEW.amount_eur <> OLD.amount_eur
       OR NEW.closed_at IS DISTINCT FROM OLD.closed_at
       OR NEW.close_kind IS DISTINCT FROM OLD.close_kind
       OR NEW.close_reason IS DISTINCT FROM OLD.close_reason
       OR NEW.closed_by IS DISTINCT FROM OLD.closed_by THEN
      RAISE EXCEPTION 'completed charity collections are never rewritten';
    END IF;
    IF NEW.transferred_credits <> OLD.transferred_credits OR NEW.status <> OLD.status THEN
      SELECT COALESCE(sum(t.credits), 0) INTO v_effective
        FROM public.charity_transfer_confirmations t
       WHERE t.collection_id = NEW.id
         AND NOT EXISTS (SELECT 1 FROM public.charity_transfer_corrections x WHERE x.confirmation_id = t.id);
      IF NEW.transferred_credits <> v_effective THEN
        RAISE EXCEPTION 'transferred credits must equal the confirmations that were not corrected';
      END IF;
      v_expected := CASE WHEN NEW.transferred_credits >= NEW.collected_credits THEN 'transferred'
                         WHEN NEW.transferred_credits > 0 THEN 'partially_transferred'
                         ELSE 'awaiting_transfer' END;
      IF NEW.status <> v_expected THEN
        RAISE EXCEPTION 'the transfer status must match the confirmed credits';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- Reverses one mistaken confirmation: its credits go back to "awaiting transfer". Never a payment, never a wallet change.
CREATE FUNCTION public.charity_admin_transfer_correct(p_actor uuid, p_confirmation_id uuid, p_reason text, p_confirmed boolean) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE
  conf public.charity_transfer_confirmations%ROWTYPE;
  col public.charity_collections%ROWTYPE;
  rep public.charity_reports%ROWTYPE;
  v_reason text := btrim(COALESCE(p_reason, ''));
  v_left integer;
  v_status text;
  v_id uuid;
BEGIN
  IF p_actor IS NULL OR NOT public.is_full_admin(p_actor) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_confirmation_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  IF p_confirmed IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', false, 'error', 'confirmation_required');
  END IF;
  IF char_length(v_reason) NOT BETWEEN 3 AND 500 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_reason');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('charity:collection-cycle', 0));
  SELECT * INTO conf FROM public.charity_transfer_confirmations WHERE id = p_confirmation_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
  -- One confirmation is corrected once.
  IF EXISTS (SELECT 1 FROM public.charity_transfer_corrections WHERE confirmation_id = conf.id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_corrected');
  END IF;
  SELECT * INTO col FROM public.charity_collections WHERE id = conf.collection_id FOR UPDATE;
  IF NOT FOUND OR col.status = 'active' OR col.transferred_credits < conf.credits THEN
    RETURN jsonb_build_object('ok', false, 'error', 'inconsistent');
  END IF;
  v_left := col.transferred_credits - conf.credits;
  v_status := CASE WHEN v_left >= col.collected_credits THEN 'transferred'
                   WHEN v_left > 0 THEN 'partially_transferred'
                   ELSE 'awaiting_transfer' END;
  INSERT INTO public.charity_transfer_corrections (confirmation_id, collection_id, credits, reason, corrected_by)
  VALUES (conf.id, col.id, conf.credits, v_reason, p_actor) RETURNING id INTO v_id;
  UPDATE public.charity_collections SET transferred_credits = v_left, status = v_status WHERE id = col.id;
  SELECT * INTO rep FROM public.charity_reports WHERE id = conf.report_id;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'charity.transfer_confirmation_corrected', 'charity_collection', col.id::text,
    jsonb_build_object('status', col.status, 'transferred_credits', col.transferred_credits),
    jsonb_build_object('number', col.number, 'status', v_status, 'transferred_credits', v_left,
      'collected_credits', col.collected_credits, 'returned_credits', conf.credits, 'confirmation_id', conf.id,
      'confirmed_at', conf.confirmed_at, 'confirmed_by', conf.confirmed_by, 'correction_id', v_id, 'reason', v_reason,
      'report_id', conf.report_id, 'report_status', rep.status));
  RETURN jsonb_build_object('ok', true, 'returned_credits', conf.credits, 'report_published', COALESCE(rep.published IS NOT NULL, false));
END $$;
REVOKE ALL ON FUNCTION public.charity_admin_transfer_correct(uuid, uuid, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.charity_admin_transfer_correct(uuid, uuid, text, boolean) TO service_role;

-- Collection Management, now with the correction of each confirmation.
CREATE OR REPLACE FUNCTION public.charity_admin_collections(p_actor uuid, p_limit integer, p_offset integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path TO 'public' AS $$
DECLARE
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 100);
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
BEGIN
  IF p_actor IS NULL OR NOT public.is_full_admin(p_actor) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  RETURN jsonb_build_object('ok', true,
    'next_target', (SELECT collection_target FROM public.charity_settings WHERE id),
    'current', (SELECT jsonb_build_object('id', c.id, 'number', c.number, 'opened_at', c.opened_at, 'target_credits', c.target_credits,
        'collected_credits', c.collected_credits, 'donations', c.donations_count, 'amount_eur', c.amount_eur::text)
      FROM public.charity_collections c WHERE c.status = 'active'),
    'total', (SELECT count(*) FROM public.charity_collections WHERE status <> 'active'),
    'completed', COALESCE((SELECT jsonb_agg(jsonb_build_object(
          'id', c.id, 'number', c.number, 'status', c.status, 'opened_at', c.opened_at, 'closed_at', c.closed_at,
          'close_kind', c.close_kind, 'close_reason', c.close_reason,
          'target_credits', c.target_credits, 'collected_credits', c.collected_credits, 'transferred_credits', c.transferred_credits,
          'donations', c.donations_count, 'amount_eur', c.amount_eur::text,
          'reports', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'status', r.status, 'titles', r.content->'titles',
                'foundation', r.content->>'foundation') ORDER BY r.created_at)
              FROM public.charity_report_collections rc JOIN public.charity_reports r ON r.id = rc.report_id
             WHERE rc.collection_id = c.id), '[]'::jsonb),
          'confirmations', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'credits', t.credits, 'report_id', t.report_id,
                'note', t.note, 'confirmed_at', t.confirmed_at, 'confirmed_by', t.confirmed_by,
                'correction', (SELECT jsonb_build_object('id', x.id, 'reason', x.reason, 'corrected_at', x.corrected_at, 'corrected_by', x.corrected_by)
                                 FROM public.charity_transfer_corrections x WHERE x.confirmation_id = t.id),
                -- The report was last published before the correction and may still describe the mistaken amount.
                'report_review', EXISTS (SELECT 1 FROM public.charity_transfer_corrections x
                                           JOIN public.charity_reports r ON r.id = t.report_id
                                          WHERE x.confirmation_id = t.id AND r.published IS NOT NULL AND r.published_at < x.corrected_at))
                ORDER BY t.confirmed_at, t.id)
              FROM public.charity_transfer_confirmations t WHERE t.collection_id = c.id), '[]'::jsonb))
        ORDER BY c.number DESC)
      FROM (SELECT * FROM public.charity_collections WHERE status <> 'active' ORDER BY number DESC LIMIT v_limit OFFSET v_offset) c), '[]'::jsonb),
    'report_options', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'status', r.status, 'titles', r.content->'titles',
          'foundation', r.content->>'foundation', 'transfer_date', r.content->>'transfer_date') ORDER BY r.created_at DESC)
      FROM public.charity_reports r WHERE r.status <> 'archived'), '[]'::jsonb));
END $$;

-- ===== 2. Charity picture files and their safe removal =====
-- One row per picture the charity section stored. A row is the lock a removal takes; the file's uses are read
-- from the settings, the reports and the saved report versions at the moment of the claim.
CREATE TABLE public.charity_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('illustration', 'report_photo')),
  bucket text NOT NULL DEFAULT 'r2' CHECK (bucket = 'r2'),
  path text NOT NULL UNIQUE CHECK (path ~ '^system/charity/(illustration|reports)/[A-Za-z0-9_.-]+$' AND path NOT LIKE '%..%'),
  removal_state text CHECK (removal_state IN ('deleting', 'partial', 'deleted')),
  removed_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON COLUMN public.charity_files.removal_state IS
  'NULL = the file is kept. deleting = a removal holds the row; partial = one storage area is not yet proven empty; deleted = proven absent in R2 and B2.';
GRANT ALL ON public.charity_files TO service_role;
ALTER TABLE public.charity_files ENABLE ROW LEVEL SECURITY;

-- Pictures stored before this list existed.
INSERT INTO public.charity_files (kind, path, created_by)
  SELECT 'illustration', s.illustration_path, s.updated_by FROM public.charity_settings s
   WHERE s.illustration_path ~ '^system/charity/illustration/[A-Za-z0-9_.-]+$' AND s.illustration_path NOT LIKE '%..%'
  ON CONFLICT (path) DO NOTHING;
INSERT INTO public.charity_files (kind, path)
  SELECT DISTINCT 'report_photo', e->>'path'
    FROM public.charity_reports r,
         LATERAL jsonb_array_elements(
           (CASE WHEN jsonb_typeof(r.content->'photos') = 'array' THEN r.content->'photos' ELSE '[]'::jsonb END)
           || (CASE WHEN jsonb_typeof(r.published->'photos') = 'array' THEN r.published->'photos' ELSE '[]'::jsonb END)) e
   WHERE e->>'path' ~ '^system/charity/reports/[A-Za-z0-9_.-]+$' AND e->>'path' NOT LIKE '%..%'
  ON CONFLICT (path) DO NOTHING;

-- One durable record per picture whose permanent removal was requested.
CREATE TABLE public.charity_file_removals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  file_id uuid NOT NULL UNIQUE REFERENCES public.charity_files(id),
  object_key text NOT NULL CHECK (object_key ~ '^system/charity/(illustration|reports)/[A-Za-z0-9_.-]+$'),
  status text NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'retry_required', 'completed')),
  r2_state text NOT NULL DEFAULT 'pending' CHECK (r2_state IN ('pending', 'verified_absent', 'failed', 'unknown')),
  b2_state text NOT NULL DEFAULT 'pending' CHECK (b2_state IN ('pending', 'verified_absent', 'failed', 'unknown')),
  attempts integer NOT NULL DEFAULT 1,
  last_error text,
  lease_token uuid,
  lease_until timestamptz,
  requested_by uuid NOT NULL,
  last_actor uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
GRANT ALL ON public.charity_file_removals TO service_role;
ALTER TABLE public.charity_file_removals ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER charity_file_removals_updated_at
  BEFORE UPDATE ON public.charity_file_removals
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Retained historical report versions: every report text and every published copy the action history saved
-- when a report was created, edited, published, unpublished, archived or restored.
CREATE FUNCTION public.charity_file_in_report_history(p_path text) RETURNS boolean
LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.admin_audit_log a
     WHERE a.entity_type = 'charity_report'
       AND (a.previous_data->'content'->'photos' @> jsonb_build_array(jsonb_build_object('path', p_path))
         OR a.new_data->'content'->'photos' @> jsonb_build_array(jsonb_build_object('path', p_path))
         OR a.previous_data->'published'->'photos' @> jsonb_build_array(jsonb_build_object('path', p_path))
         OR a.new_data->'published'->'photos' @> jsonb_build_array(jsonb_build_object('path', p_path))));
$$;
REVOKE ALL ON FUNCTION public.charity_file_in_report_history(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.charity_file_in_report_history(text) TO service_role;

-- Everything that still points at a charity picture: the current illustration, the working text and the
-- published copy of every report in any status, the saved report versions of the action history, and the
-- other file lists of the site.
CREATE FUNCTION public.charity_file_references(p_path text)
RETURNS TABLE (kind text, ref_id text, detail text)
LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT 'illustration'::text, 'global'::text, 'current'::text
    FROM public.charity_settings s WHERE s.illustration_path = p_path
  UNION ALL
  SELECT 'report'::text, r.id::text, r.status || ':working_text'
    FROM public.charity_reports r WHERE r.content->'photos' @> jsonb_build_array(jsonb_build_object('path', p_path))
  UNION ALL
  SELECT 'report'::text, r.id::text, r.status || ':published_copy'
    FROM public.charity_reports r WHERE r.published->'photos' @> jsonb_build_array(jsonb_build_object('path', p_path))
  UNION ALL
  SELECT 'report_history'::text, 'admin_audit_log'::text, 'saved_report_version'::text
   WHERE public.charity_file_in_report_history(p_path)
  UNION ALL
  SELECT 'decoration'::text, d.id::text, 'library'::text FROM public.memory_book_decorations d WHERE d.path = p_path
  UNION ALL
  SELECT 'site_design'::text, a.id::text, a.kind FROM public.site_design_assets a WHERE a.path = p_path
  UNION ALL
  SELECT 'gift_card_design'::text, g.id::text, 'library'::text FROM public.gift_card_designs g WHERE g.path = p_path
  UNION ALL
  SELECT 'customer_file'::text, f.file_id::text, f.source_table::text FROM public.storage_file_refs f WHERE f.object_path = p_path;
$$;
REVOKE ALL ON FUNCTION public.charity_file_references(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.charity_file_references(text) TO service_role;

-- The pictures nothing uses: not the illustration, not in a report, not in a saved report version. Reads records only.
CREATE FUNCTION public.charity_admin_unused_files(p_actor uuid, p_limit integer, p_offset integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path TO 'public' AS $$
DECLARE
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100);
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
  v_result jsonb;
BEGIN
  IF p_actor IS NULL OR NOT public.is_full_admin(p_actor) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  WITH unused AS (
    SELECT f.* FROM public.charity_files f
     WHERE f.removal_state IS DISTINCT FROM 'deleted'
       AND NOT EXISTS (SELECT 1 FROM public.charity_settings s WHERE s.illustration_path = f.path)
       AND NOT EXISTS (SELECT 1 FROM public.charity_reports r
                        WHERE r.content->'photos' @> jsonb_build_array(jsonb_build_object('path', f.path))
                           OR r.published->'photos' @> jsonb_build_array(jsonb_build_object('path', f.path)))
       AND NOT public.charity_file_in_report_history(f.path)
  )
  SELECT jsonb_build_object('ok', true, 'grace_hours', 24,
    'total', (SELECT count(*) FROM unused),
    'items', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', u.id, 'kind', u.kind, 'bucket', u.bucket, 'path', u.path,
          'created_at', u.created_at, 'removal_state', u.removal_state,
          'eligible', u.removal_state IS NOT NULL OR u.created_at <= now() - interval '24 hours',
          'operation', (SELECT jsonb_build_object('status', o.status, 'r2', o.r2_state, 'b2', o.b2_state, 'attempts', o.attempts,
                'last_error', o.last_error, 'busy', o.lease_until IS NOT NULL AND o.lease_until > now(), 'updated_at', o.updated_at)
              FROM public.charity_file_removals o WHERE o.file_id = u.id))
        ORDER BY u.created_at, u.id)
      FROM (SELECT * FROM unused ORDER BY created_at, id LIMIT v_limit OFFSET v_offset) u), '[]'::jsonb))
  INTO v_result;
  RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION public.charity_admin_unused_files(uuid, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.charity_admin_unused_files(uuid, integer, integer) TO service_role;

-- Takes one picture for removal, or says why it may not be removed. The shared lock makes the claim exclusive
-- with report saves and illustration changes, so neither can adopt a picture that is being removed.
CREATE FUNCTION public.charity_file_claim_removal(p_actor uuid, p_file uuid, p_token uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE
  f public.charity_files%ROWTYPE;
  op public.charity_file_removals%ROWTYPE;
  refs jsonb;
  v_folder text;
BEGIN
  IF p_actor IS NULL OR NOT public.is_full_admin(p_actor) THEN
    RETURN jsonb_build_object('result', 'forbidden');
  END IF;
  IF p_file IS NULL OR p_token IS NULL THEN RETURN jsonb_build_object('result', 'not_found'); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('charity:files', 0));
  SELECT * INTO f FROM public.charity_files WHERE id = p_file FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('result', 'not_found'); END IF;
  IF f.removal_state = 'deleted' THEN RETURN jsonb_build_object('result', 'already_deleted'); END IF;
  -- Only a file this section wrote, in its own folder for its own kind.
  v_folder := CASE f.kind WHEN 'illustration' THEN 'illustration' ELSE 'reports' END;
  IF f.bucket <> 'r2' OR f.path LIKE '%..%' OR f.path !~ ('^system/charity/' || v_folder || '/[A-Za-z0-9_.-]+$') THEN
    RETURN jsonb_build_object('result', 'ownership_uncertain');
  END IF;
  -- A picture just uploaded may still be waiting in an open form.
  IF f.removal_state IS NULL AND f.created_at > now() - interval '24 hours' THEN
    RETURN jsonb_build_object('result', 'too_recent');
  END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('kind', r.kind, 'id', r.ref_id, 'detail', r.detail)), '[]'::jsonb)
    INTO refs FROM public.charity_file_references(f.path) r;
  IF jsonb_array_length(refs) > 0 THEN
    INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
    VALUES (p_actor, 'charity.file_deletion_refused', 'charity_file', f.id::text, NULL,
      jsonb_build_object('path', f.path, 'reason', 'in_use', 'references', refs));
    RETURN jsonb_build_object('result', 'in_use', 'references', jsonb_array_length(refs));
  END IF;
  SELECT * INTO op FROM public.charity_file_removals WHERE file_id = f.id FOR UPDATE;
  IF FOUND THEN
    IF op.status = 'completed' THEN RETURN jsonb_build_object('result', 'already_deleted'); END IF;
    IF op.lease_until IS NOT NULL AND op.lease_until > now() THEN RETURN jsonb_build_object('result', 'busy'); END IF;
    UPDATE public.charity_file_removals
       SET status = 'in_progress', attempts = attempts + 1, lease_token = p_token,
           lease_until = now() + interval '5 minutes', last_actor = p_actor
     WHERE id = op.id RETURNING * INTO op;
  ELSE
    INSERT INTO public.charity_file_removals (file_id, object_key, lease_token, lease_until, requested_by, last_actor)
    VALUES (f.id, f.path, p_token, now() + interval '5 minutes', p_actor, p_actor)
    RETURNING * INTO op;
  END IF;
  UPDATE public.charity_files SET removal_state = (CASE WHEN removal_state = 'partial' THEN 'partial' ELSE 'deleting' END) WHERE id = f.id;
  RETURN jsonb_build_object('result', 'claimed', 'operation', op.id, 'key', op.object_key, 'attempts', op.attempts);
END $$;
REVOKE ALL ON FUNCTION public.charity_file_claim_removal(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.charity_file_claim_removal(uuid, uuid, uuid) TO service_role;

-- Records what the storage areas answered. The picture counts as deleted only when BOTH areas were proven
-- empty; anything else stays retryable. p_touched = false: no provider was asked to delete anything.
CREATE FUNCTION public.charity_file_finish_removal(p_operation uuid, p_token uuid, p_actor uuid, p_r2 text, p_b2 text, p_error text, p_touched boolean) RETURNS text
LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE
  op public.charity_file_removals%ROWTYPE;
  done boolean := p_r2 = 'verified_absent' AND p_b2 = 'verified_absent';
  v_op_status text;
  v_action text;
BEGIN
  SELECT * INTO op FROM public.charity_file_removals WHERE id = p_operation AND lease_token = p_token FOR UPDATE;
  IF NOT FOUND THEN RETURN 'lease_lost'; END IF;
  IF done THEN
    v_op_status := 'completed';
    v_action := 'charity.file_deleted';
  ELSE
    v_op_status := 'retry_required';
    v_action := 'charity.file_deletion_incomplete';
  END IF;
  UPDATE public.charity_file_removals
     SET status = v_op_status,
         r2_state = p_r2, b2_state = p_b2, last_error = (CASE WHEN done THEN NULL ELSE left(p_error, 300) END),
         lease_token = NULL, lease_until = NULL, completed_at = (CASE WHEN done THEN now() ELSE NULL END)
   WHERE id = op.id;
  UPDATE public.charity_files
     SET removal_state = (CASE
           WHEN done THEN 'deleted'
           -- Nothing was sent to a provider and nothing was removed earlier: the file is intact.
           WHEN NOT COALESCE(p_touched, true) AND removal_state = 'deleting' THEN NULL
           ELSE 'partial' END),
         removed_at = (CASE WHEN done THEN now() ELSE NULL END)
   WHERE id = op.file_id;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, v_action, 'charity_file', op.file_id::text, jsonb_build_object('path', op.object_key),
    jsonb_build_object('r2', p_r2, 'b2', p_b2, 'error', left(p_error, 300), 'touched', p_touched, 'attempts', op.attempts));
  RETURN v_op_status;
END $$;
REVOKE ALL ON FUNCTION public.charity_file_finish_removal(uuid, uuid, uuid, text, text, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.charity_file_finish_removal(uuid, uuid, uuid, text, text, text, boolean) TO service_role;

-- Replacing the illustration: as before, under the same lock as a removal, and never with a picture that is
-- being removed or is gone.
CREATE OR REPLACE FUNCTION public.charity_admin_illustration_set(p_actor uuid, p_bucket text, p_path text, p_expected_version integer) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE
  cur public.charity_settings%ROWTYPE;
  nxt public.charity_settings%ROWTYPE;
  v_action text;
BEGIN
  IF p_actor IS NULL OR NOT public.is_full_admin(p_actor) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF (p_path IS NULL) <> (p_bucket IS NULL)
     OR (p_path IS NOT NULL AND (p_bucket <> 'r2' OR p_path !~ '^system/charity/illustration/[A-Za-z0-9_.-]+$' OR p_path LIKE '%..%')) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('charity:files', 0));
  IF p_path IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.charity_files f WHERE f.path = p_path AND f.removal_state IS NOT NULL) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'picture_removed');
    END IF;
    INSERT INTO public.charity_files (kind, path, created_by) VALUES ('illustration', p_path, p_actor)
    ON CONFLICT (path) DO NOTHING;
    v_action := 'charity.illustration_replaced';
  ELSE
    v_action := 'charity.illustration_restored';
  END IF;
  SELECT * INTO cur FROM public.charity_settings WHERE id FOR UPDATE;
  IF cur.version IS DISTINCT FROM p_expected_version THEN
    RETURN jsonb_build_object('ok', false, 'error', 'conflict');
  END IF;
  UPDATE public.charity_settings
     SET illustration_bucket = p_bucket, illustration_path = p_path, illustration_version = cur.illustration_version + 1,
         version = cur.version + 1, updated_by = p_actor, updated_at = now()
   WHERE id RETURNING * INTO nxt;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, v_action, 'charity_settings', 'global',
    jsonb_build_object('bucket', cur.illustration_bucket, 'path', cur.illustration_path),
    jsonb_build_object('bucket', nxt.illustration_bucket, 'path', nxt.illustration_path));
  RETURN jsonb_build_object('ok', true, 'version', nxt.version);
END $$;

-- Saving a report: as before, plus the picture list, and a corrected confirmation no longer ties a collection to the report.
CREATE OR REPLACE FUNCTION public.charity_admin_report_save(p_actor uuid, p_id uuid, p_content jsonb, p_collections uuid[], p_expected_version integer) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE
  cur public.charity_reports%ROWTYPE;
  v_id uuid;
  v_version integer;
  v_collections uuid[] := COALESCE(p_collections, ARRAY[]::uuid[]);
  v_photos jsonb := '[]'::jsonb;
BEGIN
  IF p_actor IS NULL OR NOT public.is_full_admin(p_actor) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF NOT public.charity_report_valid(p_content) OR cardinality(v_collections) > 200 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  -- Only completed collections can be named in a report.
  IF EXISTS (SELECT 1 FROM unnest(v_collections) x
              WHERE NOT EXISTS (SELECT 1 FROM public.charity_collections c WHERE c.id = x AND c.status <> 'active')) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_collection');
  END IF;
  -- A picture that is being removed, or is gone, cannot come back into a report.
  IF jsonb_typeof(p_content->'photos') = 'array' THEN v_photos := p_content->'photos'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('charity:files', 0));
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_photos) e JOIN public.charity_files f ON f.path = e->>'path'
              WHERE f.removal_state IS NOT NULL) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'photo_removed');
  END IF;
  INSERT INTO public.charity_files (kind, path, created_by)
  SELECT DISTINCT 'report_photo', e->>'path', p_actor FROM jsonb_array_elements(v_photos) e
  ON CONFLICT (path) DO NOTHING;

  IF p_id IS NULL THEN
    INSERT INTO public.charity_reports (content, created_by, updated_by) VALUES (p_content, p_actor, p_actor)
    RETURNING id, version INTO v_id, v_version;
    INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
    VALUES (p_actor, 'charity.report_created', 'charity_report', v_id::text, NULL, jsonb_build_object('content', p_content, 'collections', to_jsonb(v_collections)));
  ELSE
    SELECT * INTO cur FROM public.charity_reports WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
    IF cur.version IS DISTINCT FROM p_expected_version THEN RETURN jsonb_build_object('ok', false, 'error', 'conflict'); END IF;
    IF cur.status = 'archived' THEN RETURN jsonb_build_object('ok', false, 'error', 'archived'); END IF;
    v_id := cur.id;
    UPDATE public.charity_reports SET content = p_content, version = cur.version + 1, updated_by = p_actor, updated_at = now()
     WHERE id = cur.id RETURNING version INTO v_version;
    INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
    VALUES (p_actor, 'charity.report_edited', 'charity_report', v_id::text,
      jsonb_build_object('content', cur.content, 'status', cur.status),
      jsonb_build_object('content', p_content, 'status', cur.status, 'collections', to_jsonb(v_collections)));
  END IF;
  -- A collection whose transfer is confirmed with this report (and not corrected) stays linked to it.
  DELETE FROM public.charity_report_collections rc
   WHERE rc.report_id = v_id AND NOT (rc.collection_id = ANY (v_collections))
     AND NOT EXISTS (SELECT 1 FROM public.charity_transfer_confirmations t
                      WHERE t.report_id = v_id AND t.collection_id = rc.collection_id
                        AND NOT EXISTS (SELECT 1 FROM public.charity_transfer_corrections x WHERE x.confirmation_id = t.id));
  INSERT INTO public.charity_report_collections (report_id, collection_id, added_by)
  SELECT v_id, x, p_actor FROM unnest(v_collections) x ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'version', v_version);
END $$;

-- ===== 4. Reports page by page =====
CREATE INDEX charity_reports_created_idx ON public.charity_reports (created_at DESC, id DESC);
CREATE INDEX charity_reports_public_order_idx ON public.charity_reports ((published->>'transfer_date') DESC, published_at DESC, id DESC)
  WHERE status = 'published' AND published IS NOT NULL;

-- Administration: every report in any status, newest first, one page at a time.
CREATE FUNCTION public.charity_admin_report_list(p_actor uuid, p_limit integer, p_offset integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path TO 'public' AS $$
DECLARE
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 100);
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
BEGIN
  IF p_actor IS NULL OR NOT public.is_full_admin(p_actor) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  RETURN jsonb_build_object('ok', true,
    'total', (SELECT count(*) FROM public.charity_reports),
    'reports', COALESCE((SELECT jsonb_agg(jsonb_build_object(
          'id', r.id, 'status', r.status, 'content', r.content, 'version', r.version,
          'has_published', r.published IS NOT NULL,
          'changed', r.published IS NOT NULL AND (r.published - 'collections') IS DISTINCT FROM r.content,
          'ready', public.charity_report_ready(r.content),
          'first_published_at', r.first_published_at, 'published_at', r.published_at,
          'created_at', r.created_at, 'updated_at', r.updated_at,
          'collections', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'number', c.number,
                'confirmed_credits', (SELECT COALESCE(sum(t.credits), 0) FROM public.charity_transfer_confirmations t
                                       WHERE t.report_id = r.id AND t.collection_id = c.id
                                         AND NOT EXISTS (SELECT 1 FROM public.charity_transfer_corrections x WHERE x.confirmation_id = t.id))) ORDER BY c.number)
              FROM public.charity_report_collections rc JOIN public.charity_collections c ON c.id = rc.collection_id
             WHERE rc.report_id = r.id), '[]'::jsonb))
        ORDER BY r.created_at DESC, r.id DESC)
      FROM (SELECT * FROM public.charity_reports ORDER BY created_at DESC, id DESC LIMIT v_limit OFFSET v_offset) r), '[]'::jsonb),
    'collection_options', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'number', c.number, 'status', c.status,
          'collected_credits', c.collected_credits, 'closed_at', c.closed_at) ORDER BY c.number DESC)
      FROM public.charity_collections c WHERE c.status <> 'active'), '[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.charity_admin_report_list(uuid, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.charity_admin_report_list(uuid, integer, integer) TO service_role;
COMMENT ON FUNCTION public.charity_admin_reports(uuid) IS 'DEPRECATED: replaced by charity_admin_report_list (Order 34.2)';

-- The public reports page: published reports only, one page at a time, and lifetime totals in credits.
CREATE FUNCTION public.charity_public_report_page(p_limit integer, p_offset integer) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT jsonb_build_object(
    'total_credits', (SELECT COALESCE(sum(d.credits), 0) FROM public.charity_donations d WHERE d.status = 'completed' AND NOT d.is_test),
    'completed_collections', (SELECT count(*) FROM public.charity_collections WHERE status <> 'active'),
    'infos', (SELECT s.infos FROM public.charity_settings s WHERE s.id),
    'total', (SELECT count(*) FROM public.charity_reports WHERE status = 'published' AND published IS NOT NULL),
    'reports', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'content', r.published,
          'first_published_at', r.first_published_at, 'published_at', r.published_at)
        ORDER BY r.published->>'transfer_date' DESC, r.published_at DESC, r.id DESC)
      FROM (SELECT * FROM public.charity_reports WHERE status = 'published' AND published IS NOT NULL
             ORDER BY published->>'transfer_date' DESC, published_at DESC, id DESC
             LIMIT LEAST(GREATEST(COALESCE(p_limit, 10), 1), 50) OFFSET GREATEST(COALESCE(p_offset, 0), 0)) r), '[]'::jsonb));
$$;
REVOKE ALL ON FUNCTION public.charity_public_report_page(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.charity_public_report_page(integer, integer) TO service_role;
COMMENT ON FUNCTION public.charity_public_reports() IS 'DEPRECATED: replaced by charity_public_report_page (Order 34.2)';
