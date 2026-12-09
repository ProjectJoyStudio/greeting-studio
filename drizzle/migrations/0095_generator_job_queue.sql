CREATE TABLE public.generator_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  function_id text NOT NULL,
  owner_id uuid NOT NULL,
  product text NOT NULL,
  subject text,
  attempt_key text NOT NULL,
  input jsonb NOT NULL DEFAULT '{}'::jsonb,
  state jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'waiting'
    CHECK (status IN ('waiting','submitting','completed','failed','needs_review','unavailable','cancelled')),
  resumable boolean NOT NULL DEFAULT false,
  generator_key text,
  contacted_at timestamptz,
  result jsonb,
  error_code text,
  attempts integer NOT NULL DEFAULT 0,
  queued_at timestamptz NOT NULL DEFAULT now(),
  wait_deadline timestamptz NOT NULL,
  attended_at timestamptz NOT NULL DEFAULT now(),
  claim_token uuid,
  claim_until timestamptz,
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, function_id, attempt_key)
);
COMMENT ON TABLE public.generator_jobs IS
  'Service-only durable queue of generation jobs. One row = one authorized generation attempt (attempt_key is minted at the product boundary and reused by retries). Partitioned by function_id; first come, first served by queued_at.';
COMMENT ON COLUMN public.generator_jobs.resumable IS
  'True when the product keeps its own submission record that refuses a second provider request, so an interrupted run may be repeated safely.';
CREATE INDEX generator_jobs_waiting_idx ON public.generator_jobs (function_id, queued_at) WHERE status = 'waiting';
CREATE INDEX generator_jobs_owner_idx ON public.generator_jobs (owner_id, function_id, created_at DESC);
CREATE INDEX generator_jobs_running_idx ON public.generator_jobs (generator_key) WHERE status = 'submitting';
GRANT ALL ON public.generator_jobs TO service_role;
ALTER TABLE public.generator_jobs ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.generator_queue_config (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled boolean NOT NULL DEFAULT false,
  secret text,
  default_wait_seconds integer NOT NULL DEFAULT 21600 CHECK (default_wait_seconds BETWEEN 300 AND 604800),
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.generator_queue_config IS
  'Service-only: switch and Bearer secret of the background queue dispatcher, and how long a job may wait for a free generator. Off by default; no schedule is created by the app.';
GRANT ALL ON public.generator_queue_config TO service_role;
ALTER TABLE public.generator_queue_config ENABLE ROW LEVEL SECURITY;
INSERT INTO public.generator_queue_config (id, secret)
VALUES (true, replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''));

-- An interrupted run: repeat it only where the product itself refuses a second
-- provider request; otherwise the outcome is unknown and a person decides.
CREATE OR REPLACE FUNCTION public.recover_generator_jobs()
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_count integer;
BEGIN
  UPDATE public.generator_jobs
     SET status = CASE WHEN resumable THEN 'waiting' ELSE 'needs_review' END,
         error_code = CASE WHEN resumable THEN error_code ELSE 'worker_interrupted' END,
         finished_at = CASE WHEN resumable THEN NULL ELSE now() END,
         claim_token = CASE WHEN resumable THEN NULL ELSE claim_token END,
         claim_until = NULL,
         updated_at = now()
   WHERE status = 'submitting' AND claim_until < now();
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END $$;

-- Creates the job once per authorized attempt; a repeat returns the same job.
CREATE OR REPLACE FUNCTION public.enqueue_generator_job(
  p_function text, p_owner uuid, p_product text, p_subject text, p_attempt_key text,
  p_input jsonb, p_wait_seconds integer, p_resumable boolean)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_job public.generator_jobs%ROWTYPE; v_fresh boolean := false; v_wait integer;
BEGIN
  IF p_function IS NULL OR p_owner IS NULL OR coalesce(p_attempt_key, '') = '' THEN
    RAISE EXCEPTION 'invalid_job';
  END IF;
  SELECT coalesce(p_wait_seconds, default_wait_seconds) INTO v_wait FROM public.generator_queue_config WHERE id;
  v_wait := greatest(60, least(coalesce(v_wait, 21600), 604800));
  INSERT INTO public.generator_jobs (function_id, owner_id, product, subject, attempt_key, input, resumable, wait_deadline)
  VALUES (p_function, p_owner, p_product, p_subject, p_attempt_key, coalesce(p_input, '{}'::jsonb),
          coalesce(p_resumable, false), now() + make_interval(secs => v_wait))
  ON CONFLICT (owner_id, function_id, attempt_key) DO NOTHING
  RETURNING * INTO v_job;
  IF FOUND THEN v_fresh := true;
  ELSE
    SELECT * INTO v_job FROM public.generator_jobs
     WHERE owner_id = p_owner AND function_id = p_function AND attempt_key = p_attempt_key;
  END IF;
  RETURN jsonb_build_object('id', v_job.id, 'status', v_job.status, 'fresh', v_fresh,
                            'result', v_job.result, 'code', v_job.error_code);
END $$;

-- One job for one runner. A job waits its turn behind older attended jobs of its function.
CREATE OR REPLACE FUNCTION public.claim_generator_job(p_id uuid, p_lease_seconds integer DEFAULT 300)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_job public.generator_jobs%ROWTYPE; v_token uuid := gen_random_uuid();
BEGIN
  PERFORM public.recover_generator_jobs();
  SELECT * INTO v_job FROM public.generator_jobs WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('claimed', false, 'reason', 'missing'); END IF;
  IF v_job.status <> 'waiting' THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'state', 'status', v_job.status);
  END IF;
  UPDATE public.generator_jobs SET attended_at = now() WHERE id = p_id;
  IF v_job.claim_until IS NOT NULL AND v_job.claim_until > now() THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'running', 'status', 'waiting');
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.generator_jobs o
     WHERE o.function_id = v_job.function_id AND o.status = 'waiting' AND o.id <> v_job.id
       AND (o.queued_at, o.id) < (v_job.queued_at, v_job.id)
       AND o.attended_at > now() - interval '3 minutes'
       AND (o.claim_until IS NULL OR o.claim_until <= now())
  ) THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'ahead', 'status', 'waiting');
  END IF;
  UPDATE public.generator_jobs
     SET claim_token = v_token,
         claim_until = now() + make_interval(secs => greatest(60, least(coalesce(p_lease_seconds, 300), 3600))),
         attempts = attempts + 1, updated_at = now()
   WHERE id = p_id
   RETURNING * INTO v_job;
  RETURN jsonb_build_object('claimed', true, 'token', v_token, 'job', to_jsonb(v_job),
                            'expired', v_job.wait_deadline < now());
END $$;

-- The background dispatcher: the oldest waiting jobs of every function, each for one runner.
CREATE OR REPLACE FUNCTION public.claim_generator_jobs(p_per_function integer DEFAULT 2, p_lease_seconds integer DEFAULT 300)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_fn text; v_job public.generator_jobs%ROWTYPE; v_out jsonb := '[]'::jsonb; v_token uuid;
BEGIN
  PERFORM public.recover_generator_jobs();
  UPDATE public.generator_jobs SET attended_at = now() WHERE status = 'waiting';
  FOR v_fn IN SELECT DISTINCT function_id FROM public.generator_jobs WHERE status = 'waiting' LOOP
    FOR v_job IN
      SELECT * FROM public.generator_jobs
       WHERE function_id = v_fn AND status = 'waiting' AND (claim_until IS NULL OR claim_until <= now())
       ORDER BY queued_at, id
       LIMIT greatest(1, least(coalesce(p_per_function, 2), 10))
       FOR UPDATE SKIP LOCKED
    LOOP
      v_token := gen_random_uuid();
      UPDATE public.generator_jobs
         SET claim_token = v_token,
             claim_until = now() + make_interval(secs => greatest(60, least(coalesce(p_lease_seconds, 300), 3600))),
             attempts = attempts + 1, updated_at = now()
       WHERE id = v_job.id
       RETURNING * INTO v_job;
      v_out := v_out || jsonb_build_object('token', v_token, 'job', to_jsonb(v_job), 'expired', v_job.wait_deadline < now());
    END LOOP;
  END LOOP;
  RETURN v_out;
END $$;

-- The durable checkpoint taken right before a provider is contacted.
CREATE OR REPLACE FUNCTION public.mark_generator_job_contacted(p_id uuid, p_token uuid, p_generator text, p_lease_seconds integer DEFAULT 300)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.generator_jobs
     SET status = 'submitting', generator_key = p_generator, contacted_at = now(),
         claim_until = now() + make_interval(secs => greatest(60, least(coalesce(p_lease_seconds, 300), 3600))),
         updated_at = now()
   WHERE id = p_id AND claim_token = p_token AND status IN ('waiting', 'submitting');
  RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION public.renew_generator_job(p_id uuid, p_token uuid, p_lease_seconds integer DEFAULT 300)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.generator_jobs
     SET claim_until = now() + make_interval(secs => greatest(60, least(coalesce(p_lease_seconds, 300), 3600)))
   WHERE id = p_id AND claim_token = p_token AND status IN ('waiting', 'submitting');
  RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION public.save_generator_job_state(p_id uuid, p_token uuid, p_state jsonb)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.generator_jobs SET state = state || coalesce(p_state, '{}'::jsonb), updated_at = now()
   WHERE id = p_id AND claim_token = p_token AND status IN ('waiting', 'submitting');
  RETURN FOUND;
END $$;

-- Ends one run. "waiting" gives the job back to the queue with its original turn.
-- A finished job is never changed again.
CREATE OR REPLACE FUNCTION public.finish_generator_job(p_id uuid, p_token uuid, p_status text, p_result jsonb, p_code text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_status NOT IN ('waiting','completed','failed','needs_review','unavailable') THEN
    RAISE EXCEPTION 'invalid_status';
  END IF;
  UPDATE public.generator_jobs
     SET status = p_status,
         result = CASE WHEN p_status = 'waiting' THEN result ELSE p_result END,
         error_code = CASE WHEN p_status = 'completed' THEN NULL ELSE left(p_code, 80) END,
         finished_at = CASE WHEN p_status = 'waiting' THEN NULL ELSE now() END,
         claim_token = NULL, claim_until = NULL, updated_at = now()
   WHERE id = p_id AND claim_token = p_token
     AND (status IN ('waiting', 'submitting')
          OR (status = 'needs_review' AND error_code = 'worker_interrupted' AND p_status <> 'waiting'));
  RETURN FOUND;
END $$;

-- A reserved image attempt that waits for a generator: nothing was sent, the
-- reservation is kept and may be taken up again by the queue at once.
CREATE OR REPLACE FUNCTION public.park_image_attempt(_user_id uuid, _id uuid, _claim_token uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.image_attempt_reservations
     SET reserved_until = now(), error_code = 'waiting_for_generator', updated_at = now()
   WHERE id = _id AND user_id = _user_id AND claim_token = _claim_token AND state = 'reserved';
  RETURN FOUND;
END $$;

-- Product jobs that occupy a generator right now, with their logical job key.
CREATE OR REPLACE FUNCTION public.generator_active_jobs(p_keys text[])
RETURNS TABLE (generator_key text, job_key text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT a.generator_key, 'live_cards.animation:' || a.id::text
    FROM public.live_card_animations a
   WHERE a.generator_key = ANY (p_keys)
     AND a.updated_at > now() - interval '24 hours'
     AND (
       (a.status IN ('pending','queued','processing')
         AND (a.prediction_id IS NOT NULL OR a.submission_state IN ('submitting','accepted','uncertain')))
       OR (a.status = 'preparing' AND a.submission_state IN ('submitting','uncertain'))
     )
  UNION ALL
  SELECT coalesce(v.video_generator_key, v.generator_key), 'personal_video.final_video:' || v.id::text
    FROM public.pvg_videos v
   WHERE coalesce(v.video_generator_key, v.generator_key) = ANY (p_keys)
     AND v.updated_at > now() - interval '24 hours'
     AND v.status IN ('pending','preparing','queued','processing')
     AND (coalesce(v.video_prediction_id, v.prediction_id) IS NOT NULL
          OR v.submission_state IN ('dispatching','accepted','uncertain'))
  UNION ALL
  SELECT s.generator_key, 'personal_video.start_scene:' || s.id::text
    FROM public.pvg_scenes s
   WHERE s.generator_key = ANY (p_keys)
     AND s.created_at > now() - interval '24 hours'
     AND s.status IN ('pending','processing')
     AND (s.prediction_id IS NOT NULL OR s.error_code = 'submitting')
  UNION ALL
  SELECT j.generator_key, j.function_id || ':' || j.id::text
    FROM public.generator_jobs j
   WHERE j.generator_key = ANY (p_keys)
     AND j.status = 'submitting'
     AND j.claim_until > now() - interval '15 minutes'
$$;

CREATE OR REPLACE FUNCTION public.reconcile_generator_capacity()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_leases integer := 0; v_more integer := 0; v_tickets integer := 0; v_jobs integer := 0;
BEGIN
  v_jobs := public.recover_generator_jobs();
  DELETE FROM public.generator_capacity_leases WHERE expires_at <= now();
  GET DIAGNOSTICS v_leases = ROW_COUNT;
  -- A lease of a job whose record is finished is an orphan.
  DELETE FROM public.generator_capacity_leases l
   WHERE (l.job_key LIKE 'live_cards.animation:%' AND EXISTS (
            SELECT 1 FROM public.live_card_animations a
             WHERE a.id::text = split_part(l.job_key, ':', 2)
               AND a.status IN ('ready','failed','discarded','cancelled','canceled','expired')))
      OR (l.job_key LIKE 'personal_video.final_video:%' AND EXISTS (
            SELECT 1 FROM public.pvg_videos v
             WHERE v.id::text = split_part(l.job_key, ':', 2)
               AND v.status IN ('ready','failed','cancelled','canceled','refunded')))
      OR (l.job_key LIKE 'personal_video.start_scene:%' AND EXISTS (
            SELECT 1 FROM public.pvg_scenes s
             WHERE s.id::text = split_part(l.job_key, ':', 2) AND s.status IN ('ready','failed')))
      OR EXISTS (
            SELECT 1 FROM public.generator_jobs j
             WHERE l.job_key = j.function_id || ':' || j.id::text
               AND j.status IN ('completed','failed','unavailable','cancelled'));
  GET DIAGNOSTICS v_more = ROW_COUNT;
  DELETE FROM public.generator_queue_tickets t
   WHERE (t.seen_at <= now() - interval '45 seconds' AND (t.durable_until IS NULL OR t.durable_until <= now()))
      OR (t.durable_until IS NOT NULL AND t.job_key LIKE 'live_cards.animation:%' AND NOT EXISTS (
            SELECT 1 FROM public.live_card_animations a
             WHERE a.id::text = split_part(t.job_key, ':', 2)
               AND a.status = 'preparing' AND a.submission_state = 'pending'))
      OR (t.durable_until IS NOT NULL AND t.job_key LIKE 'personal_video.start_scene:%' AND NOT EXISTS (
            SELECT 1 FROM public.pvg_scenes s
             WHERE s.id::text = split_part(t.job_key, ':', 2)
               AND s.status = 'pending' AND s.prediction_id IS NULL))
      OR (t.durable_until IS NOT NULL AND EXISTS (
            SELECT 1 FROM public.generator_jobs j
             WHERE t.job_key = j.function_id || ':' || j.id::text AND j.status <> 'waiting'));
  GET DIAGNOSTICS v_tickets = ROW_COUNT;
  RETURN jsonb_build_object('leases', v_leases + v_more, 'tickets', v_tickets, 'jobs', v_jobs);
END $$;

CREATE OR REPLACE FUNCTION public.generator_open_jobs(p_key text)
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT (
    (SELECT count(*) FROM public.live_card_animations a
      WHERE a.generator_key = p_key
        AND (a.status NOT IN ('ready','failed','discarded','cancelled','canceled','expired')
             OR a.submission_state IN ('submitting','uncertain')))
    + (SELECT count(*) FROM public.pvg_videos v
        WHERE p_key IN (v.generator_key, v.video_generator_key)
          AND v.status NOT IN ('ready','failed','cancelled','canceled','refunded'))
    + (SELECT count(*) FROM public.pvg_scenes s
        WHERE s.generator_key = p_key AND s.status IN ('pending','processing')
          AND (s.prediction_id IS NOT NULL OR s.error_code = 'submitting'))
    + (SELECT count(*) FROM public.generator_jobs j
        WHERE j.generator_key = p_key AND j.status = 'submitting')
    + (SELECT count(*) FROM public.generator_capacity_leases l
        WHERE l.generator_key = p_key AND l.expires_at > now())
    + (SELECT count(*) FROM public.generator_queue_tickets t
        WHERE t.generator_key = p_key
          AND (t.seen_at > now() - interval '45 seconds' OR t.durable_until > now()))
  )::integer
$$;

REVOKE EXECUTE ON FUNCTION public.recover_generator_jobs() FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.enqueue_generator_job(text, uuid, text, text, text, jsonb, integer, boolean) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.claim_generator_job(uuid, integer) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.claim_generator_jobs(integer, integer) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.mark_generator_job_contacted(uuid, uuid, text, integer) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.renew_generator_job(uuid, uuid, integer) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.save_generator_job_state(uuid, uuid, jsonb) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.finish_generator_job(uuid, uuid, text, jsonb, text) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.park_image_attempt(uuid, uuid, uuid) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.generator_active_jobs(text[]) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.reconcile_generator_capacity() FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.generator_open_jobs(text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.recover_generator_jobs() TO service_role;
GRANT EXECUTE ON FUNCTION public.enqueue_generator_job(text, uuid, text, text, text, jsonb, integer, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_generator_job(uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_generator_jobs(integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.mark_generator_job_contacted(uuid, uuid, text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.renew_generator_job(uuid, uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.save_generator_job_state(uuid, uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_generator_job(uuid, uuid, text, jsonb, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.park_image_attempt(uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.generator_active_jobs(text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.reconcile_generator_capacity() TO service_role;
GRANT EXECUTE ON FUNCTION public.generator_open_jobs(text) TO service_role;