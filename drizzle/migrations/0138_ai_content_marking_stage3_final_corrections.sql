-- Centralized AI content marking, order 30.3: historical backlog told from new content by the
-- content's own stored creation and generation records, never by the date of first viewing.
-- Additive only. Processing, enforcement and scheduling stay locked off.

ALTER TABLE public.content_marking_jobs
  -- When the content of this file was made: the latest recorded generation, edit or composition
  -- (or, without such a record, the product's own creation date). NULL = its age is not known.
  ADD COLUMN content_created_at timestamptz,
  -- Where content_created_at comes from: operation, first_record, failed_operation, product, unknown, job_created.
  ADD COLUMN content_time_source text CHECK (content_time_source IS NULL OR length(content_time_source) <= 40),
  -- Set when the job is taken: whether an engine that charges for its work may be used for it.
  ADD COLUMN paid_allowed boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.content_marking_jobs.content_created_at IS
  'When the content was created, from stored generation and editing records. Decides whether the job is historical backlog; the date the job was queued or the file was first opened does not.';
-- Jobs written before this order carry no content date of their own: the moment they were written stands in for it.
UPDATE public.content_marking_jobs SET content_created_at = created_at, content_time_source = 'job_created' WHERE content_created_at IS NULL;
CREATE INDEX content_marking_jobs_content_time_idx ON public.content_marking_jobs (status, content_created_at);

CREATE FUNCTION public.content_marking_try_timestamp(p_value text) RETURNS timestamptz
LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
BEGIN
  IF p_value IS NULL OR p_value !~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}' THEN RETURN NULL; END IF;
  RETURN p_value::timestamptz;
EXCEPTION WHEN others THEN
  RETURN NULL;
END $$;

-- When an item's content was created, from what is stored about it:
--   operation        — its latest recorded generation, edit or composition. An operation that was
--                      recorded later than it happened carries the real moment in detail.occurred_at.
--   first_record     — it has only hand-over records: the first of them
--   failed_operation — the operation could not be recorded; the failure was kept when it happened
--   product          — no record at all: the product's own creation date, when the caller knows it
--   unknown          — nothing reliable; such an item is never treated as new content
CREATE FUNCTION public.content_marking_content_time(p_product text, p_content_ref text, p_created_at timestamptz,
  OUT content_at timestamptz, OUT source text)
LANGUAGE plpgsql STABLE SET search_path = public AS $$
BEGIN
  SELECT max(least(coalesce(public.content_marking_try_timestamp(o.detail->>'occurred_at'), o.created_at), o.created_at)) INTO content_at
    FROM public.content_provenance p JOIN public.content_provenance_operations o ON o.provenance_id = p.id
   WHERE p.product = p_product AND p.content_ref = p_content_ref AND o.kind <> 'export';
  IF content_at IS NOT NULL THEN source := 'operation'; RETURN; END IF;
  SELECT min(least(coalesce(public.content_marking_try_timestamp(o.detail->>'occurred_at'), o.created_at), o.created_at)) INTO content_at
    FROM public.content_provenance p JOIN public.content_provenance_operations o ON o.provenance_id = p.id
   WHERE p.product = p_product AND p.content_ref = p_content_ref;
  IF content_at IS NOT NULL THEN source := 'first_record'; RETURN; END IF;
  SELECT min(f.created_at) INTO content_at FROM public.content_provenance_failures f
   WHERE f.product = p_product AND f.content_ref = p_content_ref;
  IF content_at IS NOT NULL THEN source := 'failed_operation'; RETURN; END IF;
  IF p_created_at IS NOT NULL THEN content_at := least(p_created_at, now()); source := 'product'; RETURN; END IF;
  source := 'unknown';
END $$;

-- ---- Writing a job -------------------------------------------------------------------------------
-- p_created_at = the product's own creation date of the item, when the caller knows it. It is used
-- only when no generation record exists. The content date is refreshed when the content changed.
CREATE FUNCTION public.content_marking_job_enqueue(
  p_product text, p_content_ref text, p_bucket text, p_path text, p_user uuid, p_project text, p_fresh boolean, p_usage text, p_requested boolean,
  p_created_at timestamptz
) RETURNS text
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  j public.content_marking_jobs;
  u text := CASE WHEN p_usage = 'component' THEN 'component' ELSE 'standalone' END;
  t timestamptz;
  src text;
BEGIN
  SELECT c.content_at, c.source INTO t, src FROM public.content_marking_content_time(p_product, p_content_ref, p_created_at) c;
  INSERT INTO public.content_marking_jobs (product, content_ref, bucket, path, user_id, project_id, usage, requested_at, content_created_at, content_time_source)
    VALUES (p_product, p_content_ref, p_bucket, p_path, p_user, p_project, u, CASE WHEN coalesce(p_requested, false) THEN now() END, t, src)
    ON CONFLICT (product, content_ref, bucket, path) DO NOTHING
    RETURNING * INTO j;
  IF j.id IS NOT NULL THEN RETURN 'queued'; END IF;
  UPDATE public.content_marking_jobs SET
    status = 'queued', attempts = 0, next_attempt_at = now(), outcome = NULL, last_error = NULL,
    finished_at = NULL, lease_token = NULL, lease_expires_at = NULL, updated_at = now(),
    enqueued_at = now(), usage = u, backlog_batch_id = NULL, paid_allowed = false,
    content_created_at = coalesce(t, content_created_at), content_time_source = CASE WHEN t IS NULL THEN content_time_source ELSE src END,
    requested_at = CASE WHEN coalesce(p_requested, false) THEN now() ELSE NULL END
  WHERE product = p_product AND content_ref = p_content_ref AND bucket = p_bucket AND path = p_path
    AND (status IN ('done','cancelled') OR (coalesce(p_fresh, false) AND status = 'failed'));
  IF FOUND THEN RETURN 'requeued'; END IF;
  -- A waiting job whose content was made again since it was written.
  UPDATE public.content_marking_jobs SET content_created_at = t, content_time_source = src, updated_at = now()
  WHERE product = p_product AND content_ref = p_content_ref AND bucket = p_bucket AND path = p_path
    AND status = 'queued' AND t IS NOT NULL AND (content_created_at IS NULL OR t > content_created_at);
  IF coalesce(p_requested, false) THEN
    UPDATE public.content_marking_jobs SET requested_at = now(), updated_at = now()
    WHERE product = p_product AND content_ref = p_content_ref AND bucket = p_bucket AND path = p_path
      AND status = 'queued' AND requested_at IS NULL;
    IF FOUND THEN RETURN 'requested'; END IF;
  END IF;
  RETURN 'exists';
END $$;

-- The earlier nine-argument form writes through the same rules (the seven-argument form calls it).
CREATE OR REPLACE FUNCTION public.content_marking_job_enqueue(
  p_product text, p_content_ref text, p_bucket text, p_path text, p_user uuid, p_project text, p_fresh boolean, p_usage text, p_requested boolean
) RETURNS text
LANGUAGE sql SET search_path = public AS $$
  SELECT public.content_marking_job_enqueue(p_product, p_content_ref, p_bucket, p_path, p_user, p_project, p_fresh, p_usage, p_requested, NULL::timestamptz);
$$;

-- ---- The backlog ---------------------------------------------------------------------------------
-- Historical = the content was made before scheduling began, or its age is not known. The date
-- the job was written (a file first opened after activation) no longer makes it new work.
CREATE OR REPLACE VIEW public.content_marking_backlog WITH (security_invoker = true) AS
 SELECT j.id, j.product, j.content_ref, j.bucket, j.path, j.usage, j.user_id, j.project_id, j.enqueued_at, j.attempts,
        j.content_created_at, j.content_time_source
   FROM public.content_marking_jobs j
   CROSS JOIN public.content_marking_settings s
  WHERE j.status = 'queued' AND j.backlog_batch_id IS NULL AND j.requested_at IS NULL
    AND (s.scheduling_since IS NULL OR j.content_created_at IS NULL OR j.content_created_at < s.scheduling_since);
REVOKE ALL ON public.content_marking_backlog FROM anon, authenticated;
GRANT SELECT ON public.content_marking_backlog TO service_role;

CREATE OR REPLACE FUNCTION public.content_marking_backlog_approve(
  p_admin uuid, p_product text, p_enqueued_before timestamptz, p_limit integer, p_concurrency integer, p_cost_limit numeric, p_note text
) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  s public.content_marking_settings;
  ids uuid[];
  b uuid;
BEGIN
  IF p_admin IS NULL OR NOT public.is_full_admin(p_admin) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  -- One approval at a time.
  SELECT * INTO s FROM public.content_marking_settings WHERE id FOR UPDATE;
  IF coalesce(p_limit, 0) < 1 OR p_limit > s.backlog_batch_max THEN
    RETURN jsonb_build_object('ok', false, 'error', 'batch_too_large', 'max', s.backlog_batch_max);
  END IF;
  IF coalesce(p_concurrency, 0) < 1 OR p_concurrency > s.backlog_concurrency THEN
    RETURN jsonb_build_object('ok', false, 'error', 'concurrency_too_high', 'max', s.backlog_concurrency);
  END IF;
  IF p_cost_limit IS NULL OR p_cost_limit < 0 OR p_cost_limit > s.backlog_cost_limit THEN
    RETURN jsonb_build_object('ok', false, 'error', 'cost_limit_too_high', 'max', s.backlog_cost_limit);
  END IF;
  SELECT array_agg(q.id) INTO ids FROM (
    SELECT j.id FROM public.content_marking_jobs j
     WHERE j.status = 'queued' AND j.backlog_batch_id IS NULL AND j.requested_at IS NULL
       AND (s.scheduling_since IS NULL OR j.content_created_at IS NULL OR j.content_created_at < s.scheduling_since)
       AND (p_product IS NULL OR j.product = p_product)
       AND (p_enqueued_before IS NULL OR j.enqueued_at < p_enqueued_before)
     ORDER BY j.enqueued_at
     LIMIT p_limit
     FOR UPDATE SKIP LOCKED) q;
  IF ids IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'nothing_selected');
  END IF;
  INSERT INTO public.content_marking_backlog_batches
    (approved_by, note, product, enqueued_before, job_count, max_concurrency, cost_limit, cost_currency)
    VALUES (p_admin, left(p_note, 500), p_product, p_enqueued_before, array_length(ids, 1), p_concurrency, p_cost_limit, s.backlog_cost_currency)
    RETURNING id INTO b;
  UPDATE public.content_marking_jobs SET backlog_batch_id = b, updated_at = now() WHERE id = ANY (ids);
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, new_data, request_metadata)
    VALUES (p_admin, 'content_marking.backlog_approved', 'content_marking_backlog_batch', b::text,
      jsonb_build_object('jobs', array_length(ids, 1), 'product', p_product, 'enqueued_before', p_enqueued_before,
        'max_concurrency', p_concurrency, 'cost_limit', p_cost_limit, 'cost_currency', s.backlog_cost_currency, 'note', left(p_note, 500)),
      '{}'::jsonb);
  RETURN jsonb_build_object('ok', true, 'batch_id', b, 'jobs', array_length(ids, 1));
END $$;

-- ---- Taking jobs ---------------------------------------------------------------------------------
-- Still answers nothing unless processing AND scheduling are switched on. Taken are only:
--   1. jobs a customer explicitly asked for (first);
--   2. jobs whose content was made since scheduling began (new work, before any backlog);
--   3. historical jobs of an approved batch, within that batch's concurrency limit (last).
-- Historical jobs that nobody approved are never taken, whenever they were discovered.
-- paid_allowed: new content — yes; an approved batch — only when it was approved with a cost
-- limit above zero; a historical file a customer asked for outside a batch — no.
CREATE OR REPLACE FUNCTION public.content_marking_job_claim(p_limit integer, p_lease_seconds integer)
RETURNS SETOF public.content_marking_jobs
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  s public.content_marking_settings;
  c public.content_marking_jobs;
  j public.content_marking_jobs;
  b public.content_marking_backlog_batches;
  busy integer;
  taken integer := 0;
  wanted integer := least(greatest(coalesce(p_limit, 1), 1), 20);
  is_new boolean;
  paid boolean;
BEGIN
  SELECT * INTO s FROM public.content_marking_settings WHERE id;
  IF NOT coalesce(s.processing_enabled, false) OR NOT coalesce(s.scheduling_enabled, false) THEN RETURN; END IF;

  -- A job that was interrupted on its last attempt is finished as failed, not run again.
  UPDATE public.content_marking_jobs SET
    status = 'failed', outcome = 'failed', last_error = 'interrupted', lease_token = NULL, lease_expires_at = NULL,
    finished_at = now(), updated_at = now(),
    history = history || jsonb_build_array(jsonb_build_object('at', now(), 'attempt', attempts, 'outcome', 'failed', 'note', 'interrupted'))
  WHERE status = 'running' AND lease_expires_at < now() AND attempts >= max_attempts;

  FOR c IN
    SELECT * FROM public.content_marking_jobs q
     WHERE ((q.status = 'queued' AND q.next_attempt_at <= now()) OR (q.status = 'running' AND q.lease_expires_at < now()))
       AND (q.requested_at IS NOT NULL OR q.backlog_batch_id IS NOT NULL
            OR (s.scheduling_since IS NOT NULL AND q.content_created_at IS NOT NULL AND q.content_created_at >= s.scheduling_since))
     ORDER BY (q.requested_at IS NULL),
              (s.scheduling_since IS NULL OR q.content_created_at IS NULL OR q.content_created_at < s.scheduling_since),
              q.next_attempt_at
     LIMIT wanted * 10
     FOR UPDATE SKIP LOCKED
  LOOP
    is_new := s.scheduling_since IS NOT NULL AND c.content_created_at IS NOT NULL AND c.content_created_at >= s.scheduling_since;
    paid := is_new;
    IF NOT is_new AND c.backlog_batch_id IS NOT NULL THEN
      SELECT * INTO b FROM public.content_marking_backlog_batches WHERE id = c.backlog_batch_id FOR UPDATE;
      IF b.id IS NOT NULL AND b.status = 'approved' THEN
        IF c.requested_at IS NULL THEN
          SELECT count(*) INTO busy FROM public.content_marking_jobs r
           WHERE r.backlog_batch_id = b.id AND r.status = 'running' AND r.lease_expires_at >= now() AND r.id <> c.id;
          IF busy >= b.max_concurrency THEN CONTINUE; END IF;
        END IF;
        paid := b.cost_limit > 0;
      ELSIF c.requested_at IS NULL THEN
        CONTINUE;
      END IF;
    END IF;
    UPDATE public.content_marking_jobs SET
      status = 'running', lease_token = gen_random_uuid(),
      lease_expires_at = now() + make_interval(secs => least(greatest(coalesce(p_lease_seconds, 600), 60), 3600)),
      attempts = attempts + 1, paid_allowed = paid, updated_at = now()
    WHERE id = c.id
    RETURNING * INTO j;
    RETURN NEXT j;
    taken := taken + 1;
    EXIT WHEN taken >= wanted;
  END LOOP;
  RETURN;
END $$;

-- A recovered job keeps its content date: a historical one goes back to the backlog and needs an approved batch.
CREATE OR REPLACE FUNCTION public.content_marking_job_requeue(p_job_id uuid) RETURNS boolean
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  UPDATE public.content_marking_jobs SET
    status = 'queued', attempts = 0, next_attempt_at = now(), outcome = NULL, last_error = NULL, finished_at = NULL,
    enqueued_at = now(), backlog_batch_id = NULL, paid_allowed = false, updated_at = now()
  WHERE id = p_job_id AND status IN ('failed','cancelled');
  RETURN FOUND;
END $$;

REVOKE EXECUTE ON FUNCTION public.content_marking_try_timestamp(text) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.content_marking_content_time(text,text,timestamptz) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.content_marking_job_enqueue(text,text,text,text,uuid,text,boolean,text,boolean,timestamptz) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.content_marking_try_timestamp(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.content_marking_content_time(text,text,timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.content_marking_job_enqueue(text,text,text,text,uuid,text,boolean,text,boolean,timestamptz) TO service_role;