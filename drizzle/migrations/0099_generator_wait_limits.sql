-- Per-function waiting limits of the shared generation queue (owner-approved).

CREATE OR REPLACE FUNCTION public.generator_wait_seconds_valid(p jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE WHEN jsonb_typeof(p) <> 'object' THEN false ELSE NOT EXISTS (
    SELECT 1 FROM jsonb_each(p) e
     WHERE e.key !~ '^[a-z_]+\.[a-z_]+$'
        OR CASE WHEN jsonb_typeof(e.value) <> 'number' THEN true
                ELSE (e.value::text)::numeric <> trunc((e.value::text)::numeric)
                  OR (e.value::text)::numeric NOT BETWEEN 300 AND 604800 END
  ) END;
$$;

ALTER TABLE public.generator_queue_config
  ADD COLUMN IF NOT EXISTS wait_seconds jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN public.generator_queue_config.wait_seconds IS
  'Maximum seconds a job of each generation function may wait for a free generator before provider submission. Keys are function ids; a missing key uses default_wait_seconds. shared_music.* entries are stored for future use only.';

UPDATE public.generator_queue_config
   SET wait_seconds = jsonb_build_object(
         'greeting_cards.image', 21600,
         'greeting_cards.greeting_text', 3600,
         'live_cards.start_image', 21600,
         'live_cards.animation', 21600,
         'personal_video.start_scene', 21600,
         'personal_video.final_video', 21600,
         'personal_video.voice', 7200,
         'personal_video.transcription', 7200,
         'personal_video.greeting_text', 3600,
         'personal_video.greeting_shorten', 3600,
         'memory_book.cover', 21600,
         'memory_book.leaf_design', 21600,
         'shared_music.composition', 21600,
         'shared_music.lyrics', 21600),
       updated_at = now()
 WHERE id;

ALTER TABLE public.generator_queue_config
  ADD CONSTRAINT generator_queue_config_wait_seconds_check
  CHECK (public.generator_wait_seconds_valid(wait_seconds));

-- The limit that applies to a NEW job of one function.
CREATE OR REPLACE FUNCTION public.generator_wait_seconds(p_function text)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT greatest(300, least(coalesce(
    (SELECT coalesce((c.wait_seconds ->> p_function)::integer, c.default_wait_seconds)
       FROM public.generator_queue_config c WHERE c.id),
    21600), 604800));
$$;
REVOKE ALL ON FUNCTION public.generator_wait_seconds(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.generator_wait_seconds(text) TO service_role;

-- One audited change of one function's limit. The Super Admin check happens in
-- the server function that calls this; only the service role may execute it.
CREATE OR REPLACE FUNCTION public.set_generator_wait_seconds(p_function text, p_seconds integer, p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_old jsonb; v_new jsonb;
BEGIN
  IF p_function IS NULL OR p_function !~ '^[a-z_]+\.[a-z_]+$' OR p_seconds IS NULL
     OR p_seconds < 300 OR p_seconds > 604800 OR p_actor IS NULL THEN
    RAISE EXCEPTION 'invalid_wait_limit';
  END IF;
  SELECT wait_seconds INTO v_old FROM public.generator_queue_config WHERE id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'queue_config_missing'; END IF;
  v_new := v_old || jsonb_build_object(p_function, p_seconds);
  UPDATE public.generator_queue_config SET wait_seconds = v_new, updated_at = now() WHERE id;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'generator.wait_limit_changed', 'generator_queue_config', p_function,
          jsonb_build_object('seconds', v_old -> p_function),
          jsonb_build_object('seconds', p_seconds));
  RETURN v_new;
END $$;
REVOKE ALL ON FUNCTION public.set_generator_wait_seconds(text, integer, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_generator_wait_seconds(text, integer, uuid) TO service_role;

-- New jobs take the limit of their own function; the deadline is stored in the
-- job, so later changes of the configuration never move an existing job.
CREATE OR REPLACE FUNCTION public.enqueue_generator_job(p_function text, p_owner uuid, p_product text, p_subject text, p_attempt_key text, p_input jsonb, p_wait_seconds integer, p_resumable boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_job public.generator_jobs%ROWTYPE; v_fresh boolean := false; v_wait integer;
BEGIN
  IF p_function IS NULL OR p_owner IS NULL OR coalesce(p_attempt_key, '') = '' THEN
    RAISE EXCEPTION 'invalid_job';
  END IF;
  v_wait := coalesce(p_wait_seconds, public.generator_wait_seconds(p_function));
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
END $function$;

-- "expired": the waiting limit passed and nothing was handed to a generator.
-- "overdue": handed to a generator long ago and still without an outcome —
-- that is a matter for review, never an expiry.
CREATE OR REPLACE FUNCTION public.claim_generator_job(p_id uuid, p_lease_seconds integer DEFAULT 300)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    'expired', v_job.wait_deadline < now() AND v_job.contacted_at IS NULL,
    'overdue', v_job.wait_deadline < now() AND v_job.contacted_at IS NOT NULL
               AND v_job.contacted_at < now() - interval '24 hours');
END $function$;

CREATE OR REPLACE FUNCTION public.claim_generator_jobs(p_per_function integer DEFAULT 2, p_lease_seconds integer DEFAULT 300)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
      v_out := v_out || jsonb_build_object('token', v_token, 'job', to_jsonb(v_job),
        'expired', v_job.wait_deadline < now() AND v_job.contacted_at IS NULL,
        'overdue', v_job.wait_deadline < now() AND v_job.contacted_at IS NOT NULL
                   AND v_job.contacted_at < now() - interval '24 hours');
    END LOOP;
  END LOOP;
  RETURN v_out;
END $function$;

-- The durable "about to contact a provider" checkpoint is refused once the
-- waiting limit has passed for a job no generator had taken yet, so a runner
-- that started before the limit cannot send after it.
CREATE OR REPLACE FUNCTION public.mark_generator_job_contacted(p_id uuid, p_token uuid, p_generator text, p_lease_seconds integer DEFAULT 300)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE public.generator_jobs
     SET status = 'submitting', generator_key = p_generator, contacted_at = now(),
         claim_until = now() + make_interval(secs => greatest(60, least(coalesce(p_lease_seconds, 300), 3600))),
         updated_at = now()
   WHERE id = p_id AND claim_token = p_token AND status IN ('waiting', 'submitting')
     AND (contacted_at IS NOT NULL OR wait_deadline >= now());
  RETURN FOUND;
END $function$;

-- A run that certainly sent nothing withdraws its checkpoint, so the job is
-- again "waiting for a generator" and its waiting limit applies.
CREATE OR REPLACE FUNCTION public.clear_generator_job_contact(p_id uuid, p_token uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.generator_jobs SET contacted_at = NULL, updated_at = now()
   WHERE id = p_id AND claim_token = p_token AND status IN ('waiting', 'submitting');
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.clear_generator_job_contact(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clear_generator_job_contact(uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.generator_wait_seconds_valid(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.generator_wait_seconds_valid(jsonb) TO service_role;