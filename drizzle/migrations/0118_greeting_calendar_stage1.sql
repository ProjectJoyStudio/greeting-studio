CREATE TABLE public.greeting_calendar_preferences (
  user_id uuid PRIMARY KEY,
  timezone text NOT NULL,
  timezone_source text NOT NULL DEFAULT 'device' CHECK (timezone_source IN ('device','manual')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.greeting_calendar_preferences TO authenticated;
GRANT INSERT (user_id, timezone, timezone_source) ON public.greeting_calendar_preferences TO authenticated;
GRANT UPDATE (timezone, timezone_source) ON public.greeting_calendar_preferences TO authenticated;
GRANT ALL ON public.greeting_calendar_preferences TO service_role;
ALTER TABLE public.greeting_calendar_preferences ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owner reads calendar timezone" ON public.greeting_calendar_preferences FOR SELECT TO authenticated USING (user_id = (select auth.uid()));
CREATE POLICY "Owner creates calendar timezone" ON public.greeting_calendar_preferences FOR INSERT TO authenticated WITH CHECK (user_id = (select auth.uid()));
CREATE POLICY "Owner changes calendar timezone" ON public.greeting_calendar_preferences FOR UPDATE TO authenticated USING (user_id = (select auth.uid())) WITH CHECK (user_id = (select auth.uid()));

CREATE TABLE public.greeting_calendar_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  recipient_name text NOT NULL CHECK (char_length(btrim(recipient_name)) BETWEEN 1 AND 80),
  occasion text NOT NULL CHECK (char_length(btrim(occasion)) BETWEEN 1 AND 120),
  reminder_date date NOT NULL,
  reminder_time time NOT NULL,
  repeats_annually boolean NOT NULL DEFAULT false,
  greeting_kind text CHECK (greeting_kind IN ('card','live_card','video')),
  greeting_id uuid,
  -- Prepared for later stages (hourly reminders, acknowledgement, history); written only with server rights.
  next_reminder_at timestamptz,
  acknowledged_at timestamptz,
  last_reminder_at timestamptz,
  reminder_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((greeting_kind IS NULL) = (greeting_id IS NULL))
);
CREATE INDEX greeting_calendar_events_user_date_idx ON public.greeting_calendar_events (user_id, reminder_date);
CREATE INDEX greeting_calendar_events_due_idx ON public.greeting_calendar_events (next_reminder_at) WHERE acknowledged_at IS NULL;
GRANT SELECT, DELETE ON public.greeting_calendar_events TO authenticated;
GRANT INSERT (user_id, recipient_name, occasion, reminder_date, reminder_time, repeats_annually, greeting_kind, greeting_id) ON public.greeting_calendar_events TO authenticated;
GRANT UPDATE (recipient_name, occasion, reminder_date, reminder_time, repeats_annually, greeting_kind, greeting_id) ON public.greeting_calendar_events TO authenticated;
GRANT ALL ON public.greeting_calendar_events TO service_role;
ALTER TABLE public.greeting_calendar_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owner reads calendar events" ON public.greeting_calendar_events FOR SELECT TO authenticated USING (user_id = (select auth.uid()));
CREATE POLICY "Owner creates calendar events" ON public.greeting_calendar_events FOR INSERT TO authenticated WITH CHECK (user_id = (select auth.uid()));
CREATE POLICY "Owner changes calendar events" ON public.greeting_calendar_events FOR UPDATE TO authenticated USING (user_id = (select auth.uid())) WITH CHECK (user_id = (select auth.uid()));
CREATE POLICY "Owner deletes calendar events" ON public.greeting_calendar_events FOR DELETE TO authenticated USING (user_id = (select auth.uid()));

-- The moment of the next reminder: the saved local date and time in the calendar timezone
-- (Postgres applies daylight saving); an annual event moves to its next yearly occurrence.
CREATE FUNCTION public.greeting_calendar_next_reminder(_date date, _time time, _annual boolean, _tz text)
RETURNS timestamptz LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  v_ts timestamptz := (_date + _time) AT TIME ZONE _tz;
  v_n integer := 0;
BEGIN
  IF NOT _annual THEN RETURN v_ts; END IF;
  WHILE v_ts <= now() AND v_n < 200 LOOP
    v_n := v_n + 1;
    v_ts := ((_date + make_interval(years => v_n))::date + _time) AT TIME ZONE _tz;
  END LOOP;
  RETURN v_ts;
END $$;

CREATE FUNCTION public.greeting_calendar_event_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_tz text;
  v_owned boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF (SELECT count(*) FROM greeting_calendar_events WHERE user_id = NEW.user_id) >= 500 THEN
      RAISE EXCEPTION 'calendar_event_limit';
    END IF;
  ELSIF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'calendar_owner_fixed';
  END IF;
  NEW.recipient_name := btrim(NEW.recipient_name);
  NEW.occasion := btrim(NEW.occasion);
  IF NEW.greeting_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.greeting_id IS DISTINCT FROM OLD.greeting_id OR NEW.greeting_kind IS DISTINCT FROM OLD.greeting_kind) THEN
    IF NEW.greeting_kind = 'card' THEN
      SELECT EXISTS (SELECT 1 FROM user_greeting_cards WHERE id = NEW.greeting_id AND user_id = NEW.user_id) INTO v_owned;
    ELSIF NEW.greeting_kind = 'live_card' THEN
      SELECT EXISTS (SELECT 1 FROM live_greeting_cards WHERE id = NEW.greeting_id AND user_id = NEW.user_id) INTO v_owned;
    ELSE
      SELECT EXISTS (SELECT 1 FROM pvg_projects WHERE id = NEW.greeting_id AND user_id = NEW.user_id) INTO v_owned;
    END IF;
    IF NOT v_owned THEN RAISE EXCEPTION 'calendar_greeting_not_owned'; END IF;
  END IF;
  SELECT timezone INTO v_tz FROM greeting_calendar_preferences WHERE user_id = NEW.user_id;
  IF v_tz IS NULL THEN RAISE EXCEPTION 'calendar_timezone_missing'; END IF;
  IF TG_OP = 'INSERT' OR NEW.reminder_date IS DISTINCT FROM OLD.reminder_date OR NEW.reminder_time IS DISTINCT FROM OLD.reminder_time
     OR NEW.repeats_annually IS DISTINCT FROM OLD.repeats_annually THEN
    NEW.next_reminder_at := greeting_calendar_next_reminder(NEW.reminder_date, NEW.reminder_time, NEW.repeats_annually, v_tz);
    NEW.acknowledged_at := NULL;
    NEW.reminder_count := 0;
    NEW.last_reminder_at := NULL;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER greeting_calendar_event_guard BEFORE INSERT OR UPDATE ON public.greeting_calendar_events
  FOR EACH ROW EXECUTE FUNCTION public.greeting_calendar_event_guard();

CREATE FUNCTION public.greeting_calendar_timezone_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.user_id IS DISTINCT FROM OLD.user_id THEN RAISE EXCEPTION 'calendar_owner_fixed'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = NEW.timezone) THEN RAISE EXCEPTION 'calendar_timezone_invalid'; END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER greeting_calendar_timezone_guard BEFORE INSERT OR UPDATE ON public.greeting_calendar_preferences
  FOR EACH ROW EXECUTE FUNCTION public.greeting_calendar_timezone_guard();

-- A new calendar timezone moves the pending reminder moments; the saved local dates and times stay as written.
CREATE FUNCTION public.greeting_calendar_timezone_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE greeting_calendar_events e
     SET next_reminder_at = greeting_calendar_next_reminder(e.reminder_date, e.reminder_time, e.repeats_annually, NEW.timezone)
   WHERE e.user_id = NEW.user_id AND e.acknowledged_at IS NULL;
  RETURN NULL;
END $$;
CREATE TRIGGER greeting_calendar_timezone_changed AFTER UPDATE OF timezone ON public.greeting_calendar_preferences
  FOR EACH ROW WHEN (NEW.timezone IS DISTINCT FROM OLD.timezone) EXECUTE FUNCTION public.greeting_calendar_timezone_changed();

REVOKE EXECUTE ON FUNCTION public.greeting_calendar_event_guard(), public.greeting_calendar_timezone_guard(), public.greeting_calendar_timezone_changed() FROM public, anon, authenticated;