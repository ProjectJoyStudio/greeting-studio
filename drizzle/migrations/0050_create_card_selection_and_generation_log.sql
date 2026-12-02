ALTER TABLE public.user_card_attempt_sessions ADD COLUMN IF NOT EXISTS selected_at_ms bigint;

CREATE TABLE public.create_card_generation_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL,
  provider_attempt integer NOT NULL,
  user_id uuid NOT NULL,
  session_key text,
  card_id uuid,
  provider text NOT NULL,
  generator_key text NOT NULL,
  model text,
  provider_task_uuid text,
  outcome text NOT NULL DEFAULT 'requested',
  error_code text,
  error_message text,
  storage_bucket text,
  storage_path text,
  requested_at timestamptz NOT NULL DEFAULT now(),
  generated_at timestamptz,
  saved_at timestamptz,
  completed_at timestamptz,
  card_completed_at timestamptz,
  UNIQUE (request_id, provider_attempt)
);
CREATE INDEX create_card_generation_log_user_idx ON public.create_card_generation_log (user_id, requested_at DESC);
CREATE INDEX create_card_generation_log_card_idx ON public.create_card_generation_log (card_id);

GRANT SELECT ON public.create_card_generation_log TO authenticated;
GRANT ALL ON public.create_card_generation_log TO service_role;
ALTER TABLE public.create_card_generation_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins read Create Card generation log" ON public.create_card_generation_log
  FOR SELECT TO authenticated USING (public.is_admin(auth.uid()));