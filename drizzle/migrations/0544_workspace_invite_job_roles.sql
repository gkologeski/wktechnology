ALTER TABLE public.workspace_invites ADD COLUMN IF NOT EXISTS job_role_ids uuid[] NOT NULL DEFAULT '{}';

CREATE OR REPLACE FUNCTION public.workspace_invite_job_roles_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF coalesce(array_length(NEW.job_role_ids,1),0) > 20 THEN
    RAISE EXCEPTION 'Selecione no máximo 20 cargos.' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM unnest(NEW.job_role_ids) rid
    WHERE NOT EXISTS (SELECT 1 FROM public.job_roles jr WHERE jr.id = rid
      AND (jr.workspace_id = NEW.workspace_id OR jr.workspace_id IS NULL))
  ) THEN
    RAISE EXCEPTION 'Há cargo que não pertence a este workspace.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS workspace_invite_job_roles_guard ON public.workspace_invites;
CREATE TRIGGER workspace_invite_job_roles_guard
  BEFORE INSERT OR UPDATE OF job_role_ids ON public.workspace_invites
  FOR EACH ROW EXECUTE FUNCTION public.workspace_invite_job_roles_guard();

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
  INSERT INTO public.access_audit_log (workspace_id, actor_id, action, target_user_id, after)
  SELECT NEW.workspace_id, NEW.invited_by, 'invite_job_roles_applied', v_user,
         jsonb_build_object('invite_id', NEW.id, 'job_role_ids', NEW.job_role_ids)
  WHERE EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_name='access_audit_log' AND column_name='target_user_id');
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.workspace_invite_apply_job_roles() FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.workspace_invite_job_roles_guard() FROM public, anon, authenticated;

DROP TRIGGER IF EXISTS workspace_invite_apply_job_roles ON public.workspace_invites;
CREATE TRIGGER workspace_invite_apply_job_roles
  AFTER UPDATE OF accepted_at ON public.workspace_invites
  FOR EACH ROW EXECUTE FUNCTION public.workspace_invite_apply_job_roles();