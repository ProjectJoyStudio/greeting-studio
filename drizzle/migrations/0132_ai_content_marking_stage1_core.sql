-- Centralized AI content marking, stage 1 (order 28): provenance, decisions, records and the release guard.
-- Foundation only: nothing calls these yet, enforcement is locked off, no existing table is changed.

CREATE TABLE public.content_marking_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  -- Locked off: operational activation is a separate, owner-authorized order.
  enforced boolean NOT NULL DEFAULT false CHECK (NOT enforced),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
INSERT INTO public.content_marking_settings (id) VALUES (true);
REVOKE ALL ON public.content_marking_settings FROM anon, authenticated;
GRANT ALL ON public.content_marking_settings TO service_role;
ALTER TABLE public.content_marking_settings ENABLE ROW LEVEL SECURITY;

-- One row per content item. content_ref is the product's own stable identifier of the item.
CREATE TABLE public.content_provenance (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product text NOT NULL CHECK (length(product) BETWEEN 1 AND 40),
  content_ref text NOT NULL CHECK (length(content_ref) BETWEEN 1 AND 500),
  media text NOT NULL CHECK (media IN ('image','video','audio','text','other')),
  user_id uuid,
  project_id text,
  order_id text,
  origin text NOT NULL DEFAULT 'unknown' CHECK (origin IN ('ai_generated','ai_modified','standard_edit','user_original','mixed','unknown')),
  -- AI involvement is established but its exact classification is not.
  uncertain boolean NOT NULL DEFAULT false,
  provider text,
  generator text,
  -- Markings already verified on the item: {"visible"|"watermark"|"credentials": {"status","by","indicatesAi"}}
  existing_marks jsonb NOT NULL DEFAULT '{}'::jsonb,
  version integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (product, content_ref)
);
CREATE INDEX content_provenance_user_idx ON public.content_provenance (user_id);
CREATE INDEX content_provenance_project_idx ON public.content_provenance (product, project_id);
REVOKE ALL ON public.content_provenance FROM anon, authenticated;
GRANT ALL ON public.content_provenance TO service_role;
ALTER TABLE public.content_provenance ENABLE ROW LEVEL SECURITY;

-- Append-only history of the server-side operations that produced an item's origin.
CREATE TABLE public.content_provenance_operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provenance_id uuid NOT NULL REFERENCES public.content_provenance(id),
  operation_key text NOT NULL UNIQUE CHECK (length(operation_key) BETWEEN 1 AND 300),
  kind text NOT NULL CHECK (kind IN ('ai_generate','ai_modify','standard_edit','user_content','compose','export')),
  provider text,
  generator text,
  source_ids uuid[] NOT NULL DEFAULT '{}',
  origin_after text NOT NULL,
  uncertain_after boolean NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX content_provenance_operations_item_idx ON public.content_provenance_operations (provenance_id, created_at);
REVOKE ALL ON public.content_provenance_operations FROM anon, authenticated;
GRANT SELECT, INSERT ON public.content_provenance_operations TO service_role;
ALTER TABLE public.content_provenance_operations ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.content_provenance_operations_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION 'provenance_history_immutable';
END $$;
REVOKE EXECUTE ON FUNCTION public.content_provenance_operations_immutable() FROM public, anon, authenticated;
CREATE TRIGGER content_provenance_operations_immutable BEFORE UPDATE OR DELETE ON public.content_provenance_operations
  FOR EACH ROW EXECUTE FUNCTION public.content_provenance_operations_immutable();

-- One decision per released file (output_ref), provenance version and rule version.
CREATE TABLE public.content_marking_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provenance_id uuid NOT NULL REFERENCES public.content_provenance(id),
  provenance_version integer NOT NULL,
  output_ref text NOT NULL CHECK (length(output_ref) BETWEEN 1 AND 500),
  rule_version text NOT NULL CHECK (length(rule_version) BETWEEN 1 AND 40),
  user_id uuid,
  project_id text,
  order_id text,
  product text NOT NULL,
  provider text,
  generator text,
  origin text NOT NULL,
  uncertain boolean NOT NULL DEFAULT false,
  outcome text NOT NULL CHECK (outcome IN ('mark','none','review')),
  visible text NOT NULL CHECK (visible IN ('required','present','not_required','not_applicable','review')),
  watermark text NOT NULL CHECK (watermark IN ('required','present','not_required','not_applicable','review')),
  credentials text NOT NULL CHECK (credentials IN ('required','present','not_required','not_applicable','review')),
  reasons text[] NOT NULL DEFAULT '{}',
  status text NOT NULL CHECK (status IN ('pending','processing','applied','verified','not_required','needs_review','failed','superseded')),
  -- {"visible"|"watermark"|"credentials": {"verified": bool, "by": text, "engine": text}}
  verification jsonb NOT NULL DEFAULT '{}'::jsonb,
  failure_reason text,
  attempts integer NOT NULL DEFAULT 0,
  lease_token uuid,
  lease_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  applied_at timestamptz,
  verified_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provenance_id, output_ref, provenance_version, rule_version)
);
CREATE INDEX content_marking_records_status_idx ON public.content_marking_records (status, created_at);
CREATE INDEX content_marking_records_user_idx ON public.content_marking_records (user_id);
REVOKE ALL ON public.content_marking_records FROM anon, authenticated;
GRANT ALL ON public.content_marking_records TO service_role;
ALTER TABLE public.content_marking_records ENABLE ROW LEVEL SECURITY;

-- Records one operation. The new origin is computed by the server from the version it read
-- (p_expected_version); a concurrent change answers 'conflict' and the caller recomputes.
CREATE FUNCTION public.content_provenance_apply(
  p_product text, p_content_ref text, p_media text, p_user uuid, p_project text, p_order text,
  p_operation_key text, p_kind text, p_provider text, p_generator text, p_sources uuid[],
  p_origin text, p_uncertain boolean, p_expected_version integer, p_detail jsonb
) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  r public.content_provenance;
  o public.content_provenance_operations;
BEGIN
  SELECT * INTO o FROM public.content_provenance_operations WHERE operation_key = p_operation_key;
  IF FOUND THEN
    SELECT * INTO r FROM public.content_provenance WHERE id = o.provenance_id;
    RETURN jsonb_build_object('status','duplicate','id',r.id,'version',r.version,'origin',r.origin,'uncertain',r.uncertain);
  END IF;

  INSERT INTO public.content_provenance (product, content_ref, media, user_id, project_id, order_id)
    VALUES (p_product, p_content_ref, p_media, p_user, p_project, p_order)
    ON CONFLICT (product, content_ref) DO NOTHING;
  SELECT * INTO r FROM public.content_provenance WHERE product = p_product AND content_ref = p_content_ref FOR UPDATE;

  -- Repeated key that arrived while this call waited for the row.
  SELECT * INTO o FROM public.content_provenance_operations WHERE operation_key = p_operation_key;
  IF FOUND THEN
    RETURN jsonb_build_object('status','duplicate','id',r.id,'version',r.version,'origin',r.origin,'uncertain',r.uncertain);
  END IF;
  IF r.version <> p_expected_version THEN
    RETURN jsonb_build_object('status','conflict','id',r.id,'version',r.version,'origin',r.origin,'uncertain',r.uncertain);
  END IF;

  INSERT INTO public.content_provenance_operations (provenance_id, operation_key, kind, provider, generator, source_ids, origin_after, uncertain_after, detail)
    VALUES (r.id, p_operation_key, p_kind, p_provider, p_generator, coalesce(p_sources, '{}'), p_origin, p_uncertain, coalesce(p_detail, '{}'::jsonb));

  UPDATE public.content_provenance SET
    origin = p_origin,
    uncertain = p_uncertain,
    provider = CASE WHEN p_kind IN ('ai_generate','ai_modify') THEN p_provider ELSE provider END,
    generator = CASE WHEN p_kind IN ('ai_generate','ai_modify') THEN p_generator ELSE generator END,
    user_id = coalesce(user_id, p_user),
    project_id = coalesce(project_id, p_project),
    order_id = coalesce(order_id, p_order),
    -- An export keeps the content; every other operation makes earlier decisions stale.
    version = CASE WHEN p_kind = 'export' THEN version ELSE version + 1 END,
    updated_at = now()
  WHERE id = r.id
  RETURNING * INTO r;

  IF p_kind <> 'export' THEN
    UPDATE public.content_marking_records SET status = 'superseded', lease_token = NULL, lease_expires_at = NULL, updated_at = now()
      WHERE provenance_id = r.id AND provenance_version < r.version AND status IN ('pending','processing','failed','needs_review','applied');
  END IF;

  RETURN jsonb_build_object('status','ok','id',r.id,'version',r.version,'origin',r.origin,'uncertain',r.uncertain);
END $$;

-- Stores the decision for one file to be released; a repeated call returns the existing record.
CREATE FUNCTION public.content_marking_decide(
  p_provenance_id uuid, p_output_ref text, p_expected_version integer, p_rule_version text,
  p_outcome text, p_visible text, p_watermark text, p_credentials text, p_reasons text[]
) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  r public.content_provenance;
  m public.content_marking_records;
BEGIN
  SELECT * INTO r FROM public.content_provenance WHERE id = p_provenance_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','missing'); END IF;
  IF r.version <> p_expected_version THEN RETURN jsonb_build_object('status','conflict','version',r.version); END IF;

  SELECT * INTO m FROM public.content_marking_records
    WHERE provenance_id = r.id AND output_ref = p_output_ref AND provenance_version = r.version AND rule_version = p_rule_version;
  IF FOUND THEN RETURN jsonb_build_object('status','duplicate','record_id',m.id,'record_status',m.status); END IF;

  INSERT INTO public.content_marking_records (provenance_id, provenance_version, output_ref, rule_version, user_id, project_id, order_id,
      product, provider, generator, origin, uncertain, outcome, visible, watermark, credentials, reasons, status)
    VALUES (r.id, r.version, p_output_ref, p_rule_version, r.user_id, r.project_id, r.order_id,
      r.product, r.provider, r.generator, r.origin, r.uncertain, p_outcome, p_visible, p_watermark, p_credentials, coalesce(p_reasons, '{}'),
      CASE p_outcome WHEN 'none' THEN 'not_required' WHEN 'review' THEN 'needs_review' ELSE 'pending' END)
    RETURNING * INTO m;
  RETURN jsonb_build_object('status','ok','record_id',m.id,'record_status',m.status);
END $$;

-- Takes a record for marking. Only one worker holds it at a time; the token fences the result.
CREATE FUNCTION public.content_marking_claim(p_record_id uuid, p_lease_seconds integer) RETURNS uuid
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  t uuid := gen_random_uuid();
BEGIN
  UPDATE public.content_marking_records SET
    status = 'processing', lease_token = t,
    lease_expires_at = now() + make_interval(secs => least(greatest(coalesce(p_lease_seconds, 300), 30), 3600)),
    attempts = attempts + 1, failure_reason = NULL, updated_at = now()
  WHERE id = p_record_id
    AND (status IN ('pending','failed','applied') OR (status = 'processing' AND lease_expires_at < now()));
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN t;
END $$;

-- Ends a claimed marking. "verified" needs a verified result for EVERY required channel:
-- a visible icon alone never completes a record that also requires machine-readable marking.
CREATE FUNCTION public.content_marking_finish(p_record_id uuid, p_token uuid, p_ok boolean, p_verification jsonb, p_failure text) RETURNS text
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  m public.content_marking_records;
  v jsonb := coalesce(p_verification, '{}'::jsonb);
  complete boolean;
  s text;
BEGIN
  SELECT * INTO m FROM public.content_marking_records WHERE id = p_record_id FOR UPDATE;
  IF NOT FOUND OR m.status <> 'processing' OR m.lease_token IS DISTINCT FROM p_token THEN RETURN 'stale'; END IF;

  complete := (m.visible <> 'required' OR coalesce((v->'visible'->>'verified')::boolean, false))
    AND (m.watermark <> 'required' OR coalesce((v->'watermark'->>'verified')::boolean, false))
    AND (m.credentials <> 'required' OR coalesce((v->'credentials'->>'verified')::boolean, false));
  s := CASE WHEN NOT coalesce(p_ok, false) THEN 'failed' WHEN complete THEN 'verified' ELSE 'applied' END;

  UPDATE public.content_marking_records SET
    status = s, verification = v, lease_token = NULL, lease_expires_at = NULL,
    failure_reason = CASE s WHEN 'failed' THEN left(coalesce(p_failure, 'unknown'), 500) WHEN 'applied' THEN 'verification_incomplete' ELSE NULL END,
    applied_at = CASE WHEN s IN ('applied','verified') THEN now() ELSE applied_at END,
    verified_at = CASE WHEN s = 'verified' THEN now() ELSE NULL END,
    updated_at = now()
  WHERE id = m.id;
  RETURN s;
END $$;

-- Release guard: a file may leave only with a current decision that is verified or needs no marking.
-- While enforcement is off the answer is reported but nothing is blocked.
CREATE FUNCTION public.content_release_check(p_product text, p_content_ref text, p_output_ref text, p_rule_version text) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  r public.content_provenance;
  m public.content_marking_records;
  enf boolean;
  ok boolean := false;
  why text;
BEGIN
  SELECT enforced INTO enf FROM public.content_marking_settings WHERE id;
  enf := coalesce(enf, false);
  SELECT * INTO r FROM public.content_provenance WHERE product = p_product AND content_ref = p_content_ref;
  IF NOT FOUND THEN
    why := 'no_provenance';
  ELSE
    SELECT * INTO m FROM public.content_marking_records
      WHERE provenance_id = r.id AND output_ref = p_output_ref AND provenance_version = r.version AND rule_version = p_rule_version;
    IF NOT FOUND THEN why := 'no_decision';
    ELSIF m.status IN ('verified','not_required') THEN ok := true; why := m.status;
    ELSE why := m.status;
    END IF;
  END IF;
  RETURN jsonb_build_object('enforced', enf, 'complete', ok, 'allowed', (ok OR NOT enf), 'reason', why, 'record_id', m.id);
END $$;

REVOKE EXECUTE ON FUNCTION public.content_provenance_apply(text,text,text,uuid,text,text,text,text,text,text,uuid[],text,boolean,integer,jsonb) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.content_marking_decide(uuid,text,integer,text,text,text,text,text,text[]) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.content_marking_claim(uuid,integer) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.content_marking_finish(uuid,uuid,boolean,jsonb,text) FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.content_release_check(text,text,text,text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.content_provenance_apply(text,text,text,uuid,text,text,text,text,text,text,uuid[],text,boolean,integer,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.content_marking_decide(uuid,text,integer,text,text,text,text,text,text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.content_marking_claim(uuid,integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.content_marking_finish(uuid,uuid,boolean,jsonb,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.content_release_check(text,text,text,text) TO service_role;