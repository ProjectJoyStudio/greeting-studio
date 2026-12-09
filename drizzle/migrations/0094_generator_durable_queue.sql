ALTER TABLE public.generator_queue_tickets
  ADD COLUMN IF NOT EXISTS durable_until timestamptz,
  ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0;
COMMENT ON COLUMN public.generator_queue_tickets.durable_until IS
  'Set for a job that waits without an open request: the ticket is kept without a heartbeat until this moment.';

ALTER TABLE public.live_card_animations
  ADD COLUMN IF NOT EXISTS capacity_queued_at timestamptz;
COMMENT ON COLUMN public.live_card_animations.capacity_queued_at IS
  'Set while a charged animation waits for a free generator; nothing was sent to a provider.';
CREATE INDEX IF NOT EXISTS live_card_animations_capacity_queue_idx
  ON public.live_card_animations (capacity_queued_at) WHERE capacity_queued_at IS NOT NULL;

-- Product jobs that occupy a generator right now, with their logical job key.
-- The product record is the authority; a worker lease is only a short-lived helper.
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
$$;

CREATE OR REPLACE FUNCTION public.generator_async_jobs(p_keys text[])
RETURNS TABLE (generator_key text, active integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT j.generator_key, count(*)::integer
    FROM public.generator_active_jobs(p_keys) j
   GROUP BY j.generator_key
$$;

-- Occupancy: product jobs plus the leases of jobs that are not already counted
-- through their product record (so one job never takes two places).
CREATE OR REPLACE FUNCTION public.generator_capacity_usage(p_keys text[])
RETURNS TABLE (generator_key text, active integer, busy_until timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH jobs AS (SELECT * FROM public.generator_active_jobs(p_keys))
  SELECT k.generator_key,
         ((SELECT count(*) FROM public.generator_capacity_leases l
            WHERE l.generator_key = k.generator_key AND l.expires_at > now()
              AND (l.job_key IS NULL OR NOT EXISTS (SELECT 1 FROM jobs j WHERE j.job_key = l.job_key)))
          + (SELECT count(*) FROM jobs j WHERE j.generator_key = k.generator_key))::integer,
         (SELECT c.busy_until FROM public.generator_capacity_cooldowns c
           WHERE c.generator_key = k.generator_key AND c.busy_until > now())
    FROM unnest(p_keys) AS k(generator_key)
$$;

CREATE OR REPLACE FUNCTION public.generator_queue_claim(
  p_key text, p_provider text, p_provider_keys text[], p_key_limit integer, p_provider_limit integer,
  p_function text, p_job_key text, p_ticket uuid, p_ttl_seconds integer DEFAULT 180)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_ticket uuid;
  v_enqueued timestamptz;
  v_seen timestamptz;
  v_durable timestamptz;
  v_ahead integer;
  v_used integer;
  v_lease uuid;
  v_holder text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('generator_capacity:' || p_provider));
  DELETE FROM public.generator_capacity_leases WHERE expires_at <= now();
  DELETE FROM public.generator_queue_tickets
   WHERE seen_at <= now() - interval '45 seconds'
     AND (durable_until IS NULL OR durable_until <= now());

  -- One job, one generator: a job that already holds a place gets no second one.
  IF p_job_key IS NOT NULL THEN
    SELECT generator_key INTO v_holder FROM public.generator_capacity_leases WHERE job_key = p_job_key;
    IF FOUND THEN RETURN jsonb_build_object('state', 'duplicate', 'generator', v_holder); END IF;
  END IF;

  IF p_ticket IS NOT NULL THEN
    UPDATE public.generator_queue_tickets SET seen_at = now(), generator_key = p_key
     WHERE id = p_ticket
     RETURNING id, enqueued_at INTO v_ticket, v_enqueued;
  END IF;
  IF v_ticket IS NULL AND p_job_key IS NOT NULL THEN
    SELECT id, enqueued_at, seen_at, durable_until INTO v_ticket, v_enqueued, v_seen, v_durable
      FROM public.generator_queue_tickets WHERE job_key = p_job_key;
    IF FOUND THEN
      -- Another request is waiting with this job right now.
      IF v_durable IS NULL AND v_seen > now() - interval '10 seconds' THEN
        RETURN jsonb_build_object('state', 'duplicate', 'generator', NULL);
      END IF;
      -- The waiting job keeps its place in line and follows the generator chosen now.
      UPDATE public.generator_queue_tickets
         SET seen_at = now(), generator_key = p_key,
             function_id = coalesce(p_function, function_id), attempts = attempts + 1
       WHERE id = v_ticket;
    END IF;
  END IF;
  IF v_ticket IS NULL THEN
    INSERT INTO public.generator_queue_tickets (generator_key, function_id, job_key)
    VALUES (p_key, p_function, p_job_key)
    RETURNING id, enqueued_at INTO v_ticket, v_enqueued;
  END IF;

  -- First come, first served among the jobs that are still being attended to.
  SELECT count(*) INTO v_ahead FROM public.generator_queue_tickets t
   WHERE t.generator_key = p_key AND (t.enqueued_at, t.id) < (v_enqueued, v_ticket)
     AND t.seen_at > now() - interval '90 seconds';
  IF v_ahead > 0 THEN
    RETURN jsonb_build_object('state', 'waiting', 'ticket', v_ticket, 'position', v_ahead + 1);
  END IF;

  IF EXISTS (SELECT 1 FROM public.generator_capacity_cooldowns c WHERE c.generator_key = p_key AND c.busy_until > now()) THEN
    RETURN jsonb_build_object('state', 'waiting', 'ticket', v_ticket, 'position', 1, 'reason', 'paused');
  END IF;

  IF p_key_limit IS NOT NULL THEN
    SELECT (SELECT count(*) FROM public.generator_capacity_leases l
             WHERE l.generator_key = p_key
               AND (l.job_key IS NULL OR NOT EXISTS (
                     SELECT 1 FROM public.generator_active_jobs(ARRAY[p_key]) j WHERE j.job_key = l.job_key)))
         + (SELECT count(*) FROM public.generator_active_jobs(ARRAY[p_key]) j
             WHERE p_job_key IS NULL OR j.job_key <> p_job_key)
      INTO v_used;
    IF v_used >= p_key_limit THEN
      RETURN jsonb_build_object('state', 'waiting', 'ticket', v_ticket, 'position', 1, 'reason', 'full');
    END IF;
  END IF;
  IF p_provider_limit IS NOT NULL THEN
    SELECT (SELECT count(*) FROM public.generator_capacity_leases l
             WHERE l.provider = p_provider
               AND (l.job_key IS NULL OR NOT EXISTS (
                     SELECT 1 FROM public.generator_active_jobs(p_provider_keys) j WHERE j.job_key = l.job_key)))
         + (SELECT count(*) FROM public.generator_active_jobs(p_provider_keys) j
             WHERE p_job_key IS NULL OR j.job_key <> p_job_key)
      INTO v_used;
    IF v_used >= p_provider_limit THEN
      RETURN jsonb_build_object('state', 'waiting', 'ticket', v_ticket, 'position', 1, 'reason', 'provider_full');
    END IF;
  END IF;

  INSERT INTO public.generator_capacity_leases (generator_key, provider, function_id, job_key, expires_at)
  VALUES (p_key, p_provider, p_function, p_job_key,
          now() + make_interval(secs => greatest(60, least(coalesce(p_ttl_seconds, 180), 3600))))
  RETURNING id INTO v_lease;
  DELETE FROM public.generator_queue_tickets WHERE id = v_ticket;
  RETURN jsonb_build_object('state', 'granted', 'lease', v_lease);
END $$;

-- Keeps a waiting job in line after its request ended. The deadline is set once.
CREATE OR REPLACE FUNCTION public.hold_generator_queue_ticket(p_ticket uuid, p_seconds integer)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.generator_queue_tickets
     SET durable_until = coalesce(durable_until,
           now() + make_interval(secs => greatest(60, least(coalesce(p_seconds, 3600), 86400)))),
         seen_at = now()
   WHERE id = p_ticket AND job_key IS NOT NULL;
  RETURN FOUND;
END $$;

-- The dispatcher confirms that these waiting jobs are still attended to.
CREATE OR REPLACE FUNCTION public.touch_generator_queue_jobs(p_job_keys text[])
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_count integer;
BEGIN
  UPDATE public.generator_queue_tickets SET seen_at = now()
   WHERE job_key = ANY (p_job_keys) AND durable_until > now();
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END $$;

-- A job that no longer waits gives its turn back. Safe to repeat.
CREATE OR REPLACE FUNCTION public.leave_generator_queue_job(p_job_key text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  DELETE FROM public.generator_queue_tickets WHERE job_key = p_job_key
$$;

-- Removes reservations that no longer belong to a live job. Safe to repeat.
CREATE OR REPLACE FUNCTION public.reconcile_generator_capacity()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_leases integer := 0; v_more integer := 0; v_tickets integer := 0;
BEGIN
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
               AND v.status IN ('ready','failed','cancelled','canceled','refunded')));
  GET DIAGNOSTICS v_more = ROW_COUNT;
  DELETE FROM public.generator_queue_tickets t
   WHERE (t.seen_at <= now() - interval '45 seconds' AND (t.durable_until IS NULL OR t.durable_until <= now()))
      OR (t.durable_until IS NOT NULL AND t.job_key LIKE 'live_cards.animation:%' AND NOT EXISTS (
            SELECT 1 FROM public.live_card_animations a
             WHERE a.id::text = split_part(t.job_key, ':', 2)
               AND a.status = 'preparing' AND a.submission_state = 'pending'));
  GET DIAGNOSTICS v_tickets = ROW_COUNT;
  RETURN jsonb_build_object('leases', v_leases + v_more, 'tickets', v_tickets);
END $$;

CREATE OR REPLACE FUNCTION public.generator_queue_depth(p_keys text[])
RETURNS TABLE (generator_key text, waiting integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT t.generator_key, count(*)::integer FROM public.generator_queue_tickets t
   WHERE t.generator_key = ANY (p_keys)
     AND (t.seen_at > now() - interval '45 seconds' OR t.durable_until > now())
   GROUP BY t.generator_key
$$;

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
    + (SELECT count(*) FROM public.generator_capacity_leases l
        WHERE l.generator_key = p_key AND l.expires_at > now())
    + (SELECT count(*) FROM public.generator_queue_tickets t
        WHERE t.generator_key = p_key
          AND (t.seen_at > now() - interval '45 seconds' OR t.durable_until > now()))
  )::integer
$$;

REVOKE EXECUTE ON FUNCTION public.generator_active_jobs(text[]) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.hold_generator_queue_ticket(uuid, integer) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.touch_generator_queue_jobs(text[]) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.leave_generator_queue_job(text) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.reconcile_generator_capacity() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.generator_active_jobs(text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.hold_generator_queue_ticket(uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.touch_generator_queue_jobs(text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.leave_generator_queue_job(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.reconcile_generator_capacity() TO service_role;