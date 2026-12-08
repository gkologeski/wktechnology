DROP POLICY IF EXISTS psa_insert ON public.project_space_access;
DROP POLICY IF EXISTS psa_update ON public.project_space_access;
DROP POLICY IF EXISTS psa_delete ON public.project_space_access;
CREATE POLICY psa_insert ON public.project_space_access FOR INSERT TO authenticated
  WITH CHECK (space_id IN (SELECT public.project_space_manageable_ids())
    AND public.work_context_access(public.work_access_context(), workspace_id, 'techprojects.members', 'manage', ARRAY[]::uuid[]));
CREATE POLICY psa_update ON public.project_space_access FOR UPDATE TO authenticated
  USING (space_id IN (SELECT public.project_space_manageable_ids())
    AND public.work_context_access(public.work_access_context(), workspace_id, 'techprojects.members', 'manage', ARRAY[]::uuid[]))
  WITH CHECK (space_id IN (SELECT public.project_space_manageable_ids()));
CREATE POLICY psa_delete ON public.project_space_access FOR DELETE TO authenticated
  USING (space_id IN (SELECT public.project_space_manageable_ids())
    AND public.work_context_access(public.work_access_context(), workspace_id, 'techprojects.members', 'manage', ARRAY[]::uuid[]));