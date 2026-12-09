-- 1. Source files an active final film depends on ---------------------------
CREATE TABLE public.pvg_media_dependencies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  video_id uuid NOT NULL,
  project_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('scene', 'audio')),
  bucket text NOT NULL,
  path text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz,
  UNIQUE (video_id, role)
);
CREATE INDEX pvg_media_dependencies_project_active_idx ON public.pvg_media_dependencies (project_id) WHERE released_at IS NULL;
CREATE INDEX pvg_media_dependencies_file_active_idx ON public.pvg_media_dependencies (bucket, path) WHERE released_at IS NULL;
GRANT ALL ON public.pvg_media_dependencies TO service_role;
ALTER TABLE public.pvg_media_dependencies ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.pvg_media_dependencies IS 'Files a final film needs while it is queued, being sent, processed or under review. Maintained only by the pvg_videos trigger; released_at marks a confirmed terminal outcome.';

CREATE OR REPLACE FUNCTION public.sync_pvg_media_dependencies()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_active boolean := NEW.status IN ('pending', 'processing') OR coalesce(NEW.needs_review, false);
  v_snap jsonb := coalesce(NEW.request_snapshot, '{}'::jsonb);
  v_key text;
  v_role text;
  v_bucket text;
  v_path text;
BEGIN
  IF v_active THEN
    FOR v_key, v_role IN SELECT * FROM (VALUES ('image', 'scene'), ('audio', 'audio')) AS t(k, r) LOOP
      v_bucket := v_snap -> v_key ->> 'bucket';
      v_path := v_snap -> v_key ->> 'path';
      IF coalesce(v_bucket, '') <> '' AND coalesce(v_path, '') <> '' THEN
        INSERT INTO public.pvg_media_dependencies (video_id, project_id, owner_id, role, bucket, path)
        VALUES (NEW.id, NEW.project_id, NEW.user_id, v_role, v_bucket, v_path)
        ON CONFLICT (video_id, role)
        DO UPDATE SET bucket = EXCLUDED.bucket, path = EXCLUDED.path, released_at = NULL;
      END IF;
    END LOOP;
  ELSE
    UPDATE public.pvg_media_dependencies
       SET released_at = now()
     WHERE video_id = NEW.id AND released_at IS NULL;
  END IF;
  RETURN NULL;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.sync_pvg_media_dependencies() FROM public, anon, authenticated;

CREATE TRIGGER pvg_videos_media_dependencies
AFTER INSERT OR UPDATE OF status, needs_review, request_snapshot ON public.pvg_videos
FOR EACH ROW EXECUTE FUNCTION public.sync_pvg_media_dependencies();

-- Films that are active right now (none are expected) get their protection too.
INSERT INTO public.pvg_media_dependencies (video_id, project_id, owner_id, role, bucket, path)
SELECT v.id, v.project_id, v.user_id, t.r, v.request_snapshot -> t.k ->> 'bucket', v.request_snapshot -> t.k ->> 'path'
  FROM public.pvg_videos v
 CROSS JOIN (VALUES ('image', 'scene'), ('audio', 'audio')) AS t(k, r)
 WHERE (v.status IN ('pending', 'processing') OR coalesce(v.needs_review, false))
   AND coalesce(v.request_snapshot -> t.k ->> 'bucket', '') <> ''
   AND coalesce(v.request_snapshot -> t.k ->> 'path', '') <> ''
ON CONFLICT (video_id, role) DO NOTHING;

-- 2. A removal that was asked for while a film still needed the file --------
CREATE TABLE public.pvg_deferred_file_removals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid,
  owner_id uuid,
  bucket text NOT NULL,
  path text NOT NULL,
  reason text NOT NULL DEFAULT 'superseded',
  requested_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  removed_at timestamptz,
  UNIQUE (bucket, path)
);
CREATE INDEX pvg_deferred_file_removals_open_idx ON public.pvg_deferred_file_removals (requested_at) WHERE removed_at IS NULL;
GRANT ALL ON public.pvg_deferred_file_removals TO service_role;
ALTER TABLE public.pvg_deferred_file_removals ENABLE ROW LEVEL SECURITY;

-- 3. One row per voice-sample listening check ------------------------------
CREATE TABLE public.pvg_listening_attempts (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL,
  project_id uuid,
  prompt_key text NOT NULL DEFAULT '',
  language text,
  job_id uuid,
  status text NOT NULL DEFAULT 'stored'
    CHECK (status IN ('stored', 'waiting', 'processing', 'completed', 'unavailable', 'cancelled', 'needs_review')),
  heard_text text,
  sample_bucket text,
  sample_path text,
  sample_state text NOT NULL DEFAULT 'none'
    CHECK (sample_state IN ('none', 'kept', 'removal_pending', 'removed')),
  removal_attempts integer NOT NULL DEFAULT 0,
  removal_error text,
  sample_removed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz,
  dismissed_at timestamptz
);
CREATE INDEX pvg_listening_attempts_owner_idx ON public.pvg_listening_attempts (owner_id, created_at DESC);
CREATE INDEX pvg_listening_attempts_sample_idx ON public.pvg_listening_attempts (updated_at) WHERE sample_state IN ('kept', 'removal_pending');
CREATE UNIQUE INDEX pvg_listening_attempts_path_idx ON public.pvg_listening_attempts (sample_path) WHERE sample_path IS NOT NULL;
GRANT ALL ON public.pvg_listening_attempts TO service_role;
ALTER TABLE public.pvg_listening_attempts ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.pvg_listening_attempts IS 'Voice-sample listening checks: the order, language and sentence they belong to, the recognized text and the state of the temporary recording. Service-only.';

-- 4. Temporary recordings that no check and no open job refers to ----------
CREATE OR REPLACE FUNCTION public.pvg_orphan_listening_files(p_limit integer DEFAULT 20)
RETURNS TABLE (path text, owner_id uuid, attempt_id uuid, created_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, storage
AS $function$
  SELECT o.name,
         split_part(o.name, '/', 1)::uuid,
         split_part(split_part(o.name, '/', 3), '.', 1)::uuid,
         o.created_at
    FROM storage.objects o
   WHERE o.bucket_id = 'generated-audio'
     AND o.name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/listening/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]{2,5}$'
     -- A request that is still storing its recording writes its record within
     -- seconds; only a file that stayed unrecorded this long has no request.
     AND o.created_at < now() - interval '1 hour'
     AND NOT EXISTS (SELECT 1 FROM public.pvg_listening_attempts a WHERE a.sample_path = o.name)
     AND NOT EXISTS (
       SELECT 1 FROM public.generator_jobs j
        WHERE j.function_id = 'personal_video.transcription'
          AND j.attempt_key = split_part(split_part(o.name, '/', 3), '.', 1)
          AND j.status IN ('waiting', 'submitting', 'needs_review'))
   ORDER BY o.created_at
   LIMIT greatest(1, least(coalesce(p_limit, 20), 100))
$function$;
REVOKE EXECUTE ON FUNCTION public.pvg_orphan_listening_files(integer) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pvg_orphan_listening_files(integer) TO service_role;