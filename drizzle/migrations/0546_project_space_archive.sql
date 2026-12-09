ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS archived_at timestamptz, ADD COLUMN IF NOT EXISTS archived_by uuid;
ALTER TABLE public.project_spaces ADD COLUMN IF NOT EXISTS archived_by uuid;
GRANT SELECT (archived_at, archived_by) ON public.projects TO authenticated;
GRANT UPDATE (archived_at, archived_by) ON public.projects TO authenticated;
GRANT ALL ON public.projects TO service_role;
CREATE INDEX IF NOT EXISTS projects_ws_active_idx ON public.projects (workspace_id) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS project_spaces_ws_active_idx ON public.project_spaces (workspace_id) WHERE archived_at IS NULL;

CREATE OR REPLACE FUNCTION public.project_is_archived(_project_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.projects p
    LEFT JOIN public.project_spaces s ON s.id = p.space_id
    WHERE p.id = _project_id AND (p.archived_at IS NOT NULL OR s.archived_at IS NOT NULL)
  )
$$;
REVOKE EXECUTE ON FUNCTION public.project_is_archived(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.project_is_archived(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.project_archived_insert_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF coalesce(auth.role(), '') = 'authenticated' AND public.project_is_archived(NEW.project_id) THEN
    RAISE EXCEPTION 'Projeto arquivado: restaure o projeto (ou o espaço) para registrar tarefas ou horas.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS project_tasks_archived_guard ON public.project_tasks;
CREATE TRIGGER project_tasks_archived_guard BEFORE INSERT ON public.project_tasks
  FOR EACH ROW EXECUTE FUNCTION public.project_archived_insert_guard();
DROP TRIGGER IF EXISTS project_time_entries_archived_guard ON public.project_time_entries;
CREATE TRIGGER project_time_entries_archived_guard BEFORE INSERT ON public.project_time_entries
  FOR EACH ROW EXECUTE FUNCTION public.project_archived_insert_guard();

CREATE OR REPLACE FUNCTION public.project_archive_audit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.archived_at IS DISTINCT FROM OLD.archived_at THEN
    IF NEW.archived_at IS NOT NULL THEN NEW.archived_by := auth.uid(); ELSE NEW.archived_by := NULL; END IF;
    INSERT INTO public.access_audit_log(workspace_id, actor_id, action, entity_type, entity_id, details)
    VALUES (NEW.workspace_id, auth.uid(),
      CASE WHEN NEW.archived_at IS NULL THEN 'restored' ELSE 'archived' END,
      TG_TABLE_NAME, NEW.id, jsonb_build_object('name', NEW.name));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS projects_archive_audit ON public.projects;
CREATE TRIGGER projects_archive_audit BEFORE UPDATE OF archived_at ON public.projects
  FOR EACH ROW EXECUTE FUNCTION public.project_archive_audit();
DROP TRIGGER IF EXISTS project_spaces_archive_audit ON public.project_spaces;
CREATE TRIGGER project_spaces_archive_audit BEFORE UPDATE OF archived_at ON public.project_spaces
  FOR EACH ROW EXECUTE FUNCTION public.project_archive_audit();