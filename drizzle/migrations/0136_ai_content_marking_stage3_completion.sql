-- Centralized AI content marking, order 30.1: provenance failure protection, the marked-copy
-- ledger, background jobs and the completed release check. Additive only. Processing,
-- enforcement and scheduling stay locked off.

ALTER TABLE public.content_marking_settings
  ADD COLUMN scheduling_enabled boolean NOT NULL DEFAULT false CHECK (NOT scheduling_enabled),
  -- Items created before this moment and without an origin record are earlier (legacy) content.
  ADD COLUMN recording_since timestamptz NOT NULL DEFAULT now();

-- ---- Operations whose origin record could not be written ---------------------------------------
CREATE TABLE public.content_provenance_failures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product text NOT NULL CHECK (length(product) BETWEEN 1 AND 40),
  content_ref text NOT NULL CHECK (length(content_ref) BETWEEN 1 AND 500),
  operation_key text NOT NULL UNIQUE CHECK (length(operation_key) BETWEEN 1 AND 300),
  kind text NOT NULL,
  -- The operation exactly as the product reported it, so it can be recorded again.
  input jsonb NOT NULL,
  error text,
  attempts integer NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','recovered','abandoned')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  recovered_at timestamptz
);
CREATE INDEX content_provenance_failures_item_idx ON public.content_provenance_failures (product, content_ref) WHERE status = 'pending';
CREATE INDEX content_provenance_failures_status_idx ON public.content_provenance_failures (status, created_at);
REVOKE ALL ON public.content_provenance_failures FROM anon, authenticated;
GRANT ALL ON public.content_provenance_failures TO service_role;
ALTER TABLE public.content_provenance_failures ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.content_provenance_failure_note(
  p_product text, p_content_ref text, p_operation_key text, p_kind text, p_input jsonb, p_error text
) RETURNS uuid
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v uuid;
BEGIN
  INSERT INTO public.content_provenance_failures (product, content_ref, operation_key, kind, input, error)
    VALUES (p_product, p_content_ref, p_operation_key, p_kind, coalesce(p_input, '{}'::jsonb), left(p_error, 500))
  ON CONFLICT (operation_key) DO UPDATE SET
    attempts = public.content_provenance_failures.attempts + 1,
    error = left(excluded.error, 500),
    updated_at = now()
  WHERE public.content_provenance_failures.status = 'pending'
  RETURNING id INTO v;
  RETURN v;
END $$;

-- ---- Every marked copy, with its original file, owner and project ------------------------------
CREATE TABLE public.content_marked_copies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  record_id uuid REFERENCES public.content_marking_records(id),
  provenance_id uuid REFERENCES public.content_provenance(id),
  product text NOT NULL,
  user_id uuid,
  project_id text,
  order_id text,
  -- The original file this copy was made from. It is never replaced.
  source_bucket text NOT NULL CHECK (length(source_bucket) BETWEEN 1 AND 120),
  source_path text NOT NULL CHECK (length(source_path) BETWEEN 1 AND 1000),
  source_sha256 text CHECK (source_sha256 IS NULL OR source_sha256 ~ '^sha256:[0-9a-f]{64}$'),
  -- Rule version, required channels and disclosure the copy was made for.
  requirement text NOT NULL CHECK (length(requirement) BETWEEN 1 AND 200),
  bucket text NOT NULL CHECK (length(bucket) BETWEEN 1 AND 120),
  path text NOT NULL CHECK (length(path) BETWEEN 1 AND 1000),
  sha256 text CHECK (sha256 IS NULL OR sha256 ~ '^sha256:[0-9a-f]{64}$'),
  size bigint CHECK (size IS NULL OR size > 0),
  -- The verified channel results of the copy, as finished on its marking record.
  results jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- writing: the intent is recorded before anything is written; active: verified in storage;
  -- discarded: an intermediate object that was removed again.
  state text NOT NULL DEFAULT 'writing' CHECK (state IN ('writing','active','discarded')),
  created_at timestamptz NOT NULL DEFAULT now(),
  activated_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (bucket, path),
  CHECK (state <> 'active' OR (sha256 IS NOT NULL AND size IS NOT NULL))
);
CREATE INDEX content_marked_copies_source_idx ON public.content_marked_copies (source_bucket, source_path);
CREATE INDEX content_marked_copies_record_idx ON public.content_marked_copies (record_id);
CREATE INDEX content_marked_copies_provenance_idx ON public.content_marked_copies (provenance_id);
CREATE INDEX content_marked_copies_user_idx ON public.content_marked_copies (user_id);
REVOKE ALL ON public.content_marked_copies FROM anon, authenticated;
GRANT ALL ON public.content_marked_copies TO service_role;
ALTER TABLE public.content_marked_copies ENABLE ROW LEVEL SECURITY;

-- Marked copies in the unified file search (same columns; owner and project from the marking record).
DO $$
DECLARE d text;
BEGIN
  SELECT pg_get_viewdef('public.storage_file_refs'::regclass, true) INTO d;
  d := regexp_replace(d, ';\s*$', '');
  EXECUTE 'CREATE OR REPLACE VIEW public.storage_file_refs AS ' || d || $v$
UNION ALL
 SELECT mc.product,
    CASE WHEN mc.project_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN mc.project_id::uuid ELSE NULL::uuid END AS project_id,
    mc.user_id AS owner_user_id,
    mc.id AS file_id,
    'content_marked_copies'::text AS source_table,
    'marked_copy'::text AS category,
    'final'::text AS stage,
    mc.bucket,
    mc.path AS object_path,
    mc.created_at,
    NULL::timestamp with time zone AS delivered_at,
    NULL::text AS delivery_status,
    NULL::timestamp with time zone AS recycle_deadline,
    NULL::timestamp with time zone AS deleted_at,
    false AS permanently_deleted
   FROM content_marked_copies mc
  WHERE mc.state = ANY (ARRAY['writing'::text, 'active'::text])
$v$;
END $$;

-- Each marked copy next to its original file as the products record it (lifecycle dates included).
CREATE VIEW public.content_marked_copy_files WITH (security_invoker = true) AS
 SELECT mc.id, mc.record_id, mc.product, mc.user_id AS owner_user_id, mc.project_id, mc.order_id,
    mc.source_bucket, mc.source_path, mc.bucket, mc.path, mc.sha256, mc.size, mc.state, mc.created_at,
    o.source_table AS original_source_table, o.file_id AS original_file_id, o.category AS original_category,
    o.recycle_deadline AS original_recycle_deadline, o.deleted_at AS original_deleted_at,
    o.permanently_deleted AS original_permanently_deleted
   FROM public.content_marked_copies mc
   LEFT JOIN LATERAL (
     SELECT f.source_table, f.file_id, f.category, f.recycle_deadline, f.deleted_at, f.permanently_deleted
       FROM public.storage_file_refs f
      WHERE f.bucket = mc.source_bucket AND f.object_path = mc.source_path AND f.source_table <> 'content_marked_copies'
      LIMIT 1
   ) o ON true;
REVOKE ALL ON public.content_marked_copy_files FROM anon, authenticated;
GRANT SELECT ON public.content_marked_copy_files TO service_role;

-- A finished record whose marked copy was removed from storage may be marked again.
CREATE FUNCTION public.content_marking_reopen(p_record_id uuid) RETURNS boolean
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  UPDATE public.content_marking_records m SET
    status = 'pending', marked_bucket = NULL, marked_path = NULL, marked_sha256 = NULL, marked_size = NULL,
    verification = '{}'::jsonb, verified_at = NULL, failure_reason = 'marked_file_missing', updated_at = now()
  WHERE m.id = p_record_id AND m.status IN ('verified','applied') AND m.marked_path IS NOT NULL
    AND m.marked_bucket = 'r2'
    AND EXISTS (SELECT 1 FROM public.storage_placements p
                 WHERE p.object_key = m.marked_path AND p.provider = 'r2' AND p.status IN ('deleted','deleting'));
  RETURN FOUND;
END $$;

-- ---- Background marking jobs --------------------------------------------------------------------
CREATE TABLE public.content_marking_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product text NOT NULL CHECK (length(product) BETWEEN 1 AND 40),
  content_ref text NOT NULL CHECK (length(content_ref) BETWEEN 1 AND 500),
  -- The finished file to mark.
  bucket text NOT NULL CHECK (length(bucket) BETWEEN 1 AND 120),
  path text NOT NULL CHECK (length(path) BETWEEN 1 AND 1000),
  user_id uuid,
  project_id text,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed','cancelled')),
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 20),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_token uuid,
  lease_expires_at timestamptz,
  outcome text,
  last_error text,
  -- The last 20 attempts: [{"at","attempt","outcome","note"}]
  history jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  UNIQUE (product, content_ref, bucket, path)
);
CREATE INDEX content_marking_jobs_due_idx ON public.content_marking_jobs (status, next_attempt_at);
CREATE INDEX content_marking_jobs_file_idx ON public.content_marking_jobs (bucket, path);
REVOKE ALL ON public.content_marking_jobs FROM anon, authenticated;
GRANT ALL ON public.content_marking_jobs TO service_role;
ALTER TABLE public.content_marking_jobs ENABLE ROW LEVEL SECURITY;

-- One job per finished file. p_fresh = the file was just saved (a finished job starts again);
-- otherwise an existing failed job is left alone, so retries stay bounded.
CREATE FUNCTION public.content_marking_job_enqueue(
  p_product text, p_content_ref text, p_bucket text, p_path text, p_user uuid, p_project text, p_fresh boolean
) RETURNS text
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE j public.content_marking_jobs;
BEGIN
  INSERT INTO public.content_marking_jobs (product, content_ref, bucket, path, user_id, project_id)
    VALUES (p_product, p_content_ref, p_bucket, p_path, p_user, p_project)
    ON CONFLICT (product, content_ref, bucket, path) DO NOTHING
    RETURNING * INTO j;
  IF j.id IS NOT NULL THEN RETURN 'queued'; END IF;
  UPDATE public.content_marking_jobs SET
    status = 'queued', attempts = 0, next_attempt_at = now(), outcome = NULL, last_error = NULL,
    finished_at = NULL, lease_token = NULL, lease_expires_at = NULL, updated_at = now()
  WHERE product = p_product AND content_ref = p_content_ref AND bucket = p_bucket AND path = p_path
    AND (status IN ('done','cancelled') OR (coalesce(p_fresh, false) AND status = 'failed'));
  IF FOUND THEN RETURN 'requeued'; END IF;
  RETURN 'exists';
END $$;

-- Takes due jobs. Answers nothing unless processing AND scheduling are switched on.
CREATE FUNCTION public.content_marking_job_claim(p_limit integer, p_lease_seconds integer)
RETURNS SETOF public.content_marking_jobs
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE s public.content_marking_settings;
BEGIN
  SELECT * INTO s FROM public.content_marking_settings WHERE id;
  IF NOT coalesce(s.processing_enabled, false) OR NOT coalesce(s.scheduling_enabled, false) THEN RETURN; END IF;

  -- A job that was interrupted on its last attempt is finished as failed, not run again.
  UPDATE public.content_marking_jobs SET
    status = 'failed', outcome = 'failed', last_error = 'interrupted', lease_token = NULL, lease_expires_at = NULL,
    finished_at = now(), updated_at = now(),
    history = history || jsonb_build_array(jsonb_build_object('at', now(), 'attempt', attempts, 'outcome', 'failed', 'note', 'interrupted'))
  WHERE status = 'running' AND lease_expires_at < now() AND attempts >= max_attempts;

  RETURN QUERY
  UPDATE public.content_marking_jobs j SET
    status = 'running', lease_token = gen_random_uuid(),
    lease_expires_at = now() + make_interval(secs => least(greatest(coalesce(p_lease_seconds, 600), 60), 3600)),
    attempts = j.attempts + 1, updated_at = now()
  WHERE j.id IN (
    SELECT c.id FROM public.content_marking_jobs c
     WHERE (c.status = 'queued' AND c.next_attempt_at <= now()) OR (c.status = 'running' AND c.lease_expires_at < now())
     ORDER BY c.next_attempt_at
     LIMIT least(greatest(coalesce(p_limit, 1), 1), 20)
     FOR UPDATE SKIP LOCKED)
  RETURNING j.*;
END $$;

-- Ends a claimed job. p_outcome: 'done', 'cancelled' or 'retry' (failed once the attempts are used up).
CREATE FUNCTION public.content_marking_job_finish(
  p_job_id uuid, p_token uuid, p_outcome text, p_note text, p_retry_seconds integer
) RETURNS text
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  j public.content_marking_jobs;
  s text;
  h jsonb;
BEGIN
  SELECT * INTO j FROM public.content_marking_jobs WHERE id = p_job_id FOR UPDATE;
  IF j.id IS NULL OR j.status <> 'running' OR j.lease_token IS DISTINCT FROM p_token THEN RETURN 'stale'; END IF;
  s := CASE
    WHEN p_outcome = 'done' THEN 'done'
    WHEN p_outcome = 'cancelled' THEN 'cancelled'
    WHEN j.attempts >= j.max_attempts THEN 'failed'
    ELSE 'queued' END;
  h := j.history || jsonb_build_array(jsonb_build_object('at', now(), 'attempt', j.attempts, 'outcome', CASE WHEN s = 'queued' THEN 'retry' ELSE s END, 'note', left(p_note, 300)));
  IF jsonb_array_length(h) > 20 THEN
    SELECT jsonb_agg(t.e ORDER BY t.o) INTO h FROM jsonb_array_elements(h) WITH ORDINALITY AS t(e, o) WHERE t.o > jsonb_array_length(h) - 20;
  END IF;
  UPDATE public.content_marking_jobs SET
    status = s, outcome = CASE WHEN s = 'queued' THEN 'retry' ELSE s END,
    last_error = CASE WHEN s IN ('queued','failed') THEN left(p_note, 300) ELSE NULL END,
    next_attempt_at = CASE WHEN s = 'queued' THEN now() + make_interval(secs => least(greatest(coalesce(p_retry_seconds, 300), 30), 86400)) ELSE next_attempt_at END,
    finished_at = CASE WHEN s = 'queued' THEN NULL ELSE now() END,
    lease_token = NULL, lease_expires_at = NULL, history = h, updated_at = now()
  WHERE id = j.id;
  RETURN s;
END $$;

-- Recovery: gives a failed or cancelled job a new set of attempts. The history is kept.
CREATE FUNCTION public.content_marking_job_requeue(p_job_id uuid) RETURNS boolean
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  UPDATE public.content_marking_jobs SET
    status = 'queued', attempts = 0, next_attempt_at = now(), outcome = NULL, last_error = NULL, finished_at = NULL, updated_at = now()
  WHERE id = p_job_id AND status IN ('failed','cancelled');
  RETURN FOUND;
END $$;

-- ---- Release guard, order 30.1 -------------------------------------------------------------------
--  * an item whose origin record could not be written is never treated as unknown content:
--    with enforcement on it is held until the record is recovered;
--  * no record at all: earlier (legacy) content when it was created before recording began,
--    otherwise content without recorded origin; neither is labelled or blocked;
--  * a marked copy that storage reports as removed is not handed out.
CREATE FUNCTION public.content_release_check(p_product text, p_content_ref text, p_output_ref text, p_rule_version text, p_created_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  r public.content_provenance;
  m public.content_marking_records;
  st public.content_marking_settings;
  enf boolean;
  ok boolean := false;
  applied boolean := false;
  copy boolean := false;
  gone boolean := false;
  failed boolean := false;
  why text;
BEGIN
  SELECT * INTO st FROM public.content_marking_settings WHERE id;
  enf := coalesce(st.enforced, false);
  SELECT * INTO r FROM public.content_provenance WHERE product = p_product AND content_ref = p_content_ref;
  SELECT EXISTS (SELECT 1 FROM public.content_provenance_failures f
                  WHERE f.product = p_product AND f.content_ref = p_content_ref AND f.status = 'pending') INTO failed;
  IF failed THEN
    why := 'provenance_recording_failed';
  ELSIF r.id IS NULL THEN
    why := CASE WHEN p_created_at IS NOT NULL AND st.recording_since IS NOT NULL AND p_created_at < st.recording_since THEN 'legacy_content' ELSE 'no_provenance' END;
  ELSE
    SELECT * INTO m FROM public.content_marking_records
      WHERE provenance_id = r.id AND output_ref = p_output_ref AND provenance_version = r.version AND rule_version = p_rule_version;
    IF m.id IS NULL THEN why := 'no_decision';
    ELSIF m.status = 'not_required' THEN ok := true; why := m.status;
    ELSIF m.status IN ('verified','applied') THEN
      SELECT EXISTS (
        SELECT 1 FROM jsonb_each(m.verification) AS e(channel, result)
        WHERE coalesce((e.result->>'verified')::boolean, false) AND coalesce(e.result->>'by', '') <> 'existing'
      ) INTO applied;
      copy := applied AND m.marked_path IS NOT NULL;
      IF copy AND m.marked_bucket = 'r2' THEN
        SELECT EXISTS (SELECT 1 FROM public.storage_placements p
                        WHERE p.object_key = m.marked_path AND p.provider = 'r2' AND p.status IN ('deleted','deleting')) INTO gone;
        IF gone THEN copy := false; END IF;
      END IF;
      IF applied AND (m.marked_path IS NULL OR gone) THEN why := 'marked_file_missing';
      ELSIF m.status = 'applied' THEN why := m.status;
      ELSE ok := true; why := m.status;
      END IF;
    ELSE why := m.status;
    END IF;
  END IF;
  RETURN jsonb_build_object(
    'enforced', enf, 'complete', ok,
    'allowed', (ok OR NOT enf OR why IN ('no_provenance','legacy_content')),
    'reason', why, 'record_id', m.id, 'origin', r.origin,
    'marked_bucket', CASE WHEN copy THEN m.marked_bucket END,
    'marked_path', CASE WHEN copy THEN m.marked_path END,
    'marked_sha256', CASE WHEN copy THEN m.marked_sha256 END,
    'marked_size', CASE WHEN copy THEN m.marked_size END);
END $$;

-- The earlier four-argument form answers through the same rules.
CREATE OR REPLACE FUNCTION public.content_release_check(p_product text, p_content_ref text, p_output_ref text, p_rule_version text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT public.content_release_check(p_product, p_content_ref, p_output_ref, p_rule_version, NULL::timestamptz);
$$;

REVOKE EXECUTE ON FUNCTION public.content_provenance_failure_note(text,text,text,text,jsonb,text) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.content_marking_reopen(uuid) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.content_marking_job_enqueue(text,text,text,text,uuid,text,boolean) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.content_marking_job_claim(integer,integer) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.content_marking_job_finish(uuid,uuid,text,text,integer) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.content_marking_job_requeue(uuid) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.content_release_check(text,text,text,text,timestamptz) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.content_provenance_failure_note(text,text,text,text,jsonb,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.content_marking_reopen(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.content_marking_job_enqueue(text,text,text,text,uuid,text,boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.content_marking_job_claim(integer,integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.content_marking_job_finish(uuid,uuid,text,text,integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.content_marking_job_requeue(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.content_release_check(text,text,text,text,timestamptz) TO service_role;