CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true),'')::uuid $$;
CREATE TABLE public.test_admins(user_id uuid primary key);
CREATE FUNCTION public.is_admin(_user_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT EXISTS(SELECT 1 FROM public.test_admins WHERE user_id=_user_id) $$;
CREATE FUNCTION public.is_client_write() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT current_user IN ('authenticated','anon') AND NOT COALESCE(public.is_admin(auth.uid()), false) $$;
CREATE FUNCTION public.set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
