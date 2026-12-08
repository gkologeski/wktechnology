CREATE TABLE public.project_group_access (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  group_id uuid NOT NULL REFERENCES public.user_groups(id) ON DELETE CASCADE,
  role_in_project public.project_member_role NOT NULL DEFAULT 'viewer',
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, group_id)
);
CREATE INDEX project_group_access_group_idx ON public.project_group_access(group_id);

CREATE TABLE public.project_access_settings (
  workspace_id uuid PRIMARY KEY REFERENCES public.workspaces(id) ON DELETE CASCADE,
  private_projects boolean NOT NULL DEFAULT false,
  updated_by uuid DEFAULT auth.uid(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.project_group_access TO authenticated;
GRANT ALL ON public.project_group_access TO service_role;
GRANT SELECT ON public.project_access_settings TO authenticated;
GRANT ALL ON public.project_access_settings TO service_role;

CREATE INDEX IF NOT EXISTS project_members_user_project_idx ON public.project_members(user_id, project_id);
CREATE INDEX IF NOT EXISTS user_group_members_user_idx ON public.user_group_members(user_id, group_id);

-- Guard: group and project must belong to same workspace
CREATE OR REPLACE FUNCTION public.project_group_access_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  SELECT p.workspace_id INTO NEW.workspace_id FROM public.projects p WHERE p.id = NEW.project_id;
  IF NEW.workspace_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.user_groups g WHERE g.id = NEW.group_id AND g.workspace_id = NEW.workspace_id) THEN
    RAISE EXCEPTION 'Grupo e projeto precisam ser do mesmo workspace.' USING ERRCODE = '42501';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER project_group_access_guard BEFORE INSERT OR UPDATE ON public.project_group_access
FOR EACH ROW EXECUTE FUNCTION public.project_group_access_guard();

-- Role rank helper
CREATE OR REPLACE FUNCTION public.project_role_rank(r text) RETURNS int LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE r WHEN 'admin' THEN 4 WHEN 'manager' THEN 3 WHEN 'contributor' THEN 2 WHEN 'viewer' THEN 1 ELSE 0 END
$$;

-- Effective role of the current user on a project: admin | manager | contributor | viewer | NULL
CREATE OR REPLACE FUNCTION public.project_access_role(p_project uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH pr AS (SELECT id, workspace_id FROM public.projects WHERE id = p_project),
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
      ) x ORDER BY public.project_role_rank(r) DESC LIMIT 1)
  END
$$;

-- Projects the current user may see (respects workspace switch)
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
$$;

-- Projects where the current user may write content (contributor+), or all visible when private mode off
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
$$;

-- Projects where the current user may manage access/settings (manager or admin), or all when private mode off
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
$$;

REVOKE EXECUTE ON FUNCTION public.project_access_role(uuid), public.project_visible_ids(), public.project_writable_ids(), public.project_manageable_ids() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.project_access_role(uuid), public.project_visible_ids(), public.project_writable_ids(), public.project_manageable_ids() TO authenticated, service_role;

-- Creator becomes manager
CREATE OR REPLACE FUNCTION public.project_creator_as_manager()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND public.is_workspace_member(NEW.workspace_id, auth.uid()) THEN
    INSERT INTO public.project_members(workspace_id, project_id, user_id, role_in_project)
    VALUES (NEW.workspace_id, NEW.id, auth.uid(), 'manager')
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER project_creator_as_manager AFTER INSERT ON public.projects
FOR EACH ROW EXECUTE FUNCTION public.project_creator_as_manager();

ALTER TABLE public.project_group_access ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_access_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY pga_select ON public.project_group_access FOR SELECT TO authenticated
  USING (project_id IN (SELECT public.project_visible_ids()));
CREATE POLICY pga_insert ON public.project_group_access FOR INSERT TO authenticated
  WITH CHECK (project_id IN (SELECT public.project_manageable_ids()) AND public.work_row_access('techprojects.members', to_jsonb(project_group_access.*), 'manage'));
CREATE POLICY pga_update ON public.project_group_access FOR UPDATE TO authenticated
  USING (project_id IN (SELECT public.project_manageable_ids()) AND public.work_row_access('techprojects.members', to_jsonb(project_group_access.*), 'manage'))
  WITH CHECK (project_id IN (SELECT public.project_manageable_ids()));
CREATE POLICY pga_delete ON public.project_group_access FOR DELETE TO authenticated
  USING (project_id IN (SELECT public.project_manageable_ids()) AND public.work_row_access('techprojects.members', to_jsonb(project_group_access.*), 'manage'));
CREATE POLICY pga_ro ON public.project_group_access AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.is_read_only_view()) WITH CHECK (NOT public.is_read_only_view());

CREATE POLICY pas_select ON public.project_access_settings FOR SELECT TO authenticated
  USING (public.is_workspace_member(workspace_id, auth.uid()));

-- Restrictive layers (no effect while private_projects is off)
CREATE POLICY priv_select ON public.projects AS RESTRICTIVE FOR SELECT TO authenticated
  USING (id IN (SELECT public.project_visible_ids()));
CREATE POLICY priv_update ON public.projects AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (id IN (SELECT public.project_manageable_ids()));
CREATE POLICY priv_delete ON public.projects AS RESTRICTIVE FOR DELETE TO authenticated
  USING (id IN (SELECT public.project_manageable_ids()));

CREATE POLICY priv_select ON public.project_lists AS RESTRICTIVE FOR SELECT TO authenticated
  USING (project_id IN (SELECT public.project_visible_ids()));
CREATE POLICY priv_insert ON public.project_lists AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (project_id IN (SELECT public.project_writable_ids()));
CREATE POLICY priv_update ON public.project_lists AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (project_id IN (SELECT public.project_writable_ids()));
CREATE POLICY priv_delete ON public.project_lists AS RESTRICTIVE FOR DELETE TO authenticated
  USING (project_id IN (SELECT public.project_writable_ids()));

CREATE POLICY priv_select ON public.project_tasks AS RESTRICTIVE FOR SELECT TO authenticated
  USING (project_id IN (SELECT public.project_visible_ids()));
CREATE POLICY priv_insert ON public.project_tasks AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (project_id IN (SELECT public.project_writable_ids()));
CREATE POLICY priv_update ON public.project_tasks AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (project_id IN (SELECT public.project_writable_ids()));
CREATE POLICY priv_delete ON public.project_tasks AS RESTRICTIVE FOR DELETE TO authenticated
  USING (project_id IN (SELECT public.project_writable_ids()));

CREATE POLICY priv_select ON public.project_task_comments AS RESTRICTIVE FOR SELECT TO authenticated
  USING (task_id IN (SELECT t.id FROM public.project_tasks t WHERE t.project_id IN (SELECT public.project_visible_ids())));
CREATE POLICY priv_insert ON public.project_task_comments AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (task_id IN (SELECT t.id FROM public.project_tasks t WHERE t.project_id IN (SELECT public.project_writable_ids())));

CREATE POLICY priv_select ON public.project_time_entries AS RESTRICTIVE FOR SELECT TO authenticated
  USING (project_id IS NULL OR project_id IN (SELECT public.project_visible_ids()));
CREATE POLICY priv_insert ON public.project_time_entries AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (project_id IS NULL OR project_id IN (SELECT public.project_writable_ids()));
CREATE POLICY priv_update ON public.project_time_entries AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (project_id IS NULL OR project_id IN (SELECT public.project_writable_ids()));

CREATE POLICY priv_select ON public.project_members AS RESTRICTIVE FOR SELECT TO authenticated
  USING (project_id IN (SELECT public.project_visible_ids()));
CREATE POLICY priv_insert ON public.project_members AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (project_id IN (SELECT public.project_manageable_ids()));
CREATE POLICY priv_update ON public.project_members AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (project_id IN (SELECT public.project_manageable_ids()));
CREATE POLICY priv_delete ON public.project_members AS RESTRICTIVE FOR DELETE TO authenticated
  USING (project_id IN (SELECT public.project_manageable_ids()));