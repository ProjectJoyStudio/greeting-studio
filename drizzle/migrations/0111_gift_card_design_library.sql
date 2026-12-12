-- 1. One staff permission for the gift card design library.
ALTER TABLE public.admin_permissions DROP CONSTRAINT admin_permissions_permission_check;
ALTER TABLE public.admin_permissions ADD CONSTRAINT admin_permissions_permission_check
  CHECK (permission = 'card_recovery' OR permission = 'manage_announcement_ticker' OR permission = 'manage_site_design'
         OR permission = 'manage_gift_card_designs'
         OR permission ~ '^(generator|incident|live|pvg)_[a-z_]{2,40}$');

-- 2. The ONE library of gift card designs: a background picture without text
--    plus the positions of the text layers drawn over it. The file of a row is
--    never replaced; a different picture is a new row.
CREATE TABLE public.gift_card_designs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  category text NOT NULL DEFAULT '' CHECK (char_length(category) <= 60),
  bucket text NOT NULL DEFAULT 'r2' CHECK (bucket = 'r2'),
  path text NOT NULL UNIQUE CHECK (path ~ '^system/gift-cards/designs/'),
  mime_type text NOT NULL,
  width integer NOT NULL,
  height integer NOT NULL,
  byte_size bigint NOT NULL,
  layout jsonb NOT NULL DEFAULT '{}'::jsonb,
  published boolean NOT NULL DEFAULT false,
  is_default boolean NOT NULL DEFAULT false,
  deleted_at timestamptz,
  deleted_by uuid,
  removal_state text CHECK (removal_state IN ('deleting', 'partial', 'deleted')),
  removed_at timestamptz,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT gift_card_designs_default_is_offered
    CHECK (NOT is_default OR (published AND deleted_at IS NULL AND removal_state IS NULL))
);
CREATE UNIQUE INDEX gift_card_designs_one_default ON public.gift_card_designs ((true)) WHERE is_default;
GRANT ALL ON public.gift_card_designs TO service_role;
ALTER TABLE public.gift_card_designs ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER gift_card_designs_updated_at
  BEFORE UPDATE ON public.gift_card_designs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
COMMENT ON COLUMN public.gift_card_designs.removal_state IS
  'NULL = the file is kept. deleting = a removal holds the row; partial = one storage area is not yet proven empty; deleted = proven absent in R2 and B2.';

-- 3. Which purchased or sent gifts use a design. The gift purchase stage
--    writes one row per gift in its own transaction; a design with a row here
--    is never physically deleted.
CREATE TABLE public.gift_card_design_uses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  design_id uuid NOT NULL REFERENCES public.gift_card_designs (id),
  gift_ref text NOT NULL CHECK (char_length(gift_ref) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (design_id, gift_ref)
);
GRANT ALL ON public.gift_card_design_uses TO service_role;
ALTER TABLE public.gift_card_design_uses ENABLE ROW LEVEL SECURITY;

-- A gift may not start using a design that is being removed or is gone. The
-- shared row lock waits for a removal claim in progress and the claim waits
-- for this insert, so neither can miss the other.
CREATE FUNCTION public.guard_gift_card_design_use()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  state text;
BEGIN
  SELECT d.removal_state INTO state FROM public.gift_card_designs d WHERE d.id = NEW.design_id FOR SHARE;
  IF state IS NOT NULL THEN
    RAISE EXCEPTION 'design_removed' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_gift_card_design_use() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER gift_card_design_uses_guard
  BEFORE INSERT ON public.gift_card_design_uses
  FOR EACH ROW EXECUTE FUNCTION public.guard_gift_card_design_use();

-- 4. The store's default design: exactly one, or none (the built-in orange card).
CREATE FUNCTION public.gift_card_set_default_design(_design uuid)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF _design IS NOT NULL THEN
    PERFORM 1 FROM public.gift_card_designs
      WHERE id = _design AND published AND deleted_at IS NULL AND removal_state IS NULL FOR UPDATE;
    IF NOT FOUND THEN RETURN 'not_published'; END IF;
  END IF;
  UPDATE public.gift_card_designs SET is_default = false WHERE is_default AND id IS DISTINCT FROM _design;
  IF _design IS NOT NULL THEN
    UPDATE public.gift_card_designs SET is_default = true WHERE id = _design AND NOT is_default;
  END IF;
  RETURN 'ok';
END;
$$;
REVOKE ALL ON FUNCTION public.gift_card_set_default_design(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gift_card_set_default_design(uuid) TO service_role;

-- 5. One durable record per design whose permanent removal was requested.
CREATE TABLE public.gift_card_design_removals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  design_id uuid NOT NULL UNIQUE REFERENCES public.gift_card_designs (id),
  object_key text NOT NULL CHECK (object_key ~ '^system/gift-cards/designs/'),
  status text NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'retry_required', 'completed')),
  r2_state text NOT NULL DEFAULT 'pending' CHECK (r2_state IN ('pending', 'verified_absent', 'failed', 'unknown')),
  b2_state text NOT NULL DEFAULT 'pending' CHECK (b2_state IN ('pending', 'verified_absent', 'failed', 'unknown')),
  attempts integer NOT NULL DEFAULT 1,
  last_error text,
  lease_token uuid,
  lease_until timestamptz,
  requested_by uuid NOT NULL,
  last_actor uuid NOT NULL,
  design_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
GRANT ALL ON public.gift_card_design_removals TO service_role;
ALTER TABLE public.gift_card_design_removals ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER gift_card_design_removals_updated_at
  BEFORE UPDATE ON public.gift_card_design_removals
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Takes a design for deletion. Nothing here deletes a file: it decides, under
-- a row lock, between "kept because a gift uses it" (only hidden), "ownership
-- uncertain" (nothing changes) and "claimed for physical removal".
CREATE FUNCTION public.gift_card_claim_design_removal(_design uuid, _actor uuid, _token uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  d public.gift_card_designs%ROWTYPE;
  op public.gift_card_design_removals%ROWTYPE;
  uses integer;
  shared boolean;
BEGIN
  SELECT * INTO d FROM public.gift_card_designs WHERE id = _design FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('result', 'not_found'); END IF;
  IF d.removal_state = 'deleted' THEN RETURN jsonb_build_object('result', 'already_deleted'); END IF;
  -- Only a file this library wrote for exactly this design record.
  IF d.bucket <> 'r2' OR d.path !~ ('^system/gift-cards/designs/' || d.id::text || '\.(png|webp|jpg)$') THEN
    RETURN jsonb_build_object('result', 'ownership_uncertain');
  END IF;
  SELECT count(*) INTO uses FROM public.gift_card_design_uses u WHERE u.design_id = d.id;
  shared := EXISTS (SELECT 1 FROM public.storage_file_refs r WHERE r.object_path = d.path)
         OR EXISTS (SELECT 1 FROM public.memory_book_decorations m WHERE m.path = d.path)
         OR EXISTS (SELECT 1 FROM public.site_design_assets s WHERE s.path = d.path)
         OR EXISTS (SELECT 1 FROM public.gift_card_designs o WHERE o.path = d.path AND o.id <> d.id);
  IF uses > 0 OR shared THEN
    -- A file something depends on is kept; a half-removed one stays retryable.
    IF d.removal_state IS NOT NULL THEN RETURN jsonb_build_object('result', 'ownership_uncertain'); END IF;
    UPDATE public.gift_card_designs
       SET published = false, is_default = false, deleted_at = COALESCE(deleted_at, now()), deleted_by = _actor
     WHERE id = d.id;
    RETURN jsonb_build_object('result', 'retained', 'uses', uses, 'shared', shared);
  END IF;
  SELECT * INTO op FROM public.gift_card_design_removals WHERE design_id = _design FOR UPDATE;
  IF FOUND THEN
    IF op.status = 'completed' THEN RETURN jsonb_build_object('result', 'already_deleted'); END IF;
    IF op.lease_until IS NOT NULL AND op.lease_until > now() THEN RETURN jsonb_build_object('result', 'busy'); END IF;
    UPDATE public.gift_card_design_removals
       SET status = 'in_progress', attempts = attempts + 1, lease_token = _token,
           lease_until = now() + interval '5 minutes', last_actor = _actor
     WHERE id = op.id RETURNING * INTO op;
  ELSE
    INSERT INTO public.gift_card_design_removals (design_id, object_key, lease_token, lease_until, requested_by, last_actor, design_snapshot)
    VALUES (d.id, d.path, _token, now() + interval '5 minutes', _actor, _actor,
            jsonb_build_object('name', d.name, 'category', d.category, 'mime_type', d.mime_type, 'width', d.width, 'height', d.height,
                               'byte_size', d.byte_size, 'layout', d.layout, 'created_at', d.created_at))
    RETURNING * INTO op;
  END IF;
  -- Customers stop being offered the design as soon as its removal starts.
  UPDATE public.gift_card_designs
     SET published = false, is_default = false,
         removal_state = CASE WHEN removal_state = 'partial' THEN 'partial' ELSE 'deleting' END
   WHERE id = d.id;
  RETURN jsonb_build_object('result', 'claimed', 'operation', op.id, 'key', op.object_key);
END;
$$;
REVOKE ALL ON FUNCTION public.gift_card_claim_design_removal(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gift_card_claim_design_removal(uuid, uuid, uuid) TO service_role;

-- Records what the storage areas answered. The design counts as deleted only
-- when BOTH areas were proven empty; anything else stays retryable.
-- _touched = false means no provider was asked to delete anything in this run.
CREATE FUNCTION public.gift_card_finish_design_removal(_operation uuid, _token uuid, _actor uuid, _r2 text, _b2 text, _error text, _touched boolean)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  op public.gift_card_design_removals%ROWTYPE;
  done boolean := _r2 = 'verified_absent' AND _b2 = 'verified_absent';
BEGIN
  SELECT * INTO op FROM public.gift_card_design_removals WHERE id = _operation AND lease_token = _token FOR UPDATE;
  IF NOT FOUND THEN RETURN 'lease_lost'; END IF;
  UPDATE public.gift_card_design_removals
     SET status = CASE WHEN done THEN 'completed' ELSE 'retry_required' END,
         r2_state = _r2, b2_state = _b2, last_error = CASE WHEN done THEN NULL ELSE left(_error, 300) END,
         lease_token = NULL, lease_until = NULL, completed_at = CASE WHEN done THEN now() ELSE NULL END
   WHERE id = op.id;
  UPDATE public.gift_card_designs
     SET removal_state = CASE
           WHEN done THEN 'deleted'
           -- Nothing was sent to a provider and nothing was removed earlier: the file is intact.
           WHEN NOT _touched AND removal_state = 'deleting' THEN NULL
           ELSE 'partial' END,
         deleted_at = CASE WHEN done THEN COALESCE(deleted_at, now()) ELSE deleted_at END,
         deleted_by = CASE WHEN done THEN COALESCE(deleted_by, _actor) ELSE deleted_by END,
         removed_at = CASE WHEN done THEN now() ELSE NULL END
   WHERE id = op.design_id;
  RETURN CASE WHEN done THEN 'completed' ELSE 'retry_required' END;
END;
$$;
REVOKE ALL ON FUNCTION public.gift_card_finish_design_removal(uuid, uuid, uuid, text, text, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gift_card_finish_design_removal(uuid, uuid, uuid, text, text, text, boolean) TO service_role;