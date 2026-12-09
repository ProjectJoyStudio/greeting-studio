-- Generator incidents, health restrictions, one-hour review threshold and
-- immutable waiting deadlines. Nothing here contacts a provider, refunds,
-- deletes files or activates a schedule.

-- 1. Permissions a Super Admin can grant (the old check allowed only card_recovery).
ALTER TABLE public.admin_permissions DROP CONSTRAINT IF EXISTS admin_permissions_permission_check;
ALTER TABLE public.admin_permissions ADD CONSTRAINT admin_permissions_permission_check
  CHECK (permission = 'card_recovery' OR permission ~ '^(generator|incident)_[a-z_]{2,40}$');

-- 2. Monitoring settings.
ALTER TABLE public.generator_queue_config
  ADD COLUMN IF NOT EXISTS review_seconds integer NOT NULL DEFAULT 3600,
  ADD COLUMN IF NOT EXISTS auto_restriction_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS incidents_checked_at timestamptz;
ALTER TABLE public.generator_queue_config
  ADD CONSTRAINT generator_queue_config_review_seconds_check CHECK (review_seconds BETWEEN 600 AND 86400);
COMMENT ON COLUMN public.generator_queue_config.review_seconds IS
  'Seconds after an actual provider submission began after which a job without a final outcome is recorded as a generator incident. Monitoring only: never a cancellation, refund or resubmission.';
COMMENT ON COLUMN public.generator_queue_config.auto_restriction_enabled IS
  'When true, repeated confirmed provider failures temporarily restrict a generator for new jobs. Off until the owner approves it.';

CREATE OR REPLACE FUNCTION public.generator_review_interval()
RETURNS interval LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT make_interval(secs => coalesce((SELECT review_seconds FROM public.generator_queue_config WHERE id), 3600));
$$;
REVOKE ALL ON FUNCTION public.generator_review_interval() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.generator_review_interval() TO service_role;

-- 3. Immutable waiting deadlines of product-owned jobs.
ALTER TABLE public.live_card_animations ADD COLUMN IF NOT EXISTS capacity_wait_deadline timestamptz;
ALTER TABLE public.pvg_scenes
  ADD COLUMN IF NOT EXISTS wait_deadline timestamptz,
  ADD COLUMN IF NOT EXISTS submitted_at timestamptz;
COMMENT ON COLUMN public.live_card_animations.capacity_wait_deadline IS
  'Fixed when the attempt enters the generator waiting line (capacity_queued_at + the limit configured then). Never recomputed from later settings.';
COMMENT ON COLUMN public.pvg_scenes.wait_deadline IS
  'Fixed when the scene attempt is created (created_at + the limit configured then). Never recomputed from later settings.';
COMMENT ON COLUMN public.pvg_scenes.submitted_at IS 'When the request to the scene generator began to go out.';

CREATE OR REPLACE FUNCTION public.fix_live_animation_wait_deadline()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  -- A browser session never sets or moves the deadline.
  IF current_user IN ('authenticated', 'anon') THEN
    NEW.capacity_wait_deadline := CASE WHEN TG_OP = 'UPDATE' THEN OLD.capacity_wait_deadline ELSE NULL END;
    RETURN NEW;
  END IF;
  IF NEW.capacity_queued_at IS NOT NULL AND (TG_OP = 'INSERT' OR OLD.capacity_queued_at IS NULL) THEN
    NEW.capacity_wait_deadline := NEW.capacity_queued_at
      + make_interval(secs => public.generator_wait_seconds('live_cards.animation'));
  ELSIF TG_OP = 'UPDATE' AND NEW.capacity_queued_at IS NOT NULL THEN
    NEW.capacity_wait_deadline := OLD.capacity_wait_deadline;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS fix_wait_deadline ON public.live_card_animations;
CREATE TRIGGER fix_wait_deadline BEFORE INSERT OR UPDATE ON public.live_card_animations
  FOR EACH ROW EXECUTE FUNCTION public.fix_live_animation_wait_deadline();

CREATE OR REPLACE FUNCTION public.fix_pvg_scene_wait_deadline()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.wait_deadline IS NOT NULL THEN NEW.wait_deadline := OLD.wait_deadline; END IF;
    IF OLD.submitted_at IS NOT NULL THEN NEW.submitted_at := OLD.submitted_at; END IF;
    RETURN NEW;
  END IF;
  IF current_user IN ('authenticated', 'anon') THEN
    NEW.wait_deadline := NULL; NEW.submitted_at := NULL;
    RETURN NEW;
  END IF;
  NEW.wait_deadline := coalesce(NEW.created_at, now())
    + make_interval(secs => public.generator_wait_seconds('personal_video.start_scene'));
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS fix_wait_deadline ON public.pvg_scenes;
CREATE TRIGGER fix_wait_deadline BEFORE INSERT OR UPDATE ON public.pvg_scenes
  FOR EACH ROW EXECUTE FUNCTION public.fix_pvg_scene_wait_deadline();

-- 4. Incident records (server only).
CREATE TABLE public.generator_incidents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('unresolved_jobs', 'model_failure', 'provider_failure')),
  generator_key text,
  provider text,
  function_id text,
  state text NOT NULL DEFAULT 'requires_review'
    CHECK (state IN ('requires_review', 'investigating', 'recovered', 'confirmed_failed', 'resolved')),
  detected_at timestamptz NOT NULL DEFAULT now(),
  last_response text,
  last_response_at timestamptz,
  state_changed_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX generator_incidents_one_open ON public.generator_incidents
  (kind, coalesce(generator_key, ''), coalesce(provider, ''), coalesce(function_id, ''))
  WHERE state IN ('requires_review', 'investigating');
CREATE INDEX generator_incidents_recent ON public.generator_incidents (detected_at DESC);

CREATE TABLE public.generator_incident_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id uuid NOT NULL REFERENCES public.generator_incidents(id),
  job_key text NOT NULL UNIQUE,
  source text NOT NULL CHECK (source IN ('queue', 'live_animation', 'pvg_film', 'pvg_scene')),
  source_id uuid NOT NULL,
  product text,
  function_id text NOT NULL,
  generator_key text,
  order_ref text,
  external_id text,
  submitted_at timestamptz NOT NULL,
  detected_at timestamptz NOT NULL DEFAULT now(),
  state text NOT NULL DEFAULT 'unresolved'
    CHECK (state IN ('unresolved', 'delivered_late', 'failed', 'closed')),
  nature text,
  source_status text,
  output_stored boolean NOT NULL DEFAULT false,
  refunded boolean,
  review_required boolean NOT NULL DEFAULT false,
  status_at timestamptz,
  resolved_at timestamptz,
  checked_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX generator_incident_jobs_incident ON public.generator_incident_jobs (incident_id);
CREATE INDEX generator_incident_jobs_open ON public.generator_incident_jobs (checked_at) WHERE state = 'unresolved';

CREATE TABLE public.generator_incident_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id uuid REFERENCES public.generator_incidents(id),
  generator_key text,
  provider text,
  actor uuid,
  action text NOT NULL,
  reason text,
  data jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX generator_incident_events_incident ON public.generator_incident_events (incident_id, created_at);

CREATE TABLE public.generator_restrictions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL CHECK (scope IN ('model', 'provider')),
  target text NOT NULL,
  source text NOT NULL CHECK (source IN ('auto', 'staff')),
  reason text,
  incident_id uuid REFERENCES public.generator_incidents(id),
  created_by uuid,
  restricted_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  lifted_at timestamptz,
  lifted_by uuid,
  lift_reason text
);
CREATE UNIQUE INDEX generator_restrictions_one_active ON public.generator_restrictions (scope, target) WHERE lifted_at IS NULL;

CREATE TABLE public.generator_health_signals (
  signal_key text PRIMARY KEY,
  generator_key text,
  provider text,
  failures integer NOT NULL DEFAULT 0,
  job_keys jsonb NOT NULL DEFAULT '[]'::jsonb,
  first_failure_at timestamptz,
  last_failure_at timestamptz,
  last_kind text,
  last_detail text,
  last_function text,
  last_success_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.generator_incidents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.generator_incident_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.generator_incident_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.generator_restrictions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.generator_health_signals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.generator_incidents, public.generator_incident_jobs, public.generator_incident_events,
  public.generator_restrictions, public.generator_health_signals FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.generator_incidents, public.generator_incident_jobs, public.generator_incident_events,
  public.generator_restrictions, public.generator_health_signals TO service_role;

-- 5. Health restriction: checked where a place is handed out.
CREATE OR REPLACE FUNCTION public.generator_restricted(p_key text, p_provider text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.generator_restrictions r
     WHERE r.lifted_at IS NULL AND (r.expires_at IS NULL OR r.expires_at > now())
       AND ((r.scope = 'model' AND r.target = p_key) OR (r.scope = 'provider' AND r.target = p_provider)));
$$;

CREATE OR REPLACE FUNCTION public.generator_queue_claim(p_key text, p_provider text, p_provider_keys text[], p_key_limit integer, p_provider_limit integer, p_function text, p_job_key text, p_ticket uuid, p_ttl_seconds integer DEFAULT 180)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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

  -- A generator under a health restriction takes no new job; the job keeps its turn.
  IF public.generator_restricted(p_key, p_provider) THEN
    RETURN jsonb_build_object('state', 'waiting', 'ticket', v_ticket, 'position', 1, 'reason', 'restricted');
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
END $function$;

-- 6. Shared queue: one-hour review threshold, stable submission clock, expired jobs first.
CREATE OR REPLACE FUNCTION public.mark_generator_job_contacted(p_id uuid, p_token uuid, p_generator text, p_lease_seconds integer DEFAULT 300)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE public.generator_jobs
     SET status = 'submitting', generator_key = p_generator,
         -- The monitoring clock starts at the first actual submission and is never restarted.
         contacted_at = coalesce(contacted_at, now()),
         claim_until = now() + make_interval(secs => greatest(60, least(coalesce(p_lease_seconds, 300), 3600))),
         updated_at = now()
   WHERE id = p_id AND claim_token = p_token AND status IN ('waiting', 'submitting')
     AND (contacted_at IS NOT NULL OR wait_deadline >= now());
  RETURN FOUND;
END $function$;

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
    'overdue', v_job.contacted_at IS NOT NULL
               AND v_job.contacted_at < now() - public.generator_review_interval());
END $function$;

CREATE OR REPLACE FUNCTION public.claim_generator_jobs(p_per_function integer DEFAULT 2, p_lease_seconds integer DEFAULT 300)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_fn text; v_job public.generator_jobs%ROWTYPE; v_out jsonb := '[]'::jsonb; v_token uuid;
        v_review interval := public.generator_review_interval(); v_pass integer;
BEGIN
  PERFORM public.recover_generator_jobs();
  UPDATE public.generator_jobs SET attended_at = now() WHERE status = 'waiting';
  FOR v_fn IN SELECT DISTINCT function_id FROM public.generator_jobs WHERE status = 'waiting' LOOP
    -- Pass 1: jobs whose waiting limit passed unsent. They need no generator
    -- place, so they are closed even while every generator of the function is busy.
    -- Pass 2: the oldest jobs that may still be sent.
    FOR v_pass IN 1..2 LOOP
      FOR v_job IN
        SELECT * FROM public.generator_jobs
         WHERE function_id = v_fn AND status = 'waiting' AND (claim_until IS NULL OR claim_until <= now())
           AND (wait_deadline < now() AND contacted_at IS NULL) = (v_pass = 1)
         ORDER BY queued_at, id
         LIMIT CASE WHEN v_pass = 1 THEN 5 ELSE greatest(1, least(coalesce(p_per_function, 2), 10)) END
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
          'overdue', v_job.contacted_at IS NOT NULL AND v_job.contacted_at < now() - v_review);
      END LOOP;
    END LOOP;
  END LOOP;
  RETURN v_out;
END $function$;

-- 7. What the product records say about attempts that were handed to a provider.
CREATE OR REPLACE FUNCTION public.generator_tracked_attempts(p_ids uuid[], p_before timestamptz)
RETURNS TABLE(source text, source_id uuid, job_key text, product text, function_id text, generator_key text,
              order_ref text, external_id text, submitted_at timestamptz, outcome text, nature text,
              source_status text, output_stored boolean, refunded boolean, review_required boolean, status_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT * FROM (
    SELECT 'queue'::text, j.id, j.function_id || ':' || j.id::text, j.product, j.function_id, j.generator_key,
           j.subject, NULL::text, j.contacted_at,
           CASE WHEN j.status = 'completed' THEN 'delivered'
                WHEN j.status IN ('failed', 'cancelled', 'unavailable') THEN 'failed'
                ELSE 'unresolved' END,
           CASE WHEN j.error_code = 'worker_interrupted' THEN 'interrupted'
                WHEN j.status = 'needs_review' THEN 'uncertain'
                ELSE 'processing' END,
           j.status || coalesce(' / ' || j.error_code, ''), j.status = 'completed', NULL::boolean,
           j.status = 'needs_review', coalesce(j.finished_at, j.updated_at)
      FROM public.generator_jobs j
     WHERE j.contacted_at IS NOT NULL AND j.function_id <> 'personal_video.final_video'
       AND (p_ids IS NULL OR j.id = ANY (p_ids))
    UNION ALL
    SELECT 'live_animation', a.id, 'live_cards.animation:' || a.id::text, 'live_card', 'live_cards.animation', a.generator_key,
           a.session_id::text, a.prediction_id, a.submission_claimed_at,
           CASE WHEN a.status IN ('ready', 'discarded') THEN 'delivered'
                WHEN (a.status IN ('pending', 'queued', 'processing')
                       AND (a.prediction_id IS NOT NULL OR a.submission_state IN ('submitting', 'accepted', 'uncertain')))
                  OR (a.status = 'preparing' AND a.submission_state IN ('submitting', 'uncertain')) THEN 'unresolved'
                ELSE 'failed' END,
           CASE WHEN a.submission_state IN ('submitting', 'uncertain') THEN 'uncertain' ELSE 'processing' END,
           a.status || ' / ' || coalesce(a.submission_state, '-') || coalesce(' / ' || a.error_code, ''),
           a.status = 'ready' AND a.storage_path IS NOT NULL, coalesce((a.metadata ->> 'refunded') = 'true', false),
           coalesce(a.review_required, false), coalesce(a.completed_at, a.updated_at)
      FROM public.live_card_animations a
     WHERE a.submission_claimed_at IS NOT NULL AND (p_ids IS NULL OR a.id = ANY (p_ids))
    UNION ALL
    SELECT 'pvg_film', v.id, 'personal_video.final_video:' || v.id::text, 'pvg', 'personal_video.final_video',
           coalesce(v.video_generator_key, v.generator_key), v.project_id::text,
           coalesce(v.video_prediction_id, v.prediction_id), v.dispatched_at,
           CASE WHEN v.status = 'ready' THEN 'delivered'
                WHEN v.status = 'failed' THEN 'failed'
                ELSE 'unresolved' END,
           CASE WHEN v.submission_state IN ('dispatching', 'uncertain') THEN 'uncertain'
                WHEN v.last_reconcile_error IS NOT NULL THEN 'status_unavailable'
                ELSE 'processing' END,
           v.status || ' / ' || coalesce(v.submission_state, '-') || coalesce(' / ' || v.error_code, ''),
           v.status = 'ready' AND v.storage_path IS NOT NULL, v.refund_txn_id IS NOT NULL,
           coalesce(v.needs_review, false), coalesce(v.completed_at, v.updated_at)
      FROM public.pvg_videos v
     WHERE v.dispatched_at IS NOT NULL AND (p_ids IS NULL OR v.id = ANY (p_ids))
    UNION ALL
    SELECT 'pvg_scene', s.id, 'personal_video.start_scene:' || s.id::text, 'pvg', 'personal_video.start_scene', s.generator_key,
           s.project_id::text, s.prediction_id, s.submitted_at,
           CASE WHEN s.status = 'ready' THEN 'delivered'
                WHEN s.status IN ('pending', 'processing') THEN 'unresolved'
                ELSE 'failed' END,
           CASE WHEN s.prediction_id IS NULL THEN 'uncertain' ELSE 'processing' END,
           s.status || coalesce(' / ' || s.error_code, ''),
           s.status = 'ready' AND s.storage_path IS NOT NULL, NULL::boolean, false,
           coalesce(s.completed_at, s.updated_at)
      FROM public.pvg_scenes s
     WHERE s.submitted_at IS NOT NULL AND (p_ids IS NULL OR s.id = ANY (p_ids))
  ) t(source, source_id, job_key, product, function_id, generator_key, order_ref, external_id, submitted_at,
      outcome, nature, source_status, output_stored, refunded, review_required, status_at)
  WHERE p_before IS NULL OR (t.outcome = 'unresolved' AND t.submitted_at < p_before);
$$;

-- The open incident of one generator and function, created when there is none.
CREATE OR REPLACE FUNCTION public.open_generator_incident(p_kind text, p_key text, p_provider text, p_function text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id uuid;
BEGIN
  FOR i IN 1..2 LOOP
    SELECT id INTO v_id FROM public.generator_incidents
     WHERE kind = p_kind AND state IN ('requires_review', 'investigating')
       AND coalesce(generator_key, '') = coalesce(p_key, '')
       AND coalesce(provider, '') = coalesce(p_provider, '')
       AND coalesce(function_id, '') = coalesce(p_function, '');
    IF FOUND THEN RETURN v_id; END IF;
    BEGIN
      INSERT INTO public.generator_incidents (kind, generator_key, provider, function_id)
      VALUES (p_kind, p_key, p_provider, p_function) RETURNING id INTO v_id;
      INSERT INTO public.generator_incident_events (incident_id, generator_key, provider, action)
      VALUES (v_id, p_key, p_provider, 'detected');
      RETURN v_id;
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
  END LOOP;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.lapse_generator_restrictions()
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  WITH done AS (
    UPDATE public.generator_restrictions
       SET lifted_at = expires_at, lift_reason = 'expired'
     WHERE lifted_at IS NULL AND expires_at IS NOT NULL AND expires_at <= now()
    RETURNING incident_id, scope, target)
  INSERT INTO public.generator_incident_events (incident_id, generator_key, provider, action, reason)
  SELECT incident_id, CASE WHEN scope = 'model' THEN target END, CASE WHEN scope = 'provider' THEN target END,
         'restriction_expired', 'expired' FROM done;
$$;

-- One bounded, repeatable check: records attempts that have had no final
-- outcome for the review time, and updates recorded ones from the product
-- records (a late result, a confirmed failure). Reads only; contacts nobody.
CREATE OR REPLACE FUNCTION public.detect_generator_incidents(p_limit integer DEFAULT 50, p_force boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; v_incident uuid; v_checked timestamptz; v_review interval := public.generator_review_interval();
        v_new integer := 0; v_late integer := 0; v_failed integer := 0; v_state text;
        v_limit integer := greatest(1, least(coalesce(p_limit, 50), 200));
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtext('generator_incident_detection')) THEN
    RETURN jsonb_build_object('ran', false, 'reason', 'busy');
  END IF;
  SELECT incidents_checked_at INTO v_checked FROM public.generator_queue_config WHERE id;
  IF NOT coalesce(p_force, false) AND v_checked IS NOT NULL AND v_checked > now() - interval '45 seconds' THEN
    RETURN jsonb_build_object('ran', false, 'reason', 'recent', 'checked_at', v_checked);
  END IF;
  UPDATE public.generator_queue_config SET incidents_checked_at = now() WHERE id;
  PERFORM public.lapse_generator_restrictions();

  FOR r IN
    SELECT t.* FROM public.generator_tracked_attempts(NULL, now() - v_review) t
     WHERE NOT EXISTS (SELECT 1 FROM public.generator_incident_jobs j WHERE j.job_key = t.job_key)
     ORDER BY t.submitted_at LIMIT v_limit
  LOOP
    v_incident := public.open_generator_incident('unresolved_jobs', r.generator_key, NULL, r.function_id);
    CONTINUE WHEN v_incident IS NULL;
    INSERT INTO public.generator_incident_jobs (incident_id, job_key, source, source_id, product, function_id, generator_key,
      order_ref, external_id, submitted_at, nature, source_status, output_stored, refunded, review_required, status_at)
    VALUES (v_incident, r.job_key, r.source, r.source_id, r.product, r.function_id, r.generator_key,
      r.order_ref, r.external_id, r.submitted_at, r.nature, r.source_status, r.output_stored, r.refunded, r.review_required, r.status_at)
    ON CONFLICT (job_key) DO NOTHING;
    IF FOUND THEN
      v_new := v_new + 1;
      UPDATE public.generator_incidents
         SET last_response = r.source_status, last_response_at = r.status_at, updated_at = now()
       WHERE id = v_incident;
    END IF;
  END LOOP;

  FOR r IN
    WITH open AS (
      SELECT j.id, j.incident_id, j.source, j.source_id, j.job_key FROM public.generator_incident_jobs j
       WHERE j.state = 'unresolved' ORDER BY j.checked_at LIMIT v_limit)
    SELECT o.id AS row_id, o.incident_id, o.job_key AS tracked_key, t.outcome, t.nature, t.source_status, t.output_stored,
           t.refunded, t.review_required, t.status_at, t.external_id, (t.source_id IS NULL) AS missing
      FROM open o
      LEFT JOIN public.generator_tracked_attempts((SELECT array_agg(source_id) FROM open), NULL) t
        ON t.source = o.source AND t.source_id = o.source_id
  LOOP
    v_state := CASE WHEN r.missing THEN 'closed'
                    WHEN r.outcome = 'delivered' AND r.output_stored THEN 'delivered_late'
                    WHEN r.outcome = 'delivered' THEN 'closed'
                    WHEN r.outcome = 'failed' THEN 'failed'
                    ELSE 'unresolved' END;
    UPDATE public.generator_incident_jobs
       SET state = v_state,
           nature = CASE WHEN v_state = 'unresolved' THEN coalesce(r.nature, nature) ELSE nature END,
           source_status = CASE WHEN r.missing THEN 'record_missing' ELSE r.source_status END,
           output_stored = coalesce(r.output_stored, false),
           refunded = r.refunded,
           review_required = coalesce(r.review_required, false),
           external_id = coalesce(r.external_id, external_id),
           status_at = coalesce(r.status_at, status_at),
           resolved_at = CASE WHEN v_state = 'unresolved' THEN NULL ELSE now() END,
           checked_at = now()
     WHERE id = r.row_id AND state = 'unresolved';
    IF FOUND AND v_state <> 'unresolved' THEN
      IF v_state = 'delivered_late' THEN v_late := v_late + 1; END IF;
      IF v_state = 'failed' THEN v_failed := v_failed + 1; END IF;
      INSERT INTO public.generator_incident_events (incident_id, action, data)
      VALUES (r.incident_id, 'job_' || v_state, jsonb_build_object('job', r.tracked_key));
      UPDATE public.generator_incidents
         SET last_response = CASE WHEN r.missing THEN 'record_missing' ELSE r.source_status END,
             last_response_at = coalesce(r.status_at, now()), updated_at = now()
       WHERE id = r.incident_id;
    END IF;
  END LOOP;

  -- An incident about unresolved jobs closes itself once none of them is open.
  -- That says nothing about the generator's health: restrictions are separate.
  WITH closed AS (
    UPDATE public.generator_incidents i
       SET state = CASE WHEN EXISTS (SELECT 1 FROM public.generator_incident_jobs j WHERE j.incident_id = i.id AND j.state = 'failed')
                        THEN 'confirmed_failed' ELSE 'recovered' END,
           resolved_at = now(), state_changed_at = now(), updated_at = now()
     WHERE i.kind = 'unresolved_jobs' AND i.state IN ('requires_review', 'investigating')
       AND EXISTS (SELECT 1 FROM public.generator_incident_jobs j WHERE j.incident_id = i.id)
       AND NOT EXISTS (SELECT 1 FROM public.generator_incident_jobs j WHERE j.incident_id = i.id AND j.state = 'unresolved')
    RETURNING i.id, i.state, i.generator_key)
  INSERT INTO public.generator_incident_events (incident_id, generator_key, action)
  SELECT id, generator_key, 'auto_' || state FROM closed;

  RETURN jsonb_build_object('ran', true, 'new', v_new, 'delivered_late', v_late, 'failed', v_failed);
END $$;

-- 8. Health signals from real provider answers. A success clears the streak.
-- Three different jobs refused in a row within 15 minutes are substantiated
-- evidence: an incident is recorded, and — only while the owner's switch is
-- on — the generator (or the provider account) is restricted for 30 minutes.
CREATE OR REPLACE FUNCTION public.note_generator_outcome(p_key text, p_provider text, p_function text, p_job_key text, p_kind text, p_scope text, p_detail text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_target text; v_sig text; v_row public.generator_health_signals%ROWTYPE; v_incident uuid;
        v_enabled boolean; v_job text := coalesce(p_job_key, ''); v_restricted boolean := false;
BEGIN
  IF coalesce(p_key, '') = '' OR p_kind IS NULL THEN RETURN jsonb_build_object('restricted', false); END IF;
  IF p_kind = 'success' THEN
    UPDATE public.generator_health_signals
       SET failures = 0, job_keys = '[]'::jsonb, last_success_at = now(), updated_at = now()
     WHERE signal_key IN ('model:' || p_key, 'provider:' || coalesce(p_provider, '')) AND failures > 0;
    RETURN jsonb_build_object('restricted', false);
  END IF;
  IF p_scope NOT IN ('model', 'provider') THEN RETURN jsonb_build_object('restricted', false); END IF;
  v_target := CASE WHEN p_scope = 'provider' THEN p_provider ELSE p_key END;
  IF coalesce(v_target, '') = '' THEN RETURN jsonb_build_object('restricted', false); END IF;
  v_sig := p_scope || ':' || v_target;

  INSERT INTO public.generator_health_signals AS s
    (signal_key, generator_key, provider, failures, job_keys, first_failure_at, last_failure_at, last_kind, last_detail, last_function)
  VALUES (v_sig, p_key, p_provider, 1, jsonb_build_array(v_job), now(), now(), p_kind, left(p_detail, 300), p_function)
  ON CONFLICT (signal_key) DO UPDATE SET
    failures = CASE WHEN s.failures = 0 OR s.last_failure_at IS NULL OR s.last_failure_at < now() - interval '15 minutes' THEN 1
                    WHEN s.job_keys ? v_job THEN s.failures ELSE s.failures + 1 END,
    job_keys = CASE WHEN s.failures = 0 OR s.last_failure_at IS NULL OR s.last_failure_at < now() - interval '15 minutes' THEN jsonb_build_array(v_job)
                    WHEN s.job_keys ? v_job THEN s.job_keys ELSE s.job_keys || jsonb_build_array(v_job) END,
    first_failure_at = CASE WHEN s.failures = 0 OR s.last_failure_at IS NULL OR s.last_failure_at < now() - interval '15 minutes' THEN now() ELSE s.first_failure_at END,
    last_failure_at = now(), last_kind = excluded.last_kind, last_detail = excluded.last_detail,
    last_function = excluded.last_function, generator_key = excluded.generator_key, provider = excluded.provider, updated_at = now()
  RETURNING * INTO v_row;

  IF v_row.failures < 3 THEN RETURN jsonb_build_object('restricted', false, 'failures', v_row.failures); END IF;

  v_incident := public.open_generator_incident(
    CASE WHEN p_scope = 'provider' THEN 'provider_failure' ELSE 'model_failure' END,
    CASE WHEN p_scope = 'model' THEN p_key END, p_provider, NULL);
  IF v_incident IS NOT NULL THEN
    UPDATE public.generator_incidents
       SET last_response = left(p_kind || coalesce(': ' || p_detail, ''), 300), last_response_at = now(), updated_at = now()
     WHERE id = v_incident;
  END IF;

  SELECT auto_restriction_enabled INTO v_enabled FROM public.generator_queue_config WHERE id;
  IF coalesce(v_enabled, false) THEN
    PERFORM public.lapse_generator_restrictions();
    INSERT INTO public.generator_restrictions (scope, target, source, reason, incident_id, expires_at)
    VALUES (p_scope, v_target, 'auto', p_kind, v_incident, now() + interval '30 minutes')
    ON CONFLICT (scope, target) WHERE lifted_at IS NULL DO NOTHING;
    IF FOUND THEN
      v_restricted := true;
      INSERT INTO public.generator_incident_events (incident_id, generator_key, provider, action, reason, data)
      VALUES (v_incident, CASE WHEN p_scope = 'model' THEN p_key END, p_provider, 'restricted', p_kind,
              jsonb_build_object('source', 'auto', 'minutes', 30, 'scope', p_scope));
    END IF;
    UPDATE public.generator_health_signals SET failures = 0, job_keys = '[]'::jsonb, updated_at = now() WHERE signal_key = v_sig;
  END IF;
  RETURN jsonb_build_object('restricted', v_restricted, 'failures', v_row.failures, 'incident', v_incident);
END $$;

-- 9. Staff actions. The caller's permission is checked in the server function;
-- only the service role may execute these. Each writes history and the audit log.
CREATE OR REPLACE FUNCTION public.set_generator_incident_state(p_incident uuid, p_state text, p_actor uuid, p_reason text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_old text;
BEGIN
  IF p_actor IS NULL OR p_state NOT IN ('requires_review', 'investigating', 'confirmed_failed', 'resolved')
     OR length(btrim(coalesce(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'invalid_incident_change';
  END IF;
  SELECT state INTO v_old FROM public.generator_incidents WHERE id = p_incident FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'incident_missing'; END IF;
  IF v_old = p_state THEN RETURN false; END IF;
  UPDATE public.generator_incidents
     SET state = p_state, state_changed_at = now(), updated_at = now(),
         resolved_at = CASE WHEN p_state IN ('confirmed_failed', 'resolved') THEN now() ELSE NULL END,
         resolved_by = CASE WHEN p_state IN ('confirmed_failed', 'resolved') THEN p_actor ELSE NULL END
   WHERE id = p_incident;
  INSERT INTO public.generator_incident_events (incident_id, actor, action, reason, data)
  VALUES (p_incident, p_actor, 'state_' || p_state, left(btrim(p_reason), 500), jsonb_build_object('from', v_old));
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data)
  VALUES (p_actor, 'generator.incident_state', 'generator_incident', p_incident::text,
          jsonb_build_object('state', v_old), jsonb_build_object('state', p_state, 'reason', left(btrim(p_reason), 500)));
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.restrict_generator(p_scope text, p_target text, p_actor uuid, p_reason text, p_incident uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id uuid;
BEGIN
  IF p_actor IS NULL OR p_scope NOT IN ('model', 'provider') OR coalesce(p_target, '') = ''
     OR length(btrim(coalesce(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'invalid_restriction';
  END IF;
  PERFORM public.lapse_generator_restrictions();
  INSERT INTO public.generator_restrictions (scope, target, source, reason, incident_id, created_by)
  VALUES (p_scope, p_target, 'staff', left(btrim(p_reason), 500), p_incident, p_actor)
  ON CONFLICT (scope, target) WHERE lifted_at IS NULL
  DO UPDATE SET source = 'staff', expires_at = NULL, reason = excluded.reason, created_by = excluded.created_by,
                incident_id = coalesce(public.generator_restrictions.incident_id, excluded.incident_id)
  RETURNING id INTO v_id;
  INSERT INTO public.generator_incident_events (incident_id, generator_key, provider, actor, action, reason, data)
  VALUES (p_incident, CASE WHEN p_scope = 'model' THEN p_target END, CASE WHEN p_scope = 'provider' THEN p_target END,
          p_actor, 'restricted', left(btrim(p_reason), 500), jsonb_build_object('source', 'staff', 'scope', p_scope));
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, new_data)
  VALUES (p_actor, 'generator.restricted', 'generator_restriction', p_scope || ':' || p_target,
          jsonb_build_object('reason', left(btrim(p_reason), 500), 'incident', p_incident));
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.restore_generator(p_restriction uuid, p_actor uuid, p_reason text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_row public.generator_restrictions%ROWTYPE;
BEGIN
  IF p_actor IS NULL OR length(btrim(coalesce(p_reason, ''))) < 3 THEN RAISE EXCEPTION 'invalid_restriction'; END IF;
  UPDATE public.generator_restrictions
     SET lifted_at = now(), lifted_by = p_actor, lift_reason = left(btrim(p_reason), 500)
   WHERE id = p_restriction AND lifted_at IS NULL
  RETURNING * INTO v_row;
  IF NOT FOUND THEN RETURN false; END IF;
  -- Restoring starts the failure count afresh.
  UPDATE public.generator_health_signals SET failures = 0, job_keys = '[]'::jsonb, updated_at = now()
   WHERE signal_key = v_row.scope || ':' || v_row.target;
  INSERT INTO public.generator_incident_events (incident_id, generator_key, provider, actor, action, reason, data)
  VALUES (v_row.incident_id, CASE WHEN v_row.scope = 'model' THEN v_row.target END,
          CASE WHEN v_row.scope = 'provider' THEN v_row.target END, p_actor, 'restored', left(btrim(p_reason), 500),
          jsonb_build_object('scope', v_row.scope));
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, new_data)
  VALUES (p_actor, 'generator.restored', 'generator_restriction', v_row.scope || ':' || v_row.target,
          jsonb_build_object('reason', left(btrim(p_reason), 500), 'incident', v_row.incident_id));
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION public.generator_restricted(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.generator_tracked_attempts(uuid[], timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.open_generator_incident(text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lapse_generator_restrictions() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.detect_generator_incidents(integer, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.note_generator_outcome(text, text, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_generator_incident_state(uuid, text, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.restrict_generator(text, text, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.restore_generator(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.generator_restricted(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.generator_tracked_attempts(uuid[], timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.open_generator_incident(text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.lapse_generator_restrictions() TO service_role;
GRANT EXECUTE ON FUNCTION public.detect_generator_incidents(integer, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.note_generator_outcome(text, text, text, text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.set_generator_incident_state(uuid, text, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.restrict_generator(text, text, uuid, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.restore_generator(uuid, uuid, text) TO service_role;