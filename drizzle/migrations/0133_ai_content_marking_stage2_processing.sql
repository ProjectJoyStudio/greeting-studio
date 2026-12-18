-- Centralized AI content marking, stage 2 (order 29): inspection results and processing details.
-- Additive only. Processing stays locked off; activation is a separate, owner-authorized order.

ALTER TABLE public.content_marking_settings
  ADD COLUMN processing_enabled boolean NOT NULL DEFAULT false CHECK (NOT processing_enabled);

-- What the server found when it inspected the item's file: format, credentials state, watermark state.
ALTER TABLE public.content_provenance
  ADD COLUMN inspection jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN inspected_at timestamptz;

ALTER TABLE public.content_marking_records
  ADD COLUMN duration_ms integer,
  ADD COLUMN cost numeric(14,6),
  ADD COLUMN cost_currency text,
  -- {"steps":[{"channel","engine","result","ms"}], "errors":[...], "inspection":{...}}
  ADD COLUMN processing jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Saves processing details of a claimed record. Only the worker holding the lease may write them.
-- Duration and cost add up over attempts; a cost is stored only when an engine reported one.
CREATE FUNCTION public.content_marking_report(
  p_record_id uuid, p_token uuid, p_duration_ms integer, p_cost numeric, p_currency text, p_processing jsonb
) RETURNS boolean
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  UPDATE public.content_marking_records SET
    duration_ms = coalesce(duration_ms, 0) + greatest(coalesce(p_duration_ms, 0), 0),
    cost = CASE WHEN p_cost IS NULL THEN cost ELSE coalesce(cost, 0) + p_cost END,
    cost_currency = CASE WHEN p_cost IS NULL THEN cost_currency ELSE left(p_currency, 8) END,
    processing = coalesce(p_processing, '{}'::jsonb),
    updated_at = now()
  WHERE id = p_record_id AND status = 'processing' AND lease_token = p_token;
  RETURN FOUND;
END $$;

REVOKE EXECUTE ON FUNCTION public.content_marking_report(uuid,uuid,integer,numeric,text,jsonb) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.content_marking_report(uuid,uuid,integer,numeric,text,jsonb) TO service_role;