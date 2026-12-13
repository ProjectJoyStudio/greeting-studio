-- The gift's status no longer follows autosave: "customized" is set only by the
-- owner's explicit «Сохранить оформление» (_confirm). A later autosave that
-- changes what the card shows (design, greeting, greeting font) returns the
-- gift to "awaiting_customization" until it is confirmed again.
DROP FUNCTION public.gift_card_save_customization(uuid, uuid, integer, uuid, text, text, jsonb);

CREATE FUNCTION public.gift_card_save_customization(
  _user_id uuid, _gift_id uuid, _revision integer, _design_id uuid, _greeting text, _font text, _editor jsonb, _confirm boolean
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  g public.gift_cards%ROWTYPE;
  _layout jsonb;
  _status text;
BEGIN
  IF char_length(COALESCE(_greeting, '')) > 600 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_request');
  END IF;
  SELECT * INTO g FROM public.gift_cards WHERE id = _gift_id AND user_id = _user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF g.status NOT IN ('awaiting_customization', 'customized') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'locked');
  END IF;
  IF g.revision IS DISTINCT FROM _revision THEN
    RETURN jsonb_build_object('ok', false, 'error', 'conflict', 'revision', g.revision);
  END IF;

  _status := CASE
    WHEN COALESCE(_confirm, false) THEN 'customized'
    WHEN _design_id IS DISTINCT FROM g.design_id
      OR COALESCE(_greeting, '') IS DISTINCT FROM g.greeting_text
      OR _font IS DISTINCT FROM g.greeting_font THEN 'awaiting_customization'
    ELSE g.status
  END;

  _layout := g.design_layout;
  IF _design_id IS DISTINCT FROM g.design_id THEN
    _layout := NULL;
    IF _design_id IS NOT NULL THEN
      SELECT d.layout INTO _layout FROM public.gift_card_designs d
       WHERE d.id = _design_id AND d.role = 'front' AND d.published AND d.deleted_at IS NULL AND d.removal_state IS NULL
         FOR SHARE;
      IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'error', 'design_unavailable');
      END IF;
      INSERT INTO public.gift_card_design_uses (design_id, gift_ref) VALUES (_design_id, g.id::text) ON CONFLICT DO NOTHING;
    END IF;
    IF g.design_id IS NOT NULL THEN
      DELETE FROM public.gift_card_design_uses WHERE design_id = g.design_id AND gift_ref = g.id::text;
    END IF;
  END IF;

  UPDATE public.gift_cards
     SET design_id = _design_id, design_layout = _layout,
         greeting_text = COALESCE(_greeting, ''), greeting_font = _font, editor = COALESCE(_editor, '{}'::jsonb),
         status = _status,
         customized_at = CASE WHEN COALESCE(_confirm, false) THEN now() WHEN _status = 'customized' THEN g.customized_at ELSE NULL END,
         revision = g.revision + 1, updated_at = now()
   WHERE id = g.id;
  RETURN jsonb_build_object('ok', true, 'revision', g.revision + 1, 'status', _status);
END;
$$;
REVOKE ALL ON FUNCTION public.gift_card_save_customization(uuid, uuid, integer, uuid, text, text, jsonb, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gift_card_save_customization(uuid, uuid, integer, uuid, text, text, jsonb, boolean) TO service_role;