-- Preserve merge authorization and refuse a workspace other than the caller active workspace.
-- No role grants, historical rows, merge operations or financial records are changed.
CREATE OR REPLACE FUNCTION public.record_merge_authorize(p_entity text, p_ws uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_user uuid := auth.uid();
BEGIN
  IF v_user IS NULL OR p_entity NOT IN ('contacts','companies','leads','deals') THEN RETURN false; END IF;
  IF public.is_read_only_view() THEN RETURN false; END IF;
  IF p_ws IS DISTINCT FROM (SELECT active_workspace_id FROM public.profiles WHERE id=v_user) THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.workspace_members WHERE workspace_id=p_ws AND user_id=v_user AND status='active') THEN RETURN false; END IF;
  IF public.is_workspace_admin(p_ws, v_user) THEN RETURN true; END IF;
  RETURN EXISTS (SELECT 1 FROM public.user_effective_permissions(v_user, p_ws) k
                  WHERE k = 'techsales.'||p_entity||'.merge.workspace');
END $$;
