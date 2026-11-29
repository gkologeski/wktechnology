-- P14: internal purchase/project allocations. No document, origin or financial rewrite.
INSERT INTO public.permissions(key,module,resource,action,scope,label_pt,description,is_system) VALUES
 ('techcontracts.purchase_allocations.view.workspace','techcontracts','purchase_allocations','view','workspace','Ver rateio interno de compras','Lê percentuais e histórico somente em compras e projetos atualmente visíveis.',true),
 ('techcontracts.purchase_allocations.manage.workspace','techcontracts','purchase_allocations','manage','workspace','Gerenciar vínculos e rateio de compras','Exige leitura do rateio, edição da compra e visibilidade dos destinos. Não gera financeiro.',true)
ON CONFLICT(key) DO NOTHING;

CREATE SCHEMA purchase_allocations_private;
REVOKE ALL ON SCHEMA purchase_allocations_private FROM PUBLIC,anon,authenticated,service_role;
DO $$BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='techerp_api_subject' AND NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls)
 THEN RAISE EXCEPTION 'Unsafe allocation RLS subject';END IF;
END $$;
GRANT USAGE,CREATE ON SCHEMA purchase_allocations_private TO techerp_api_subject;

CREATE TABLE purchase_allocations_private.revisions(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid NOT NULL,purchase_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision>0),actor_id uuid NOT NULL,request_id uuid NOT NULL,
 request_fingerprint text NOT NULL CHECK(request_fingerprint~'^[a-f0-9]{64}$'),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 10 AND 2000),
 items jsonb NOT NULL CHECK(jsonb_typeof(items)='array'),
 graph_stamp text NOT NULL CHECK(graph_stamp~'^[a-f0-9]{64}$'),created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(purchase_id,revision),UNIQUE(workspace_id,actor_id,request_id)
);
CREATE TABLE purchase_allocations_private.heads(
 purchase_id uuid PRIMARY KEY,workspace_id uuid NOT NULL,revision_id uuid NOT NULL REFERENCES purchase_allocations_private.revisions(id)
);
CREATE INDEX purchase_allocation_revisions_project_lookup ON purchase_allocations_private.revisions USING gin(items jsonb_path_ops);
CREATE INDEX purchase_allocation_revisions_history ON purchase_allocations_private.revisions(purchase_id,revision DESC);
ALTER TABLE purchase_allocations_private.revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_allocations_private.heads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON purchase_allocations_private.revisions,purchase_allocations_private.heads FROM PUBLIC,anon,authenticated,service_role,techerp_api_subject;
CREATE FUNCTION purchase_allocations_private.immutable_revision() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN RAISE EXCEPTION 'O histórico dos vínculos e rateios é imutável.' USING ERRCODE='42501';END $$;
CREATE TRIGGER purchase_allocation_revision_immutable BEFORE UPDATE OR DELETE ON purchase_allocations_private.revisions FOR EACH ROW EXECUTE FUNCTION purchase_allocations_private.immutable_revision();

-- These helpers execute real caller RLS, including restrictive SELECT/UPDATE.
CREATE FUNCTION purchase_allocations_private.visible_contract(i uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$SELECT EXISTS(SELECT 1 FROM public.contracts WHERE id=i)$$;
CREATE FUNCTION purchase_allocations_private.visible_project(i uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$SELECT EXISTS(SELECT 1 FROM public.projects WHERE id=i)$$;
CREATE FUNCTION purchase_allocations_private.visible_deal(i uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$SELECT EXISTS(SELECT 1 FROM public.deals WHERE id=i)$$;
CREATE FUNCTION purchase_allocations_private.writable_contract(i uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE found_id uuid;BEGIN SELECT id INTO found_id FROM public.contracts WHERE id=i FOR UPDATE;RETURN found_id IS NOT NULL;END $$;
CREATE FUNCTION purchase_allocations_private.project_has_deal(p_project uuid,p_deal uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM public.projects p WHERE p.id=p_project AND
  (p.deal_id=p_deal OR EXISTS(SELECT 1 FROM public.project_deal_links l WHERE l.project_id=p.id AND l.workspace_id=p.workspace_id AND l.deal_id=p_deal)))
$$;
-- Authorize unique targets once per set. These bounded booleans still execute
-- actual restrictive RLS as the API subject, never as the privileged caller.
CREATE FUNCTION purchase_allocations_private.visible_targets(p_workspace uuid,p_items jsonb) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 WITH project_ids AS MATERIALIZED(SELECT DISTINCT (i.value->>'projectId')::uuid id FROM jsonb_array_elements(p_items)i),
 deal_ids AS MATERIALIZED(SELECT DISTINCT (d.value->>'dealId')::uuid id FROM jsonb_array_elements(p_items)i CROSS JOIN LATERAL jsonb_array_elements(i.value->'deals')d),
 visible_projects AS MATERIALIZED(SELECT p.id FROM public.projects p JOIN project_ids x ON x.id=p.id WHERE p.workspace_id=p_workspace AND public.work_record_access('techprojects.projects',p.id,'view')),
 visible_deals AS MATERIALIZED(SELECT d.id FROM public.deals d JOIN deal_ids x ON x.id=d.id WHERE d.workspace_id=p_workspace AND d.deleted_at IS NULL AND public.sales_record_access('deals',d.id,'view'))
 SELECT (SELECT count(*) FROM project_ids)=(SELECT count(*) FROM visible_projects)
  AND (SELECT count(*) FROM deal_ids)=(SELECT count(*) FROM visible_deals)
$$;
CREATE FUNCTION purchase_allocations_private.project_deals_visible(p_workspace uuid,p_items jsonb) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 WITH pairs AS MATERIALIZED(SELECT DISTINCT (i.value->>'projectId')::uuid project_id,(d.value->>'dealId')::uuid deal_id FROM jsonb_array_elements(p_items)i CROSS JOIN LATERAL jsonb_array_elements(i.value->'deals')d),
 selected_projects AS MATERIALIZED(SELECT p.id,p.deal_id FROM public.projects p WHERE p.workspace_id=p_workspace AND p.id IN(SELECT project_id FROM pairs)),
 visible_links AS MATERIALIZED(SELECT l.project_id,l.deal_id FROM public.project_deal_links l WHERE l.workspace_id=p_workspace AND l.project_id IN(SELECT project_id FROM pairs))
 SELECT NOT EXISTS(SELECT 1 FROM pairs x LEFT JOIN selected_projects p ON p.id=x.project_id LEFT JOIN visible_links l ON l.project_id=x.project_id AND l.deal_id=x.deal_id WHERE p.id IS NULL OR(p.deal_id IS DISTINCT FROM x.deal_id AND l.deal_id IS NULL))
$$;
ALTER FUNCTION purchase_allocations_private.visible_contract(uuid) OWNER TO techerp_api_subject;
ALTER FUNCTION purchase_allocations_private.visible_project(uuid) OWNER TO techerp_api_subject;
ALTER FUNCTION purchase_allocations_private.visible_deal(uuid) OWNER TO techerp_api_subject;
ALTER FUNCTION purchase_allocations_private.writable_contract(uuid) OWNER TO techerp_api_subject;
ALTER FUNCTION purchase_allocations_private.project_has_deal(uuid,uuid) OWNER TO techerp_api_subject;
ALTER FUNCTION purchase_allocations_private.visible_targets(uuid,jsonb) OWNER TO techerp_api_subject;
ALTER FUNCTION purchase_allocations_private.project_deals_visible(uuid,jsonb) OWNER TO techerp_api_subject;
REVOKE CREATE ON SCHEMA purchase_allocations_private FROM techerp_api_subject;

CREATE FUNCTION purchase_allocations_private.has_key(p_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT coalesce((public.work_access_context()->'keys')?p_key,false)
  AND public.user_has_permission(auth.uid(),(public.work_access_context()->>'workspace')::uuid,p_key)
$$;
CREATE FUNCTION purchase_allocations_private.purchase_actor(p_purchase uuid,p_write boolean,p_special boolean) RETURNS public.contracts
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE ctx jsonb:=public.work_access_context();w uuid:=(ctx->>'workspace')::uuid;c public.contracts;BEGIN
 IF auth.uid() IS NULL OR w IS NULL OR ctx->>'actor' IS DISTINCT FROM auth.uid()::text OR NOT public.is_workspace_member(w,auth.uid())
  OR NOT public.work_record_access('techcontracts.contracts',p_purchase,'view') OR NOT purchase_allocations_private.visible_contract(p_purchase)
 THEN RAISE EXCEPTION 'Compra indisponível ou sem acesso.' USING ERRCODE='42501';END IF;
 SELECT * INTO c FROM public.contracts WHERE id=p_purchase AND workspace_id=w;
 IF c.id IS NULL OR c.role::text<>'client' THEN RAISE EXCEPTION 'Escolha um contrato de compra visível neste workspace.' USING ERRCODE='42501';END IF;
 IF p_write AND(public.is_read_only_view() OR NOT public.work_record_access('techcontracts.contracts',c.id,'update')
  OR(p_special AND(NOT purchase_allocations_private.has_key('techcontracts.purchase_allocations.view.workspace')
   OR NOT purchase_allocations_private.has_key('techcontracts.purchase_allocations.manage.workspace'))))
 THEN RAISE EXCEPTION 'Sem permissão para alterar os vínculos desta compra.' USING ERRCODE='42501';END IF;
 RETURN c;
END $$;
CREATE FUNCTION purchase_allocations_private.issuer_ready(c public.contracts) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT coalesce(c.contracting_legal_entity_id,c.legal_entity_id) IS NOT NULL AND EXISTS(
  SELECT 1 FROM public.legal_entities l WHERE l.id=coalesce(c.contracting_legal_entity_id,c.legal_entity_id) AND l.workspace_id=c.workspace_id)
$$;
CREATE FUNCTION purchase_allocations_private.sale_ids(p_purchase uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT coalesce(array_agg(x.id ORDER BY x.id),'{}') FROM(
  SELECT c.parent_contract_id id FROM public.contracts c WHERE c.id=p_purchase AND c.parent_contract_id IS NOT NULL
  UNION SELECT l.sale_contract_id FROM public.contract_purchase_sales l JOIN public.contracts c ON c.id=l.purchase_contract_id AND c.workspace_id=l.workspace_id WHERE c.id=p_purchase)x
$$;
CREATE FUNCTION purchase_allocations_private.sale_compatible(p public.contracts,s public.contracts) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT coalesce(s.id IS NOT NULL AND p.workspace_id=s.workspace_id AND p.role::text='client' AND s.role::text='provider'
  AND coalesce(to_jsonb(s)->>'document_kind','main') IN('main','amendment')
  AND purchase_allocations_private.issuer_ready(p) AND coalesce(p.contracting_legal_entity_id,p.legal_entity_id)=coalesce(s.contracting_legal_entity_id,s.legal_entity_id)
  AND p.currency IS NOT NULL AND p.currency=s.currency,false)
$$;
CREATE FUNCTION purchase_allocations_private.project_compatible(p public.contracts,p_project uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE pr public.projects;issuer uuid:=coalesce(p.contracting_legal_entity_id,p.legal_entity_id);other uuid;BEGIN
 SELECT * INTO pr FROM public.projects WHERE id=p_project AND workspace_id=p.workspace_id;
 IF pr.id IS NULL OR NOT purchase_allocations_private.issuer_ready(p) THEN RETURN false;END IF;
 other:=nullif(to_jsonb(pr)->>'legal_entity_id','')::uuid;
 IF other IS NOT NULL AND other<>issuer THEN RETURN false;END IF;
 IF pr.contract_id IS NOT NULL THEN
  SELECT coalesce(c.contracting_legal_entity_id,c.legal_entity_id) INTO other FROM public.contracts c WHERE c.id=pr.contract_id AND c.workspace_id=p.workspace_id;
  IF NOT FOUND OR(other IS NOT NULL AND other<>issuer) THEN RETURN false;END IF;
 END IF;
 IF pr.service_id IS NOT NULL THEN
  SELECT coalesce(nullif(to_jsonb(s)->>'legal_entity_id','')::uuid,coalesce(c.contracting_legal_entity_id,c.legal_entity_id)) INTO other
   FROM public.services s LEFT JOIN public.contracts c ON c.id=s.contract_id AND c.workspace_id=s.workspace_id WHERE s.id=pr.service_id AND s.workspace_id=p.workspace_id;
  IF NOT FOUND OR(other IS NOT NULL AND other<>issuer) THEN RETURN false;END IF;
 END IF;
 RETURN true;
END $$;
CREATE FUNCTION purchase_allocations_private.deal_eligible(p public.contracts,p_project uuid,p_deal uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT purchase_allocations_private.visible_deal(p_deal) AND public.sales_record_access('deals',p_deal,'view')
  AND EXISTS(SELECT 1 FROM public.deals d WHERE d.id=p_deal AND d.workspace_id=p.workspace_id AND d.deleted_at IS NULL
   AND(nullif(to_jsonb(d)->>'legal_entity_id','') IS NULL OR(nullif(to_jsonb(d)->>'legal_entity_id',''))::uuid=coalesce(p.contracting_legal_entity_id,p.legal_entity_id)))
  AND purchase_allocations_private.project_has_deal(p_project,p_deal)
  AND EXISTS(SELECT 1 FROM public.contracts s WHERE s.id=ANY(purchase_allocations_private.sale_ids(p.id)) AND s.deal_id=p_deal
   AND purchase_allocations_private.visible_contract(s.id) AND public.work_record_access('techcontracts.contracts',s.id,'view') AND purchase_allocations_private.sale_compatible(p,s))
$$;
CREATE FUNCTION purchase_allocations_private.normalized_items(p_items jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public AS $$
DECLARE item jsonb;child jsonb;result jsonb:='[]';children jsonb;seen uuid[]:='{}';seen_deals uuid[];pid uuid;did uuid;bp numeric;total numeric:=0;subtotal numeric;relations integer:=0;
BEGIN
 IF p_items IS NULL OR jsonb_typeof(p_items)<>'array' OR jsonb_array_length(p_items)>50 OR octet_length(p_items::text)>500000
 THEN RAISE EXCEPTION 'Informe até 50 projetos e um plano limitado.' USING ERRCODE='22023';END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
  IF jsonb_typeof(item)<>'object' OR EXISTS(SELECT 1 FROM jsonb_object_keys(item)k WHERE k NOT IN('projectId','basisPoints','deals'))
   OR NOT(item?'projectId' AND item?'basisPoints' AND item?'deals') OR jsonb_typeof(item->'projectId')<>'string'
   OR (item->>'projectId')!~*'^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
   OR jsonb_typeof(item->'deals')<>'array' OR jsonb_array_length(item->'deals')>50
  THEN RAISE EXCEPTION 'Projeto ou campos do rateio inválidos.' USING ERRCODE='22023';END IF;
  relations:=relations+jsonb_array_length(item->'deals');
  IF relations>500 THEN RAISE EXCEPTION 'O plano permite até 500 relações entre projetos e negócios. Nenhum item foi removido; revise a distribuição.' USING ERRCODE='22023';END IF;
  pid:=(item->>'projectId')::uuid;
  IF pid=ANY(seen) THEN RAISE EXCEPTION 'Projeto repetido no plano.' USING ERRCODE='22023';END IF;seen:=array_append(seen,pid);
  bp:=NULL;
  IF item->'basisPoints'<>'null'::jsonb THEN
   IF jsonb_typeof(item->'basisPoints')<>'number' THEN RAISE EXCEPTION 'Percentual do projeto inválido.' USING ERRCODE='22023';END IF;
   bp:=(item->>'basisPoints')::numeric;
   IF bp<>trunc(bp) OR bp<0 OR bp>10000 THEN RAISE EXCEPTION 'Percentual do projeto inválido.' USING ERRCODE='22023';END IF;
   total:=total+bp;
  ELSIF jsonb_array_length(item->'deals')>0 THEN RAISE EXCEPTION 'Defina o percentual do projeto antes do rateio entre negócios.' USING ERRCODE='22023';END IF;
  children:='[]';seen_deals:='{}';subtotal:=0;
  FOR child IN SELECT value FROM jsonb_array_elements(item->'deals') LOOP
   IF jsonb_typeof(child)<>'object' OR EXISTS(SELECT 1 FROM jsonb_object_keys(child)k WHERE k NOT IN('dealId','basisPoints'))
    OR NOT(child?'dealId' AND child?'basisPoints') OR jsonb_typeof(child->'dealId')<>'string'
    OR(child->>'dealId')!~*'^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' OR jsonb_typeof(child->'basisPoints')<>'number'
   THEN RAISE EXCEPTION 'Negócio ou percentual inválido.' USING ERRCODE='22023';END IF;
   did:=(child->>'dealId')::uuid;IF did=ANY(seen_deals) THEN RAISE EXCEPTION 'Negócio repetido no projeto.' USING ERRCODE='22023';END IF;seen_deals:=array_append(seen_deals,did);
   IF(child->>'basisPoints')::numeric<>trunc((child->>'basisPoints')::numeric) OR(child->>'basisPoints')::numeric NOT BETWEEN 0 AND 10000
   THEN RAISE EXCEPTION 'Percentual do negócio inválido.' USING ERRCODE='22023';END IF;
   subtotal:=subtotal+(child->>'basisPoints')::numeric;children:=children||jsonb_build_array(jsonb_build_object('dealId',did,'basisPoints',(child->>'basisPoints')::integer));
  END LOOP;
  IF subtotal>10000 THEN RAISE EXCEPTION 'O rateio entre negócios ultrapassa 100%% da parcela do projeto.' USING ERRCODE='22023';END IF;
  SELECT coalesce(jsonb_agg(x.value ORDER BY x.value->>'dealId'),'[]') INTO children FROM jsonb_array_elements(children)x;
  result:=result||jsonb_build_array(jsonb_build_object('projectId',pid,'basisPoints',bp::integer,'deals',children));
 END LOOP;
 IF total>10000 THEN RAISE EXCEPTION 'O rateio entre projetos ultrapassa 100%%. Revise os percentuais.' USING ERRCODE='22023';END IF;
 SELECT coalesce(jsonb_agg(x.value ORDER BY x.value->>'projectId'),'[]') INTO result FROM jsonb_array_elements(result)x;RETURN result;
END $$;
CREATE FUNCTION purchase_allocations_private.items_visible(p public.contracts,p_items jsonb) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT purchase_allocations_private.visible_targets(p.workspace_id,p_items)
$$;
CREATE FUNCTION purchase_allocations_private.graph_valid(p public.contracts,p_items jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE item jsonb;selected_deal record;sale_refs uuid[];eligible_sale_deals uuid[];BEGIN
 sale_refs:=purchase_allocations_private.sale_ids(p.id);
 IF NOT purchase_allocations_private.issuer_ready(p) OR EXISTS(SELECT 1 FROM unnest(sale_refs)sid LEFT JOIN public.contracts s ON s.id=sid WHERE NOT purchase_allocations_private.sale_compatible(p,s)) THEN RETURN false;END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
  IF NOT purchase_allocations_private.project_compatible(p,(item->>'projectId')::uuid) THEN RETURN false;END IF;
 END LOOP;
 IF NOT purchase_allocations_private.project_deals_visible(p.workspace_id,p_items) THEN RETURN false;END IF;
 -- Pair eligibility has been proven above under real RLS. Materialize readable
 -- sales once, then verify each distinct deal's current issuer/scope once.
 SELECT coalesce(array_agg(DISTINCT s.deal_id) FILTER(WHERE s.deal_id IS NOT NULL),'{}'::uuid[]) INTO eligible_sale_deals FROM public.contracts s
  WHERE s.id=ANY(sale_refs) AND s.workspace_id=p.workspace_id AND purchase_allocations_private.visible_contract(s.id)
   AND public.work_record_access('techcontracts.contracts',s.id,'view') AND purchase_allocations_private.sale_compatible(p,s);
 FOR selected_deal IN SELECT DISTINCT (d.value->>'dealId')::uuid id FROM jsonb_array_elements(p_items)i CROSS JOIN LATERAL jsonb_array_elements(i.value->'deals')d LOOP
  IF NOT(selected_deal.id=ANY(eligible_sale_deals)) OR NOT purchase_allocations_private.visible_deal(selected_deal.id)
   OR NOT public.sales_record_access('deals',selected_deal.id,'view') OR NOT EXISTS(SELECT 1 FROM public.deals d WHERE d.id=selected_deal.id AND d.workspace_id=p.workspace_id AND d.deleted_at IS NULL
    AND(nullif(to_jsonb(d)->>'legal_entity_id','') IS NULL OR nullif(to_jsonb(d)->>'legal_entity_id','')::uuid=coalesce(p.contracting_legal_entity_id,p.legal_entity_id))) THEN RETURN false;END IF;
 END LOOP;RETURN true;
END $$;
CREATE FUNCTION purchase_allocations_private.graph_stamp(p public.contracts,p_items jsonb) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT encode(extensions.digest(convert_to(jsonb_build_object(
  'purchase',jsonb_build_object('id',p.id,'workspace',p.workspace_id,'role',p.role,'issuer',coalesce(p.contracting_legal_entity_id,p.legal_entity_id),'currency',p.currency,'company',p.counterparty_company_id,'contact',p.counterparty_contact_id,'kind',to_jsonb(p)->'document_kind','counterpartyKind',to_jsonb(p)->'counterparty_kind','hiringPerson',to_jsonb(p)->'hiring_person_id'),
  'sales',coalesce((SELECT jsonb_agg(jsonb_build_object('id',sid,'exists',s.id IS NOT NULL,'role',s.role,'issuer',coalesce(s.contracting_legal_entity_id,s.legal_entity_id),'currency',s.currency,'deal',s.deal_id,'workspace',s.workspace_id,'company',s.counterparty_company_id,'contact',s.counterparty_contact_id,'kind',to_jsonb(s)->'document_kind','counterpartyKind',to_jsonb(s)->'counterparty_kind') ORDER BY sid) FROM unnest(purchase_allocations_private.sale_ids(p.id))sid LEFT JOIN public.contracts s ON s.id=sid),'[]'),
  'projects',coalesce((SELECT jsonb_agg(jsonb_build_object('id',x.value->>'projectId','exists',pr.id IS NOT NULL,'workspace',pr.workspace_id,'contract',pr.contract_id,'service',pr.service_id,'deal',pr.deal_id,'company',pr.company_id,'entity',to_jsonb(pr)->'legal_entity_id',
   'contractIssuer',(SELECT coalesce(c.contracting_legal_entity_id,c.legal_entity_id) FROM public.contracts c WHERE c.id=pr.contract_id AND c.workspace_id=pr.workspace_id),
   'serviceOrigin',(SELECT jsonb_build_object('contract',s.contract_id,'entity',to_jsonb(s)->'legal_entity_id','contractIssuer',coalesce(c.contracting_legal_entity_id,c.legal_entity_id)) FROM public.services s LEFT JOIN public.contracts c ON c.id=s.contract_id AND c.workspace_id=s.workspace_id WHERE s.id=pr.service_id AND s.workspace_id=pr.workspace_id),
   'selectedDeals',coalesce((SELECT jsonb_agg(jsonb_build_object('id',d.value->>'dealId','exists',deal.id IS NOT NULL,'workspace',deal.workspace_id,'company',to_jsonb(deal)->'company_id','entity',to_jsonb(deal)->'legal_entity_id','deleted',deal.deleted_at) ORDER BY d.value->>'dealId') FROM jsonb_array_elements(x.value->'deals')d LEFT JOIN public.deals deal ON deal.id=(d.value->>'dealId')::uuid),'[]'),
   'deals',coalesce((SELECT jsonb_agg(jsonb_build_object('id',l.deal_id,'group',l.delivery_group_key) ORDER BY l.deal_id) FROM public.project_deal_links l WHERE l.project_id=pr.id AND l.workspace_id=pr.workspace_id),'[]')) ORDER BY x.value->>'projectId')
   FROM jsonb_array_elements(p_items)x LEFT JOIN public.projects pr ON pr.id=(x.value->>'projectId')::uuid),'[]')
 )::text,'UTF8'),'sha256'),'hex')
$$;

CREATE FUNCTION purchase_allocations_private.allocation_context(p_purchase uuid,p_validated_revision uuid,p_validated_stamp text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE p public.contracts;r purchase_allocations_private.revisions;h purchase_allocations_private.revisions;item jsonb;child jsonb;
 result jsonb;items jsonb:='[]';children jsonb;entry jsonb;history jsonb:='[]';history_items jsonb:='[]';project_map jsonb;deal_map jsonb;economic boolean;hidden boolean;history_hidden boolean:=false;remaining integer:=10000;current_stamp text;trusted boolean:=false;history_projects uuid[]:='{}';history_deals uuid[]:='{}';candidate_projects uuid[];candidate_deals uuid[];history_limited boolean:=false;
BEGIN
 p:=purchase_allocations_private.purchase_actor(p_purchase,false,false);
 SELECT v.* INTO r FROM purchase_allocations_private.heads hd JOIN purchase_allocations_private.revisions v ON v.id=hd.revision_id AND v.purchase_id=hd.purchase_id AND v.workspace_id=hd.workspace_id WHERE hd.purchase_id=p.id AND hd.workspace_id=p.workspace_id;
 economic:=purchase_allocations_private.has_key('techcontracts.purchase_allocations.view.workspace');
 current_stamp:=CASE WHEN r.id IS NOT NULL THEN purchase_allocations_private.graph_stamp(p,r.items) ELSE NULL END;
 trusted:=coalesce(r.id=p_validated_revision AND r.graph_stamp=p_validated_stamp AND current_stamp=p_validated_stamp,false);
 -- A receipt for the just-inserted locked head reuses only the in-operation
 -- target check. No public read or duplicate request can supply this proof.
 IF trusted THEN hidden:=false;ELSE hidden:=r.id IS NOT NULL AND NOT purchase_allocations_private.items_visible(p,r.items);END IF;
 result:=jsonb_build_object('available',true,'revision',coalesce(r.revision,0),'redacted',hidden,'canViewAllocation',economic,'needsReview',r.id IS NOT NULL AND (r.graph_stamp IS DISTINCT FROM current_stamp OR CASE WHEN trusted THEN false ELSE NOT purchase_allocations_private.graph_valid(p,r.items) END),
  'canManage',NOT hidden AND NOT public.is_read_only_view() AND economic AND purchase_allocations_private.has_key('techcontracts.purchase_allocations.manage.workspace') AND public.work_record_access('techcontracts.contracts',p.id,'update') AND purchase_allocations_private.issuer_ready(p));
 IF hidden THEN RETURN result||jsonb_build_object('items','[]'::jsonb);END IF;
 -- The boolean boundary above authorized every distinct current target. Hydrate
 -- only the declared operational fields once, never monetary contract/deal data.
 SELECT coalesce(jsonb_object_agg(pr.id::text,jsonb_build_object('id',pr.id,'name',pr.name,'status',pr.status)),'{}') INTO project_map FROM public.projects pr WHERE pr.workspace_id=p.workspace_id AND pr.id IN(SELECT (x.value->>'projectId')::uuid FROM jsonb_array_elements(coalesce(r.items,'[]'))x);
 SELECT coalesce(jsonb_object_agg(d.id::text,jsonb_build_object('id',d.id,'name',d.name)),'{}') INTO deal_map FROM public.deals d WHERE d.workspace_id=p.workspace_id AND d.id IN(SELECT (c.value->>'dealId')::uuid FROM jsonb_array_elements(coalesce(r.items,'[]'))x CROSS JOIN LATERAL jsonb_array_elements(x.value->'deals')c);
 FOR item IN SELECT value FROM jsonb_array_elements(coalesce(r.items,'[]')) LOOP
  entry:=jsonb_build_object('project',project_map->(item->>'projectId'));children:='[]';
  FOR child IN SELECT value FROM jsonb_array_elements(item->'deals') LOOP
   children:=children||jsonb_build_array(jsonb_build_object('deal',deal_map->(child->>'dealId'))||CASE WHEN economic THEN jsonb_build_object('basisPoints',child->'basisPoints') ELSE '{}'::jsonb END);
  END LOOP;
  entry:=entry||jsonb_build_object('deals',children);
  IF economic THEN entry:=entry||jsonb_build_object('basisPoints',item->'basisPoints');remaining:=remaining-coalesce((item->>'basisPoints')::integer,0);END IF;
  items:=items||jsonb_build_array(entry);
 END LOOP;
 result:=result||jsonb_build_object('items',items);
 IF economic THEN
  FOR h IN SELECT * FROM purchase_allocations_private.revisions WHERE purchase_id=p.id AND workspace_id=p.workspace_id ORDER BY revision DESC LIMIT 20 LOOP
   -- The history page is bounded by both rows and distinct authorization targets.
   -- Stop before querying a larger target set; no ledger row or current plan is
   -- modified, omitted silently, or treated as an authorization success.
   SELECT coalesce(array_agg(x.id ORDER BY x.id),'{}') INTO candidate_projects FROM(SELECT unnest(history_projects) id UNION SELECT (i.value->>'projectId')::uuid FROM jsonb_array_elements(h.items)i)x;
   SELECT coalesce(array_agg(x.id ORDER BY x.id),'{}') INTO candidate_deals FROM(SELECT unnest(history_deals) id UNION SELECT (d.value->>'dealId')::uuid FROM jsonb_array_elements(h.items)i CROSS JOIN LATERAL jsonb_array_elements(i.value->'deals')d)x;
   IF cardinality(candidate_projects)>50 OR cardinality(candidate_deals)>500 THEN history_limited:=true;EXIT;END IF;
   history_projects:=candidate_projects;history_deals:=candidate_deals;
   history_items:=history_items||h.items;
   history:=history||jsonb_build_array(jsonb_build_object('revision',h.revision,'reason',h.reason,'createdAt',h.created_at,'actorName',(SELECT f.full_name FROM public.profiles f WHERE f.id=h.actor_id AND EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.workspace_id=p.workspace_id AND m.user_id=f.id))));
  END LOOP;
  -- Deduplicate authorization across the bounded history page. A single hidden
  -- historical target still redacts the entire metadata page, exactly as before.
  history_hidden:=NOT purchase_allocations_private.items_visible(p,history_items);
  result:=result||jsonb_build_object('remainingBasisPoints',remaining,'reason',r.reason,'createdAt',r.created_at,'actorName',(SELECT f.full_name FROM public.profiles f WHERE f.id=r.actor_id AND EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.workspace_id=p.workspace_id AND m.user_id=f.id)),
   'history',CASE WHEN history_hidden THEN '[]'::jsonb ELSE history END,'historyRedacted',history_hidden,'historyHasMore',history_limited OR EXISTS(SELECT 1 FROM purchase_allocations_private.revisions WHERE purchase_id=p.id AND workspace_id=p.workspace_id ORDER BY revision DESC OFFSET 20 LIMIT 1));
 END IF;RETURN result;
END $$;

-- Only the successful save below can supply a proof for its newly inserted
-- locked head. Public reads (including idempotent retries) always validate the
-- actual graph and caller RLS in full; no caller-controlled bypass is exposed.
CREATE FUNCTION public.contract_purchase_allocation_context(p_purchase uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT purchase_allocations_private.allocation_context(p_purchase,NULL,NULL)
$$;
CREATE FUNCTION public.contract_purchase_allocation_projects(p_purchase uuid,p_query text DEFAULT '') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE p public.contracts;r jsonb;BEGIN
 p:=purchase_allocations_private.purchase_actor(p_purchase,true,true);
 IF length(coalesce(p_query,''))>160 THEN RAISE EXCEPTION 'Busca limitada a 160 caracteres.' USING ERRCODE='22023';END IF;
 IF EXISTS(SELECT 1 FROM purchase_allocations_private.heads hd JOIN purchase_allocations_private.revisions v ON v.id=hd.revision_id WHERE hd.purchase_id=p.id AND NOT purchase_allocations_private.items_visible(p,v.items)) THEN RAISE EXCEPTION 'Existem vínculos indisponíveis; o plano não pode ser substituído parcialmente.' USING ERRCODE='42501';END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',pr.id,'label',pr.name,'status',pr.status) ORDER BY pr.name,pr.id),'[]') INTO r FROM(
  SELECT x.id,x.name,x.status FROM public.projects x WHERE x.workspace_id=p.workspace_id AND public.work_record_access('techprojects.projects',x.id,'view') AND purchase_allocations_private.visible_project(x.id)
  AND purchase_allocations_private.project_compatible(p,x.id) AND (btrim(coalesce(p_query,''))='' OR strpos(lower(x.name),lower(btrim(p_query)))>0) ORDER BY x.name,x.id LIMIT 25)pr;RETURN r;
END $$;
CREATE FUNCTION public.contract_purchase_allocation_deals(p_purchase uuid,p_project uuid,p_query text DEFAULT '') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE p public.contracts;r jsonb;BEGIN
 p:=purchase_allocations_private.purchase_actor(p_purchase,true,true);
 IF length(coalesce(p_query,''))>160 THEN RAISE EXCEPTION 'Busca limitada a 160 caracteres.' USING ERRCODE='22023';END IF;
 IF NOT purchase_allocations_private.visible_project(p_project) OR NOT public.work_record_access('techprojects.projects',p_project,'view') OR NOT purchase_allocations_private.project_compatible(p,p_project) THEN RAISE EXCEPTION 'Projeto indisponível.' USING ERRCODE='42501';END IF;
 IF EXISTS(SELECT 1 FROM purchase_allocations_private.heads hd JOIN purchase_allocations_private.revisions v ON v.id=hd.revision_id WHERE hd.purchase_id=p.id AND NOT purchase_allocations_private.items_visible(p,v.items)) THEN RAISE EXCEPTION 'Existem vínculos indisponíveis; revise o plano com acesso completo.' USING ERRCODE='42501';END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',d.id,'label',d.name,'status','available') ORDER BY d.name,d.id),'[]') INTO r FROM(
  SELECT x.id,x.name FROM public.deals x WHERE x.workspace_id=p.workspace_id AND purchase_allocations_private.deal_eligible(p,p_project,x.id)
   AND (btrim(coalesce(p_query,''))='' OR strpos(lower(x.name),lower(btrim(p_query)))>0) ORDER BY x.name,x.id LIMIT 25)d;RETURN r;
END $$;

CREATE FUNCTION public.contract_purchase_allocation_save(p_purchase uuid,p_expected_revision integer,p_request uuid,p_reason text,p_items jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE p public.contracts;r purchase_allocations_private.revisions;prior purchase_allocations_private.revisions;items jsonb;why text:=btrim(coalesce(p_reason,''));fp text;stamp text;new_id uuid;
BEGIN
 -- Bound untrusted input before any actor/target RLS query. Oversized input is
 -- rejected explicitly, never truncated or partially authorized.
 items:=purchase_allocations_private.normalized_items(p_items);
 p:=purchase_allocations_private.purchase_actor(p_purchase,true,true);
 IF p_expected_revision IS NULL OR p_expected_revision<0 OR p_request IS NULL OR length(why) NOT BETWEEN 10 AND 2000 THEN RAISE EXCEPTION 'Informe revisão, operação e motivo de 10 a 2000 caracteres.' USING ERRCODE='22023';END IF;
 IF NOT purchase_allocations_private.writable_contract(p.id) THEN RAISE EXCEPTION 'A política atual não permite editar esta compra.' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('purchase-allocation:'||p.workspace_id||':'||p.id,0));
 p:=purchase_allocations_private.purchase_actor(p_purchase,true,true);
 SELECT v.* INTO prior FROM purchase_allocations_private.heads hd JOIN purchase_allocations_private.revisions v ON v.id=hd.revision_id AND v.workspace_id=hd.workspace_id AND v.purchase_id=hd.purchase_id WHERE hd.purchase_id=p.id AND hd.workspace_id=p.workspace_id;
 -- One bounded union checks both prior and proposed targets. A hidden prior
 -- link still blocks clearing/replacement, with no partial-plan overwrite.
 IF NOT purchase_allocations_private.items_visible(p,coalesce(prior.items,'[]')||items) THEN RAISE EXCEPTION 'Plano ou destinos indisponíveis; não substitua vínculos parcialmente visíveis.' USING ERRCODE='42501';END IF;
 fp:=encode(extensions.digest(convert_to(jsonb_build_object('purchaseId',p.id,'expectedRevision',p_expected_revision,'items',items,'reason',why)::text,'UTF8'),'sha256'),'hex');
 SELECT * INTO r FROM purchase_allocations_private.revisions WHERE workspace_id=p.workspace_id AND actor_id=auth.uid() AND request_id=p_request;
 IF r.id IS NOT NULL THEN
  IF r.purchase_id IS DISTINCT FROM p.id OR r.request_fingerprint IS DISTINCT FROM fp THEN RAISE EXCEPTION 'Identificador de operação já utilizado com outros dados.' USING ERRCODE='23514';END IF;
  RETURN public.contract_purchase_allocation_context(p.id)||jsonb_build_object('duplicate',true,'operationRevision',r.revision);
 END IF;
 IF coalesce(prior.revision,0)<>p_expected_revision THEN RAISE EXCEPTION 'O plano mudou. Recarregue antes de confirmar uma nova revisão.' USING ERRCODE='40001';END IF;
 IF NOT purchase_allocations_private.graph_valid(p,items) THEN RAISE EXCEPTION 'Revise os vínculos: projeto, venda, negócio, CNPJ ou moeda incompatível.' USING ERRCODE='23514';END IF;
 stamp:=purchase_allocations_private.graph_stamp(p,items);
 IF NOT purchase_allocations_private.items_visible(p,items) OR stamp IS DISTINCT FROM purchase_allocations_private.graph_stamp(p,items) THEN RAISE EXCEPTION 'Os vínculos mudaram durante a revisão; confira novamente.' USING ERRCODE='40001';END IF;
 INSERT INTO purchase_allocations_private.revisions(workspace_id,purchase_id,revision,actor_id,request_id,request_fingerprint,reason,items,graph_stamp)
 VALUES(p.workspace_id,p.id,coalesce(prior.revision,0)+1,auth.uid(),p_request,fp,why,items,stamp) RETURNING id INTO new_id;
 INSERT INTO purchase_allocations_private.heads(purchase_id,workspace_id,revision_id) VALUES(p.id,p.workspace_id,new_id)
 ON CONFLICT(purchase_id) DO UPDATE SET revision_id=excluded.revision_id;
 RETURN purchase_allocations_private.allocation_context(p.id,new_id,stamp)||jsonb_build_object('duplicate',false,'operationRevision',coalesce(prior.revision,0)+1);
END $$;

CREATE FUNCTION public.project_purchase_allocations(p_project uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE ctx jsonb:=public.work_access_context();w uuid:=(ctx->>'workspace')::uuid;allocation_row record;context jsonb;item jsonb;result jsonb:='[]';n integer:=0;BEGIN
 IF auth.uid() IS NULL OR w IS NULL OR NOT public.is_workspace_member(w,auth.uid()) OR NOT purchase_allocations_private.visible_project(p_project) OR NOT public.work_record_access('techprojects.projects',p_project,'view')
  OR NOT EXISTS(SELECT 1 FROM public.projects pr WHERE pr.id=p_project AND pr.workspace_id=w) THEN RAISE EXCEPTION 'Projeto indisponível.' USING ERRCODE='42501';END IF;
 IF NOT EXISTS(SELECT 1 FROM jsonb_object_keys(ctx->'keys')k WHERE k LIKE 'techcontracts.contracts.view.%') THEN RETURN jsonb_build_object('available',false,'rows','[]'::jsonb,'hasMore',false);END IF;
 FOR allocation_row IN SELECT p.id,p.number,p.title FROM purchase_allocations_private.heads hd JOIN purchase_allocations_private.revisions r ON r.id=hd.revision_id AND r.purchase_id=hd.purchase_id AND r.workspace_id=hd.workspace_id JOIN public.contracts p ON p.id=hd.purchase_id AND p.workspace_id=hd.workspace_id
  WHERE hd.workspace_id=w AND r.items @> jsonb_build_array(jsonb_build_object('projectId',p_project))
  AND purchase_allocations_private.visible_contract(p.id) AND public.work_record_access('techcontracts.contracts',p.id,'view') ORDER BY p.id LIMIT 51 LOOP
  n:=n+1;IF n>50 THEN EXIT;END IF;
  context:=public.contract_purchase_allocation_context(allocation_row.id);
  IF(context->>'redacted')::boolean THEN CONTINUE;END IF;
  SELECT x.value INTO item FROM jsonb_array_elements(context->'items')x WHERE x.value->'project'->>'id'=p_project::text;
  result:=result||jsonb_build_array(jsonb_build_object('purchase',jsonb_build_object('id',allocation_row.id,'label',left(concat_ws(' — ',nullif(allocation_row.number,''),allocation_row.title),520)),'revision',context->'revision','needsReview',context->'needsReview','canViewAllocation',context->'canViewAllocation')
   ||CASE WHEN(context->>'canViewAllocation')::boolean THEN jsonb_build_object('basisPoints',item->'basisPoints') ELSE '{}'::jsonb END);
 END LOOP;
 RETURN jsonb_build_object('available',true,'rows',result,'hasMore',n>50);
END $$;

-- Boolean-only policy helper; no raw private schema access is granted to API roles.
CREATE FUNCTION public.contract_purchase_sale_link_visible(p_purchase uuid,p_sale uuid,p_workspace uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT auth.uid() IS NOT NULL AND (public.work_access_context()->>'workspace')::uuid=p_workspace
  AND public.is_workspace_member(p_workspace,auth.uid())
  AND EXISTS(SELECT 1 FROM public.contracts p WHERE p.id=p_purchase AND p.workspace_id=p_workspace)
  AND EXISTS(SELECT 1 FROM public.contracts s WHERE s.id=p_sale AND s.workspace_id=p_workspace)
  AND public.work_record_access('techcontracts.contracts',p_purchase,'view') AND public.work_record_access('techcontracts.contracts',p_sale,'view')
  AND purchase_allocations_private.visible_contract(p_purchase) AND purchase_allocations_private.visible_contract(p_sale)
$$;
CREATE POLICY purchase_sales_actual_visibility ON public.contract_purchase_sales AS RESTRICTIVE FOR SELECT TO authenticated
 USING(public.contract_purchase_sale_link_visible(purchase_contract_id,sale_contract_id,workspace_id));

CREATE FUNCTION purchase_allocations_private.sale_link_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE p public.contracts;s public.contracts;purchase_id uuid;ws uuid;BEGIN
 IF TG_OP='UPDATE' AND(NEW.id,NEW.workspace_id,NEW.purchase_contract_id,NEW.sale_contract_id,NEW.created_by,NEW.created_at) IS DISTINCT FROM(OLD.id,OLD.workspace_id,OLD.purchase_contract_id,OLD.sale_contract_id,OLD.created_by,OLD.created_at)
 THEN RAISE EXCEPTION 'O vínculo deve ser removido e incluído explicitamente, sem reatribuir sua origem.' USING ERRCODE='42501';END IF;
 purchase_id:=CASE WHEN TG_OP='DELETE' THEN OLD.purchase_contract_id ELSE NEW.purchase_contract_id END;ws:=CASE WHEN TG_OP='DELETE' THEN OLD.workspace_id ELSE NEW.workspace_id END;
 -- Canonical FK cascades occur only after physical parent deletion. A hidden
 -- parent is still visible to this definer check and never earns this escape.
 IF TG_OP='DELETE' AND(NOT EXISTS(SELECT 1 FROM public.workspaces WHERE id=OLD.workspace_id) OR NOT EXISTS(SELECT 1 FROM public.contracts WHERE id=OLD.purchase_contract_id) OR NOT EXISTS(SELECT 1 FROM public.contracts WHERE id=OLD.sale_contract_id)) THEN RETURN OLD;END IF;
 p:=purchase_allocations_private.purchase_actor(purchase_id,true,false);
 IF p.workspace_id IS DISTINCT FROM ws OR NOT purchase_allocations_private.writable_contract(p.id) THEN RAISE EXCEPTION 'Compra indisponível para edição.' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('purchase-allocation:'||p.workspace_id||':'||p.id,0));
 SELECT * INTO s FROM public.contracts WHERE id=CASE WHEN TG_OP='DELETE' THEN OLD.sale_contract_id ELSE NEW.sale_contract_id END AND workspace_id=p.workspace_id;
 IF s.id IS NULL OR NOT public.work_record_access('techcontracts.contracts',s.id,'view') OR NOT purchase_allocations_private.visible_contract(s.id) THEN RAISE EXCEPTION 'Venda indisponível.' USING ERRCODE='42501';END IF;
 IF TG_OP='DELETE' THEN
  IF EXISTS(SELECT 1 FROM purchase_allocations_private.heads hd JOIN purchase_allocations_private.revisions r ON r.id=hd.revision_id WHERE hd.purchase_id=p.id AND EXISTS(SELECT 1 FROM jsonb_array_elements(r.items)i CROSS JOIN LATERAL jsonb_array_elements(i.value->'deals')d WHERE d.value->>'dealId'=s.deal_id::text))
  THEN RAISE EXCEPTION 'A venda está em um rateio atual. Revise o rateio antes de remover o vínculo.' USING ERRCODE='23514';END IF;RETURN OLD;
 END IF;
 IF NOT purchase_allocations_private.sale_compatible(p,s) THEN RAISE EXCEPTION 'Compra e venda precisam ter papéis, CNPJ WK e moeda compatíveis.' USING ERRCODE='23514';END IF;
 IF TG_OP='INSERT' THEN NEW.created_by:=auth.uid();NEW.created_at:=clock_timestamp();END IF;RETURN NEW;
END $$;
CREATE TRIGGER purchase_sales_integrity_guard BEFORE INSERT OR UPDATE OR DELETE ON public.contract_purchase_sales FOR EACH ROW EXECUTE FUNCTION purchase_allocations_private.sale_link_guard();

CREATE OR REPLACE FUNCTION public.contract_purchase_sale_set(p_purchase uuid,p_sale uuid,p_link boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE p public.contracts;s public.contracts;BEGIN
 p:=purchase_allocations_private.purchase_actor(p_purchase,true,false);
 IF p_link IS NULL OR NOT purchase_allocations_private.writable_contract(p.id) THEN RAISE EXCEPTION 'Compra indisponível para edição.' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('purchase-allocation:'||p.workspace_id||':'||p.id,0));
 p:=purchase_allocations_private.purchase_actor(p_purchase,true,false);
 SELECT * INTO s FROM public.contracts WHERE id=p_sale AND workspace_id=p.workspace_id;
 IF s.id IS NULL OR NOT public.work_record_access('techcontracts.contracts',s.id,'view') OR NOT purchase_allocations_private.visible_contract(s.id) THEN RAISE EXCEPTION 'Contrato de venda indisponível.' USING ERRCODE='42501';END IF;
 IF s.id=p.parent_contract_id THEN RETURN jsonb_build_object('linked',true,'primary',true);END IF;
 IF NOT p_link THEN DELETE FROM public.contract_purchase_sales WHERE purchase_contract_id=p.id AND sale_contract_id=s.id AND workspace_id=p.workspace_id;RETURN jsonb_build_object('linked',false);END IF;
 IF NOT purchase_allocations_private.sale_compatible(p,s) THEN RAISE EXCEPTION 'Compra e venda precisam ter papéis, CNPJ WK e moeda compatíveis.' USING ERRCODE='23514';END IF;
 INSERT INTO public.contract_purchase_sales(workspace_id,purchase_contract_id,sale_contract_id,created_by) VALUES(p.workspace_id,p.id,s.id,auth.uid()) ON CONFLICT(purchase_contract_id,sale_contract_id) DO NOTHING;
 RETURN jsonb_build_object('linked',true,'primary',false);
END $$;
CREATE FUNCTION public.purchase_sale_link_candidates(p_purchase uuid,p_query text DEFAULT '',p_selected uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE p public.contracts;r jsonb;BEGIN
 p:=purchase_allocations_private.purchase_actor(p_purchase,true,false);
 IF NOT purchase_allocations_private.writable_contract(p.id) THEN RAISE EXCEPTION 'Compra indisponível para edição.' USING ERRCODE='42501';END IF;
 IF length(coalesce(p_query,''))>160 THEN RAISE EXCEPTION 'Busca limitada a 160 caracteres.' USING ERRCODE='22023';END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.id,'label',coalesce(nullif(s.title,''),nullif(s.number,''),'Contrato de venda'),'hint',coalesce(s.number,'Sem número')) ORDER BY s.created_at DESC,s.id),'[]') INTO r FROM(
  SELECT x.id,x.title,x.number,x.created_at FROM public.contracts x WHERE x.workspace_id=p.workspace_id AND purchase_allocations_private.sale_compatible(p,x)
   AND public.work_record_access('techcontracts.contracts',x.id,'view') AND purchase_allocations_private.visible_contract(x.id)
   AND ((p_selected IS NOT NULL AND x.id=p_selected) OR(p_selected IS NULL AND(btrim(coalesce(p_query,''))='' OR strpos(lower(coalesce(x.title,'')||' '||coalesce(x.number,'')),lower(btrim(p_query)))>0)))
  ORDER BY x.created_at DESC,x.id LIMIT 25)s;RETURN r;
END $$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA purchase_allocations_private FROM PUBLIC,anon,authenticated,service_role,techerp_api_subject;
-- Owners also require EXECUTE when the definer is a non-superuser member.
GRANT EXECUTE ON FUNCTION purchase_allocations_private.visible_contract(uuid),purchase_allocations_private.visible_project(uuid),purchase_allocations_private.visible_deal(uuid),purchase_allocations_private.writable_contract(uuid),purchase_allocations_private.project_has_deal(uuid,uuid),purchase_allocations_private.visible_targets(uuid,jsonb),purchase_allocations_private.project_deals_visible(uuid,jsonb) TO techerp_api_subject;
REVOKE ALL ON FUNCTION public.contract_purchase_allocation_context(uuid),public.contract_purchase_allocation_projects(uuid,text),public.contract_purchase_allocation_deals(uuid,uuid,text),public.contract_purchase_allocation_save(uuid,integer,uuid,text,jsonb),public.project_purchase_allocations(uuid),public.contract_purchase_sale_link_visible(uuid,uuid,uuid),public.purchase_sale_link_candidates(uuid,text,uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.contract_purchase_allocation_context(uuid),public.contract_purchase_allocation_projects(uuid,text),public.contract_purchase_allocation_deals(uuid,uuid,text),public.contract_purchase_allocation_save(uuid,integer,uuid,text,jsonb),public.project_purchase_allocations(uuid),public.contract_purchase_sale_link_visible(uuid,uuid,uuid),public.purchase_sale_link_candidates(uuid,text,uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.contract_purchase_sale_set(uuid,uuid,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.contract_purchase_sale_set(uuid,uuid,boolean) TO authenticated;
NOTIFY pgrst,'reload schema';
