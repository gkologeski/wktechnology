-- Package 8: private technical provenance, truthful commercial authorship and immutable revisions.
-- No role/package grants, financial payloads, historical backfill or public document fields.
ALTER TABLE public.deal_technical_scope_requests ADD COLUMN parent_request_id uuid REFERENCES public.deal_technical_scope_requests(id);
CREATE INDEX technical_scope_parent_idx ON public.deal_technical_scope_requests(workspace_id,parent_request_id) WHERE parent_request_id IS NOT NULL;

CREATE TABLE public.proposal_technical_scope_authorship(
 proposal_id uuid PRIMARY KEY REFERENCES public.proposals(id) DEFERRABLE INITIALLY DEFERRED,
 workspace_id uuid NOT NULL REFERENCES public.workspaces(id),proposal_version integer NOT NULL,
 state text NOT NULL CHECK(state IN('commercial','technical','requires_review')),
 actor_id uuid NOT NULL REFERENCES public.profiles(id),actor_name text NOT NULL,
 source_author_kind text NOT NULL CHECK(source_author_kind IN('commercial','technical')),
 source_actor_name text,request_id uuid REFERENCES public.deal_technical_scope_requests(id),response_version integer,
 reviewed_scope jsonb,source_items jsonb,changed_fields jsonb NOT NULL DEFAULT '[]',reason text,
 updated_at timestamptz NOT NULL DEFAULT now(),CHECK((request_id IS NULL)=(response_version IS NULL))
);
CREATE TABLE public.proposal_technical_scope_changes(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),proposal_id uuid NOT NULL REFERENCES public.proposals(id) DEFERRABLE INITIALLY DEFERRED,
 workspace_id uuid NOT NULL REFERENCES public.workspaces(id),proposal_version integer NOT NULL,
 actor_id uuid NOT NULL REFERENCES public.profiles(id),actor_name text NOT NULL,
 action text NOT NULL CHECK(action IN('commercial_authored','response_applied','technical_changed','commercial_completed','commercial_edited')),
 state text NOT NULL CHECK(state IN('commercial','technical','requires_review')),
 request_id uuid REFERENCES public.deal_technical_scope_requests(id),response_version integer,
 source_author_kind text NOT NULL,source_actor_name text,changed_fields jsonb NOT NULL,reason text,
 created_at timestamptz NOT NULL DEFAULT now()
);
-- A transaction-private handoff is not evidence of a persisted proposal.
-- AFTER ROW capture is the only writer of authoritative provenance/history.
CREATE TABLE public.proposal_technical_scope_pending(
 transaction_id bigint NOT NULL,proposal_id uuid NOT NULL,actor_id uuid NOT NULL,
 row_fingerprint text NOT NULL,payload jsonb NOT NULL,action text NOT NULL,
 PRIMARY KEY(transaction_id,proposal_id)
);
REVOKE ALL ON public.proposal_technical_scope_pending FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE public.proposal_technical_scope_pending ENABLE ROW LEVEL SECURITY;
CREATE INDEX proposal_technical_scope_changes_idx ON public.proposal_technical_scope_changes(workspace_id,proposal_id,created_at DESC,id);
REVOKE ALL ON public.proposal_technical_scope_authorship,public.proposal_technical_scope_changes FROM PUBLIC,anon,authenticated,service_role;
-- Managed environments may grant new public tables to the sandbox worker by
-- default. These private ledgers are not part of that service's boundary.
-- Do not alter workspace/global defaults or any pre-existing table ACL.
DO $$BEGIN
 IF EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='sandbox_exec') THEN
  REVOKE ALL ON TABLE public.proposal_technical_scope_authorship,public.proposal_technical_scope_changes,public.proposal_technical_scope_pending FROM sandbox_exec;
 END IF;
END $$;

ALTER TABLE public.proposal_technical_scope_authorship ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.proposal_technical_scope_changes ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER proposal_technical_scope_changes_immutable BEFORE UPDATE OR DELETE ON public.proposal_technical_scope_changes FOR EACH ROW EXECUTE FUNCTION public.deal_technical_scope_immutable();

CREATE FUNCTION public.proposal_technical_scope_material(s jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $$
 SELECT CASE WHEN jsonb_typeof(s)='object' THEN jsonb_build_object('general',s->'general','services',coalesce((SELECT jsonb_agg(value-'name' ORDER BY value->>'id') FROM jsonb_array_elements(s->'services')),'[]'::jsonb)) ELSE NULL END
$$;
CREATE FUNCTION public.proposal_technical_scope_changed(a jsonb,b jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $$
 SELECT CASE WHEN a IS NOT DISTINCT FROM b THEN '[]'::jsonb ELSE
 (CASE WHEN a->'general' IS DISTINCT FROM b->'general' THEN '["Escopo técnico geral"]'::jsonb ELSE '[]'::jsonb END)||
 (CASE WHEN a->'services' IS DISTINCT FROM b->'services' THEN '["Detalhamento técnico dos serviços"]'::jsonb ELSE '[]'::jsonb END) END
$$;
CREATE FUNCTION public.proposal_technical_scope_items(a jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $$SELECT coalesce(jsonb_agg(jsonb_build_object('id',value->'id','quantity',value->'quantity','unit',value->'unit','service_catalog_id',value->'service_catalog_id') ORDER BY value->>'id'),'[]'::jsonb) FROM jsonb_array_elements(a)$$;

-- Reads the actual caller's restrictive proposal RLS, even from a private ledger RPC.
CREATE FUNCTION public.proposal_technical_scope_source(p_proposal uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c jsonb:=public.work_access_context();r record;BEGIN
 IF auth.uid() IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' OR c->>'workspace' IS NULL THEN RAISE EXCEPTION 'Proposta indisponível.' USING ERRCODE='42501';END IF;
 SELECT id,workspace_id,deal_id,quote_id,variables,locked,status INTO r FROM public.proposals WHERE id=p_proposal AND workspace_id=(c->>'workspace')::uuid;
 IF NOT FOUND OR NOT public.sales_record_access('proposals',p_proposal,'view') THEN RAISE EXCEPTION 'Proposta indisponível.' USING ERRCODE='42501';END IF;
 RETURN jsonb_build_object('dealId',r.deal_id,'quoteId',r.quote_id,'scope',public.proposal_service_scope_public(r.variables->'service_scope'),'sealed',r.locked OR r.status::text IN('sent','accepted','rejected'));
END $$;
REVOKE ALL ON FUNCTION public.proposal_technical_scope_source(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT techerp_technical_scope_reader TO CURRENT_USER WITH SET TRUE;
GRANT USAGE,CREATE ON SCHEMA public TO techerp_technical_scope_reader;
ALTER FUNCTION public.proposal_technical_scope_source(uuid) OWNER TO techerp_technical_scope_reader;
DO $$DECLARE installer name:=current_user;BEGIN
 SET LOCAL ROLE techerp_technical_scope_reader;
 EXECUTE format('GRANT EXECUTE ON FUNCTION public.proposal_technical_scope_source(uuid) TO %I',installer);
 EXECUTE format('SET LOCAL ROLE %I',installer);
END $$;
REVOKE CREATE ON SCHEMA public FROM techerp_technical_scope_reader;
GRANT techerp_technical_scope_reader TO CURRENT_USER WITH SET FALSE;

CREATE FUNCTION public.proposal_technical_scope_review(p_proposal uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c jsonb:=public.work_access_context();src jsonb;current_items jsonb;a public.proposal_technical_scope_authorship;result_state text;fields jsonb;BEGIN
 src:=public.proposal_technical_scope_source(p_proposal);
 SELECT * INTO a FROM public.proposal_technical_scope_authorship WHERE proposal_id=p_proposal AND workspace_id=(c->>'workspace')::uuid;
 IF NOT FOUND THEN RETURN NULL;END IF;
 result_state:=a.state;fields:=a.changed_fields;
 IF a.source_author_kind='technical' AND a.state<>'commercial' AND NOT coalesce((src->>'sealed')::boolean,false) THEN
  fields:=public.proposal_technical_scope_changed(public.proposal_technical_scope_material(a.reviewed_scope),public.proposal_technical_scope_material(src->'scope'));
  BEGIN
   current_items:=public.deal_technical_scope_origin(c,(src->>'dealId')::uuid,(src->>'quoteId')::uuid,p_proposal)->'items';
   IF public.proposal_technical_scope_items(current_items) IS DISTINCT FROM public.proposal_technical_scope_items(a.source_items) THEN fields:=fields||'["Quantidades, unidades ou itens da origem"]'::jsonb;END IF;
  EXCEPTION WHEN insufficient_privilege THEN fields:=fields||'["Origem técnica indisponível para conferência"]'::jsonb;END;
  IF fields<>'[]'::jsonb THEN result_state:='requires_review';END IF;
 END IF;
 IF a.request_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.deal_technical_scope_requests r WHERE r.id=a.request_id AND public.deal_technical_scope_commercial(c,r.deal_id,'view',r.requested_by)) THEN
  RETURN jsonb_build_object('state',result_state,'actorName',a.actor_name,'authorKind',a.source_author_kind,'sourceActorName',NULL,'requestId',NULL,'responseVersion',NULL,'reviewedScope',NULL,'updatedAt',a.updated_at,'changedFields',CASE WHEN result_state='requires_review' THEN '["Revisão técnica pendente; consulte um responsável habilitado"]'::jsonb ELSE '[]'::jsonb END);
 END IF;
 RETURN jsonb_build_object('state',result_state,'actorName',a.actor_name,'authorKind',a.source_author_kind,'sourceActorName',a.source_actor_name,'requestId',a.request_id,'responseVersion',a.response_version,'reviewedScope',a.reviewed_scope,'updatedAt',a.updated_at,'changedFields',fields);
END $$;

CREATE FUNCTION public.proposal_technical_scope_authorship_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c jsonb:=public.work_access_context();w uuid:=(c->>'workspace')::uuid;
 a public.proposal_technical_scope_authorship;r public.deal_technical_scope_requests;src jsonb;fields jsonb:='[]';cmd jsonb:=NEW.variables->'technical_scope_apply';completion jsonb:=NEW.variables->'technical_scope_commercial_completion';
 has_a boolean;changed boolean;action text;candidate jsonb;raw_material jsonb;label text;BEGIN
 IF TG_OP='INSERT' AND EXISTS(SELECT 1 FROM public.proposals p WHERE p.id=NEW.id) THEN RAISE EXCEPTION 'Proposta indisponível para inclusão.' USING ERRCODE='42501';END IF;
 IF TG_OP='UPDATE' AND (OLD.locked OR OLD.status::text IN('sent','accepted','rejected')) THEN
  IF cmd IS NOT NULL OR completion IS NOT NULL THEN RAISE EXCEPTION 'A versão enviada mantém sua autoria.' USING ERRCODE='42501';END IF;
  RETURN NEW;
 END IF;
 SELECT * INTO a FROM public.proposal_technical_scope_authorship WHERE proposal_id=NEW.id FOR UPDATE;has_a:=FOUND;
 candidate:=public.proposal_service_scope_public(NEW.variables->'service_scope');
 changed:=TG_OP='INSERT';
 IF TG_OP='UPDATE' THEN changed:=NEW.version IS DISTINCT FROM OLD.version OR candidate IS DISTINCT FROM public.proposal_service_scope_public(OLD.variables->'service_scope');END IF;
 IF EXISTS(SELECT 1 FROM jsonb_object_keys(coalesce(NEW.variables,'{}'::jsonb)) k WHERE k LIKE 'technical_scope_%' AND k NOT IN('technical_scope_apply','technical_scope_commercial_completion')) THEN RAISE EXCEPTION 'Autoria técnica é calculada pelo servidor.' USING ERRCODE='42501';END IF;
 IF NOT changed AND cmd IS NULL AND completion IS NULL AND NOT(NEW.status::text='sent' AND TG_OP='UPDATE' AND OLD.status::text<>'sent') THEN RETURN NEW;END IF;
 IF auth.uid() IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' THEN
  IF cmd IS NOT NULL OR completion IS NOT NULL OR (has_a AND changed) OR (has_a AND NEW.status::text='sent' AND a.source_author_kind='technical' AND a.state<>'commercial') THEN RAISE EXCEPTION 'Autoria exige o usuário autenticado real.' USING ERRCODE='42501';END IF;
  RETURN NEW;
 END IF;
 IF w IS DISTINCT FROM NEW.workspace_id OR coalesce((c->>'read_only')::boolean,true) THEN RAISE EXCEPTION 'Sem permissão para alterar autoria do escopo.' USING ERRCODE='42501';END IF;
 IF TG_OP='UPDATE' AND (OLD.locked OR OLD.status::text IN('sent','accepted','rejected')) AND (cmd IS NOT NULL OR completion IS NOT NULL) THEN RAISE EXCEPTION 'A versão enviada mantém sua autoria.' USING ERRCODE='42501';END IF;
 IF cmd IS NOT NULL OR completion IS NOT NULL THEN
  IF TG_OP='UPDATE' AND NOT public.sales_record_access('proposals',NEW.id,'update') THEN RAISE EXCEPTION 'Sem permissão para editar a proposta.' USING ERRCODE='42501';END IF;
  IF TG_OP='INSERT' AND NOT public.sales_context_access(c,NEW.workspace_id,'techsales.proposals','create',ARRAY[coalesce(NEW.assigned_to,NEW.owner_id)]) THEN RAISE EXCEPTION 'Sem permissão para criar a proposta.' USING ERRCODE='42501';END IF;
 END IF;
 label:=coalesce((SELECT nullif(full_name,'') FROM public.profiles WHERE id=auth.uid()),'Membro');
 IF NOT has_a THEN
  a.proposal_id:=NEW.id;a.workspace_id:=NEW.workspace_id;a.state:='commercial';a.source_author_kind:='commercial';
 END IF;
 action:=CASE WHEN has_a THEN 'commercial_edited' ELSE 'commercial_authored' END;
 IF cmd IS NOT NULL THEN
  IF jsonb_typeof(cmd) IS DISTINCT FROM 'object' OR cmd-ARRAY['requestId','responseVersion']<>'{}' OR cmd->>'requestId' IS NULL OR cmd->>'responseVersion' IS NULL THEN RAISE EXCEPTION 'Referência técnica inválida.';END IF;
  SELECT * INTO r FROM public.deal_technical_scope_requests WHERE id=(cmd->>'requestId')::uuid AND workspace_id=NEW.workspace_id;
  IF NOT FOUND OR r.status<>'ready' OR r.version IS DISTINCT FROM (cmd->>'responseVersion')::integer OR r.response_author_kind IS NULL OR r.response_scope IS NULL OR r.deal_id IS DISTINCT FROM NEW.deal_id OR r.quote_id IS DISTINCT FROM NEW.quote_id OR (r.proposal_id IS NOT NULL AND r.proposal_id IS DISTINCT FROM NEW.id) OR NOT public.deal_technical_scope_commercial(c,r.deal_id,'view',r.requested_by) THEN RAISE EXCEPTION 'Resposta técnica indisponível para esta origem ou versão.' USING ERRCODE='42501';END IF;
  src:=public.deal_technical_scope_origin(c,NEW.deal_id,NEW.quote_id,CASE WHEN TG_OP='UPDATE' THEN NEW.id ELSE NULL END);
  a.request_id:=r.id;a.response_version:=r.version;a.reviewed_scope:=r.response_scope;a.source_items:=r.source_items;a.source_author_kind:=r.response_author_kind;
  SELECT e.actor_name INTO a.source_actor_name FROM public.deal_technical_scope_events e WHERE e.workspace_id=r.workspace_id AND e.request_id=r.id AND e.version=r.version AND e.actor_id=r.responded_by AND e.author_kind=r.response_author_kind AND e.action=CASE WHEN r.response_author_kind='technical' THEN 'respond_technical' ELSE 'respond_commercial' END AND e.input->'data'->'responseScope' IS NOT DISTINCT FROM r.response_scope;
  IF NOT FOUND THEN RAISE EXCEPTION 'A resposta não possui uma entrega técnica auditável.' USING ERRCODE='42501';END IF;
  a.state:=CASE WHEN a.source_author_kind='technical' THEN 'technical' ELSE 'commercial' END;a.reason:=NULL;
  action:='response_applied';changed:=true;
 END IF;
 IF a.source_author_kind='technical' AND a.state<>'commercial' THEN
  IF NEW.status::text='sent' THEN
   -- Parent UPDATE locks also block concurrent FK inserts. Row SHARE locks
   -- cover edits/deletions/moves before the document snapshot is captured.
   PERFORM 1 FROM public.deals WHERE id=NEW.deal_id AND workspace_id=NEW.workspace_id FOR UPDATE;
   IF NEW.quote_id IS NOT NULL THEN
    PERFORM 1 FROM public.quotes WHERE id=NEW.quote_id AND workspace_id=NEW.workspace_id FOR UPDATE;
    PERFORM 1 FROM public.quote_line_items WHERE quote_id=NEW.quote_id AND workspace_id=NEW.workspace_id FOR SHARE;
   END IF;
   PERFORM 1 FROM public.deal_line_items WHERE deal_id=NEW.deal_id AND workspace_id=NEW.workspace_id FOR SHARE;
  END IF;
  raw_material:=public.proposal_technical_scope_material(a.reviewed_scope);
  fields:=public.proposal_technical_scope_changed(raw_material,public.proposal_technical_scope_material(candidate));
  IF src IS NULL THEN
   BEGIN src:=public.deal_technical_scope_origin(c,NEW.deal_id,NEW.quote_id,CASE WHEN TG_OP='UPDATE' THEN NEW.id ELSE NULL END);
   EXCEPTION WHEN insufficient_privilege THEN fields:=fields||'["Origem técnica indisponível para conferência"]'::jsonb;END;
  END IF;
  IF public.proposal_technical_scope_items(src->'items') IS DISTINCT FROM public.proposal_technical_scope_items(a.source_items) THEN fields:=fields||'["Quantidades, unidades ou itens da origem"]'::jsonb;END IF;
  IF fields<>'[]'::jsonb THEN a.state:='requires_review';IF cmd IS NULL THEN action:='technical_changed';END IF;END IF;
 END IF;
 IF completion IS NOT NULL THEN
  IF jsonb_typeof(completion) IS DISTINCT FROM 'object' OR completion-ARRAY['reason']<>'{}' OR jsonb_typeof(completion->'reason') IS DISTINCT FROM 'string' OR length(btrim(coalesce(completion->>'reason',''))) NOT BETWEEN 10 AND 2000 OR a.request_id IS NULL THEN RAISE EXCEPTION 'Informe o motivo da conclusão pelo Comercial.';END IF;
  SELECT * INTO r FROM public.deal_technical_scope_requests WHERE id=a.request_id AND workspace_id=NEW.workspace_id;
  IF NOT FOUND OR NOT public.deal_technical_scope_commercial(c,r.deal_id,'update',r.requested_by) THEN RAISE EXCEPTION 'Sem permissão para concluir o escopo pelo Comercial.' USING ERRCODE='42501';END IF;
  a.state:='commercial';a.reason:=btrim(completion->>'reason');action:='commercial_completed';changed:=true;
 END IF;
 -- Direct API sending is protected too; no UI-only pending-review check.
 IF NEW.status::text='sent' AND a.state='requires_review' THEN RAISE EXCEPTION 'Solicite e aplique nova revisão técnica ou conclua expressamente pelo Comercial antes de enviar.' USING ERRCODE='42501';END IF;
 NEW.variables:=coalesce(NEW.variables,'{}'::jsonb)-'technical_scope_apply'-'technical_scope_commercial_completion';
 IF NOT changed AND cmd IS NULL AND completion IS NULL THEN RETURN NEW;END IF;
 a.proposal_version:=NEW.version;a.actor_id:=auth.uid();a.actor_name:=label;a.changed_fields:=fields;a.updated_at:=now();
 SET CONSTRAINTS public.technical_scope_pending_cleanup DEFERRED;
 INSERT INTO public.proposal_technical_scope_pending(transaction_id,proposal_id,actor_id,row_fingerprint,payload,action) VALUES(txid_current(),NEW.id,auth.uid(),md5(to_jsonb(NEW)::text),to_jsonb(a),action) ON CONFLICT(transaction_id,proposal_id) DO UPDATE SET actor_id=excluded.actor_id,row_fingerprint=excluded.row_fingerprint,payload=excluded.payload,action=excluded.action;

 RETURN NEW;
END $$;
-- Runs after zzzz_sales_proposal: the commercial guard has calculated the real version.
CREATE TRIGGER zzzz_technical_scope_authorship BEFORE INSERT OR UPDATE ON public.proposals FOR EACH ROW EXECUTE FUNCTION public.proposal_technical_scope_authorship_guard();

-- Ignored/conflicting INSERTs never execute this AFTER ROW trigger. Pending
-- handoffs that were not consumed are removed at COMMIT, including SAVEPOINTs.
CREATE FUNCTION public.proposal_technical_scope_authorship_capture() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE handoff public.proposal_technical_scope_pending;a public.proposal_technical_scope_authorship;action text;fields jsonb;BEGIN
 SELECT * INTO handoff FROM public.proposal_technical_scope_pending WHERE transaction_id=txid_current() AND proposal_id=NEW.id FOR UPDATE;
 IF NOT FOUND THEN
  IF auth.uid() IS NOT NULL AND auth.role()='authenticated' AND (TG_OP='INSERT' OR (NOT OLD.locked AND OLD.status::text NOT IN('sent','accepted','rejected') AND NEW.version IS DISTINCT FROM OLD.version)) THEN RAISE EXCEPTION 'A autoria exige a conferência atômica da proposta.' USING ERRCODE='42501';END IF;
  RETURN NEW;
 END IF;
 a:=jsonb_populate_record(NULL::public.proposal_technical_scope_authorship,handoff.payload);
 IF handoff.actor_id IS DISTINCT FROM auth.uid() OR auth.role() IS DISTINCT FROM 'authenticated' OR a.proposal_id IS DISTINCT FROM NEW.id OR a.workspace_id IS DISTINCT FROM NEW.workspace_id OR a.proposal_version IS DISTINCT FROM NEW.version OR handoff.row_fingerprint IS DISTINCT FROM md5(to_jsonb(NEW)::text) THEN RAISE EXCEPTION 'A autoria exige a gravação efetiva da proposta pelo usuário real.' USING ERRCODE='42501';END IF;
 action:=handoff.action;fields:=a.changed_fields;
 INSERT INTO public.proposal_technical_scope_authorship SELECT a.* ON CONFLICT(proposal_id) DO UPDATE SET proposal_version=excluded.proposal_version,state=excluded.state,actor_id=excluded.actor_id,actor_name=excluded.actor_name,source_author_kind=excluded.source_author_kind,source_actor_name=excluded.source_actor_name,request_id=excluded.request_id,response_version=excluded.response_version,reviewed_scope=excluded.reviewed_scope,source_items=excluded.source_items,changed_fields=excluded.changed_fields,reason=excluded.reason,updated_at=excluded.updated_at;
 INSERT INTO public.proposal_technical_scope_changes(workspace_id,proposal_id,proposal_version,actor_id,actor_name,action,state,request_id,response_version,source_author_kind,source_actor_name,changed_fields,reason) VALUES(a.workspace_id,a.proposal_id,a.proposal_version,a.actor_id,a.actor_name,action,a.state,a.request_id,a.response_version,a.source_author_kind,a.source_actor_name,fields,CASE WHEN action='commercial_completed' THEN a.reason END);

 DELETE FROM public.proposal_technical_scope_pending WHERE transaction_id=handoff.transaction_id AND proposal_id=handoff.proposal_id;
 RETURN NEW;
END $$;
CREATE TRIGGER aa_technical_scope_authorship_capture AFTER INSERT OR UPDATE ON public.proposals FOR EACH ROW EXECUTE FUNCTION public.proposal_technical_scope_authorship_capture();
CREATE FUNCTION public.proposal_technical_scope_pending_cleanup() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$BEGIN
 DELETE FROM public.proposal_technical_scope_pending WHERE transaction_id=NEW.transaction_id AND proposal_id=NEW.proposal_id;
 RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER technical_scope_pending_cleanup AFTER INSERT ON public.proposal_technical_scope_pending DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.proposal_technical_scope_pending_cleanup();

CREATE OR REPLACE FUNCTION public.deal_technical_scope_create(p_operation uuid,p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c jsonb:=public.work_access_context();w uuid:=(c->>'workspace')::uuid;r public.deal_technical_scope_requests;old public.deal_technical_scope_events;src jsonb;cfg public.deal_technical_scope_settings;person jsonb;fingerprint jsonb;BEGIN
 IF auth.uid() IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' OR w IS NULL OR NOT public.deal_technical_scope_commercial(c,(p_data->>'dealId')::uuid,'create',auth.uid()) THEN RAISE EXCEPTION 'Sem permissão para solicitar apoio técnico.' USING ERRCODE='42501';END IF;
 IF p_operation IS NULL OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR p_data-ARRAY['dealId','quoteId','proposalId','title','question','assigneeId','firstResponseDueAt','deliveryDueAt','urgent','initialScope','parentRequestId']<>'{}' THEN RAISE EXCEPTION 'Dados técnicos inválidos.';END IF;
 fingerprint:=jsonb_build_object('action','create','data',p_data);
 PERFORM pg_advisory_xact_lock(hashtextextended(w::text||auth.uid()::text||p_operation::text,0));
 SELECT * INTO old FROM public.deal_technical_scope_events WHERE workspace_id=w AND actor_id=auth.uid() AND operation_id=p_operation;
 IF FOUND THEN
  IF old.input IS DISTINCT FROM fingerprint THEN RAISE EXCEPTION 'Chave idempotente reutilizada com dados diferentes.';END IF;
  SELECT * INTO r FROM public.deal_technical_scope_requests WHERE id=old.request_id AND workspace_id=w;
  RETURN public.deal_technical_scope_document(c,r);
 END IF;
 src:=public.deal_technical_scope_origin(c,(p_data->>'dealId')::uuid,(p_data->>'quoteId')::uuid,(p_data->>'proposalId')::uuid);
 r.parent_request_id:=(p_data->>'parentRequestId')::uuid;
 IF r.parent_request_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.deal_technical_scope_requests parent WHERE parent.id=r.parent_request_id AND parent.workspace_id=w AND parent.status='ready' AND parent.deal_id=(src->>'dealId')::uuid AND parent.quote_id IS NOT DISTINCT FROM (src->>'quoteId')::uuid AND (parent.proposal_id IS NULL OR parent.proposal_id IS NOT DISTINCT FROM (src->>'proposalId')::uuid) AND public.deal_technical_scope_commercial(c,parent.deal_id,'view',parent.requested_by)) THEN RAISE EXCEPTION 'A resposta anterior não pertence a esta revisão.' USING ERRCODE='42501';END IF;
 SELECT * INTO cfg FROM public.deal_technical_scope_settings WHERE workspace_id=w;
 r.assignee_id:=(p_data->>'assigneeId')::uuid;person:=public.deal_technical_scope_person(w,r.assignee_id);
 IF r.assignee_id IS NULL OR (r.assignee_id IS DISTINCT FROM cfg.manager_id AND r.assignee_id IS DISTINCT FROM cfg.substitute_id) OR coalesce((person->>'eligible')::boolean,false) IS NOT TRUE THEN RAISE EXCEPTION 'Configure um responsável técnico ativo com permissão de resposta.' USING ERRCODE='42501';END IF;
 r.first_response_due_at:=(p_data->>'firstResponseDueAt')::timestamptz;r.delivery_due_at:=(p_data->>'deliveryDueAt')::timestamptz;
 IF r.first_response_due_at IS NULL OR r.delivery_due_at IS NULL OR NOT isfinite(r.first_response_due_at) OR NOT isfinite(r.delivery_due_at) OR r.first_response_due_at<now() OR r.first_response_due_at>r.delivery_due_at THEN RAISE EXCEPTION 'Informe os prazos de primeira resposta e entrega.';END IF;
 r.initial_scope:=p_data->'initialScope';PERFORM public.deal_technical_scope_validate(w,r.initial_scope,src->'items');
 r.id:=gen_random_uuid();r.workspace_id:=w;r.deal_id:=(src->>'dealId')::uuid;r.quote_id:=(src->>'quoteId')::uuid;r.proposal_id:=(src->>'proposalId')::uuid;
 r.title:=p_data->>'title';r.question:=p_data->>'question';r.requested_by:=auth.uid();r.urgent:=coalesce((p_data->>'urgent')::boolean,false);r.status:='requested';r.version:=1;r.source_items:=src->'items';r.created_at:=now();r.updated_at:=now();
 INSERT INTO public.deal_technical_scope_requests SELECT r.*;
 INSERT INTO public.deal_technical_scope_events(workspace_id,request_id,version,actor_id,actor_name,author_kind,operation_id,action,message,input) VALUES(w,r.id,1,auth.uid(),coalesce((SELECT full_name FROM profiles WHERE id=auth.uid()),'Membro'),'commercial',p_operation,'create',r.question,fingerprint);
 RETURN public.deal_technical_scope_document(c,r);
END $$;
CREATE OR REPLACE FUNCTION public.deal_technical_scope_document(c jsonb,r public.deal_technical_scope_requests) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT jsonb_build_object('parentRequestId',r.parent_request_id,'id',r.id,'dealId',r.deal_id,'quoteId',r.quote_id,'proposalId',r.proposal_id,'title',r.title,'question',r.question,'assigneeId',r.assignee_id,'assigneeName',coalesce((SELECT full_name FROM profiles WHERE id=r.assignee_id),'Membro'),'requestedBy',r.requested_by,'requestedByName',coalesce((SELECT full_name FROM profiles WHERE id=r.requested_by),'Membro'),'firstResponseDueAt',r.first_response_due_at,'deliveryDueAt',r.delivery_due_at,'urgent',r.urgent,'status',r.status,'version',r.version,'createdAt',r.created_at,'updatedAt',r.updated_at,'firstRespondedAt',r.first_responded_at,'respondedAt',r.responded_at,'respondedBy',r.responded_by,'responseAuthorKind',r.response_author_kind,'responseText',r.response_text,'initialScope',r.initial_scope,'responseScope',r.response_scope,'items',r.source_items,'history',public.deal_technical_scope_history_data(r.workspace_id,r.id,greatest(r.version-20,0),r.version)->'events','historyTotal',r.version,'capabilities',public.deal_technical_scope_capabilities(c,r),'task',public.deal_technical_scope_task_summary(r),'substitution',public.deal_technical_scope_substitution_summary(r))
$$;

-- Preserve existing function OIDs, ownership and authenticated entrypoint grants.

-- Seal before Gmail dispatch. Retrying a delivery reuses the same sent bytes;
-- sending authority never gains proposal edit access or overwrites a sent hash.
CREATE FUNCTION public.proposal_technical_scope_prepare_email(p_proposal uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE c jsonb; p record;BEGIN
 IF auth.uid() IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' THEN RAISE EXCEPTION 'Envio exige usuário autenticado.' USING ERRCODE='42501';END IF;
 PERFORM public.sales_area_authorize('techsales.proposal_send','manage');
 c:=public.sales_access_context();
 SELECT id,workspace_id,status,locked,assigned_to,owner_id INTO p FROM public.proposals WHERE id=p_proposal AND workspace_id=(c->>'workspace')::uuid FOR UPDATE;
 IF NOT FOUND OR NOT public.sales_record_access('proposals',p_proposal,'view') OR NOT public.sales_context_access(c,p.workspace_id,'techsales.proposal_send','manage',ARRAY[coalesce(p.assigned_to,p.owner_id)]) THEN RAISE EXCEPTION 'Proposta indisponível para envio.' USING ERRCODE='42501';END IF;
 IF p.status::text='sent' AND p.locked THEN RETURN jsonb_build_object('ok',true,'alreadySealed',true);END IF;
 IF p.locked OR p.status::text NOT IN('draft','approved') THEN RAISE EXCEPTION 'Proposta indisponível para envio.' USING ERRCODE='42501';END IF;
 PERFORM public.proposal_publish_with_esign(p_proposal,NULL::text,NULL::timestamptz);
 RETURN jsonb_build_object('ok',true,'alreadySealed',false);
END $$;

DO $$DECLARE f regprocedure;BEGIN
 FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname LIKE 'proposal_technical_scope_%' AND p.proname<>'proposal_technical_scope_source' LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',f);END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION public.proposal_technical_scope_review(uuid),public.proposal_technical_scope_prepare_email(uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
