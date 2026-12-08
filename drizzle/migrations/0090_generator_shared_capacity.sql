CREATE TABLE public.generator_capacity_leases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  generator_key text NOT NULL,
  provider text NOT NULL,
  acquired_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
GRANT ALL ON public.generator_capacity_leases TO service_role;
ALTER TABLE public.generator_capacity_leases ENABLE ROW LEVEL SECURITY;
CREATE INDEX generator_capacity_leases_key_idx ON public.generator_capacity_leases (generator_key, expires_at);
CREATE INDEX generator_capacity_leases_provider_idx ON public.generator_capacity_leases (provider, expires_at);

CREATE TABLE public.generator_capacity_cooldowns (
  generator_key text PRIMARY KEY,
  busy_until timestamptz NOT NULL,
  reason text NOT NULL DEFAULT 'rate_limited',
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.generator_capacity_cooldowns TO service_role;
ALTER TABLE public.generator_capacity_cooldowns ENABLE ROW LEVEL SECURITY;

-- Jobs a provider is still working on, read from the existing job records.
CREATE OR REPLACE FUNCTION public.generator_async_jobs(p_keys text[])
RETURNS TABLE (generator_key text, active integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT k, count(*)::integer FROM (
    SELECT a.generator_key AS k FROM public.live_card_animations a
     WHERE a.status IN ('pending','queued','processing')
       AND a.prediction_id IS NOT NULL
       AND a.deleted_at IS NULL
       AND a.updated_at > now() - interval '2 hours'
       AND a.generator_key = ANY (p_keys)
    UNION ALL
    SELECT coalesce(v.video_generator_key, v.generator_key) FROM public.pvg_videos v
     WHERE v.status IN ('preparing','queued','processing')
       AND coalesce(v.video_prediction_id, v.prediction_id) IS NOT NULL
       AND v.updated_at > now() - interval '2 hours'
       AND coalesce(v.video_generator_key, v.generator_key) = ANY (p_keys)
  ) jobs GROUP BY k
$$;

-- Atomically takes one place on a generator, within its own limit and the
-- shared limit of its provider account. NULL limit = no limit. NULL result = full.
CREATE OR REPLACE FUNCTION public.claim_generator_capacity(
  p_key text, p_provider text, p_provider_keys text[],
  p_key_limit integer, p_provider_limit integer, p_ttl_seconds integer DEFAULT 600
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_key_used integer;
  v_provider_used integer;
  v_id uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('generator_capacity:' || p_provider));
  DELETE FROM public.generator_capacity_leases WHERE expires_at <= now();

  IF p_key_limit IS NOT NULL THEN
    SELECT count(*) INTO v_key_used FROM public.generator_capacity_leases WHERE generator_key = p_key;
    v_key_used := v_key_used + coalesce((SELECT sum(active) FROM public.generator_async_jobs(ARRAY[p_key])), 0);
    IF v_key_used >= p_key_limit THEN RETURN NULL; END IF;
  END IF;

  IF p_provider_limit IS NOT NULL THEN
    SELECT count(*) INTO v_provider_used FROM public.generator_capacity_leases WHERE provider = p_provider;
    v_provider_used := v_provider_used + coalesce((SELECT sum(active) FROM public.generator_async_jobs(p_provider_keys)), 0);
    IF v_provider_used >= p_provider_limit THEN RETURN NULL; END IF;
  END IF;

  INSERT INTO public.generator_capacity_leases (generator_key, provider, expires_at)
  VALUES (p_key, p_provider, now() + make_interval(secs => greatest(30, least(coalesce(p_ttl_seconds, 600), 3600))))
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.release_generator_capacity(p_lease uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  DELETE FROM public.generator_capacity_leases WHERE id = p_lease
$$;

-- Current occupancy and provider-reported pauses of the given generators.
CREATE OR REPLACE FUNCTION public.generator_capacity_usage(p_keys text[])
RETURNS TABLE (generator_key text, active integer, busy_until timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT k.generator_key,
         (coalesce((SELECT count(*) FROM public.generator_capacity_leases l
                     WHERE l.generator_key = k.generator_key AND l.expires_at > now()), 0)
          + coalesce((SELECT j.active FROM public.generator_async_jobs(p_keys) j
                       WHERE j.generator_key = k.generator_key), 0))::integer,
         (SELECT c.busy_until FROM public.generator_capacity_cooldowns c
           WHERE c.generator_key = k.generator_key AND c.busy_until > now())
    FROM unnest(p_keys) AS k(generator_key)
$$;

CREATE OR REPLACE FUNCTION public.note_generator_cooldown(p_key text, p_seconds integer, p_reason text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.generator_capacity_cooldowns (generator_key, busy_until, reason, updated_at)
  VALUES (p_key, now() + make_interval(secs => greatest(5, least(coalesce(p_seconds, 60), 900))), coalesce(p_reason, 'rate_limited'), now())
  ON CONFLICT (generator_key) DO UPDATE
    SET busy_until = greatest(public.generator_capacity_cooldowns.busy_until, excluded.busy_until),
        reason = excluded.reason, updated_at = now()
$$;

REVOKE EXECUTE ON FUNCTION public.generator_async_jobs(text[]) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.claim_generator_capacity(text, text, text[], integer, integer, integer) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.release_generator_capacity(uuid) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.generator_capacity_usage(text[]) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.note_generator_cooldown(text, integer, text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.generator_async_jobs(text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_generator_capacity(text, text, text[], integer, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_generator_capacity(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.generator_capacity_usage(text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.note_generator_cooldown(text, integer, text) TO service_role;