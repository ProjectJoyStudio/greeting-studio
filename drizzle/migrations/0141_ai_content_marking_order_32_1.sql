-- Order 32.1: corrections to AI content marking and the administrative Notifications page.
-- Nothing here switches processing, enforcement or scheduling on.

-- 1. Calculation rates: one more saved section of the marking administration.
ALTER TABLE public.content_marking_admin_config
  DROP CONSTRAINT content_marking_admin_config_section_check,
  ADD CONSTRAINT content_marking_admin_config_section_check
    CHECK (section = ANY (ARRAY['appearance'::text, 'rules'::text, 'engines'::text, 'finance'::text, 'rates'::text]));

CREATE OR REPLACE FUNCTION public.content_marking_admin_config_save(
  p_admin uuid, p_section text, p_value jsonb, p_expected_version integer, p_rule_version text
) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  cur public.content_marking_admin_config;
  v integer;
  ok boolean := true;
BEGIN
  IF p_admin IS NULL OR NOT public.is_full_admin(p_admin) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_section IS NULL OR p_section NOT IN ('appearance','rules','engines','finance','rates')
     OR p_value IS NULL OR jsonb_typeof(p_value) <> 'object' OR length(p_value::text) > 20000 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;

  IF p_section = 'appearance' THEN
    ok := coalesce(p_value->>'variant' IN ('transparent','solid'), false)
      AND coalesce(p_value->>'label' IN ('basic','specific'), false)
      AND coalesce(p_value->>'corner' IN ('bottom-right','bottom-left','top-right','top-left'), false)
      AND coalesce(p_value->>'fixedTone' IN ('black','white'), false)
      AND coalesce(jsonb_typeof(p_value->'autoContrast') = 'boolean', false)
      AND coalesce(jsonb_typeof(p_value->'sizePercent') = 'number' AND (p_value->>'sizePercent')::numeric BETWEEN 5 AND 12, false)
      AND coalesce(jsonb_typeof(p_value->'marginPercent') = 'number' AND (p_value->>'marginPercent')::numeric BETWEEN 1.5 AND 6, false);
  ELSIF p_section = 'rules' THEN
    -- product -> media -> standard | review. There is no value that switches a marking off.
    ok := NOT EXISTS (
      SELECT 1 FROM jsonb_each(p_value) pr
       WHERE jsonb_typeof(pr.value) <> 'object' OR length(pr.key) > 40
          OR EXISTS (SELECT 1 FROM jsonb_each(pr.value) m
                      WHERE m.key NOT IN ('image','video','audio') OR jsonb_typeof(m.value) <> 'string'
                         OR (m.value #>> '{}') NOT IN ('standard','review')));
  ELSIF p_section = 'engines' THEN
    ok := NOT EXISTS (
      SELECT 1 FROM jsonb_each(p_value) s
       WHERE s.key NOT IN ('image','video','audio','watermark','credentials') OR jsonb_typeof(s.value) <> 'object'
          OR EXISTS (SELECT 1 FROM jsonb_each(s.value) e
                      WHERE e.key NOT IN ('primary','backup')
                         OR jsonb_typeof(e.value) NOT IN ('string','null')
                         OR length(coalesce(e.value #>> '{}', '')) > 120));
  ELSIF p_section = 'rates' THEN
    -- engine -> { rate, currency, unit }. A rate only prices recorded usage for the estimate:
    -- it never limits, stops or charges anything.
    ok := (SELECT count(*) FROM jsonb_object_keys(p_value)) <= 80 AND NOT EXISTS (
      SELECT 1 FROM jsonb_each(p_value) r
       WHERE length(r.key) > 120 OR jsonb_typeof(r.value) <> 'object'
          OR EXISTS (SELECT 1 FROM jsonb_object_keys(r.value) k WHERE k NOT IN ('rate','currency','unit'))
          OR coalesce(jsonb_typeof(r.value->'rate') <> 'number', true)
          OR (r.value->>'rate')::numeric < 0 OR (r.value->>'rate')::numeric > 1000000
          OR coalesce(r.value->>'currency' !~ '^[A-Z]{3}$', true)
          OR coalesce(r.value->>'unit' NOT IN ('file','megabyte','minute'), true));
  ELSE
    ok := coalesce(p_value->>'currency' ~ '^[A-Z]{3}$', false)
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_each(p_value) f
         WHERE f.key NOT IN ('currency','dailyWarning','monthlyWarning')
            OR (f.key <> 'currency' AND (jsonb_typeof(f.value) NOT IN ('number','null')
                OR (jsonb_typeof(f.value) = 'number' AND ((f.value #>> '{}')::numeric < 0 OR (f.value #>> '{}')::numeric > 1000000)))));
  END IF;
  IF NOT coalesce(ok, false) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;

  -- One save of a section at a time.
  PERFORM pg_advisory_xact_lock(hashtext('content_marking_admin_config:' || p_section));
  SELECT * INTO cur FROM public.content_marking_admin_config WHERE section = p_section;
  IF coalesce(cur.version, 0) <> coalesce(p_expected_version, 0) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'conflict', 'version', coalesce(cur.version, 0));
  END IF;
  IF cur.section IS NOT NULL AND cur.value = p_value THEN
    RETURN jsonb_build_object('ok', true, 'version', cur.version, 'unchanged', true);
  END IF;
  v := coalesce(cur.version, 0) + 1;
  INSERT INTO public.content_marking_admin_config (section, value, version, rule_version, updated_at, updated_by)
    VALUES (p_section, p_value, v, left(p_rule_version, 40), now(), p_admin)
    ON CONFLICT (section) DO UPDATE SET value = EXCLUDED.value, version = EXCLUDED.version, rule_version = EXCLUDED.rule_version,
      updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by;
  INSERT INTO public.content_marking_admin_config_history (section, version, previous, value, rule_version, changed_by)
    VALUES (p_section, v, cur.value, p_value, left(p_rule_version, 40), p_admin);
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data, request_metadata)
    VALUES (p_admin, 'content_marking.settings_saved', 'content_marking_config', p_section, cur.value,
      jsonb_build_object('version', v, 'rule_version', left(p_rule_version, 40), 'value', p_value), '{}'::jsonb);
  RETURN jsonb_build_object('ok', true, 'version', v);
END $$;

-- 2. Estimated cost of processed files that reported no cost, from recorded usage and the saved
--    rates. One row per engine step that ran. A file is estimated only when EVERY step that ran
--    has a usable rate; otherwise it has no row at all and stays unknown.
CREATE FUNCTION public.content_marking_estimates()
RETURNS TABLE (record_id uuid, engine text, currency text, amount numeric)
LANGUAGE sql STABLE SET search_path = public AS $$
  WITH rates AS (
    SELECT coalesce((SELECT c.value FROM public.content_marking_admin_config c WHERE c.section = 'rates'), '{}'::jsonb) AS v
  ), steps AS (
    SELECT r.id, s->>'engine' AS engine,
      CASE WHEN jsonb_typeof(s->'ms') = 'number' THEN (s->>'ms')::numeric END AS ms,
      CASE WHEN jsonb_typeof(r.processing #> '{inspection,size}') = 'number' THEN (r.processing #>> '{inspection,size}')::numeric END AS size
    FROM public.content_marking_records r
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(r.processing->'steps') = 'array' THEN r.processing->'steps' ELSE '[]'::jsonb END) s
    WHERE r.attempts > 0 AND r.cost IS NULL AND s->>'result' IN ('applied','not_verified') AND s->>'engine' IS NOT NULL
  ), priced AS (
    SELECT st.id, st.engine, rates.v->st.engine AS rate, st.ms, st.size FROM steps st CROSS JOIN rates
  ), calc AS (
    SELECT p.id, p.engine, p.rate->>'currency' AS currency,
      CASE WHEN p.rate IS NULL OR jsonb_typeof(p.rate) <> 'object' OR jsonb_typeof(p.rate->'rate') <> 'number' THEN NULL
           WHEN p.rate->>'unit' = 'file' THEN (p.rate->>'rate')::numeric
           WHEN p.rate->>'unit' = 'megabyte' THEN (p.rate->>'rate')::numeric * p.size / 1048576.0
           WHEN p.rate->>'unit' = 'minute' THEN (p.rate->>'rate')::numeric * p.ms / 60000.0
      END AS amount
    FROM priced p
  )
  SELECT c.id, c.engine, c.currency, round(c.amount, 6)
    FROM calc c
   WHERE NOT EXISTS (SELECT 1 FROM calc x WHERE x.id = c.id AND x.amount IS NULL);
$$;
REVOKE EXECUTE ON FUNCTION public.content_marking_estimates() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.content_marking_estimates() TO service_role;

-- 3. Expenses for the administration page: reported, estimated and unknown kept apart.
CREATE OR REPLACE FUNCTION public.content_marking_admin_expenses(p_from timestamptz, p_to timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = public AS $$
  WITH est AS MATERIALIZED (
    SELECT e.record_id, e.currency, sum(e.amount) AS amount FROM public.content_marking_estimates() e GROUP BY 1, 2
  ), r AS (
    SELECT r.id, r.product, p.media, coalesce(r.provider, '') AS provider, r.cost, coalesce(r.cost_currency, '') AS currency,
      coalesce(r.applied_at, r.verified_at, r.updated_at) AS at,
      EXISTS (SELECT 1 FROM est WHERE est.record_id = r.id) AS estimated,
      coalesce((SELECT string_agg(DISTINCT s->>'engine', ', ' ORDER BY s->>'engine')
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(r.processing->'steps') = 'array' THEN r.processing->'steps' ELSE '[]'::jsonb END) s
        WHERE s->>'result' = 'applied' AND s->>'engine' IS NOT NULL), '') AS engine
    FROM public.content_marking_records r
    JOIN public.content_provenance p ON p.id = r.provenance_id
    WHERE r.attempts > 0
  ), f AS (
    SELECT * FROM r WHERE (p_from IS NULL OR at >= p_from) AND (p_to IS NULL OR at < p_to)
  ), fe AS (
    SELECT f.id, f.product, f.media, f.provider, f.engine, f.at, est.currency, est.amount FROM f JOIN est ON est.record_id = f.id
  ), re AS (
    SELECT r.at, est.currency, est.amount FROM r JOIN est ON est.record_id = r.id
  )
  SELECT jsonb_build_object(
    'files', (SELECT count(*) FROM f),
    'unknown', (SELECT count(*) FROM f WHERE cost IS NULL AND NOT estimated),
    'reported', coalesce((SELECT jsonb_agg(jsonb_build_object('currency', currency, 'amount', amount, 'files', files)) FROM (
        SELECT currency, sum(cost) AS amount, count(*) AS files FROM f WHERE cost IS NOT NULL GROUP BY currency) q), '[]'::jsonb),
    'estimated', coalesce((SELECT jsonb_agg(jsonb_build_object('currency', currency, 'amount', amount, 'files', files)) FROM (
        SELECT currency, sum(amount) AS amount, count(DISTINCT id) AS files FROM fe GROUP BY currency) q), '[]'::jsonb),
    'by_provider', coalesce((SELECT jsonb_agg(jsonb_build_object('key', provider, 'currency', currency, 'amount', amount, 'files', files, 'unknown', unknown,
          'estimated_files', estimated_files, 'estimated', coalesce((SELECT jsonb_agg(jsonb_build_object('currency', z.currency, 'amount', z.amount)) FROM (
            SELECT fe.currency, sum(fe.amount) AS amount FROM fe WHERE fe.provider = q.provider GROUP BY fe.currency) z), '[]'::jsonb)) ORDER BY provider) FROM (
        SELECT provider, max(currency) FILTER (WHERE cost IS NOT NULL) AS currency, sum(cost) AS amount, count(*) AS files,
               count(*) FILTER (WHERE cost IS NULL AND NOT estimated) AS unknown, count(*) FILTER (WHERE cost IS NULL AND estimated) AS estimated_files
          FROM f GROUP BY provider) q), '[]'::jsonb),
    'by_engine', coalesce((SELECT jsonb_agg(jsonb_build_object('key', engine, 'currency', currency, 'amount', amount, 'files', files, 'unknown', unknown,
          'estimated_files', estimated_files, 'estimated', coalesce((SELECT jsonb_agg(jsonb_build_object('currency', z.currency, 'amount', z.amount)) FROM (
            SELECT fe.currency, sum(fe.amount) AS amount FROM fe WHERE fe.engine = q.engine GROUP BY fe.currency) z), '[]'::jsonb)) ORDER BY engine) FROM (
        SELECT engine, max(currency) FILTER (WHERE cost IS NOT NULL) AS currency, sum(cost) AS amount, count(*) AS files,
               count(*) FILTER (WHERE cost IS NULL AND NOT estimated) AS unknown, count(*) FILTER (WHERE cost IS NULL AND estimated) AS estimated_files
          FROM f GROUP BY engine) q), '[]'::jsonb),
    'by_product', coalesce((SELECT jsonb_agg(jsonb_build_object('key', product, 'media', media, 'currency', currency, 'amount', amount, 'files', files, 'unknown', unknown,
          'estimated_files', estimated_files, 'estimated', coalesce((SELECT jsonb_agg(jsonb_build_object('currency', z.currency, 'amount', z.amount)) FROM (
            SELECT fe.currency, sum(fe.amount) AS amount FROM fe WHERE fe.product = q.product AND fe.media IS NOT DISTINCT FROM q.media GROUP BY fe.currency) z), '[]'::jsonb)) ORDER BY product, media) FROM (
        SELECT product, media, max(currency) FILTER (WHERE cost IS NOT NULL) AS currency, sum(cost) AS amount, count(*) AS files,
               count(*) FILTER (WHERE cost IS NULL AND NOT estimated) AS unknown, count(*) FILTER (WHERE cost IS NULL AND estimated) AS estimated_files
          FROM f GROUP BY product, media) q), '[]'::jsonb),
    'daily', coalesce((SELECT jsonb_agg(jsonb_build_object('day', day, 'currency', currency, 'amount', amount, 'files', files) ORDER BY day DESC) FROM (
        SELECT (at AT TIME ZONE 'UTC')::date AS day, currency, sum(cost) AS amount, count(*) AS files FROM f WHERE cost IS NOT NULL
         GROUP BY 1, 2 ORDER BY 1 DESC LIMIT 62) q), '[]'::jsonb),
    'daily_estimated', coalesce((SELECT jsonb_agg(jsonb_build_object('day', day, 'currency', currency, 'amount', amount, 'files', files) ORDER BY day DESC) FROM (
        SELECT (at AT TIME ZONE 'UTC')::date AS day, currency, sum(amount) AS amount, count(DISTINCT id) AS files FROM fe
         GROUP BY 1, 2 ORDER BY 1 DESC LIMIT 62) q), '[]'::jsonb),
    'monthly', coalesce((SELECT jsonb_agg(jsonb_build_object('month', month, 'currency', currency, 'amount', amount, 'files', files) ORDER BY month DESC) FROM (
        SELECT to_char(at AT TIME ZONE 'UTC', 'YYYY-MM') AS month, currency, sum(cost) AS amount, count(*) AS files FROM f WHERE cost IS NOT NULL
         GROUP BY 1, 2 ORDER BY 1 DESC LIMIT 36) q), '[]'::jsonb),
    'monthly_estimated', coalesce((SELECT jsonb_agg(jsonb_build_object('month', month, 'currency', currency, 'amount', amount, 'files', files) ORDER BY month DESC) FROM (
        SELECT to_char(at AT TIME ZONE 'UTC', 'YYYY-MM') AS month, currency, sum(amount) AS amount, count(DISTINCT id) AS files FROM fe
         GROUP BY 1, 2 ORDER BY 1 DESC LIMIT 36) q), '[]'::jsonb),
    'today', coalesce((SELECT jsonb_agg(jsonb_build_object('currency', currency, 'amount', amount)) FROM (
        SELECT currency, sum(cost) AS amount FROM r WHERE cost IS NOT NULL AND at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' GROUP BY currency) q), '[]'::jsonb),
    'today_estimated', coalesce((SELECT jsonb_agg(jsonb_build_object('currency', currency, 'amount', amount)) FROM (
        SELECT currency, sum(amount) AS amount FROM re WHERE at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' GROUP BY currency) q), '[]'::jsonb),
    'this_month', coalesce((SELECT jsonb_agg(jsonb_build_object('currency', currency, 'amount', amount)) FROM (
        SELECT currency, sum(cost) AS amount FROM r WHERE cost IS NOT NULL AND at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' GROUP BY currency) q), '[]'::jsonb),
    'this_month_estimated', coalesce((SELECT jsonb_agg(jsonb_build_object('currency', currency, 'amount', amount)) FROM (
        SELECT currency, sum(amount) AS amount FROM re WHERE at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' GROUP BY currency) q), '[]'::jsonb),
    'batches', coalesce((SELECT jsonb_agg(jsonb_build_object('currency', cost_currency, 'spent', spent, 'limit', lim)) FROM (
        SELECT cost_currency, sum(cost_spent) AS spent, sum(cost_limit) AS lim FROM public.content_marking_backlog_batches GROUP BY cost_currency) q), '[]'::jsonb)
  );
$$;

-- 4. Expense warnings: the estimate of the period is saved next to the reported amount. The
--    threshold is still compared with reported costs only, and still only informs.
CREATE OR REPLACE FUNCTION public.content_marking_expense_warnings_refresh() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  cfg jsonb;
  cur text;
  lim numeric;
  spent numeric;
  unknown integer;
  est numeric;
  since timestamptz;
  per text;
  sc text;
  wid uuid;
  created integer := 0;
  fresh boolean;
BEGIN
  SELECT value INTO cfg FROM public.content_marking_admin_config WHERE section = 'finance';
  IF cfg IS NOT NULL THEN
    cur := coalesce(cfg->>'currency', 'USD');
    FOREACH sc IN ARRAY ARRAY['daily','monthly'] LOOP
      lim := CASE WHEN jsonb_typeof(cfg->(CASE sc WHEN 'daily' THEN 'dailyWarning' ELSE 'monthlyWarning' END)) = 'number'
                  THEN (cfg->>(CASE sc WHEN 'daily' THEN 'dailyWarning' ELSE 'monthlyWarning' END))::numeric END;
      CONTINUE WHEN lim IS NULL;
      since := date_trunc(CASE sc WHEN 'daily' THEN 'day' ELSE 'month' END, now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
      per := to_char(now() AT TIME ZONE 'UTC', CASE sc WHEN 'daily' THEN 'YYYY-MM-DD' ELSE 'YYYY-MM' END);
      SELECT coalesce(sum(r.cost) FILTER (WHERE r.cost IS NOT NULL AND r.cost_currency = cur), 0)
        INTO spent
        FROM public.content_marking_records r
       WHERE r.attempts > 0 AND coalesce(r.applied_at, r.verified_at, r.updated_at) >= since;
      CONTINUE WHEN spent < lim OR spent = 0;
      -- Estimated from recorded usage and saved rates; NULL when nothing could be estimated.
      SELECT sum(e.amount) INTO est
        FROM public.content_marking_estimates() e
        JOIN public.content_marking_records r ON r.id = e.record_id
       WHERE e.currency = cur AND coalesce(r.applied_at, r.verified_at, r.updated_at) >= since;
      SELECT count(*) INTO unknown
        FROM public.content_marking_records r
       WHERE r.attempts > 0 AND r.cost IS NULL AND coalesce(r.applied_at, r.verified_at, r.updated_at) >= since
         AND NOT EXISTS (SELECT 1 FROM public.content_marking_estimates() e WHERE e.record_id = r.id);
      INSERT INTO public.content_marking_expense_warnings (scope, period, currency, threshold, reported, unknown_files, estimated)
        VALUES (sc, per, cur, lim, spent, unknown, est)
        ON CONFLICT (scope, period) DO UPDATE
          SET reported = excluded.reported, unknown_files = excluded.unknown_files, estimated = excluded.estimated,
              threshold = excluded.threshold, currency = excluded.currency, last_seen_at = now()
        RETURNING id, (xmax = 0) INTO wid, fresh;
      IF fresh THEN
        created := created + 1;
        INSERT INTO public.notification_jobs (user_id, notification_type, channel, payload, status, scheduled_for, sent_at, dedupe_key)
          SELECT DISTINCT u.user_id, 'content_marking.expense_warning', 'in_app'::public.notification_channel,
                 jsonb_build_object('warning_id', wid, 'scope', sc, 'period', per, 'currency', cur, 'threshold', lim,
                                    'reported', spent, 'unknown_files', unknown, 'estimated', est),
                 'delivered'::public.notification_status, now(), now(),
                 'content_marking.expense:' || sc || ':' || per || ':' || u.user_id::text
            FROM public.user_roles u
           WHERE public.is_full_admin(u.user_id)
          ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
      END IF;
    END LOOP;
  END IF;
  RETURN jsonb_build_object('created', created, 'warnings', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', x.id, 'scope', x.scope, 'period', x.period, 'currency', x.currency, 'threshold', x.threshold,
        'reported', x.reported, 'unknown_files', x.unknown_files, 'estimated', x.estimated,
        'first_reached_at', x.first_reached_at, 'last_seen_at', x.last_seen_at, 'acknowledged_at', x.acknowledged_at)
        ORDER BY x.first_reached_at DESC)
      FROM (SELECT * FROM public.content_marking_expense_warnings
             WHERE acknowledged_at IS NULL OR first_reached_at > now() - interval '62 days'
             ORDER BY first_reached_at DESC LIMIT 60) x), '[]'::jsonb));
END $$;

-- 5. Historical catalog pictures without a link to what they were copied from. For each one the
--    stored file fingerprint (SHA-256 recorded by storage) and the card pictures of exactly the
--    same size that existed before it. Read-only: it proves nothing by itself; a link is saved
--    only after the fingerprints were compared.
CREATE FUNCTION public.content_marking_catalog_candidates(p_limit integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH a AS (
    SELECT m.id, m.created_at,
      (SELECT p.checksum FROM public.storage_placements p
        WHERE p.object_key = m.storage_path AND p.provider = 'r2' AND p.status = 'present' AND p.checksum LIKE 'sha256:%' LIMIT 1) AS checksum,
      (SELECT p.size_bytes FROM public.storage_placements p
        WHERE p.object_key = m.storage_path AND p.provider = 'r2' AND p.status = 'present' AND p.checksum LIKE 'sha256:%' LIMIT 1) AS size
    FROM public.media_assets m
    WHERE m.purpose = 'catalog_background' AND m.deleted_at IS NULL
      AND NOT (coalesce(m.metadata, '{}'::jsonb) ? 'source_card_id')
      AND NOT (coalesce(m.metadata, '{}'::jsonb) ? 'source_link')
    ORDER BY m.created_at, m.id
    LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)
  ), sources AS (
    SELECT 'draft'::text AS kind, d.id, coalesce(d.storage_bucket, 'user-card-drafts') AS bucket, d.storage_path AS path,
           btrim(coalesce(d.prompt, '')) <> '' AS generated, d.created_at
      FROM public.user_card_drafts d WHERE d.storage_path IS NOT NULL
    UNION ALL
    SELECT 'card'::text, c.id, coalesce(c.storage_bucket, 'user-greeting-cards'), c.storage_path,
           btrim(coalesce(c.prompt, '')) <> '', c.created_at
      FROM public.user_greeting_cards c WHERE c.storage_path IS NOT NULL
  ), sized AS MATERIALIZED (
    SELECT s.*,
      CASE WHEN s.bucket = 'r2' THEN (SELECT p.checksum FROM public.storage_placements p
        WHERE p.object_key = s.path AND p.provider = 'r2' AND p.checksum LIKE 'sha256:%' LIMIT 1) END AS checksum,
      CASE WHEN s.bucket = 'r2' THEN (SELECT p.size_bytes FROM public.storage_placements p
        WHERE p.object_key = s.path AND p.provider = 'r2' LIMIT 1)
      ELSE (SELECT CASE WHEN o.metadata->>'size' ~ '^[0-9]{1,15}$' THEN (o.metadata->>'size')::bigint END
              FROM storage.objects o WHERE o.bucket_id = s.bucket AND o.name = s.path LIMIT 1) END AS size
    FROM sources s
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('asset', a.id, 'checksum', a.checksum, 'size', a.size,
    'candidates', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', z.kind, 'id', z.id, 'bucket', z.bucket, 'path', z.path,
        'generated', z.generated, 'checksum', z.checksum))
      FROM sized z WHERE a.size IS NOT NULL AND z.size = a.size AND z.created_at <= a.created_at), '[]'::jsonb))
    ORDER BY a.created_at, a.id), '[]'::jsonb)
  FROM a;
$$;

-- Saves the link of one catalog picture to the generated card picture it is a copy of. The
-- database checks the administrator, that the named fingerprint is the picture's own stored one
-- and that the source row is a generated picture. One link per picture, with an audit record.
-- It starts no processing and changes no file.
CREATE FUNCTION public.content_marking_admin_catalog_link(
  p_admin uuid, p_asset uuid, p_kind text, p_source uuid, p_proof text, p_sha256 text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  m public.media_assets;
  gen boolean;
  made timestamptz;
BEGIN
  IF p_admin IS NULL OR NOT public.is_full_admin(p_admin) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('draft','card') OR p_source IS NULL
     OR p_proof IS NULL OR p_proof NOT IN ('recorded_sha256','computed_sha256')
     OR p_sha256 IS NULL OR p_sha256 !~ '^[0-9a-f]{64}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid');
  END IF;
  SELECT * INTO m FROM public.media_assets WHERE id = p_asset FOR UPDATE;
  IF m.id IS NULL OR m.purpose <> 'catalog_background' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF coalesce(m.metadata, '{}'::jsonb) ? 'source_card_id' OR coalesce(m.metadata, '{}'::jsonb) ? 'source_link' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_linked');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.storage_placements p
                  WHERE p.object_key = m.storage_path AND p.provider = 'r2' AND p.status = 'present'
                    AND p.checksum = 'sha256:' || p_sha256) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'fingerprint_mismatch');
  END IF;
  IF p_kind = 'draft' THEN
    SELECT btrim(coalesce(d.prompt, '')) <> '', d.created_at INTO gen, made FROM public.user_card_drafts d WHERE d.id = p_source;
  ELSE
    SELECT btrim(coalesce(c.prompt, '')) <> '', c.created_at INTO gen, made FROM public.user_greeting_cards c WHERE c.id = p_source;
  END IF;
  IF NOT coalesce(gen, false) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'source_not_generated');
  END IF;
  UPDATE public.media_assets
     SET metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('source_link', jsonb_build_object(
           'kind', p_kind, 'id', p_source, 'proof', p_proof, 'sha256', p_sha256,
           'source_created_at', made, 'established_at', now(), 'established_by', p_admin)),
         updated_at = now()
   WHERE id = m.id;
  INSERT INTO public.admin_audit_log (actor_user_id, action, entity_type, entity_id, previous_data, new_data, request_metadata)
    VALUES (p_admin, 'content_marking.catalog_origin_linked', 'media_asset', m.id::text, NULL,
      jsonb_build_object('kind', p_kind, 'source', p_source, 'proof', p_proof, 'sha256', p_sha256), '{}'::jsonb);
  RETURN jsonb_build_object('ok', true);
END $$;

REVOKE EXECUTE ON FUNCTION public.content_marking_catalog_candidates(integer) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.content_marking_admin_catalog_link(uuid,uuid,text,uuid,text,text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.content_marking_catalog_candidates(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.content_marking_admin_catalog_link(uuid,uuid,text,uuid,text,text) TO service_role;

-- 6. The administrative Notifications page reads the real notification records. Read-only.
CREATE FUNCTION public.admin_notifications_list(
  p_status text, p_channel text, p_type text, p_from timestamptz, p_to timestamptz, p_search text, p_limit integer, p_offset integer
) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH s AS (
    SELECT nullif(btrim(coalesce(p_search, '')), '') AS q
  ), f AS (
    SELECT j.id, j.user_id, u.email::text AS email, j.notification_type, j.channel::text AS channel, j.status::text AS status,
           j.payload, j.scheduled_for, j.sent_at, j.read_at, j.created_at
      FROM public.notification_jobs j
      LEFT JOIN auth.users u ON u.id = j.user_id
      CROSS JOIN s
     WHERE (p_status IS NULL OR j.status::text = p_status)
       AND (p_channel IS NULL OR j.channel::text = p_channel)
       AND (p_type IS NULL OR j.notification_type = p_type)
       AND (p_from IS NULL OR j.created_at >= p_from)
       AND (p_to IS NULL OR j.created_at < p_to)
       AND (s.q IS NULL OR j.user_id::text = s.q OR j.id::text = s.q
            OR position(lower(s.q) in lower(coalesce(u.email::text, ''))) > 0
            OR position(lower(s.q) in lower(j.notification_type)) > 0)
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM f),
    'rows', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC, x.id DESC) FROM (
        SELECT f.*,
          (SELECT count(*) FROM public.notification_logs l WHERE l.notification_job_id = f.id) AS attempts,
          (SELECT left(l.error_message, 300) FROM public.notification_logs l
            WHERE l.notification_job_id = f.id AND l.error_message IS NOT NULL ORDER BY l.created_at DESC LIMIT 1) AS last_error
          FROM f ORDER BY f.created_at DESC, f.id DESC
         LIMIT least(greatest(coalesce(p_limit, 25), 1), 100) OFFSET greatest(coalesce(p_offset, 0), 0)) x), '[]'::jsonb));
$$;

CREATE FUNCTION public.admin_notifications_stats(p_from timestamptz, p_to timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH f AS (
    SELECT j.notification_type, j.channel::text AS channel, j.status::text AS status, j.read_at
      FROM public.notification_jobs j
     WHERE (p_from IS NULL OR j.created_at >= p_from) AND (p_to IS NULL OR j.created_at < p_to)
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM f),
    'read', (SELECT count(*) FROM f WHERE read_at IS NOT NULL),
    'unread_in_app', (SELECT count(*) FROM f WHERE channel = 'in_app' AND read_at IS NULL),
    'by_status', coalesce((SELECT jsonb_object_agg(status, n) FROM (SELECT status, count(*) AS n FROM f GROUP BY status) q), '{}'::jsonb),
    'by_channel', coalesce((SELECT jsonb_object_agg(channel, n) FROM (SELECT channel, count(*) AS n FROM f GROUP BY channel) q), '{}'::jsonb),
    'by_type', coalesce((SELECT jsonb_agg(jsonb_build_object('type', notification_type, 'count', n) ORDER BY n DESC, notification_type) FROM (
        SELECT notification_type, count(*) AS n FROM f GROUP BY notification_type ORDER BY n DESC, notification_type LIMIT 60) q), '[]'::jsonb));
$$;

REVOKE EXECUTE ON FUNCTION public.admin_notifications_list(text,text,text,timestamptz,timestamptz,text,integer,integer) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.admin_notifications_stats(timestamptz,timestamptz) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_notifications_list(text,text,text,timestamptz,timestamptz,text,integer,integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_notifications_stats(timestamptz,timestamptz) TO service_role;
