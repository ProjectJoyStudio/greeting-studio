-- 1. One staff permission for the whole Website Design Studio.
ALTER TABLE public.admin_permissions DROP CONSTRAINT admin_permissions_permission_check;
ALTER TABLE public.admin_permissions ADD CONSTRAINT admin_permissions_permission_check
  CHECK (permission = 'card_recovery' OR permission = 'manage_announcement_ticker' OR permission = 'manage_site_design'
         OR permission ~ '^(generator|incident|live|pvg)_[a-z_]{2,40}$');

-- 2. The ONE shared decoration library (Memory Book + website design).
--    Every row is an immutable file version: an edited original becomes a new
--    row of the same lineage and the old row is only marked superseded; a
--    library deletion only marks the row. Placed decorations keep pointing at
--    the row (and file) they were placed from.
ALTER TABLE public.memory_book_decorations
  ADD COLUMN lineage_id uuid,
  ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  ADD COLUMN superseded_at timestamptz,
  ADD COLUMN deleted_at timestamptz,
  ADD COLUMN deleted_by uuid,
  ADD COLUMN tags text[] NOT NULL DEFAULT '{}',
  ADD COLUMN origin text NOT NULL DEFAULT 'upload' CHECK (origin IN ('upload', 'ai', 'edit')),
  ADD COLUMN width integer,
  ADD COLUMN height integer,
  ADD COLUMN byte_size bigint,
  ADD COLUMN has_alpha boolean,
  ADD COLUMN created_by uuid,
  ADD COLUMN updated_by uuid;
UPDATE public.memory_book_decorations SET lineage_id = id WHERE lineage_id IS NULL;

ALTER TABLE public.memory_book_decorations DROP CONSTRAINT memory_book_decorations_category_check;
ALTER TABLE public.memory_book_decorations ADD CONSTRAINT memory_book_decorations_category_check
  CHECK (category = ANY (ARRAY['hearts', 'flowers', 'celebration', 'wedding', 'children', 'christmas', 'nature',
                               'birthday', 'easter', 'frames', 'other']));
ALTER TABLE public.memory_book_decorations DROP CONSTRAINT memory_book_decorations_file_type_check;
ALTER TABLE public.memory_book_decorations ADD CONSTRAINT memory_book_decorations_file_type_check
  CHECK (file_type = ANY (ARRAY['svg', 'png', 'webp']));
CREATE INDEX memory_book_decorations_active_idx
  ON public.memory_book_decorations (sort_order, created_at) WHERE deleted_at IS NULL AND superseded_at IS NULL;
CREATE INDEX memory_book_decorations_lineage_idx ON public.memory_book_decorations (lineage_id);

-- The library is managed only through the server after the permission check.
DROP POLICY "Admins manage decorations" ON public.memory_book_decorations;

-- 3. Website design files: theme backgrounds and AI generator results.
CREATE TABLE public.site_design_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('background', 'generated')),
  status text NOT NULL DEFAULT 'ready' CHECK (status IN ('pending', 'ready', 'saved', 'discarded')),
  name text NOT NULL DEFAULT '' CHECK (char_length(name) <= 120),
  bucket text NOT NULL DEFAULT 'r2',
  path text NOT NULL UNIQUE CHECK (path ~ '^system/site-design/'),
  mime_type text NOT NULL,
  width integer,
  height integer,
  byte_size bigint,
  has_alpha boolean,
  origin text NOT NULL DEFAULT 'upload' CHECK (origin IN ('upload', 'ai')),
  generation jsonb,
  provider_cost_usd numeric(12, 6),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.site_design_assets TO service_role;
ALTER TABLE public.site_design_assets ENABLE ROW LEVEL SECURITY;
CREATE INDEX site_design_assets_list_idx ON public.site_design_assets (kind, status, created_at DESC);
CREATE TRIGGER site_design_assets_updated_at
  BEFORE UPDATE ON public.site_design_assets
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 4. Themes. "draft" is what the administrator edits; "published" is the
--    frozen version visitors may see. Which theme is on air is derived at
--    read time from the settings row and the stored schedules.
CREATE TABLE public.site_design_themes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  category text NOT NULL DEFAULT 'custom' CHECK (category IN ('standard', 'christmas', 'spring', 'summer', 'autumn', 'custom')),
  draft jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(draft) = 'object'),
  published jsonb CHECK (published IS NULL OR jsonb_typeof(published) = 'object'),
  published_at timestamptz,
  published_by uuid,
  schedule_enabled boolean NOT NULL DEFAULT false,
  starts_at timestamptz,
  ends_at timestamptz,
  schedule_timezone text,
  recurrence text NOT NULL DEFAULT 'none' CHECK (recurrence IN ('none', 'yearly')),
  priority integer NOT NULL DEFAULT 0 CHECK (priority BETWEEN 0 AND 100),
  deleted_at timestamptz,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT site_design_schedule_check CHECK (
    NOT schedule_enabled OR (
      published IS NOT NULL AND starts_at IS NOT NULL AND schedule_timezone IS NOT NULL
      AND (ends_at IS NULL OR ends_at > starts_at)
      AND (recurrence = 'none' OR ends_at IS NOT NULL)
    )
  )
);
GRANT ALL ON public.site_design_themes TO service_role;
ALTER TABLE public.site_design_themes ENABLE ROW LEVEL SECURITY;
CREATE INDEX site_design_themes_list_idx ON public.site_design_themes (updated_at DESC) WHERE deleted_at IS NULL;
CREATE TRIGGER site_design_themes_updated_at
  BEFORE UPDATE ON public.site_design_themes
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 5. Global settings: exactly one row. Nothing is shown while enabled = false.
CREATE TABLE public.site_design_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled boolean NOT NULL DEFAULT false,
  manual_theme_id uuid REFERENCES public.site_design_themes (id),
  show_home boolean NOT NULL DEFAULT true,
  show_info boolean NOT NULL DEFAULT true,
  show_cabinet boolean NOT NULL DEFAULT true,
  animations boolean NOT NULL DEFAULT true,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.site_design_settings TO service_role;
ALTER TABLE public.site_design_settings ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER site_design_settings_updated_at
  BEFORE UPDATE ON public.site_design_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
INSERT INTO public.site_design_settings (id) VALUES (true);