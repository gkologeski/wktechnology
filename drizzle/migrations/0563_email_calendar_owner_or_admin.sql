CREATE OR REPLACE FUNCTION public.channel_account_owner_or_admin(_workspace uuid, _owner uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT _owner = auth.uid()
      OR (public.is_workspace_member(_workspace, auth.uid())
          AND public.is_workspace_admin(_workspace, auth.uid()));
$$;
REVOKE ALL ON FUNCTION public.channel_account_owner_or_admin(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.channel_account_owner_or_admin(uuid, uuid) TO authenticated;

CREATE POLICY email_owner_or_admin_sel ON public.email_accounts AS RESTRICTIVE FOR SELECT TO authenticated
  USING (public.channel_account_owner_or_admin(workspace_id, owner_id));
CREATE POLICY email_owner_or_admin_upd ON public.email_accounts AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (public.channel_account_owner_or_admin(workspace_id, owner_id));
CREATE POLICY email_owner_or_admin_del ON public.email_accounts AS RESTRICTIVE FOR DELETE TO authenticated
  USING (public.channel_account_owner_or_admin(workspace_id, owner_id));

CREATE POLICY calendar_owner_or_admin_sel ON public.calendar_accounts AS RESTRICTIVE FOR SELECT TO authenticated
  USING (public.channel_account_owner_or_admin(workspace_id, owner_id));
CREATE POLICY calendar_owner_or_admin_upd ON public.calendar_accounts AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (public.channel_account_owner_or_admin(workspace_id, owner_id));
CREATE POLICY calendar_owner_or_admin_del ON public.calendar_accounts AS RESTRICTIVE FOR DELETE TO authenticated
  USING (public.channel_account_owner_or_admin(workspace_id, owner_id));