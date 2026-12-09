ALTER TABLE public.generator_jobs ADD COLUMN IF NOT EXISTS delivered_at timestamptz;
COMMENT ON COLUMN public.generator_jobs.delivered_at IS 'When the outcome was shown to (or superseded for) the customer; unset results may be restored on reopening.';
CREATE INDEX IF NOT EXISTS generator_jobs_owner_subject_idx
  ON public.generator_jobs (owner_id, subject, function_id, queued_at DESC);

CREATE OR REPLACE FUNCTION public.cancel_generator_job(p_id uuid, p_owner uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Only a job nobody is running: a claimed job may already be at the provider.
  UPDATE public.generator_jobs
     SET status = 'cancelled', error_code = 'cancelled', finished_at = now(),
         claim_token = NULL, claim_until = NULL, updated_at = now()
   WHERE id = p_id AND owner_id = p_owner AND status = 'waiting'
     AND (claim_until IS NULL OR claim_until <= now());
  RETURN FOUND;
END $function$;
REVOKE ALL ON FUNCTION public.cancel_generator_job(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_generator_job(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.generator_active_jobs(p_keys text[])
 RETURNS TABLE(generator_key text, job_key text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  -- A film sent through the shared queue holds its place under the queue job's
  -- identity, so its place and its record are counted once.
  SELECT coalesce(v.video_generator_key, v.generator_key),
         coalesce((SELECT j.function_id || ':' || j.id::text
                     FROM public.generator_jobs j
                    WHERE j.owner_id = v.user_id
                      AND j.function_id = 'personal_video.final_video'
                      AND j.attempt_key = v.id::text),
                  'personal_video.final_video:' || v.id::text)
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
     -- The film's own record is the authority for a final film.
     AND j.function_id <> 'personal_video.final_video'
$function$;