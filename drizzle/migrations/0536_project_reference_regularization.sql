-- Explicit, caller-authorized regularization only. No data backfill, billing or automatic links.
CREATE TABLE public.project_reference_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
 resource text NOT NULL CHECK(resource IN('techprojects.projects','techprojects.lists')),
 record_id uuid NOT NULL,
 actor_id uuid NOT NULL,
 before_links jsonb NOT NULL,
 after_links jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.project_reference_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.project_reference_events FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.project_reference_events TO authenticated;
CREATE POLICY project_reference_events_view ON public.project_reference_events FOR SELECT TO authenticated
 USING(work_record_access(resource,record_id,'view'));

CREATE FUNCTION public.project_reference_audit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE before_links jsonb;after_links jsonb;resource text;BEGIN
 IF auth.uid() IS NULL THEN RETURN NEW;END IF;
 IF TG_TABLE_NAME='projects' THEN
  resource:='techprojects.projects';
  before_links:=jsonb_build_object('contract_id',OLD.contract_id,'service_id',OLD.service_id);
  after_links:=jsonb_build_object('contract_id',NEW.contract_id,'service_id',NEW.service_id);
 ELSE
  resource:='techprojects.lists';
  before_links:=jsonb_build_object('project_id',OLD.project_id);
  after_links:=jsonb_build_object('project_id',NEW.project_id);
 END IF;
 IF before_links IS DISTINCT FROM after_links THEN
  INSERT INTO project_reference_events(workspace_id,resource,record_id,actor_id,before_links,after_links)
  VALUES(NEW.workspace_id,resource,NEW.id,auth.uid(),before_links,after_links);
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.project_reference_audit() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER project_reference_audit AFTER UPDATE OF contract_id,service_id ON public.projects
 FOR EACH ROW EXECUTE FUNCTION public.project_reference_audit();
CREATE TRIGGER project_list_reference_audit AFTER UPDATE OF project_id ON public.project_lists
 FOR EACH ROW EXECUTE FUNCTION public.project_reference_audit();

-- Invoker reads preserve reference RLS and avoid columns with protected commercial/cost data.
CREATE FUNCTION public.project_reference_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE c record;s record;BEGIN
 IF NEW.contract_id IS NOT NULL THEN
  SELECT id,workspace_id,role,counterparty_company_id INTO c FROM contracts WHERE id=NEW.contract_id;
  IF c.id IS NULL OR c.workspace_id IS DISTINCT FROM NEW.workspace_id THEN
   RAISE EXCEPTION 'Contrato indisponível ou de outro workspace.' USING ERRCODE='42501';END IF;
  IF c.role IS DISTINCT FROM NEW.role THEN
   RAISE EXCEPTION 'O contrato principal deve ter o mesmo papel do projeto. Compras de uma entrega de venda usam o rateio de compras.' USING ERRCODE='23514';END IF;
  IF NEW.company_id IS NOT NULL AND c.counterparty_company_id IS DISTINCT FROM NEW.company_id THEN
   RAISE EXCEPTION 'A empresa do contrato difere da empresa canônica do projeto.' USING ERRCODE='23514';END IF;
 END IF;
 IF NEW.service_id IS NOT NULL THEN
  SELECT id,workspace_id,contract_id,role INTO s FROM services WHERE id=NEW.service_id;
  IF s.id IS NULL OR s.workspace_id IS DISTINCT FROM NEW.workspace_id THEN
   RAISE EXCEPTION 'Serviço indisponível ou de outro workspace.' USING ERRCODE='42501';END IF;
  IF s.role IS DISTINCT FROM NEW.role OR s.contract_id IS DISTINCT FROM NEW.contract_id THEN
   RAISE EXCEPTION 'Serviço e contrato devem representar o mesmo papel e vínculo.' USING ERRCODE='23514';END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.project_reference_guard() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER project_reference_guard BEFORE UPDATE OF contract_id,service_id ON public.projects
 FOR EACH ROW WHEN(OLD.contract_id IS DISTINCT FROM NEW.contract_id OR OLD.service_id IS DISTINCT FROM NEW.service_id)
 EXECUTE FUNCTION public.project_reference_guard();

CREATE FUNCTION public.project_regularize_references(p_project uuid,p_contract uuid,p_service uuid,p_expected_contract uuid,p_expected_service uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE p record;w uuid;BEGIN
 w:=work_area_authorize('techprojects.projects','update',p_project);
 IF is_read_only_view() THEN RAISE EXCEPTION 'Sessão somente leitura.' USING ERRCODE='42501';END IF;
 SELECT id,workspace_id,contract_id,service_id INTO p FROM projects WHERE id=p_project FOR UPDATE;
 IF p.id IS NULL OR p.workspace_id IS DISTINCT FROM w THEN RAISE EXCEPTION 'Projeto indisponível.' USING ERRCODE='42501';END IF;
 IF (p.contract_id,p.service_id) IS DISTINCT FROM (p_expected_contract,p_expected_service) THEN
  RAISE EXCEPTION 'Os vínculos mudaram. Recarregue antes de salvar.' USING ERRCODE='40001';END IF;
 IF (p.contract_id IS NOT NULL AND p_contract IS DISTINCT FROM p.contract_id)
  OR(p.service_id IS NOT NULL AND p_service IS DISTINCT FROM p.service_id) THEN
  RAISE EXCEPTION 'Esta ação apenas completa vínculos ausentes; não substitui o histórico.' USING ERRCODE='23514';END IF;
 UPDATE projects SET contract_id=p_contract,service_id=p_service WHERE id=p_project;
 RETURN p_project;
END $$;
REVOKE ALL ON FUNCTION public.project_regularize_references(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.project_regularize_references(uuid,uuid,uuid,uuid,uuid) TO authenticated;

-- Lists may gain a missing project; existing tasks are never transferred by changing a header.
CREATE FUNCTION public.project_list_reference_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF OLD.project_id IS NOT NULL OR EXISTS(SELECT 1 FROM project_tasks WHERE list_id=NEW.id) THEN
  RAISE EXCEPTION 'Só uma lista sem projeto e sem tarefas pode receber este vínculo. Nenhuma tarefa será movida.' USING ERRCODE='23514';END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.project_list_reference_guard() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER project_list_reference_guard BEFORE UPDATE OF project_id ON public.project_lists
 FOR EACH ROW WHEN(OLD.project_id IS DISTINCT FROM NEW.project_id)
 EXECUTE FUNCTION public.project_list_reference_guard();

-- Serialize task creation with header linking; no concurrent mismatched project/list pair.
CREATE FUNCTION public.project_task_list_reference_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE p uuid;BEGIN
 IF TG_OP='UPDATE' AND (OLD.list_id,OLD.project_id) IS NOT DISTINCT FROM (NEW.list_id,NEW.project_id) THEN
  RETURN NEW;END IF;
 IF NEW.list_id IS NULL THEN RETURN NEW;END IF;
 SELECT project_id INTO p FROM project_lists WHERE id=NEW.list_id AND workspace_id=NEW.workspace_id FOR SHARE;
 IF p IS NULL OR p IS DISTINCT FROM NEW.project_id THEN
  RAISE EXCEPTION 'A tarefa deve usar o projeto vinculado à lista.' USING ERRCODE='23514';END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.project_task_list_reference_guard() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER project_task_list_reference_guard BEFORE INSERT OR UPDATE OF list_id,project_id ON public.project_tasks
 FOR EACH ROW EXECUTE FUNCTION public.project_task_list_reference_guard();

CREATE FUNCTION public.project_list_link_project(p_list uuid,p_project uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE l record;p record;w uuid;BEGIN
 w:=work_area_authorize('techprojects.lists','update',p_list);
 IF is_read_only_view() THEN RAISE EXCEPTION 'Sessão somente leitura.' USING ERRCODE='42501';END IF;
 SELECT id,workspace_id,project_id INTO l FROM project_lists WHERE id=p_list FOR UPDATE;
 IF l.id IS NULL OR l.workspace_id IS DISTINCT FROM w THEN RAISE EXCEPTION 'Lista indisponível.' USING ERRCODE='42501';END IF;
 PERFORM work_area_authorize('techprojects.projects','view',p_project);
 SELECT id,workspace_id INTO p FROM projects WHERE id=p_project;
 IF p.id IS NULL OR p.workspace_id IS DISTINCT FROM w THEN RAISE EXCEPTION 'Projeto indisponível.' USING ERRCODE='42501';END IF;
 IF l.project_id=p_project THEN RETURN p_list;END IF;
 UPDATE project_lists SET project_id=p_project WHERE id=p_list;
 RETURN p_list;
END $$;
REVOKE ALL ON FUNCTION public.project_list_link_project(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.project_list_link_project(uuid,uuid) TO authenticated;
