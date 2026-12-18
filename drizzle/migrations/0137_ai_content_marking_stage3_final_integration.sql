-- Centralized AI content marking, order 30.2: final integration corrections. Additive only.
-- Processing, enforcement and scheduling stay locked off.

-- ---- Settings: when scheduling began, and the limits of approved backlog batches ---------------
ALTER TABLE public.content_marking_settings
  -- Set by the trigger below at the moment scheduling is switched on. Jobs queued before it are backlog.
  ADD COLUMN scheduling_since timestamptz,
  ADD COLUMN backlog_batch_max integer NOT NULL DEFAULT 100 CHECK (backlog_batch_max BETWEEN 1 AND 5000),
  ADD COLUMN backlog_concurrency integer NOT NULL DEFAULT 1 CHECK (backlog_concurrency BETWEEN 1 AND 10),
  -- The highest cost limit a batch may be approved with. 0 = paid processing of backlog is not permitted.
  ADD COLUMN backlog_cost_limit numeric(14,6) NOT NULL DEFAULT 0 CHECK (backlog_cost_limit >= 0),
  ADD COLUMN backlog_cost_currency text NOT NULL DEFAULT 'USD' CHECK (backlog_cost_currency ~ '^[A-Z]{3}$');

CREATE FUNCTION public.content_marking_settings_scheduling_start() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.scheduling_enabled AND NOT coalesce(OLD.scheduling_enabled, false) THEN
    NEW.scheduling_since := now();
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.content_marking_settings_scheduling_start() FROM public, anon, authenticated;
CREATE TRIGGER content_marking_settings_scheduling_start BEFORE UPDATE ON public.content_marking_settings
  FOR EACH ROW EXECUTE FUNCTION public.content_marking_settings_scheduling_start();

-- ---- Approved backlog batches -------------------------------------------------------------------
CREATE TABLE public.content_marking_backlog_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- approved: its jobs may be taken; paused: nothing is taken (limit reached or stopped by an
  -- administrator), the jobs stay queued; completed: no job of it is waiting or running.
  status text NOT NULL DEFAULT 'approved' CHECK (status IN ('approved','paused','completed')),
  approved_by uuid NOT NULL,
  approved_at timestamptz NOT NULL DEFAULT now(),
  note text CHECK (note IS NULL OR length(note) <= 500),
  -- The selection the administrator approved.
  product text,
  enqueued_before timestamptz,
  job_count integer NOT NULL DEFAULT 0,
  max_concurrency integer NOT NULL CHECK (max_concurrency BETWEEN 1 AND 10),
  cost_limit numeric(14,6) NOT NULL CHECK (cost_limit >= 0),
  cost_currency text NOT NULL,
  cost_spent numeric(14,6) NOT NULL DEFAULT 0,
  pause_reason text,
  paused_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
REVOKE ALL ON public.content_marking_backlog_batches FROM anon, authenticated;
GRANT ALL ON public.content_marking_backlog_batches TO service_role;
ALTER TABLE public.content_marking_backlog_batches ENABLE ROW LEVEL SECURITY;

-- ---- Jobs: how the file is used, when it was queued, explicit requests, backlog batch ------------
ALTER TABLE public.content_marking_jobs
  -- component = a part of a composed page (Memory Book): machine-readable markings only, the
  -- visible disclosure is carried by the page. standalone = a file handed out by itself.
  ADD COLUMN usage text NOT NULL DEFAULT 'standalone' CHECK (usage IN ('standalone','component')),
  ADD COLUMN enqueued_at timestamptz NOT NULL DEFAULT now(),
  -- Set when a customer explicitly asked for this file and its marking was missing.
  ADD COLUMN requested_at timestamptz,
  ADD COLUMN backlog_batch_id uuid REFERENCES public.content_marking_backlog_batches(id);
UPDATE public.content_marking_jobs SET enqueued_at = created_at WHERE enqueued_at IS DISTINCT FROM created_at;
UPDATE public.content_marking_jobs SET usage = 'component' WHERE product = 'memory_book';
CREATE INDEX content_marking_jobs_batch_idx ON public.content_marking_jobs (backlog_batch_id) WHERE backlog_batch_id IS NOT NULL;
CREATE INDEX content_marking_jobs_enqueued_idx ON public.content_marking_jobs (status, enqueued_at);

-- The backlog: queued jobs from before scheduling began (all of them while scheduling is off)
-- that nobody asked for and no administrator approved. Never taken automatically.
CREATE VIEW public.content_marking_backlog WITH (security_invoker = true) AS
 SELECT j.id, j.product, j.content_ref, j.bucket, j.path, j.usage, j.user_id, j.project_id, j.enqueued_at, j.attempts
   FROM public.content_marking_jobs j
   CROSS JOIN public.content_marking_settings s
  WHERE j.status = 'queued' AND j.backlog_batch_id IS NULL AND j.requested_at IS NULL
    AND (s.scheduling_since IS NULL OR j.enqueued_at < s.scheduling_since);
REVOKE ALL ON public.content_marking_backlog FROM anon, authenticated;
GRANT SELECT ON public.content_marking_backlog TO service_role;

-- Identification: how much backlog there is, per product.
CREATE FUNCTION public.content_marking_backlog_summary() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT jsonb_build_object(
    'total', coalesce(sum(t.jobs), 0),
    'products', coalesce(jsonb_agg(jsonb_build_object('product', t.product, 'jobs', t.jobs, 'oldest', t.oldest, 'newest', t.newest) ORDER BY t.product), '[]'::jsonb))
  FROM (SELECT b.product, count(*) AS jobs, min(b.enqueued_at) AS oldest, max(b.enqueued_at) AS newest
          FROM public.content_marking_backlog b GROUP BY b.product) t;
$$;

-- Selection and explicit approval: a full administrator approves one bounded batch of backlog jobs.
CREATE FUNCTION public.content_marking_backlog_approve(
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
       AND (s.scheduling_since IS NULL OR j.enqueued_at < s.scheduling_since)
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

-- Stops or continues an approved batch. Its jobs are never cancelled: they stay queued.
CREATE FUNCTION public.content_marking_backlog_set_paused(p_admin uuid, p_batch_id uuid, p_paused boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE b public.content_marking_backlog_batches;
BEGIN
  IF p_admin IS NULL OR NOT public.is_full_admin(p_admin) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  SELECT * INTO b FROM public.content_marking_backlog_batches WHERE id = p_batch_id FOR UPDATE;
  IF b.id IS NULL OR b.status = 'completed' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF coalesce(p_paused, true) THEN
    UPDATE public.content_marking_backlog_batches SET status = 'paused', pause_reason = coalesce(left(p_reason, 200), 'stopped_by_administrator'),
      paused_by = p_admin, updated_at = now() WHERE id = b.id;
  ELSE
    -- A batch that reached its cost limit is not continued: a new approval is needed.
    IF b.pause_reason IN ('cost_limit_reached', 'cost_currency_mismatch') THEN
      RETURN jsonb_build_object('ok', false, 'error', b.pause_reason);
    END IF;
    UPDATE public.content_marking_backlog_batches SET status = 'approved', pause_reason = NULL, paused_by = NULL, updated_at = now() WHERE id = b.id;
  END IF;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, new_data, request_metadata)
    VALUES (p_admin, CASE WHEN coalesce(p_paused, true) THEN 'content_marking.backlog_paused' ELSE 'content_marking.backlog_continued' END,
      'content_marking_backlog_batch', b.id::text, jsonb_build_object('reason', left(p_reason, 200)), '{}'::jsonb);
  RETURN jsonb_build_object('ok', true);
END $$;

-- ---- Writing a job -------------------------------------------------------------------------------
-- p_fresh = the file was just saved. p_requested = a customer explicitly asked for this file and
-- its marking was missing: such a job is taken even when it belongs to the backlog.
CREATE FUNCTION public.content_marking_job_enqueue(
  p_product text, p_content_ref text, p_bucket text, p_path text, p_user uuid, p_project text, p_fresh boolean, p_usage text, p_requested boolean
) RETURNS text
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  j public.content_marking_jobs;
  u text := CASE WHEN p_usage = 'component' THEN 'component' ELSE 'standalone' END;
BEGIN
  INSERT INTO public.content_marking_jobs (product, content_ref, bucket, path, user_id, project_id, usage, requested_at)
    VALUES (p_product, p_content_ref, p_bucket, p_path, p_user, p_project, u, CASE WHEN coalesce(p_requested, false) THEN now() END)
    ON CONFLICT (product, content_ref, bucket, path) DO NOTHING
    RETURNING * INTO j;
  IF j.id IS NOT NULL THEN RETURN 'queued'; END IF;
  UPDATE public.content_marking_jobs SET
    status = 'queued', attempts = 0, next_attempt_at = now(), outcome = NULL, last_error = NULL,
    finished_at = NULL, lease_token = NULL, lease_expires_at = NULL, updated_at = now(),
    enqueued_at = now(), usage = u, backlog_batch_id = NULL,
    requested_at = CASE WHEN coalesce(p_requested, false) THEN now() ELSE NULL END
  WHERE product = p_product AND content_ref = p_content_ref AND bucket = p_bucket AND path = p_path
    AND (status IN ('done','cancelled') OR (coalesce(p_fresh, false) AND status = 'failed'));
  IF FOUND THEN RETURN 'requeued'; END IF;
  IF coalesce(p_requested, false) THEN
    UPDATE public.content_marking_jobs SET requested_at = now(), updated_at = now()
    WHERE product = p_product AND content_ref = p_content_ref AND bucket = p_bucket AND path = p_path
      AND status = 'queued' AND requested_at IS NULL;
    IF FOUND THEN RETURN 'requested'; END IF;
  END IF;
  RETURN 'exists';
END $$;

-- The earlier seven-argument form writes through the same rules.
CREATE OR REPLACE FUNCTION public.content_marking_job_enqueue(
  p_product text, p_content_ref text, p_bucket text, p_path text, p_user uuid, p_project text, p_fresh boolean
) RETURNS text
LANGUAGE sql SET search_path = public AS $$
  SELECT public.content_marking_job_enqueue(p_product, p_content_ref, p_bucket, p_path, p_user, p_project, p_fresh, 'standalone', false);
$$;

-- ---- Taking jobs ---------------------------------------------------------------------------------
-- Still answers nothing unless processing AND scheduling are switched on. Taken are only:
--   * jobs a customer explicitly asked for;
--   * jobs queued since scheduling began;
--   * backlog jobs of an approved batch, within that batch's concurrency limit.
-- Backlog that nobody approved is never taken, however long it waits.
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
            OR (s.scheduling_since IS NOT NULL AND q.enqueued_at >= s.scheduling_since))
     ORDER BY (q.requested_at IS NULL), (q.backlog_batch_id IS NOT NULL), q.next_attempt_at
     LIMIT wanted * 10
     FOR UPDATE SKIP LOCKED
  LOOP
    IF c.backlog_batch_id IS NOT NULL AND c.requested_at IS NULL THEN
      SELECT * INTO b FROM public.content_marking_backlog_batches WHERE id = c.backlog_batch_id FOR UPDATE;
      IF b.id IS NULL OR b.status <> 'approved' THEN CONTINUE; END IF;
      SELECT count(*) INTO busy FROM public.content_marking_jobs r
       WHERE r.backlog_batch_id = b.id AND r.status = 'running' AND r.lease_expires_at >= now() AND r.id <> c.id;
      IF busy >= b.max_concurrency THEN CONTINUE; END IF;
    END IF;
    UPDATE public.content_marking_jobs SET
      status = 'running', lease_token = gen_random_uuid(),
      lease_expires_at = now() + make_interval(secs => least(greatest(coalesce(p_lease_seconds, 600), 60), 3600)),
      attempts = attempts + 1, updated_at = now()
    WHERE id = c.id
    RETURNING * INTO j;
    RETURN NEXT j;
    taken := taken + 1;
    EXIT WHEN taken >= wanted;
  END LOOP;
  RETURN;
END $$;

-- ---- Ending a job ---------------------------------------------------------------------------------
-- p_outcome: 'done', 'failed' (cannot be completed; recorded with its reason, never silently
-- cancelled), 'cancelled' (the file itself no longer exists) or 'retry'. p_cost is what the
-- marking of this attempt cost, when an engine reported it: it is counted against the job's
-- backlog batch, which pauses by itself when its limit is reached.
CREATE FUNCTION public.content_marking_job_finish(
  p_job_id uuid, p_token uuid, p_outcome text, p_note text, p_retry_seconds integer, p_cost numeric, p_currency text
) RETURNS text
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  j public.content_marking_jobs;
  b public.content_marking_backlog_batches;
  s text;
  h jsonb;
BEGIN
  SELECT * INTO j FROM public.content_marking_jobs WHERE id = p_job_id FOR UPDATE;
  IF j.id IS NULL OR j.status <> 'running' OR j.lease_token IS DISTINCT FROM p_token THEN RETURN 'stale'; END IF;
  s := CASE
    WHEN p_outcome = 'done' THEN 'done'
    WHEN p_outcome = 'cancelled' THEN 'cancelled'
    WHEN p_outcome = 'failed' THEN 'failed'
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

  IF j.backlog_batch_id IS NOT NULL THEN
    SELECT * INTO b FROM public.content_marking_backlog_batches WHERE id = j.backlog_batch_id FOR UPDATE;
    IF b.id IS NOT NULL THEN
      IF coalesce(p_cost, 0) > 0 THEN
        UPDATE public.content_marking_backlog_batches SET
          cost_spent = cost_spent + p_cost,
          status = CASE WHEN status = 'approved' AND (p_currency IS DISTINCT FROM cost_currency OR cost_spent + p_cost >= cost_limit) THEN 'paused' ELSE status END,
          pause_reason = CASE
            WHEN status <> 'approved' THEN pause_reason
            WHEN p_currency IS DISTINCT FROM cost_currency THEN 'cost_currency_mismatch'
            WHEN cost_spent + p_cost >= cost_limit THEN 'cost_limit_reached'
            ELSE pause_reason END,
          updated_at = now()
        WHERE id = b.id;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.content_marking_jobs r WHERE r.backlog_batch_id = b.id AND r.status IN ('queued','running')) THEN
        UPDATE public.content_marking_backlog_batches SET status = 'completed', finished_at = now(), updated_at = now()
        WHERE id = b.id AND status = 'approved';
      END IF;
    END IF;
  END IF;
  RETURN s;
END $$;

-- The earlier five-argument form ends a job through the same rules.
CREATE OR REPLACE FUNCTION public.content_marking_job_finish(
  p_job_id uuid, p_token uuid, p_outcome text, p_note text, p_retry_seconds integer
) RETURNS text
LANGUAGE sql SET search_path = public AS $$
  SELECT public.content_marking_job_finish(p_job_id, p_token, p_outcome, p_note, p_retry_seconds, NULL::numeric, NULL::text);
$$;

-- A recovered job is new work: it is not backlog and belongs to no batch.
CREATE OR REPLACE FUNCTION public.content_marking_job_requeue(p_job_id uuid) RETURNS boolean
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  UPDATE public.content_marking_jobs SET
    status = 'queued', attempts = 0, next_attempt_at = now(), outcome = NULL, last_error = NULL, finished_at = NULL,
    enqueued_at = now(), backlog_batch_id = NULL, updated_at = now()
  WHERE id = p_job_id AND status IN ('failed','cancelled');
  RETURN FOUND;
END $$;

-- ---- Gift cards: the finished picture (text and artwork together) --------------------------------
ALTER TABLE public.gift_cards
  ADD COLUMN final_bucket text CHECK (final_bucket IS NULL OR length(final_bucket) BETWEEN 1 AND 120),
  ADD COLUMN final_path text CHECK (final_path IS NULL OR length(final_path) BETWEEN 1 AND 1000),
  ADD COLUMN final_sha256 text CHECK (final_sha256 IS NULL OR final_sha256 ~ '^sha256:[0-9a-f]{64}$'),
  ADD COLUMN final_stored_at timestamptz;
COMMENT ON COLUMN public.gift_cards.final_path IS
  'The finished front picture of a prepared gift (artwork with its standard texts), saved once for AI content marking. The frozen artwork and the gift link are not changed by it.';

DO $$
DECLARE d text;
BEGIN
  SELECT pg_get_viewdef('public.storage_file_refs'::regclass, true) INTO d;
  d := regexp_replace(d, ';\s*$', '');
  EXECUTE 'CREATE OR REPLACE VIEW public.storage_file_refs AS ' || d || $v$
UNION ALL
 SELECT 'gift_card'::text AS product,
    g.id AS project_id,
    g.user_id AS owner_user_id,
    g.id AS file_id,
    'gift_cards'::text AS source_table,
    'gift_final'::text AS category,
    'final'::text AS stage,
    g.final_bucket AS bucket,
    g.final_path AS object_path,
    g.final_stored_at AS created_at,
    NULL::timestamp with time zone AS delivered_at,
    NULL::text AS delivery_status,
    NULL::timestamp with time zone AS recycle_deadline,
    NULL::timestamp with time zone AS deleted_at,
    false AS permanently_deleted
   FROM gift_cards g
  WHERE g.final_path IS NOT NULL AND g.final_bucket IS NOT NULL
$v$;
END $$;

REVOKE EXECUTE ON FUNCTION public.content_marking_backlog_summary() FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.content_marking_backlog_approve(uuid,text,timestamptz,integer,integer,numeric,text) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.content_marking_backlog_set_paused(uuid,uuid,boolean,text) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.content_marking_job_enqueue(text,text,text,text,uuid,text,boolean,text,boolean) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.content_marking_job_finish(uuid,uuid,text,text,integer,numeric,text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.content_marking_backlog_summary() TO service_role;
GRANT EXECUTE ON FUNCTION public.content_marking_backlog_approve(uuid,text,timestamptz,integer,integer,numeric,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.content_marking_backlog_set_paused(uuid,uuid,boolean,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.content_marking_job_enqueue(text,text,text,text,uuid,text,boolean,text,boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.content_marking_job_finish(uuid,uuid,text,text,integer,numeric,text) TO service_role;