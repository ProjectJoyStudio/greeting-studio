ALTER TABLE public.content_provenance
  ADD COLUMN purpose text CHECK (purpose IN ('decoration', 'content'));
COMMENT ON COLUMN public.content_provenance.purpose IS
  'Documented purpose of the item, from recorded server-side operations only: decoration, content, or NULL when it is not established. Used only for the visible disclosure of a composed page; never removes a machine-readable marking.';

-- Order 32.2: an estimate uses the rate that was saved with the engine run when it happened
-- (processing.steps[].rate). The rates saved in the administration now are never applied to
-- earlier runs, and a run without a saved rate keeps its file unknown.
CREATE OR REPLACE FUNCTION public.content_marking_estimates()
 RETURNS TABLE(record_id uuid, engine text, currency text, amount numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH steps AS (
    SELECT r.id, s->>'engine' AS engine, s->'rate' AS rate,
      CASE WHEN jsonb_typeof(s->'ms') = 'number' THEN (s->>'ms')::numeric END AS ms,
      CASE WHEN jsonb_typeof(r.processing #> '{inspection,size}') = 'number' THEN (r.processing #>> '{inspection,size}')::numeric END AS size
    FROM public.content_marking_records r
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(r.processing->'steps') = 'array' THEN r.processing->'steps' ELSE '[]'::jsonb END) s
    WHERE r.attempts > 0 AND r.cost IS NULL AND s->>'result' IN ('applied','not_verified') AND s->>'engine' IS NOT NULL
  ), calc AS (
    SELECT p.id, p.engine,
      CASE WHEN p.rate->>'currency' ~ '^[A-Z]{3}$' THEN p.rate->>'currency' END AS currency,
      CASE WHEN p.rate IS NULL OR jsonb_typeof(p.rate) <> 'object' OR jsonb_typeof(p.rate->'rate') <> 'number'
                OR NOT coalesce(p.rate->>'currency' ~ '^[A-Z]{3}$', false) THEN NULL
           WHEN p.rate->>'unit' = 'file' THEN (p.rate->>'rate')::numeric
           WHEN p.rate->>'unit' = 'megabyte' THEN (p.rate->>'rate')::numeric * p.size / 1048576.0
           WHEN p.rate->>'unit' = 'minute' THEN (p.rate->>'rate')::numeric * p.ms / 60000.0
      END AS amount
    FROM steps p
  )
  SELECT c.id, c.engine, c.currency, round(c.amount, 6)
    FROM calc c
   WHERE NOT EXISTS (SELECT 1 FROM calc x WHERE x.id = c.id AND x.amount IS NULL);
$function$;