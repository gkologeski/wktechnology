CREATE OR REPLACE FUNCTION public.workspace_invite_apply_job_roles()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user uuid;
BEGIN
  IF OLD.accepted_at IS NOT NULL OR NEW.accepted_at IS NULL
     OR coalesce(array_length(NEW.job_role_ids,1),0) = 0 THEN
    RETURN NEW;
  END IF;
  v_user := NEW.accepted_by;
  IF v_user IS NULL THEN
    SELECT u.id INTO v_user FROM auth.users u
     WHERE lower(u.email) = lower(NEW.email) LIMIT 1;
  END IF;
  IF v_user IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.workspace_members m
     WHERE m.workspace_id = NEW.workspace_id AND m.user_id = v_user
       AND coalesce(m.status,'active') = 'active') THEN
    RETURN NEW;
  END IF;
  INSERT INTO public.user_job_roles (user_id, owner_id, workspace_id, role_id, is_primary)
  SELECT v_user, NEW.workspace_id, NEW.workspace_id, jr.id, false
    FROM public.job_roles jr
   WHERE jr.id = ANY(NEW.job_role_ids)
     AND (jr.workspace_id = NEW.workspace_id OR jr.workspace_id IS NULL)
  ON CONFLICT (user_id, owner_id, role_id) DO NOTHING;
  INSERT INTO public.access_audit_log (workspace_id, actor_id, action, entity_type, entity_id, target_user_id, details)
  VALUES (NEW.workspace_id, NEW.invited_by, 'invite_job_roles_applied', 'workspace_invite', NEW.id, v_user,
          jsonb_build_object('job_role_ids', NEW.job_role_ids));
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.workspace_invite_apply_job_roles() FROM public, anon, authenticated;