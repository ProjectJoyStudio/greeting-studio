-- One common reverse side for all JOY gift cards lives in the same library:
-- a row with role 'back'. The published one (at most one) is the reverse side
-- every card shows; front designs keep their own pictures and settings.
ALTER TABLE public.gift_card_designs
  ADD COLUMN role text NOT NULL DEFAULT 'front' CHECK (role IN ('front', 'back'));
ALTER TABLE public.gift_card_designs
  ADD CONSTRAINT gift_card_designs_default_is_front CHECK (NOT is_default OR role = 'front');
CREATE UNIQUE INDEX gift_card_designs_one_shared_back
  ON public.gift_card_designs ((true)) WHERE role = 'back' AND published;
COMMENT ON COLUMN public.gift_card_designs.role IS
  'front = an individual card design; back = a picture of the common reverse side. The one published back row is shown on every card.';