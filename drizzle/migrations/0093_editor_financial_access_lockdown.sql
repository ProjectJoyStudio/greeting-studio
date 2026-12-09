-- Admin or Super Admin only. Unlike is_admin, the Editor role is NOT accepted.
CREATE OR REPLACE FUNCTION public.is_full_admin(_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = _user_id AND role IN ('admin','super_admin')
  );
$$;
REVOKE EXECUTE ON FUNCTION public.is_full_admin(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_full_admin(uuid) TO authenticated, service_role;

-- Column guards protect credit-affecting fields. Editors are no longer exempt.
CREATE OR REPLACE FUNCTION public.is_client_write()
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $$
  SELECT current_user IN ('authenticated','anon')
         AND NOT COALESCE(public.is_full_admin(auth.uid()), false)
$$;

-- Financial records: owner, Admin or Super Admin. Restrictive policies narrow
-- the existing permissive ones without replacing them.
CREATE POLICY "Financial read: owner or full admin" ON public.credit_transactions
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_full_admin((SELECT auth.uid()))));
CREATE POLICY "Financial read: owner or full admin" ON public.credit_wallets
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_full_admin((SELECT auth.uid()))));
CREATE POLICY "Financial read: owner or full admin" ON public.credit_purchase_orders
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_full_admin((SELECT auth.uid()))));
CREATE POLICY "Financial read: owner or full admin" ON public.payment_records
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_full_admin((SELECT auth.uid()))));
CREATE POLICY "Financial read: owner or full admin" ON public.subscriptions
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_full_admin((SELECT auth.uid()))));
CREATE POLICY "Financial read: owner or full admin" ON public.subscription_credit_grants
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.is_full_admin((SELECT auth.uid())))
         OR EXISTS (SELECT 1 FROM public.subscriptions s
                     WHERE s.id = subscription_credit_grants.subscription_id AND s.user_id = (SELECT auth.uid())));
CREATE POLICY "Financial read: owner or full admin" ON public.user_entitlements
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_full_admin((SELECT auth.uid()))));
CREATE POLICY "Financial read: owner or full admin" ON public.memory_book_admin_extensions
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_full_admin((SELECT auth.uid()))));
CREATE POLICY "Financial read: owner or full admin" ON public.memory_book_auto_renewals
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_full_admin((SELECT auth.uid()))));
CREATE POLICY "Financial read: owner or full admin" ON public.memory_book_renewal_cycles
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_full_admin((SELECT auth.uid()))));
CREATE POLICY "Financial read: owner or full admin" ON public.memory_book_renewal_events
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_full_admin((SELECT auth.uid()))));

-- Orders and their participants.
CREATE POLICY "Orders read: owner or full admin" ON public.orders
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_full_admin((SELECT auth.uid()))));
CREATE POLICY "Orders update: owner or full admin" ON public.orders
  AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_full_admin((SELECT auth.uid()))))
  WITH CHECK (user_id = (SELECT auth.uid()) OR (SELECT public.is_full_admin((SELECT auth.uid()))));
CREATE POLICY "Order participants: owner or full admin" ON public.order_participants
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.is_full_admin((SELECT auth.uid())))
         OR EXISTS (SELECT 1 FROM public.orders o
                     WHERE o.id = order_participants.order_id AND o.user_id = (SELECT auth.uid())))
  WITH CHECK ((SELECT public.is_full_admin((SELECT auth.uid())))
         OR EXISTS (SELECT 1 FROM public.orders o
                     WHERE o.id = order_participants.order_id AND o.user_id = (SELECT auth.uid())));

-- Prices: everyone reads, only Admin / Super Admin writes.
CREATE POLICY "Tariffs insert: full admin only" ON public.tariff_settings
  AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_full_admin((SELECT auth.uid()))));
CREATE POLICY "Tariffs update: full admin only" ON public.tariff_settings
  AS RESTRICTIVE FOR UPDATE TO authenticated
  USING ((SELECT public.is_full_admin((SELECT auth.uid()))))
  WITH CHECK ((SELECT public.is_full_admin((SELECT auth.uid()))));
CREATE POLICY "Tariffs delete: full admin only" ON public.tariff_settings
  AS RESTRICTIVE FOR DELETE TO authenticated
  USING ((SELECT public.is_full_admin((SELECT auth.uid()))));

-- Platform settings: Admin / Super Admin only (generator settings stay server-written).
CREATE POLICY "Settings read: full admin only" ON public.app_settings
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.is_full_admin((SELECT auth.uid()))));
CREATE POLICY "Settings insert: full admin only" ON public.app_settings
  AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_full_admin((SELECT auth.uid()))));
CREATE POLICY "Settings update: full admin only" ON public.app_settings
  AS RESTRICTIVE FOR UPDATE TO authenticated
  USING ((SELECT public.is_full_admin((SELECT auth.uid()))))
  WITH CHECK ((SELECT public.is_full_admin((SELECT auth.uid()))));

-- Another person's profile: Admin / Super Admin only.
CREATE POLICY "Profiles update: self or full admin" ON public.profiles
  AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (id = (SELECT auth.uid()) OR (SELECT public.is_full_admin((SELECT auth.uid()))))
  WITH CHECK (id = (SELECT auth.uid()) OR (SELECT public.is_full_admin((SELECT auth.uid()))));

-- Administrative operations on credits, prices, retention, free extensions and
-- payment decisions: the same bodies, now requiring Admin / Super Admin.
DO $$
DECLARE
  r record;
  def text;
  seen integer := 0;
BEGIN
  FOR r IN
    SELECT p.oid, p.proname
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname = ANY (ARRAY[
         'admin_adjust_test_credits','admin_reset_test_credits','admin_list_credit_accounts',
         'admin_list_test_accounts','admin_purchased_credit_history','admin_test_credit_history',
         'admin_set_dev_test_account','admin_save_memory_book_tariffs','admin_save_product_tariffs',
         'admin_save_memory_book_retention','admin_save_product_retention','admin_extend_memory_book',
         'admin_protect_memory_book','admin_resolve_pvg_video','admin_set_production_voice_model',
         'release_first_free_greeting','get_first_free_greeting_status'])
  LOOP
    def := pg_get_functiondef(r.oid);
    IF position('public.is_admin(' in def) = 0 THEN
      RAISE EXCEPTION 'unexpected authorization check in %', r.proname;
    END IF;
    EXECUTE replace(def, 'public.is_admin(', 'public.is_full_admin(');
    seen := seen + 1;
  END LOOP;
  IF seen <> 17 THEN RAISE EXCEPTION 'expected 17 functions, found %', seen; END IF;
END $$;