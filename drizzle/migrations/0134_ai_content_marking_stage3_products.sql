-- Centralized AI content marking, stage 3 (order 30): the marked copy of a released file.
-- Additive only. Processing and enforcement stay locked off.

ALTER TABLE public.content_marking_records
  ADD COLUMN marked_bucket text CHECK (marked_bucket IS NULL OR length(marked_bucket) BETWEEN 1 AND 120),
  ADD COLUMN marked_path text CHECK (marked_path IS NULL OR length(marked_path) BETWEEN 1 AND 1000),
  ADD COLUMN marked_sha256 text CHECK (marked_sha256 IS NULL OR marked_sha256 ~ '^sha256:[0-9a-f]{64}$'),
  ADD COLUMN marked_size bigint CHECK (marked_size IS NULL OR marked_size > 0);

COMMENT ON COLUMN public.content_marking_records.marked_path IS
  'Where the marked copy of output_ref is stored. The original file is never replaced. A new file column: add it to storage_file_refs and to the product cleanups before processing is unlocked.';

-- Saves where the marked copy is. Only the process holding the lease may write it, before it finishes.
CREATE FUNCTION public.content_marking_set_output(
  p_record_id uuid, p_token uuid, p_bucket text, p_path text, p_sha256 text, p_size bigint
) RETURNS boolean
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF p_bucket IS NULL OR p_path IS NULL OR p_sha256 IS NULL OR p_size IS NULL THEN RETURN false; END IF;
  UPDATE public.content_marking_records SET
    marked_bucket = p_bucket, marked_path = p_path, marked_sha256 = p_sha256, marked_size = p_size, updated_at = now()
  WHERE id = p_record_id AND status = 'processing' AND lease_token = p_token;
  RETURN FOUND;
END $$;
REVOKE EXECUTE ON FUNCTION public.content_marking_set_output(uuid,uuid,text,text,text,bigint) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.content_marking_set_output(uuid,uuid,text,text,text,bigint) TO service_role;

-- Release guard, stage 3:
--  * also answers where the marked copy is;
--  * a marking that was applied without a recorded marked copy is not complete;
--  * content without a recorded origin is never blocked: nothing establishes AI involvement,
--    and existing customer content is not reprocessed.
CREATE OR REPLACE FUNCTION public.content_release_check(p_product text, p_content_ref text, p_output_ref text, p_rule_version text) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  r public.content_provenance;
  m public.content_marking_records;
  enf boolean;
  ok boolean := false;
  applied boolean := false;
  why text;
BEGIN
  SELECT enforced INTO enf FROM public.content_marking_settings WHERE id;
  enf := coalesce(enf, false);
  SELECT * INTO r FROM public.content_provenance WHERE product = p_product AND content_ref = p_content_ref;
  IF NOT FOUND THEN
    why := 'no_provenance';
  ELSE
    SELECT * INTO m FROM public.content_marking_records
      WHERE provenance_id = r.id AND output_ref = p_output_ref AND provenance_version = r.version AND rule_version = p_rule_version;
    IF NOT FOUND THEN why := 'no_decision';
    ELSIF m.status = 'not_required' THEN ok := true; why := m.status;
    ELSIF m.status = 'verified' THEN
      SELECT EXISTS (
        SELECT 1 FROM jsonb_each(m.verification) AS e(channel, result)
        WHERE coalesce((e.result->>'verified')::boolean, false) AND coalesce(e.result->>'by', '') <> 'existing'
      ) INTO applied;
      IF applied AND m.marked_path IS NULL THEN why := 'marked_file_missing';
      ELSE ok := true; why := m.status;
      END IF;
    ELSE why := m.status;
    END IF;
  END IF;
  RETURN jsonb_build_object(
    'enforced', enf, 'complete', ok, 'allowed', (ok OR NOT enf OR why = 'no_provenance'), 'reason', why, 'record_id', m.id,
    'marked_bucket', CASE WHEN ok AND applied THEN m.marked_bucket END,
    'marked_path', CASE WHEN ok AND applied THEN m.marked_path END,
    'marked_sha256', CASE WHEN ok AND applied THEN m.marked_sha256 END,
    'marked_size', CASE WHEN ok AND applied THEN m.marked_size END);
END $$;