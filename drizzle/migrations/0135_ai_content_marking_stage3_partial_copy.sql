-- Release guard, stage 3 refinement: a copy whose applied markings are verified but which still
-- lacks another required marking ("applied") is reported too. It is never "complete"; it is only
-- a better file to hand out than the unmarked original while enforcement is off.
CREATE OR REPLACE FUNCTION public.content_release_check(p_product text, p_content_ref text, p_output_ref text, p_rule_version text) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  r public.content_provenance;
  m public.content_marking_records;
  enf boolean;
  ok boolean := false;
  applied boolean := false;
  copy boolean := false;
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
    ELSIF m.status IN ('verified','applied') THEN
      SELECT EXISTS (
        SELECT 1 FROM jsonb_each(m.verification) AS e(channel, result)
        WHERE coalesce((e.result->>'verified')::boolean, false) AND coalesce(e.result->>'by', '') <> 'existing'
      ) INTO applied;
      copy := applied AND m.marked_path IS NOT NULL;
      IF m.status = 'applied' THEN why := m.status;
      ELSIF applied AND m.marked_path IS NULL THEN why := 'marked_file_missing';
      ELSE ok := true; why := m.status;
      END IF;
    ELSE why := m.status;
    END IF;
  END IF;
  RETURN jsonb_build_object(
    'enforced', enf, 'complete', ok, 'allowed', (ok OR NOT enf OR why = 'no_provenance'), 'reason', why, 'record_id', m.id,
    'marked_bucket', CASE WHEN copy THEN m.marked_bucket END,
    'marked_path', CASE WHEN copy THEN m.marked_path END,
    'marked_sha256', CASE WHEN copy THEN m.marked_sha256 END,
    'marked_size', CASE WHEN copy THEN m.marked_size END);
END $$;