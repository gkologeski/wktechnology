CREATE TABLE public.project_space_access (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  space_id uuid NOT NULL REFERENCES public.project_spaces(id) ON DELETE CASCADE,
  user_id uuid,
  group_id uuid REFERENCES public.user_groups(id) ON DELETE CASCADE,
  role_in_project public.project_member_role NOT NULL DEFAULT 'viewer',
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT project_space_access_one_target CHECK ((user_id IS NULL) <> (group_id IS NULL))
);
CREATE UNIQUE INDEX project_space_access_user_uq ON public.project_space_access(space_id, user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX project_space_access_group_uq ON public.project_space_access(space_id, group_id) WHERE group_id IS NOT NULL;
CREATE INDEX project_space_access_user_idx ON public.project_space_access(user_id);
CREATE INDEX project_space_access_group_idx ON public.project_space_access(group_id);
CREATE INDEX IF NOT EXISTS projects_space_idx ON public.projects(space_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.project_space_access TO authenticated;
GRANT ALL ON public.project_space_access TO service_role;

CREATE OR REPLACE FUNCTION public.project_space_access_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  SELECT s.workspace_id INTO NEW.workspace_id FROM public.project_spaces s WHERE s.id = NEW.space_id;
  IF NEW.workspace_id IS NULL
     OR (NEW.group_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.user_groups g WHERE g.id = NEW.group_id AND g.workspace_id = NEW.workspace_id))
     OR (NEW.user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.workspace_members wm WHERE wm.user_id = NEW.user_id AND wm.workspace_id = NEW.workspace_id AND wm.status = 'active')) THEN
    RAISE EXCEPTION 'Pessoa ou grupo precisa ser do mesmo workspace do espaço.' USING ERRCODE = '42501';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER project_space_access_guard BEFORE INSERT OR UPDATE ON public.project_space_access
FOR EACH ROW EXECUTE FUNCTION public.project_space_access_guard();

-- Space grants of the current user (direct or via group), with role
CREATE OR REPLACE FUNCTION public.project_my_space_grants()
RETURNS TABLE(space_id uuid, role text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT sa.space_id, sa.role_in_project::text FROM public.project_space_access sa
   WHERE sa.user_id = auth.uid() AND public.is_workspace_member(sa.workspace_id, auth.uid())
  UNION ALL
  SELECT sa.space_id, sa.role_in_project::text FROM public.project_space_access sa
    JOIN public.user_group_members gm ON gm.group_id = sa.group_id
   WHERE gm.user_id = auth.uid() AND public.is_workspace_member(sa.workspace_id, auth.uid())
$$;

CREATE OR REPLACE FUNCTION public.project_access_role(p_project uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH pr AS (SELECT id, workspace_id, space_id FROM public.projects WHERE id = p_project),
  ok AS (SELECT pr.* FROM pr WHERE public.is_workspace_member(pr.workspace_id, auth.uid()))
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM ok) THEN NULL
    WHEN public.is_workspace_admin_v2((SELECT workspace_id FROM ok), auth.uid()) THEN 'admin'
    ELSE (
      SELECT r FROM (
        SELECT m.role_in_project::text r FROM public.project_members m WHERE m.project_id = p_project AND m.user_id = auth.uid()
        UNION ALL
        SELECT ga.role_in_project::text FROM public.project_group_access ga
          JOIN public.user_group_members gm ON gm.group_id = ga.group_id
         WHERE ga.project_id = p_project AND gm.user_id = auth.uid()
        UNION ALL
        SELECT g.role FROM public.project_my_space_grants() g WHERE g.space_id = (SELECT space_id FROM ok)
      ) x ORDER BY public.project_role_rank(r) DESC LIMIT 1)
  END
$$;

CREATE OR REPLACE FUNCTION public.project_visible_ids()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.id FROM public.projects p
   WHERE public.is_workspace_member(p.workspace_id, auth.uid())
     AND (
       NOT COALESCE((SELECT s.private_projects FROM public.project_access_settings s WHERE s.workspace_id = p.workspace_id), false)
       OR public.is_workspace_admin_v2(p.workspace_id, auth.uid())
     )
  UNION
  SELECT m.project_id FROM public.project_members m WHERE m.user_id = auth.uid()
  UNION
  SELECT ga.project_id FROM public.project_group_access ga
    JOIN public.user_group_members gm ON gm.group_id = ga.group_id
   WHERE gm.user_id = auth.uid()
  UNION
  SELECT p.id FROM public.projects p JOIN public.project_my_space_grants() g ON g.space_id = p.space_id
$$;

CREATE OR REPLACE FUNCTION public.project_writable_ids()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.id FROM public.projects p
   WHERE public.is_workspace_member(p.workspace_id, auth.uid())
     AND (
       NOT COALESCE((SELECT s.private_projects FROM public.project_access_settings s WHERE s.workspace_id = p.workspace_id), false)
       OR public.is_workspace_admin_v2(p.workspace_id, auth.uid())
     )
  UNION
  SELECT m.project_id FROM public.project_members m WHERE m.user_id = auth.uid() AND m.role_in_project IN ('manager','contributor')
  UNION
  SELECT ga.project_id FROM public.project_group_access ga
    JOIN public.user_group_members gm ON gm.group_id = ga.group_id
   WHERE gm.user_id = auth.uid() AND ga.role_in_project IN ('manager','contributor')
  UNION
  SELECT p.id FROM public.projects p JOIN public.project_my_space_grants() g ON g.space_id = p.space_id
   WHERE g.role IN ('manager','contributor')
$$;

CREATE OR REPLACE FUNCTION public.project_manageable_ids()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.id FROM public.projects p
   WHERE public.is_workspace_member(p.workspace_id, auth.uid())
     AND (
       NOT COALESCE((SELECT s.private_projects FROM public.project_access_settings s WHERE s.workspace_id = p.workspace_id), false)
       OR public.is_workspace_admin_v2(p.workspace_id, auth.uid())
     )
  UNION
  SELECT m.project_id FROM public.project_members m WHERE m.user_id = auth.uid() AND m.role_in_project = 'manager'
  UNION
  SELECT ga.project_id FROM public.project_group_access ga
    JOIN public.user_group_members gm ON gm.group_id = ga.group_id
   WHERE gm.user_id = auth.uid() AND ga.role_in_project = 'manager'
  UNION
  SELECT p.id FROM public.projects p JOIN public.project_my_space_grants() g ON g.space_id = p.space_id
   WHERE g.role = 'manager'
$$;

-- Spaces visible: open mode/admin, own creation, space grant, or path to a visible project
CREATE OR REPLACE FUNCTION public.project_space_visible_ids()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT s.id FROM public.project_spaces s
   WHERE public.is_workspace_member(s.workspace_id, auth.uid())
     AND (
       NOT COALESCE((SELECT x.private_projects FROM public.project_access_settings x WHERE x.workspace_id = s.workspace_id), false)
       OR public.is_workspace_admin_v2(s.workspace_id, auth.uid())
       OR s.created_by = auth.uid()
     )
  UNION
  SELECT g.space_id FROM public.project_my_space_grants() g
  UNION
  SELECT p.space_id FROM public.projects p WHERE p.space_id IS NOT NULL AND p.id IN (SELECT public.project_visible_ids())
$$;

CREATE OR REPLACE FUNCTION public.project_space_manageable_ids()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT s.id FROM public.project_spaces s
   WHERE public.is_workspace_member(s.workspace_id, auth.uid())
     AND (
       NOT COALESCE((SELECT x.private_projects FROM public.project_access_settings x WHERE x.workspace_id = s.workspace_id), false)
       OR public.is_workspace_admin_v2(s.workspace_id, auth.uid())
     )
  UNION
  SELECT g.space_id FROM public.project_my_space_grants() g WHERE g.role = 'manager'
$$;

REVOKE EXECUTE ON FUNCTION public.project_my_space_grants(), public.project_space_visible_ids(), public.project_space_manageable_ids() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.project_my_space_grants(), public.project_space_visible_ids(), public.project_space_manageable_ids() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.project_space_creator_as_manager()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND public.is_workspace_member(NEW.workspace_id, auth.uid()) THEN
    INSERT INTO public.project_space_access(workspace_id, space_id, user_id, role_in_project)
    VALUES (NEW.workspace_id, NEW.id, auth.uid(), 'manager')
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER project_space_creator_as_manager AFTER INSERT ON public.project_spaces
FOR EACH ROW EXECUTE FUNCTION public.project_space_creator_as_manager();

ALTER TABLE public.project_space_access ENABLE ROW LEVEL SECURITY;

CREATE POLICY psa_select ON public.project_space_access FOR SELECT TO authenticated
  USING (space_id IN (SELECT public.project_space_visible_ids()));
CREATE POLICY psa_insert ON public.project_space_access FOR INSERT TO authenticated
  WITH CHECK (space_id IN (SELECT public.project_space_manageable_ids()) AND public.work_row_access('techprojects.members', to_jsonb(project_space_access.*), 'manage'));
CREATE POLICY psa_update ON public.project_space_access FOR UPDATE TO authenticated
  USING (space_id IN (SELECT public.project_space_manageable_ids()) AND public.work_row_access('techprojects.members', to_jsonb(project_space_access.*), 'manage'))
  WITH CHECK (space_id IN (SELECT public.project_space_manageable_ids()));
CREATE POLICY psa_delete ON public.project_space_access FOR DELETE TO authenticated
  USING (space_id IN (SELECT public.project_space_manageable_ids()) AND public.work_row_access('techprojects.members', to_jsonb(project_space_access.*), 'manage'));
CREATE POLICY psa_ro ON public.project_space_access AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.is_read_only_view()) WITH CHECK (NOT public.is_read_only_view());

CREATE POLICY priv_select ON public.project_spaces AS RESTRICTIVE FOR SELECT TO authenticated
  USING (id IN (SELECT public.project_space_visible_ids()));
CREATE POLICY priv_update ON public.project_spaces AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (id IN (SELECT public.project_space_manageable_ids()));
CREATE POLICY priv_delete ON public.project_spaces AS RESTRICTIVE FOR DELETE TO authenticated
  USING (id IN (SELECT public.project_space_manageable_ids()));