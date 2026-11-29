-- P13: an internal later association never rewrites signed commercial sources,
-- standalone execution, service.contract_id, prices, or financial obligations.
INSERT INTO public.permissions(key,module,resource,action,scope,label_pt,description,is_system)
VALUES('techservice.services.associate_contract.workspace','techservice','services','manage','workspace',
 'Associar contrato à execução avulsa','Exige leitura e edição do serviço e leitura do contrato. Registra vínculo interno posterior; não altera assinatura nem gera financeiro.',true)
ON CONFLICT(key) DO NOTHING;

CREATE TABLE services_private.contract_associations(
 service_id uuid PRIMARY KEY,workspace_id uuid NOT NULL,contract_id uuid NOT NULL,
 request_id uuid NOT NULL,actor_id uuid NOT NULL,
 target_identity jsonb NOT NULL CHECK(jsonb_typeof(target_identity)='object'),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 10 AND 2000),
 request_fingerprint text NOT NULL CHECK(request_fingerprint~'^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(workspace_id,actor_id,request_id)
);
CREATE INDEX contract_associations_contract ON services_private.contract_associations(workspace_id,contract_id,service_id);
ALTER TABLE services_private.contract_associations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON services_private.contract_associations FROM PUBLIC,anon,authenticated,service_role,techerp_api_subject;
CREATE TRIGGER immutable_contract_association BEFORE UPDATE OR DELETE ON services_private.contract_associations
 FOR EACH ROW EXECUTE FUNCTION services_private.immutable_execution_entry();

-- The destination owner requires CREATE only during this ownership transfer.
-- It remains a non-login, non-bypass subject and receives no private table ACL.
GRANT CREATE ON SCHEMA services_private TO techerp_api_subject;
CREATE FUNCTION services_private.association_contract_visible(p_contract uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM public.contracts WHERE id=p_contract)
$$;
ALTER FUNCTION services_private.association_contract_visible(uuid) OWNER TO techerp_api_subject;
CREATE FUNCTION services_private.association_service_update_visible(p_service uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE visible_id uuid;BEGIN
 -- SELECT FOR UPDATE applies caller SELECT and UPDATE-USING RLS while only
 -- taking a row lock. A no-op UPDATE would change timestamps/audit evidence.
 SELECT id INTO visible_id FROM public.services WHERE id=p_service FOR UPDATE;
 RETURN visible_id IS NOT NULL;
END $$;
ALTER FUNCTION services_private.association_service_update_visible(uuid) OWNER TO techerp_api_subject;
REVOKE CREATE ON SCHEMA services_private FROM techerp_api_subject;
REVOKE ALL ON FUNCTION services_private.association_contract_visible(uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION services_private.association_service_update_visible(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- IDs/kind only: a correction on the same party record is not a new audience.
-- No name, document, body, price or personal-data lookup belongs in this audit.
CREATE FUNCTION services_private.association_contract_identity(p_contract uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT jsonb_build_object('contractId',c.id,'workspaceId',c.workspace_id,'role',c.role,
  'legalEntityId',coalesce(c.contracting_legal_entity_id,c.legal_entity_id),
  'counterpartyKind',c.counterparty_kind,'companyId',c.counterparty_company_id,
  'contactId',c.counterparty_contact_id,'hiringPersonId',to_jsonb(c)->'hiring_person_id')
 FROM public.contracts c WHERE c.id=p_contract
$$;
REVOKE ALL ON FUNCTION services_private.association_contract_identity(uuid) FROM PUBLIC,anon,authenticated,service_role,techerp_api_subject;

-- Live identity checks are deliberately repeated on reads: an editable target
-- must never start projecting a different party/audience into an old relation.
CREATE FUNCTION services_private.association_target_matches(p_service uuid,p_contract uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE s public.services;c public.contracts;e services_private.standalone_service_entries;d public.deals;issuer uuid;a services_private.contract_associations;
BEGIN
 SELECT * INTO e FROM services_private.standalone_service_entries WHERE service_id=p_service;
 SELECT * INTO s FROM public.services WHERE id=p_service AND workspace_id=e.workspace_id;
 SELECT * INTO c FROM public.contracts WHERE id=p_contract AND workspace_id=e.workspace_id;
 issuer:=coalesce(c.contracting_legal_entity_id,c.legal_entity_id);
 IF e.service_id IS NULL OR s.id IS NULL OR c.id IS NULL OR s.contract_id IS NOT NULL
  OR s.role IS DISTINCT FROM e.role OR c.role IS DISTINCT FROM e.role
  OR c.status::text IN('canceled','cancelled','terminated')
  OR issuer IS NULL OR s.legal_entity_id IS DISTINCT FROM issuer
  OR NOT EXISTS(SELECT 1 FROM public.legal_entities l WHERE l.id=issuer AND l.workspace_id=e.workspace_id AND l.active)
  OR EXISTS(SELECT 1 FROM public.contract_legacy_discards x WHERE x.contract_id=c.id)
  THEN RETURN false;END IF;
 SELECT * INTO a FROM services_private.contract_associations WHERE service_id=s.id AND workspace_id=e.workspace_id;
 IF a.service_id IS NOT NULL AND (a.contract_id IS DISTINCT FROM c.id OR
  a.target_identity IS DISTINCT FROM services_private.association_contract_identity(c.id)) THEN RETURN false;END IF;
 IF e.origin_deal_id IS NOT NULL THEN
  IF e.role::text<>'provider' THEN RETURN false;END IF;
  SELECT * INTO d FROM public.deals WHERE id=e.origin_deal_id AND workspace_id=e.workspace_id AND deleted_at IS NULL;
  IF d.id IS NULL OR d.company_id IS NULL OR d.company_id IS DISTINCT FROM c.counterparty_company_id
   OR (d.legal_entity_id IS NOT NULL AND d.legal_entity_id IS DISTINCT FROM issuer)
   OR NOT EXISTS(SELECT 1 FROM public.companies x WHERE x.id=d.company_id AND x.workspace_id=e.workspace_id AND x.deleted_at IS NULL)
   THEN RETURN false;END IF;
 END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION services_private.association_target_matches(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role,techerp_api_subject;

CREATE FUNCTION public.service_contract_association_context(p_service uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE ctx jsonb:=public.work_access_context();w uuid:=(ctx->>'workspace')::uuid;u uuid:=auth.uid();
 s public.services;a services_private.contract_associations;c public.contracts;linked boolean;projection jsonb;
BEGIN
 IF u IS NULL OR w IS NULL OR NOT public.is_workspace_member(w,u) THEN RAISE EXCEPTION 'Sessão e workspace ativo obrigatórios.' USING ERRCODE='42501';END IF;
 PERFORM public.work_area_authorize('techservice.services','view',p_service);
 IF NOT services_private.visible_service(p_service) THEN RAISE EXCEPTION 'Serviço indisponível.' USING ERRCODE='42501';END IF;
 SELECT * INTO s FROM public.services WHERE id=p_service AND workspace_id=w;
 IF s.id IS NULL OR NOT EXISTS(SELECT 1 FROM services_private.standalone_service_entries e WHERE e.service_id=s.id AND e.workspace_id=w)
  THEN RAISE EXCEPTION 'Associação posterior é exclusiva de execução avulsa.' USING ERRCODE='23514';END IF;
 SELECT * INTO a FROM services_private.contract_associations WHERE service_id=s.id AND workspace_id=w;
 linked:=a.service_id IS NOT NULL;
 IF linked AND services_private.association_contract_visible(a.contract_id)
  AND public.work_record_access('techcontracts.contracts',a.contract_id,'view')
  AND services_private.association_target_matches(s.id,a.contract_id) THEN
  SELECT * INTO c FROM public.contracts WHERE id=a.contract_id AND workspace_id=w;
  projection:=jsonb_build_object('id',s.id,'contract',jsonb_build_object('id',c.id,
   'label',left(concat_ws(' — ',nullif(c.number,''),c.title),520),'role',c.role,'status',c.status),
   'actorName',(SELECT p.full_name FROM public.profiles p WHERE p.id=a.actor_id AND EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.workspace_id=w AND m.user_id=p.id)),
   'createdAt',a.created_at,'reason',a.reason);
 END IF;
 RETURN jsonb_build_object('linked',linked,'association',projection,'canManage',
  NOT linked AND NOT public.is_read_only_view()
  AND public.work_record_access('techservice.services',s.id,'update')
  AND public.user_has_permission(u,w,'techservice.services.associate_contract.workspace')
  AND coalesce((ctx->'keys')?'techservice.services.associate_contract.workspace',false));
END $$;

CREATE FUNCTION public.service_contract_candidates(p_service uuid,p_query text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE ctx jsonb:=public.work_access_context();w uuid:=(ctx->>'workspace')::uuid;u uuid:=auth.uid();s public.services;r jsonb;q text:=btrim(coalesce(p_query,''));
BEGIN
 IF u IS NULL OR w IS NULL OR NOT public.is_workspace_member(w,u) OR public.is_read_only_view()
  OR NOT public.user_has_permission(u,w,'techservice.services.associate_contract.workspace')
  OR NOT coalesce((ctx->'keys')?'techservice.services.associate_contract.workspace',false)
  THEN RAISE EXCEPTION 'Sem permissão para associar contrato.' USING ERRCODE='42501';END IF;
 PERFORM public.work_area_authorize('techservice.services','view',p_service);
 PERFORM public.work_area_authorize('techservice.services','update',p_service);
 IF NOT services_private.visible_service(p_service) THEN RAISE EXCEPTION 'Serviço indisponível.' USING ERRCODE='42501';END IF;
 IF length(q)>160 THEN RAISE EXCEPTION 'Busca limitada a 160 caracteres.' USING ERRCODE='22023';END IF;
 SELECT * INTO s FROM public.services WHERE id=p_service AND workspace_id=w;
 IF s.id IS NULL OR NOT EXISTS(SELECT 1 FROM services_private.standalone_service_entries e WHERE e.service_id=s.id AND e.workspace_id=w)
  THEN RAISE EXCEPTION 'Associação posterior é exclusiva de execução avulsa.' USING ERRCODE='23514';END IF;
 IF EXISTS(SELECT 1 FROM services_private.contract_associations WHERE service_id=s.id) THEN RETURN '[]'::jsonb;END IF;
 WITH candidates AS MATERIALIZED(
  SELECT c.id,c.number,c.title,c.role,c.status FROM public.contracts c
  WHERE c.workspace_id=w AND c.role=s.role AND coalesce(c.contracting_legal_entity_id,c.legal_entity_id)=s.legal_entity_id
   AND (q='' OR c.title ILIKE '%'||q||'%' OR c.number ILIKE '%'||q||'%')
   AND services_private.association_contract_visible(c.id) AND public.work_record_access('techcontracts.contracts',c.id,'view')
   AND services_private.association_target_matches(s.id,c.id)
  ORDER BY c.id LIMIT 20)
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'label',left(concat_ws(' — ',nullif(number,''),title),520),'role',role,'status',status)ORDER BY id),'[]')INTO r FROM candidates;
 RETURN r;
END $$;

CREATE FUNCTION public.service_contract_associate(p_service uuid,p_contract uuid,p_request uuid,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE ctx jsonb:=public.work_access_context();w uuid:=(ctx->>'workspace')::uuid;u uuid:=auth.uid();why text:=btrim(p_reason);
 s public.services;a services_private.contract_associations;c public.contracts;fingerprint text;duplicate boolean:=false;
BEGIN
 IF u IS NULL OR w IS NULL OR NOT public.is_workspace_member(w,u) OR public.is_read_only_view()
  OR NOT public.user_has_permission(u,w,'techservice.services.associate_contract.workspace')
  OR NOT coalesce((ctx->'keys')?'techservice.services.associate_contract.workspace',false)
  THEN RAISE EXCEPTION 'Sem permissão para associar contrato.' USING ERRCODE='42501';END IF;
 IF p_service IS NULL OR p_contract IS NULL OR p_request IS NULL OR why IS NULL OR length(why)NOT BETWEEN 10 AND 2000
  THEN RAISE EXCEPTION 'Serviço, contrato, identificador e motivo de 10 a 2000 caracteres são obrigatórios.' USING ERRCODE='22023';END IF;
 PERFORM public.work_area_authorize('techservice.services','view',p_service);
 PERFORM public.work_area_authorize('techservice.services','update',p_service);
 IF NOT services_private.visible_service(p_service) OR NOT services_private.association_contract_visible(p_contract)
  OR NOT public.work_record_access('techcontracts.contracts',p_contract,'view')
  THEN RAISE EXCEPTION 'Serviço ou contrato indisponível.' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('service-contract-request:'||w::text||':'||u::text||':'||p_request::text,0));
 -- Match the canonical parent-first lock order. No business row is rewritten.
 SELECT * INTO c FROM public.contracts WHERE id=p_contract AND workspace_id=w FOR SHARE;
 IF NOT services_private.association_service_update_visible(p_service) THEN RAISE EXCEPTION 'Edição do serviço indisponível.' USING ERRCODE='42501';END IF;
 SELECT * INTO s FROM public.services WHERE id=p_service AND workspace_id=w;
 IF s.id IS NULL OR c.id IS NULL OR NOT services_private.association_target_matches(p_service,p_contract)
  THEN RAISE EXCEPTION 'Contrato incompatível com a parte, o CNPJ ou a origem da execução; revise os vínculos.' USING ERRCODE='23514';END IF;
 -- Revalidate after waiting for locks; a stale tab cannot retain withdrawn access.
 ctx:=public.work_access_context();
 IF (ctx->>'workspace')::uuid IS DISTINCT FROM w OR ctx->>'actor' IS DISTINCT FROM u::text
  OR public.is_read_only_view() OR NOT public.is_workspace_member(w,u)
  OR NOT public.user_has_permission(u,w,'techservice.services.associate_contract.workspace')
  OR NOT coalesce((ctx->'keys')?'techservice.services.associate_contract.workspace',false)
  OR NOT services_private.visible_service(p_service) OR NOT services_private.association_contract_visible(p_contract)
  OR NOT public.work_record_access('techcontracts.contracts',p_contract,'view')
  THEN RAISE EXCEPTION 'Acesso alterado; atualize a ficha.' USING ERRCODE='42501';END IF;
 PERFORM public.work_area_authorize('techservice.services','view',p_service);
 PERFORM public.work_area_authorize('techservice.services','update',p_service);
 fingerprint:=encode(extensions.digest(convert_to(jsonb_build_object('service',p_service,'contract',p_contract,'reason',why)::text,'UTF8'),'sha256'),'hex');
 SELECT * INTO a FROM services_private.contract_associations WHERE workspace_id=w AND actor_id=u AND request_id=p_request;
 IF a.service_id IS NOT NULL AND (a.service_id<>p_service OR a.request_fingerprint<>fingerprint)
  THEN RAISE EXCEPTION 'Identificador já utilizado por outra associação.' USING ERRCODE='23514';END IF;
 SELECT * INTO a FROM services_private.contract_associations WHERE service_id=p_service;
 IF a.service_id IS NOT NULL THEN
  IF a.workspace_id IS DISTINCT FROM w OR a.actor_id IS DISTINCT FROM u OR a.request_id IS DISTINCT FROM p_request OR a.request_fingerprint IS DISTINCT FROM fingerprint
   THEN RAISE EXCEPTION 'Execução já associada; o histórico não pode ser reatribuído.' USING ERRCODE='23514';END IF;
  duplicate:=true;
 ELSE
  INSERT INTO services_private.contract_associations(service_id,workspace_id,contract_id,request_id,actor_id,reason,request_fingerprint,target_identity)
  VALUES(s.id,w,c.id,p_request,u,why,fingerprint,services_private.association_contract_identity(c.id));
 END IF;
 RETURN public.service_contract_association_context(s.id)||jsonb_build_object('duplicate',duplicate);
END $$;

CREATE FUNCTION public.contract_later_service_associations(p_contract uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE ctx jsonb:=public.work_access_context();w uuid:=(ctx->>'workspace')::uuid;u uuid:=auth.uid();r jsonb;
BEGIN
 IF u IS NULL OR w IS NULL OR NOT public.is_workspace_member(w,u)
  OR NOT services_private.association_contract_visible(p_contract)
  OR NOT public.work_record_access('techcontracts.contracts',p_contract,'view')
  OR NOT EXISTS(SELECT 1 FROM public.contracts WHERE id=p_contract AND workspace_id=w)
  THEN RAISE EXCEPTION 'Contrato indisponível.' USING ERRCODE='42501';END IF;
 BEGIN PERFORM public.work_area_authorize('techservice.services','view');
 EXCEPTION WHEN insufficient_privilege THEN
  RETURN jsonb_build_object('available',false,'rows','[]'::jsonb);
 END;
 WITH visible AS MATERIALIZED(
  SELECT s.id,s.name,s.status FROM services_private.contract_associations a
  JOIN public.services s ON s.id=a.service_id AND s.workspace_id=a.workspace_id
  WHERE a.workspace_id=w AND a.contract_id=p_contract
   AND services_private.visible_service(s.id) AND public.work_record_access('techservice.services',s.id,'view')
   AND services_private.association_target_matches(s.id,p_contract)
  ORDER BY s.id LIMIT 201)
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'status',status)ORDER BY id),'[]')INTO r FROM visible;
 IF jsonb_array_length(r)>200 THEN RAISE EXCEPTION 'Mais de 200 execuções vinculadas. Consulte a listagem de Serviços com seus filtros.' USING ERRCODE='22023';END IF;
 RETURN jsonb_build_object('available',true,'rows',r);
END $$;
REVOKE ALL ON FUNCTION public.service_contract_association_context(uuid),public.service_contract_candidates(uuid,text),public.service_contract_associate(uuid,uuid,uuid,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.service_contract_association_context(uuid),public.service_contract_candidates(uuid,text),public.service_contract_associate(uuid,uuid,uuid,text) TO authenticated;
REVOKE ALL ON FUNCTION public.contract_later_service_associations(uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.contract_later_service_associations(uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
