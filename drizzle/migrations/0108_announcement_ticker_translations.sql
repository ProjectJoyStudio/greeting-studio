ALTER TABLE public.announcement_ticker_messages
  ADD COLUMN translation_meta jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(translation_meta) = 'object'),
  ADD COLUMN content_revision integer NOT NULL DEFAULT 0,
  ADD COLUMN translation_started_at timestamptz,
  ADD COLUMN published_texts jsonb CHECK (published_texts IS NULL OR jsonb_typeof(published_texts) = 'object'),
  ADD COLUMN published_link_path text;

-- Every change of the texts gets a new revision number, so a translation
-- prepared for an earlier revision can never overwrite a newer edit.
CREATE FUNCTION public.announcement_ticker_bump_revision() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.texts IS DISTINCT FROM OLD.texts THEN
    NEW.content_revision := OLD.content_revision + 1;
  ELSE
    NEW.content_revision := OLD.content_revision;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.announcement_ticker_bump_revision() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER announcement_ticker_messages_revision
  BEFORE UPDATE ON public.announcement_ticker_messages
  FOR EACH ROW EXECUTE FUNCTION public.announcement_ticker_bump_revision();