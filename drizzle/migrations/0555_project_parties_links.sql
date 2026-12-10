-- Free-text reasons are internal audit material, not project-view metadata.
CREATE TABLE public.project_reference_notes(
 reference_event_id uuid PRIMARY KEY REFERENCES public.project_reference_events(id) ON DELETE CASCADE,
 workspace_id uuid NOT NULL REFERENCES public.workspaces(id),
 reason text NOT NULL
);
ALTER TABLE public.project_reference_notes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.project_reference_notes FROM PUBLIC,anon,authenticated;
-- Explicit party links only: no inferred association, no propagation to contracts or money.
-- Compatibility reads all linked deal identities privately; caller must be able to update
-- the project. A hidden sales row must never make an incompatible company appear safe.
CREATE FUNCTION public.project_party_links_compatible(p_project uuid,p_company uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF NOT work_record_access('techprojects.projects',p_project,'update') THEN
  RAISE EXCEPTION 'Projeto indisponível.' USING ERRCODE='42501'; END IF;
 RETURN NOT EXISTS(SELECT 1 FROM deals d WHERE d.company_id IS DISTINCT FROM p_company
  AND(d.id=(SELECT deal_id FROM projects WHERE id=p_project)
   OR EXISTS(SELECT 1 FROM project_deal_links l WHERE l.project_id=p_project AND l.deal_id=d.id)));
END $$;
REVOKE ALL ON FUNCTION public.project_party_links_compatible(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.project_party_links_compatible(uuid,uuid) TO authenticated;

CREATE FUNCTION public.project_update_parties(p_project uuid,p_company uuid,p_contact uuid,p_expected_company uuid,p_expected_contact uuid,p_reason text)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE w uuid; p record; c record; BEGIN
 w:=work_area_authorize('techprojects.projects','update',p_project);
 IF is_read_only_view() THEN RAISE EXCEPTION 'Sessão somente leitura.' USING ERRCODE='42501'; END IF;
 IF length(trim(coalesce(p_reason,'')))<5 OR length(p_reason)>1000 THEN RAISE EXCEPTION 'Informe o motivo do vínculo.' USING ERRCODE='22023'; END IF;
 SELECT id,workspace_id,company_id,client_contact_id,contract_id INTO p FROM projects WHERE id=p_project FOR UPDATE;
 IF p.id IS NULL OR p.workspace_id IS DISTINCT FROM w THEN RAISE EXCEPTION 'Projeto indisponível.' USING ERRCODE='42501'; END IF;
 IF (p.company_id,p.client_contact_id) IS DISTINCT FROM (p_expected_company,p_expected_contact) THEN
  RAISE EXCEPTION 'Os vínculos mudaram. Recarregue antes de salvar.' USING ERRCODE='40001'; END IF;
 IF p_company IS NOT NULL AND NOT EXISTS(SELECT 1 FROM companies WHERE id=p_company AND workspace_id=w) THEN
  RAISE EXCEPTION 'Empresa indisponível.' USING ERRCODE='42501'; END IF;
 IF p_contact IS NOT NULL AND (p_company IS NULL OR NOT EXISTS(SELECT 1 FROM contacts WHERE id=p_contact AND workspace_id=w AND company_id=p_company)) THEN
  RAISE EXCEPTION 'Contato indisponível ou de outra empresa.' USING ERRCODE='42501'; END IF;
 IF p.contract_id IS NOT NULL THEN
  SELECT id,counterparty_company_id INTO c FROM contracts WHERE id=p.contract_id AND workspace_id=w;
  IF c.id IS NULL OR c.counterparty_company_id IS DISTINCT FROM p_company THEN
   RAISE EXCEPTION 'Preserve a empresa do contrato vinculado. A troca de origem exige regularização específica.' USING ERRCODE='23514'; END IF;
 END IF;
 IF NOT project_party_links_compatible(p_project,p_company) THEN
  RAISE EXCEPTION 'A empresa difere do negócio vinculado. Revise a origem antes de continuar.' USING ERRCODE='23514'; END IF;
 PERFORM set_config('app.project_reference_reason',p_reason,true);
 UPDATE projects SET company_id=p_company,client_contact_id=p_contact WHERE id=p_project;
 RETURN p_project;
END $$;
REVOKE ALL ON FUNCTION public.project_update_parties(uuid,uuid,uuid,uuid,uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.project_update_parties(uuid,uuid,uuid,uuid,uuid,text) TO authenticated;

-- Capture both existing reference operations and explicit company/contact decisions.
CREATE OR REPLACE FUNCTION public.project_reference_audit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE before_links jsonb;after_links jsonb;resource text;canonical_batch uuid;reference_event uuid;note text;BEGIN
 IF auth.uid() IS NULL THEN RETURN NEW;END IF;
 IF TG_TABLE_NAME='projects' THEN
  resource:='techprojects.projects';
  before_links:=jsonb_build_object('contract_id',OLD.contract_id,'service_id',OLD.service_id,'company_id',OLD.company_id,'client_contact_id',OLD.client_contact_id);
  after_links:=jsonb_build_object('contract_id',NEW.contract_id,'service_id',NEW.service_id,'company_id',NEW.company_id,'client_contact_id',NEW.client_contact_id);
 ELSE
  resource:='techprojects.lists';
  before_links:=jsonb_build_object('project_id',OLD.project_id);
  after_links:=jsonb_build_object('project_id',NEW.project_id);
 END IF;
 -- Confirmed manual company choices share the canonical reconciliation history. The
 -- existing backfill paths retain their own journal and are never double-recorded.
 IF TG_TABLE_NAME='projects' THEN
 IF OLD.company_id IS DISTINCT FROM NEW.company_id
  AND nullif(current_setting('app.project_reference_reason',true),'') IS NOT NULL
  AND coalesce(current_setting('app.project_link_backfill',true),'')<>'on' THEN
  note:=current_setting('app.project_reference_reason',true);
  INSERT INTO project_link_batches(workspace_id,kind,actor,counts)
  VALUES(NEW.workspace_id,'confirm_suggestion',auth.uid(),jsonb_build_object('confirmed',1,'rows_linked',1)) RETURNING id INTO canonical_batch;
  INSERT INTO project_link_changes(workspace_id,batch_id,target_table,target_id,field,subject_id,old_value,new_value,criterion,provider,evidence,actor)
  VALUES(NEW.workspace_id,canonical_batch,'projects',NEW.id,'company_id',NEW.id,OLD.company_id,NEW.company_id,'confirmed_suggestion','user',jsonb_build_object('source','project_reference_form','explicit_confirmation',true,'note',note),auth.uid());
  INSERT INTO project_link_review_rows(batch_id,workspace_id,target_id,kind,before_values,after_values,after_xmin)
  VALUES(canonical_batch,NEW.workspace_id,NEW.id,'company',jsonb_build_object('company_id',OLD.company_id),jsonb_build_object('company_id',NEW.company_id),(SELECT xmin::text FROM projects WHERE id=NEW.id));
 END IF;
 END IF;
 IF before_links IS DISTINCT FROM after_links THEN
  INSERT INTO project_reference_events(workspace_id,resource,record_id,actor_id,before_links,after_links)
  VALUES(NEW.workspace_id,resource,NEW.id,auth.uid(),before_links,after_links) RETURNING id INTO reference_event;
  note:=nullif(current_setting('app.project_reference_reason',true),'');
  IF note IS NOT NULL THEN
   INSERT INTO project_reference_notes(reference_event_id,workspace_id,reason) VALUES(reference_event,NEW.workspace_id,note);
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER project_party_reference_audit AFTER UPDATE OF company_id,client_contact_id ON public.projects
 FOR EACH ROW WHEN(OLD.company_id IS DISTINCT FROM NEW.company_id OR OLD.client_contact_id IS DISTINCT FROM NEW.client_contact_id)
 EXECUTE FUNCTION public.project_reference_audit();
