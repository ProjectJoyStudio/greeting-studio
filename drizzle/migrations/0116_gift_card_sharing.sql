-- Step 9: a customized gift is prepared for sending. Preparation freezes a
-- versioned snapshot of the finished card and records the hash of its one
-- share token. Credits, the reserve and purchase records are never touched.
ALTER TABLE public.gift_cards DROP CONSTRAINT gift_cards_status_check;
ALTER TABLE public.gift_cards ADD CONSTRAINT gift_cards_status_check
  CHECK (status IN ('awaiting_customization', 'customized', 'prepared'));

ALTER TABLE public.gift_cards
  ADD COLUMN share_nonce text,
  ADD COLUMN share_token_hash text,
  ADD COLUMN share_snapshot jsonb,
  ADD COLUMN prepared_at timestamptz,
  ADD COLUMN share_disabled_at timestamptz;
ALTER TABLE public.gift_cards ADD CONSTRAINT gift_cards_prepared_has_share
  CHECK (status <> 'prepared' OR (share_nonce IS NOT NULL AND share_token_hash IS NOT NULL AND share_snapshot IS NOT NULL AND prepared_at IS NOT NULL));
CREATE UNIQUE INDEX gift_cards_share_token_hash_once ON public.gift_cards (share_token_hash) WHERE share_token_hash IS NOT NULL;

COMMENT ON COLUMN public.gift_cards.share_token_hash IS
  'SHA-256 of the recipient link token. The token itself is never stored; the owner''s copy is recomputed on the server from share_nonce and a server secret.';
COMMENT ON COLUMN public.gift_cards.share_snapshot IS
  'Versioned frozen copy of the finished gift (amount, greeting, font, front and back picture files with their text layouts). The recipient page draws only this.';
COMMENT ON COLUMN public.gift_cards.share_disabled_at IS
  'Set when the owner disabled the link. There is no reactivation or new token in this stage.';

-- Prepares one gift for sending, once. A repeat returns the same nonce and
-- changes nothing. Only a gift whose customization was explicitly saved
-- (status customized) and whose copy in the browser is current is prepared.
CREATE FUNCTION public.gift_card_prepare_share(
  _user_id uuid, _gift_id uuid, _revision integer, _nonce text, _token_hash text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  g public.gift_cards%ROWTYPE;
  _front jsonb;
  _back jsonb;
BEGIN
  IF _nonce IS NULL OR char_length(_nonce) NOT BETWEEN 16 AND 100
     OR _token_hash IS NULL OR _token_hash !~ '^[0-9a-f]{64}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_request');
  END IF;
  SELECT * INTO g FROM public.gift_cards WHERE id = _gift_id AND user_id = _user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF g.status = 'prepared' THEN
    RETURN jsonb_build_object('ok', true, 'reused', true, 'nonce', g.share_nonce, 'token_hash', g.share_token_hash,
      'disabled', g.share_disabled_at IS NOT NULL);
  END IF;
  IF g.status <> 'customized' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_customized');
  END IF;
  IF g.revision IS DISTINCT FROM _revision THEN
    RETURN jsonb_build_object('ok', false, 'error', 'conflict', 'revision', g.revision);
  END IF;

  IF g.design_id IS NOT NULL THEN
    SELECT jsonb_build_object('design_id', d.id, 'bucket', d.bucket, 'path', d.path, 'mime_type', d.mime_type, 'layout', g.design_layout)
      INTO _front FROM public.gift_card_designs d WHERE d.id = g.design_id AND d.removal_state IS NULL FOR SHARE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'error', 'design_unavailable');
    END IF;
  END IF;
  IF g.back_design_id IS NOT NULL THEN
    SELECT jsonb_build_object('design_id', d.id, 'bucket', d.bucket, 'path', d.path, 'mime_type', d.mime_type, 'layout', g.back_layout)
      INTO _back FROM public.gift_card_designs d WHERE d.id = g.back_design_id AND d.removal_state IS NULL FOR SHARE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'error', 'design_unavailable');
    END IF;
  END IF;

  UPDATE public.gift_cards
     SET status = 'prepared', prepared_at = now(), share_nonce = _nonce, share_token_hash = _token_hash,
         share_snapshot = jsonb_build_object(
           'version', 1, 'amount', g.amount, 'greeting_text', g.greeting_text, 'greeting_font', g.greeting_font,
           'front', _front, 'back', _back, 'revision', g.revision),
         updated_at = now()
   WHERE id = g.id;
  RETURN jsonb_build_object('ok', true, 'reused', false, 'nonce', _nonce, 'token_hash', _token_hash, 'disabled', false);
END;
$$;
REVOKE ALL ON FUNCTION public.gift_card_prepare_share(uuid, uuid, integer, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gift_card_prepare_share(uuid, uuid, integer, text, text) TO service_role;