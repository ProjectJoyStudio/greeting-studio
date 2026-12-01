CREATE TABLE public.admin_permissions (
  user_id uuid NOT NULL,
  permission text NOT NULL CHECK (permission IN ('card_recovery')),
  granted_by uuid,
  granted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, permission)
);
GRANT ALL ON public.admin_permissions TO service_role;
ALTER TABLE public.admin_permissions ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.can_recover_cards(_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.has_role(_user_id, 'admin') OR public.has_role(_user_id, 'super_admin')
    OR (public.has_role(_user_id, 'editor')
        AND EXISTS (SELECT 1 FROM public.admin_permissions WHERE user_id = _user_id AND permission = 'card_recovery'));
$$;
REVOKE ALL ON FUNCTION public.can_recover_cards(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_recover_cards(uuid) TO service_role;