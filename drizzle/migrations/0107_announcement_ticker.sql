-- 1. One staff permission for the whole announcement ticker section.
ALTER TABLE public.admin_permissions DROP CONSTRAINT admin_permissions_permission_check;
ALTER TABLE public.admin_permissions ADD CONSTRAINT admin_permissions_permission_check
  CHECK (permission = 'card_recovery' OR permission = 'manage_announcement_ticker'
         OR permission ~ '^(generator|incident|live|pvg)_[a-z_]{2,40}$');

-- 2. Reusable message library. Visibility is always derived from these stored
--    values at read time; no scheduler changes a row when a period starts or ends.
CREATE TABLE public.announcement_ticker_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  category text NOT NULL DEFAULT 'general' CHECK (category ~ '^[a-z_]{2,40}$'),
  texts jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(texts) = 'object'),
  link_path text CHECK (link_path IS NULL OR (char_length(link_path) BETWEEN 1 AND 300 AND link_path ~ '^/[^/\\]')
                        OR link_path = '/'),
  publication text NOT NULL DEFAULT 'none' CHECK (publication IN ('none', 'manual', 'scheduled')),
  starts_at timestamptz,
  ends_at timestamptz,
  schedule_timezone text,
  was_published boolean NOT NULL DEFAULT false,
  search_text text GENERATED ALWAYS AS (
    lower(title || ' ' || coalesce(texts->>'en', '') || ' ' || coalesce(texts->>'ru', '') || ' ' ||
          coalesce(texts->>'uk', '') || ' ' || coalesce(texts->>'pl', '') || ' ' ||
          coalesce(texts->>'de', '') || ' ' || coalesce(texts->>'fr', ''))
  ) STORED,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT announcement_ticker_schedule_check CHECK (
    (publication = 'scheduled' AND starts_at IS NOT NULL AND (ends_at IS NULL OR ends_at > starts_at))
    OR (publication <> 'scheduled' AND starts_at IS NULL AND ends_at IS NULL)
  )
);
GRANT ALL ON public.announcement_ticker_messages TO service_role;
ALTER TABLE public.announcement_ticker_messages ENABLE ROW LEVEL SECURITY;
CREATE INDEX announcement_ticker_messages_live_idx
  ON public.announcement_ticker_messages (starts_at) WHERE publication <> 'none';
CREATE INDEX announcement_ticker_messages_library_idx
  ON public.announcement_ticker_messages (updated_at DESC);
CREATE TRIGGER announcement_ticker_messages_updated_at
  BEFORE UPDATE ON public.announcement_ticker_messages
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 3. Global ticker settings: exactly one row.
CREATE TABLE public.announcement_ticker_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled boolean NOT NULL DEFAULT false,
  background_color text NOT NULL DEFAULT '#5b2a1e' CHECK (background_color ~ '^#[0-9a-f]{6}$'),
  text_color text NOT NULL DEFAULT '#fff7e8' CHECK (text_color ~ '^#[0-9a-f]{6}$'),
  speed text NOT NULL DEFAULT 'normal' CHECK (speed IN ('slow', 'normal', 'fast')),
  height text NOT NULL DEFAULT 'compact' CHECK (height IN ('compact', 'regular')),
  icon text NOT NULL DEFAULT '' CHECK (char_length(icon) <= 16),
  spacing text NOT NULL DEFAULT 'normal' CHECK (spacing IN ('narrow', 'normal', 'wide')),
  allow_dismiss boolean NOT NULL DEFAULT true,
  show_public boolean NOT NULL DEFAULT true,
  show_cabinet boolean NOT NULL DEFAULT true,
  show_results boolean NOT NULL DEFAULT false,
  fallback_language text NOT NULL DEFAULT 'en' CHECK (fallback_language IN ('en', 'ru', 'uk', 'pl', 'de', 'fr')),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.announcement_ticker_settings TO service_role;
ALTER TABLE public.announcement_ticker_settings ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER announcement_ticker_settings_updated_at
  BEFORE UPDATE ON public.announcement_ticker_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
INSERT INTO public.announcement_ticker_settings (id) VALUES (true);