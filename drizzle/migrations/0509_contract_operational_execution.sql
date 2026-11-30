-- P17: explicit internal operational decisions, independent from legal/financial state.
INSERT INTO public.permissions(key,module,resource,action,scope,label_pt,description,is_system) VALUES
 ('techcontracts.operational_execution.view.workspace','techcontracts','operational_execution','view','workspace','Ver execução operacional do contrato','Exige leitura atual do contrato; não inclui preços ou concede acesso a serviços/projetos.',true),
 ('techcontracts.operational_execution.manage.workspace','techcontracts','operational_execution','manage','workspace','Registrar liberação e suspensão operacional','Exige leitura e edição atuais do contrato. Não ativa serviços, aprova contratos nem libera financeiro.',true)
ON CONFLICT(key) DO NOTHING;
CREATE SCHEMA operational_execution_private;
REVOKE ALL ON SCHEMA operational_execution_private FROM PUBLIC,anon,authenticated,service_role;
DO $$BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='techerp_api_subject' AND NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls) THEN RAISE EXCEPTION 'Unsafe operational RLS subject';END IF;END $$;
GRANT USAGE,CREATE ON SCHEMA operational_execution_private TO techerp_api_subject;
CREATE TABLE operational_execution_private.events(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid NOT NULL,contract_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision>0),action text NOT NULL CHECK(action IN('release','start','suspend','resume')),
 effective_on date NOT NULL CHECK(isfinite(effective_on)),time_zone text NOT NULL CHECK(length(time_zone) BETWEEN 1 AND 100),
 responsible_id uuid NOT NULL,reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 10 AND 2000),
 actor_id uuid NOT NULL,request_id uuid NOT NULL,request_hash text NOT NULL CHECK(request_hash~'^[a-f0-9]{64}$'),
 source_hash text NOT NULL CHECK(source_hash~'^[a-f0-9]{64}$'),schedule_snapshot jsonb,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),UNIQUE(contract_id,revision),UNIQUE(workspace_id,actor_id,request_id)
);
CREATE TABLE operational_execution_private.heads(contract_id uuid PRIMARY KEY,workspace_id uuid NOT NULL,event_id uuid NOT NULL REFERENCES operational_execution_private.events(id));
CREATE INDEX operational_execution_events_history ON operational_execution_private.events(contract_id,revision DESC);
ALTER TABLE operational_execution_private.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE operational_execution_private.heads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON operational_execution_private.events,operational_execution_private.heads FROM PUBLIC,anon,authenticated,service_role,techerp_api_subject;
CREATE FUNCTION operational_execution_private.immutable() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$BEGIN RAISE EXCEPTION 'O histórico operacional é imutável.' USING ERRCODE='42501';END $$;
CREATE TRIGGER operational_execution_immutable BEFORE UPDATE OR DELETE ON operational_execution_private.events FOR EACH ROW EXECUTE FUNCTION operational_execution_private.immutable();
CREATE FUNCTION operational_execution_private.contract_visible(i uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$SELECT EXISTS(SELECT 1 FROM public.contracts WHERE id=i)$$;
CREATE FUNCTION operational_execution_private.contract_writable(i uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$DECLARE target uuid;BEGIN SELECT id INTO target FROM public.contracts WHERE id=i FOR UPDATE;RETURN target IS NOT NULL;END $$;
ALTER FUNCTION operational_execution_private.contract_visible(uuid) OWNER TO techerp_api_subject;
ALTER FUNCTION operational_execution_private.contract_writable(uuid) OWNER TO techerp_api_subject;
REVOKE CREATE ON SCHEMA operational_execution_private FROM techerp_api_subject;
CREATE FUNCTION operational_execution_private.has_key(k text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$SELECT coalesce((public.work_access_context()->'keys')?k,false) AND public.user_has_permission(auth.uid(),(public.work_access_context()->>'workspace')::uuid,k)$$;
CREATE FUNCTION operational_execution_private.subject(i uuid,p_write boolean) RETURNS public.contracts LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE ctx jsonb:=public.work_access_context();w uuid:=(ctx->>'workspace')::uuid;c public.contracts;BEGIN
 IF auth.uid() IS NULL OR ctx->>'actor' IS DISTINCT FROM auth.uid()::text OR w IS NULL OR NOT public.is_workspace_member(w,auth.uid()) OR NOT operational_execution_private.has_key('techcontracts.operational_execution.view.workspace') OR NOT public.work_record_access('techcontracts.contracts',i,'view') OR NOT operational_execution_private.contract_visible(i) THEN RAISE EXCEPTION 'Execução operacional indisponível ou sem acesso.' USING ERRCODE='42501';END IF;
 SELECT * INTO c FROM public.contracts WHERE id=i AND workspace_id=w;
 IF c.id IS NULL THEN RAISE EXCEPTION 'Contrato indisponível.' USING ERRCODE='42501';END IF;
 IF p_write AND(public.is_read_only_view() OR NOT operational_execution_private.has_key('techcontracts.operational_execution.manage.workspace') OR NOT public.work_record_access('techcontracts.contracts',i,'update')) THEN RAISE EXCEPTION 'Sem permissão para registrar a decisão operacional.' USING ERRCODE='42501';END IF;
 RETURN c;
END $$;
CREATE FUNCTION operational_execution_private.source_hash(c public.contracts) RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT encode(extensions.digest(convert_to(jsonb_build_object('id',c.id,'workspace',c.workspace_id,'role',c.role,'status',c.status,'issuer',coalesce(c.contracting_legal_entity_id,c.legal_entity_id),'company',c.counterparty_company_id,'contact',c.counterparty_contact_id,'kind',to_jsonb(c)->'document_kind','hiring',to_jsonb(c)->'hiring_request_origin','hiringPerson',to_jsonb(c)->'hiring_person_id','legacy',(SELECT status FROM public.contract_legacy_records WHERE contract_id=c.id AND workspace_id=c.workspace_id),'schedule',operational_schedule_private.schedule_snapshot(c.id))::text,'UTF8'),'sha256'),'hex')
$$;
CREATE FUNCTION operational_execution_private.blocker(c public.contracts) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN (nullif(to_jsonb(c)->>'hiring_request_origin','') IS NOT NULL OR nullif(to_jsonb(c)->>'hiring_person_id','') IS NOT NULL) THEN 'Contratação governada: utilize o início autorizado na solicitação de contratação.'
 WHEN c.role::text NOT IN('provider','client') THEN 'Papel contratual indisponível.'
 WHEN EXISTS(SELECT 1 FROM public.contract_legacy_records r WHERE r.contract_id=c.id AND r.workspace_id=c.workspace_id AND r.status='pending') THEN 'Regularize o contrato legado no fluxo próprio antes de liberar a execução.'
 WHEN c.status::text IN('canceled','cancelled','terminated','ended','expired','completed') THEN 'Contrato encerrado ou cancelado: somente a suspensão de execução já iniciada pode ser registrada.'
 ELSE NULL END
$$;
-- Optional integration point for the P16 technical schedule. No browser-supplied snapshot.
CREATE FUNCTION operational_execution_private.schedule_snapshot(p_contract uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$SELECT operational_schedule_private.schedule_snapshot(p_contract)$$;
CREATE FUNCTION public.contract_operational_context(p_contract uuid,p_timezone text DEFAULT 'UTC') RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c public.contracts;e operational_execution_private.events;h operational_execution_private.events;history jsonb:='[]';state text;problem text;manage boolean;BEGIN
 c:=operational_execution_private.subject(p_contract,false);
 IF p_timezone IS NULL OR length(p_timezone)>100 OR NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=p_timezone) THEN RAISE EXCEPTION 'Fuso horário inválido.' USING ERRCODE='22023';END IF;
 SELECT x.* INTO e FROM operational_execution_private.heads hd JOIN operational_execution_private.events x ON x.id=hd.event_id AND x.contract_id=hd.contract_id AND x.workspace_id=hd.workspace_id WHERE hd.contract_id=c.id AND hd.workspace_id=c.workspace_id;
 state:=CASE e.action WHEN 'release' THEN 'released' WHEN 'start' THEN 'in_progress' WHEN 'resume' THEN 'in_progress' WHEN 'suspend' THEN 'suspended' ELSE 'not_released' END;
 problem:=operational_execution_private.blocker(c);
 manage:=NOT public.is_read_only_view() AND operational_execution_private.has_key('techcontracts.operational_execution.manage.workspace') AND public.work_record_access('techcontracts.contracts',c.id,'update');
 FOR h IN SELECT * FROM operational_execution_private.events WHERE contract_id=c.id AND workspace_id=c.workspace_id ORDER BY revision DESC LIMIT 20 LOOP
  history:=history||jsonb_build_array(jsonb_build_object('revision',h.revision,'action',h.action,'effectiveOn',h.effective_on,'timeZone',h.time_zone,'reason',h.reason,'responsible',jsonb_build_object('id',h.responsible_id,'name',(SELECT f.full_name FROM public.profiles f WHERE f.id=h.responsible_id AND EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.workspace_id=c.workspace_id AND m.user_id=f.id))),'actorName',(SELECT f.full_name FROM public.profiles f WHERE f.id=h.actor_id AND EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.workspace_id=c.workspace_id AND m.user_id=f.id)),'createdAt',h.created_at,'schedule',h.schedule_snapshot));
 END LOOP;
 RETURN jsonb_build_object('revision',coalesce(e.revision,0),'state',state,'sourceHash',operational_execution_private.source_hash(c),'sourceChanged',e.id IS NOT NULL AND e.source_hash IS DISTINCT FROM operational_execution_private.source_hash(c),'today',(clock_timestamp() AT TIME ZONE p_timezone)::date,'timeZone',p_timezone,'lastEffectiveOn',e.effective_on,'blocker',problem,'canManage',manage,'actions',CASE WHEN NOT manage THEN '[]'::jsonb WHEN state='in_progress' AND nullif(to_jsonb(c)->>'hiring_request_origin','') IS NULL AND nullif(to_jsonb(c)->>'hiring_person_id','') IS NULL THEN '["suspend"]'::jsonb WHEN problem IS NOT NULL THEN '[]'::jsonb WHEN state='not_released' THEN '["release"]'::jsonb WHEN state='released' THEN '["start"]'::jsonb WHEN state='suspended' THEN '["resume"]'::jsonb ELSE '[]'::jsonb END,'history',history,'historyHasMore',(SELECT count(*)>20 FROM operational_execution_private.events WHERE contract_id=c.id AND workspace_id=c.workspace_id));
END $$;
CREATE FUNCTION public.contract_operational_responsibles(p_contract uuid,p_query text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c public.contracts;r jsonb;BEGIN
 c:=operational_execution_private.subject(p_contract,true);
 IF length(coalesce(p_query,''))>160 THEN RAISE EXCEPTION 'Busca limitada a 160 caracteres.' USING ERRCODE='22023';END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'label',x.full_name) ORDER BY x.full_name,x.id),'[]') INTO r FROM(SELECT f.id,f.full_name FROM public.workspace_members m JOIN public.profiles f ON f.id=m.user_id WHERE m.workspace_id=c.workspace_id AND m.status='active' AND nullif(btrim(f.full_name),'') IS NOT NULL AND public.is_workspace_member(c.workspace_id,f.id) AND (btrim(coalesce(p_query,''))='' OR strpos(lower(f.full_name),lower(btrim(p_query)))>0) ORDER BY f.full_name,f.id LIMIT 25)x;RETURN r;
END $$;
CREATE FUNCTION public.contract_operational_transition(p_contract uuid,p_expected_revision integer,p_expected_source text,p_request uuid,p_action text,p_effective date,p_timezone text,p_responsible uuid,p_reason text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c public.contracts;e operational_execution_private.events;old_operation operational_execution_private.events;why text:=btrim(coalesce(p_reason,''));fp text;source text;problem text;state text;new_id uuid;BEGIN
 c:=operational_execution_private.subject(p_contract,true);
 IF p_expected_revision IS NULL OR p_expected_revision<0 OR p_request IS NULL OR p_expected_source IS NULL OR p_expected_source!~'^[a-f0-9]{64}$' OR p_action IS NULL OR p_action NOT IN('release','start','suspend','resume') OR p_effective IS NULL OR NOT isfinite(p_effective) OR p_effective<date '0001-01-01' OR p_responsible IS NULL OR length(why) NOT BETWEEN 10 AND 2000 OR p_timezone IS NULL OR length(p_timezone)>100 OR NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=p_timezone) THEN RAISE EXCEPTION 'Informe ação, revisão, data real, responsável ativo, fuso e motivo válidos.' USING ERRCODE='22023';END IF;
 IF p_effective>(clock_timestamp() AT TIME ZONE p_timezone)::date THEN RAISE EXCEPTION 'A data real não pode estar no futuro no fuso informado.' USING ERRCODE='22023';END IF;
 IF NOT operational_execution_private.contract_writable(c.id) THEN RAISE EXCEPTION 'A política atual não permite editar este contrato.' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('contract-operational:'||c.workspace_id||':'||c.id,0));
 c:=operational_execution_private.subject(p_contract,true);source:=operational_execution_private.source_hash(c);
 IF NOT public.is_workspace_member(c.workspace_id,p_responsible) OR NOT EXISTS(SELECT 1 FROM public.profiles f WHERE f.id=p_responsible AND nullif(btrim(f.full_name),'') IS NOT NULL) THEN RAISE EXCEPTION 'Escolha um responsável ativo neste workspace.' USING ERRCODE='42501';END IF;
 IF nullif(to_jsonb(c)->>'hiring_request_origin','') IS NOT NULL OR nullif(to_jsonb(c)->>'hiring_person_id','') IS NOT NULL THEN RAISE EXCEPTION 'Utilize o início autorizado na solicitação de contratação.' USING ERRCODE='23514';END IF;
 SELECT x.* INTO e FROM operational_execution_private.heads hd JOIN operational_execution_private.events x ON x.id=hd.event_id AND x.contract_id=hd.contract_id AND x.workspace_id=hd.workspace_id WHERE hd.contract_id=c.id AND hd.workspace_id=c.workspace_id;
 fp:=encode(extensions.digest(convert_to(jsonb_build_object('contract',c.id,'revision',p_expected_revision,'source',p_expected_source,'action',p_action,'effective',p_effective,'zone',p_timezone,'responsible',p_responsible,'reason',why)::text,'UTF8'),'sha256'),'hex');
 SELECT * INTO old_operation FROM operational_execution_private.events WHERE workspace_id=c.workspace_id AND actor_id=auth.uid() AND request_id=p_request;
 IF old_operation.id IS NOT NULL THEN
  IF old_operation.contract_id IS DISTINCT FROM c.id OR old_operation.request_hash IS DISTINCT FROM fp THEN RAISE EXCEPTION 'Identificador de operação já utilizado com outros dados.' USING ERRCODE='23514';END IF;
  RETURN public.contract_operational_context(c.id,p_timezone)||jsonb_build_object('duplicate',true,'operationRevision',old_operation.revision);
 END IF;
 IF coalesce(e.revision,0)<>p_expected_revision OR source IS DISTINCT FROM p_expected_source THEN RAISE EXCEPTION 'O contexto operacional mudou. Reabra e confira antes de confirmar.' USING ERRCODE='40001';END IF;
 IF e.id IS NOT NULL AND p_effective<e.effective_on THEN RAISE EXCEPTION 'A data não pode anteceder a última decisão operacional.' USING ERRCODE='22023';END IF;
 state:=CASE e.action WHEN 'release' THEN 'released' WHEN 'start' THEN 'in_progress' WHEN 'resume' THEN 'in_progress' WHEN 'suspend' THEN 'suspended' ELSE 'not_released' END;
 IF NOT((p_action='release' AND state='not_released') OR(p_action='start' AND state='released') OR(p_action='suspend' AND state='in_progress') OR(p_action='resume' AND state='suspended')) THEN RAISE EXCEPTION 'Esta ação não corresponde à situação operacional atual.' USING ERRCODE='23514';END IF;
 problem:=operational_execution_private.blocker(c);
 IF problem IS NOT NULL AND p_action<>'suspend' THEN RAISE EXCEPTION '%',problem USING ERRCODE='23514';END IF;
 INSERT INTO operational_execution_private.events(workspace_id,contract_id,revision,action,effective_on,time_zone,responsible_id,reason,actor_id,request_id,request_hash,source_hash,schedule_snapshot) VALUES(c.workspace_id,c.id,coalesce(e.revision,0)+1,p_action,p_effective,p_timezone,p_responsible,why,auth.uid(),p_request,fp,source,operational_execution_private.schedule_snapshot(c.id)) RETURNING id INTO new_id;
 INSERT INTO operational_execution_private.heads(contract_id,workspace_id,event_id) VALUES(c.id,c.workspace_id,new_id) ON CONFLICT(contract_id) DO UPDATE SET event_id=excluded.event_id;
 RETURN public.contract_operational_context(c.id,p_timezone)||jsonb_build_object('duplicate',false,'operationRevision',coalesce(e.revision,0)+1);
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA operational_execution_private FROM PUBLIC,anon,authenticated,service_role,techerp_api_subject;
GRANT EXECUTE ON FUNCTION operational_execution_private.contract_visible(uuid),operational_execution_private.contract_writable(uuid) TO techerp_api_subject;
REVOKE ALL ON FUNCTION public.contract_operational_context(uuid,text),public.contract_operational_responsibles(uuid,text),public.contract_operational_transition(uuid,integer,text,uuid,text,date,text,uuid,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.contract_operational_context(uuid,text),public.contract_operational_responsibles(uuid,text),public.contract_operational_transition(uuid,integer,text,uuid,text,date,text,uuid,text) TO authenticated;
NOTIFY pgrst,'reload schema';
