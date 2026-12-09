ALTER TABLE public.generator_capacity_leases
  ADD COLUMN function_id text,
  ADD COLUMN job_key text,
  ADD COLUMN renewed_at timestamptz NOT NULL DEFAULT now();
CREATE UNIQUE INDEX generator_capacity_leases_job_idx
  ON public.generator_capacity_leases (job_key) WHERE job_key IS NOT NULL;

-- Jobs waiting for a place on a generator, first come first served.
CREATE TABLE public.generator_queue_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  generator_key text NOT NULL,
  function_id text,
  job_key text,
  enqueued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  seen_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.generator_queue_tickets TO service_role;
ALTER TABLE public.generator_queue_tickets ENABLE ROW LEVEL SECURITY;
CREATE INDEX generator_queue_tickets_order_idx ON public.generator_queue_tickets (generator_key, enqueued_at, id);
CREATE UNIQUE INDEX generator_queue_tickets_job_idx ON public.generator_queue_tickets (job_key) WHERE job_key IS NOT NULL;

ALTER TABLE public.generator_custom_models
  ADD COLUMN removed_at timestamptz,
  ADD COLUMN removed_note text;

-- Provider jobs still in flight, by their own durable state (no short timer).
CREATE OR REPLACE FUNCTION public.generator_async_jobs(p_keys text[])
RETURNS TABLE (generator_key text, active integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT k, count(*)::integer FROM (
    SELECT a.generator_key AS k FROM public.live_card_animations a
     WHERE a.status IN ('pending','queued','processing')
       AND (a.prediction_id IS NOT NULL OR a.submission_state IN ('submitting','accepted','uncertain'))
       AND a.updated_at > now() - interval '24 hours'
       AND a.generator_key = ANY (p_keys)
    UNION ALL
    SELECT coalesce(v.video_generator_key, v.generator_key) FROM public.pvg_videos v
     WHERE v.status IN ('preparing','queued','processing')
       AND coalesce(v.video_prediction_id, v.prediction_id) IS NOT NULL
       AND v.updated_at > now() - interval '24 hours'
       AND coalesce(v.video_generator_key, v.generator_key) = ANY (p_keys)
  ) jobs GROUP BY k
$$;

-- Unfinished or unresolved jobs that still depend on one generator.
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
        WHERE t.generator_key = p_key AND t.seen_at > now() - interval '45 seconds')
  )::integer
$$;

-- One atomic step of the queue: joins it, keeps the caller's turn alive and
-- hands out a place only to the oldest waiting job when capacity is free.
CREATE OR REPLACE FUNCTION public.generator_queue_claim(
  p_key text, p_provider text, p_provider_keys text[],
  p_key_limit integer, p_provider_limit integer,
  p_function text, p_job_key text, p_ticket uuid, p_ttl_seconds integer DEFAULT 180
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_ticket uuid;
  v_enqueued timestamptz;
  v_ahead integer;
  v_used integer;
  v_lease uuid;
  v_holder text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('generator_capacity:' || p_provider));
  DELETE FROM public.generator_capacity_leases WHERE expires_at <= now();
  DELETE FROM public.generator_queue_tickets WHERE seen_at <= now() - interval '45 seconds';

  -- One job, one generator: a job that already holds a place gets no second one.
  IF p_job_key IS NOT NULL THEN
    SELECT generator_key INTO v_holder FROM public.generator_capacity_leases WHERE job_key = p_job_key;
    IF FOUND THEN RETURN jsonb_build_object('state', 'duplicate', 'generator', v_holder); END IF;
  END IF;

  IF p_ticket IS NOT NULL THEN
    UPDATE public.generator_queue_tickets SET seen_at = now()
     WHERE id = p_ticket AND generator_key = p_key
     RETURNING id, enqueued_at INTO v_ticket, v_enqueued;
  END IF;
  IF v_ticket IS NULL THEN
    IF p_job_key IS NOT NULL AND EXISTS (SELECT 1 FROM public.generator_queue_tickets WHERE job_key = p_job_key) THEN
      RETURN jsonb_build_object('state', 'duplicate', 'generator', NULL);
    END IF;
    INSERT INTO public.generator_queue_tickets (generator_key, function_id, job_key)
    VALUES (p_key, p_function, p_job_key)
    RETURNING id, enqueued_at INTO v_ticket, v_enqueued;
  END IF;

  SELECT count(*) INTO v_ahead FROM public.generator_queue_tickets t
   WHERE t.generator_key = p_key AND (t.enqueued_at, t.id) < (v_enqueued, v_ticket);
  IF v_ahead > 0 THEN
    RETURN jsonb_build_object('state', 'waiting', 'ticket', v_ticket, 'position', v_ahead + 1);
  END IF;

  IF EXISTS (SELECT 1 FROM public.generator_capacity_cooldowns c WHERE c.generator_key = p_key AND c.busy_until > now()) THEN
    RETURN jsonb_build_object('state', 'waiting', 'ticket', v_ticket, 'position', 1, 'reason', 'paused');
  END IF;

  IF p_key_limit IS NOT NULL THEN
    SELECT count(*) INTO v_used FROM public.generator_capacity_leases WHERE generator_key = p_key;
    v_used := v_used + coalesce((SELECT sum(active) FROM public.generator_async_jobs(ARRAY[p_key])), 0);
    IF v_used >= p_key_limit THEN
      RETURN jsonb_build_object('state', 'waiting', 'ticket', v_ticket, 'position', 1, 'reason', 'full');
    END IF;
  END IF;
  IF p_provider_limit IS NOT NULL THEN
    SELECT count(*) INTO v_used FROM public.generator_capacity_leases WHERE provider = p_provider;
    v_used := v_used + coalesce((SELECT sum(active) FROM public.generator_async_jobs(p_provider_keys)), 0);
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

-- Keeps a place for work that is still running. False = the place is gone.
CREATE OR REPLACE FUNCTION public.renew_generator_capacity(p_lease uuid, p_ttl_seconds integer DEFAULT 180)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.generator_capacity_leases
     SET expires_at = now() + make_interval(secs => greatest(60, least(coalesce(p_ttl_seconds, 180), 3600))),
         renewed_at = now()
   WHERE id = p_lease;
  RETURN FOUND;
END $$;

-- A job that stops waiting gives its turn back. Safe to repeat.
CREATE OR REPLACE FUNCTION public.leave_generator_queue(p_ticket uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  DELETE FROM public.generator_queue_tickets WHERE id = p_ticket
$$;

-- Jobs waiting per generator, for the administrator's page.
CREATE OR REPLACE FUNCTION public.generator_queue_depth(p_keys text[])
RETURNS TABLE (generator_key text, waiting integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT t.generator_key, count(*)::integer FROM public.generator_queue_tickets t
   WHERE t.generator_key = ANY (p_keys) AND t.seen_at > now() - interval '45 seconds'
   GROUP BY t.generator_key
$$;

REVOKE EXECUTE ON FUNCTION public.generator_open_jobs(text) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.generator_queue_claim(text, text, text[], integer, integer, text, text, uuid, integer) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.renew_generator_capacity(uuid, integer) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.leave_generator_queue(uuid) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.generator_queue_depth(text[]) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.generator_open_jobs(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.generator_queue_claim(text, text, text[], integer, integer, text, text, uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.renew_generator_capacity(uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.leave_generator_queue(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.generator_queue_depth(text[]) TO service_role;