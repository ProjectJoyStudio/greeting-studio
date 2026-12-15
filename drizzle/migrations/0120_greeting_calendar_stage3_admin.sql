-- 1. One staff permission for the Greeting Calendar administration (read-only pages).
ALTER TABLE public.admin_permissions DROP CONSTRAINT admin_permissions_permission_check;
ALTER TABLE public.admin_permissions ADD CONSTRAINT admin_permissions_permission_check
  CHECK (permission = 'card_recovery' OR permission = 'manage_announcement_ticker' OR permission = 'manage_site_design'
         OR permission = 'manage_gift_card_designs' OR permission = 'view_greeting_calendar'
         OR permission ~ '^(generator|incident|live|pvg)_[a-z_]{2,40}$');

-- 2. Indexes for the administration lists and counters.
CREATE INDEX greeting_calendar_occurrences_first_idx ON public.greeting_calendar_occurrences (first_reminder_at DESC, id);
CREATE INDEX greeting_calendar_occurrences_status_idx ON public.greeting_calendar_occurrences (status, first_reminder_at DESC);
CREATE INDEX greeting_calendar_occurrences_trouble_idx ON public.greeting_calendar_occurrences (first_reminder_at DESC)
  WHERE failed_count > 0 OR missed_count > 0 OR status = 'missed';
CREATE INDEX greeting_calendar_notifications_scheduled_idx ON public.greeting_calendar_notifications (scheduled_for DESC, id);
CREATE INDEX greeting_calendar_notifications_status_idx ON public.greeting_calendar_notifications (status, scheduled_for DESC);
CREATE INDEX greeting_calendar_notifications_submitted_idx ON public.greeting_calendar_notifications (submitted_at) WHERE submitted_at IS NOT NULL;
CREATE INDEX greeting_calendar_events_created_idx ON public.greeting_calendar_events (created_at);

-- 3. Statistics for a period. Occurrences are counted by their first reminder moment,
--    single reminders by their scheduled moment; "now" counters ignore the period.
CREATE FUNCTION public.greeting_calendar_admin_stats(_from timestamptz, _to timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'customers', (SELECT count(*) FROM greeting_calendar_preferences),
    'events_total', (SELECT count(*) FROM greeting_calendar_events),
    'events_new', (SELECT count(*) FROM greeting_calendar_events
                    WHERE (_from IS NULL OR created_at >= _from) AND (_to IS NULL OR created_at < _to)),
    'events_upcoming', (SELECT count(*) FROM greeting_calendar_events WHERE next_reminder_at > now() AND current_occurrence_id IS NULL),
    'occurrences_active', (SELECT count(*) FROM greeting_calendar_occurrences WHERE status = 'active'),
    'occurrences', (
      SELECT jsonb_build_object(
        'total', count(*),
        'acknowledged', count(*) FILTER (WHERE status = 'acknowledged'),
        'unacknowledged', count(*) FILTER (WHERE status = 'completed_unacknowledged' AND failed_count = 0 AND missed_count = 0),
        'unacknowledged_affected', count(*) FILTER (WHERE status = 'completed_unacknowledged' AND (failed_count > 0 OR missed_count > 0)),
        'affected', count(*) FILTER (WHERE failed_count > 0 OR missed_count > 0 OR status = 'missed'),
        'affected_customers', count(DISTINCT user_id) FILTER (WHERE failed_count > 0 OR missed_count > 0 OR status = 'missed'),
        'cancelled', count(*) FILTER (WHERE status = 'cancelled'),
        'not_eligible', count(*) FILTER (WHERE status = 'not_eligible'))
      FROM greeting_calendar_occurrences
      WHERE (_from IS NULL OR first_reminder_at >= _from) AND (_to IS NULL OR first_reminder_at < _to)),
    'notifications', (
      SELECT jsonb_build_object(
        'total', count(*),
        'submitted', count(*) FILTER (WHERE status IN ('submitted','delivered')),
        'delivered', count(*) FILTER (WHERE status = 'delivered'),
        'delivery_reported', count(*) FILTER (WHERE delivery_status IS NOT NULL),
        'failed', count(*) FILTER (WHERE status = 'failed'),
        'unknown', count(*) FILTER (WHERE status = 'unknown'),
        'missed', count(*) FILTER (WHERE status = 'missed'),
        'expired', count(*) FILTER (WHERE status = 'expired'),
        'cancelled', count(*) FILTER (WHERE status = 'cancelled'),
        'pending', count(*) FILTER (WHERE status IN ('queued','processing','retry')))
      FROM greeting_calendar_notifications
      WHERE (_from IS NULL OR scheduled_for >= _from) AND (_to IS NULL OR scheduled_for < _to)));
$$;

-- 4. Live monitoring. Reads only; never starts or changes anything.
CREATE FUNCTION public.greeting_calendar_admin_monitor()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_hour timestamptz := date_trunc('hour', now());
  v_next timestamptz := date_trunc('hour', now()) + interval '1 hour';
BEGIN
  RETURN jsonb_build_object(
    'now', now(),
    'hour', v_hour,
    'config', (SELECT jsonb_build_object(
        'scheduler_enabled', c.scheduler_enabled, 'delivery_enabled', c.delivery_enabled, 'email_provider', c.email_provider,
        'schedule_batch', c.schedule_batch, 'claim_batch', c.claim_batch, 'send_concurrency', c.send_concurrency,
        'run_budget_ms', c.run_budget_ms, 'rate_per_minute', c.rate_per_minute, 'max_attempts', c.max_attempts,
        'retry_base_seconds', c.retry_base_seconds, 'lease_seconds', c.lease_seconds)
      FROM greeting_calendar_reminder_config c WHERE c.id),
    'state', (SELECT jsonb_build_object(
        'last_run_at', s.last_run_at, 'last_success_at', s.last_success_at, 'last_error', s.last_error, 'last_error_at', s.last_error_at,
        'consecutive_failures', s.consecutive_failures, 'last_delivery_at', s.last_delivery_at, 'rate_blocked_until', s.rate_blocked_until)
      FROM greeting_calendar_reminder_state s WHERE s.id),
    'occurrences_active', (SELECT count(*) FROM greeting_calendar_occurrences WHERE status = 'active'),
    'events_overdue', (SELECT count(*) FROM greeting_calendar_events WHERE next_reminder_at < v_hour),
    'events_hour', (SELECT count(*) FROM (
        SELECT id FROM greeting_calendar_events WHERE next_reminder_at >= v_hour AND next_reminder_at < v_next
        UNION
        SELECT event_id FROM greeting_calendar_notifications WHERE scheduled_for >= v_hour AND scheduled_for < v_next) x),
    'events_next_hour', (SELECT count(*) FROM greeting_calendar_events
                          WHERE next_reminder_at >= v_next AND next_reminder_at < v_next + interval '1 hour'),
    'scheduled_hour', (SELECT count(*) FROM greeting_calendar_notifications WHERE scheduled_for >= v_hour AND scheduled_for < v_next),
    'submitted_hour', (SELECT count(*) FROM greeting_calendar_notifications WHERE submitted_at >= v_hour),
    'submitted_5min', (SELECT count(*) FROM greeting_calendar_notifications WHERE submitted_at >= now() - interval '5 minutes'),
    'waiting', (SELECT count(*) FROM greeting_calendar_notifications WHERE status = 'queued'),
    'retry', (SELECT count(*) FROM greeting_calendar_notifications WHERE status = 'retry'),
    'processing', (SELECT count(*) FROM greeting_calendar_notifications WHERE status = 'processing'),
    'oldest_ready_at', (SELECT min(next_attempt_at) FROM greeting_calendar_notifications
                         WHERE status IN ('queued','retry') AND next_attempt_at <= now()),
    'failed_24h', (SELECT count(*) FROM greeting_calendar_notifications WHERE status = 'failed' AND scheduled_for >= now() - interval '24 hours'),
    'unknown_24h', (SELECT count(*) FROM greeting_calendar_notifications WHERE status = 'unknown' AND scheduled_for >= now() - interval '24 hours'),
    'open_incidents', (SELECT count(*) FROM greeting_calendar_reminder_incidents WHERE status = 'open'),
    'hours', (
      SELECT jsonb_agg(jsonb_build_object(
          'hour', h,
          'scheduled', (SELECT count(*) FROM greeting_calendar_notifications WHERE scheduled_for >= h AND scheduled_for < h + interval '1 hour'),
          'submitted', (SELECT count(*) FROM greeting_calendar_notifications WHERE submitted_at >= h AND submitted_at < h + interval '1 hour'))
        ORDER BY h)
      FROM generate_series(v_hour - interval '11 hours', v_hour, interval '1 hour') h));
END $$;

-- 5. One customer's calendar totals.
CREATE FUNCTION public.greeting_calendar_admin_customer(_user uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'preferences', (SELECT jsonb_build_object('timezone', p.timezone, 'timezone_source', p.timezone_source, 'language', p.language, 'created_at', p.created_at)
                      FROM greeting_calendar_preferences p WHERE p.user_id = _user),
    'events', (SELECT count(*) FROM greeting_calendar_events WHERE user_id = _user),
    'events_upcoming', (SELECT count(*) FROM greeting_calendar_events
                         WHERE user_id = _user AND next_reminder_at > now() AND current_occurrence_id IS NULL),
    'occurrences', (
      SELECT jsonb_build_object(
        'total', count(*),
        'active', count(*) FILTER (WHERE status = 'active'),
        'acknowledged', count(*) FILTER (WHERE status = 'acknowledged'),
        'unacknowledged', count(*) FILTER (WHERE status = 'completed_unacknowledged'),
        'affected', count(*) FILTER (WHERE failed_count > 0 OR missed_count > 0 OR status = 'missed'),
        'submitted', COALESCE(sum(submitted_count), 0))
      FROM greeting_calendar_occurrences WHERE user_id = _user));
$$;

REVOKE EXECUTE ON FUNCTION
  public.greeting_calendar_admin_stats(timestamptz, timestamptz),
  public.greeting_calendar_admin_monitor(),
  public.greeting_calendar_admin_customer(uuid)
FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.greeting_calendar_admin_stats(timestamptz, timestamptz),
  public.greeting_calendar_admin_monitor(),
  public.greeting_calendar_admin_customer(uuid)
TO service_role;