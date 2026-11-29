-- P13: explicit association of existing manual Finance records. No business-row rewrite.
INSERT INTO public.permissions(key,module,resource,action,scope,label_pt,description,is_system) VALUES
 ('techfinance.entries.reconcile_contract.workspace','techfinance','entries','manage','workspace','Conciliar lançamento existente com contrato','Exige leitura e edição do lançamento e leitura atual do contrato; não cria valores ou baixas.',true)
ON CONFLICT(key) DO NOTHING;

CREATE SCHEMA finance_reconciliation_private;
REVOKE ALL ON SCHEMA finance_reconciliation_private FROM PUBLIC,anon,authenticated,service_role;
DO $$BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='techerp_api_subject' AND NOT rolcanlogin AND NOT rolbypassrls AND NOT rolsuper)
 THEN RAISE EXCEPTION 'Unsafe Finance reconciliation RLS reader';END IF;
END $$;
GRANT USAGE,CREATE ON SCHEMA finance_reconciliation_private TO techerp_api_subject;
CREATE TABLE finance_reconciliation_private.contract_associations(
 entry_id uuid PRIMARY KEY,workspace_id uuid NOT NULL,contract_id uuid NOT NULL,service_id uuid,
 actor_id uuid NOT NULL,request_id uuid NOT NULL,reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 10 AND 2000),
 request_fingerprint text NOT NULL CHECK(request_fingerprint~'^[a-f0-9]{64}$'),
 target_identity jsonb NOT NULL CHECK(jsonb_typeof(target_identity)='object'),created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(workspace_id,actor_id,request_id)
);
CREATE INDEX financial_contract_associations_contract ON finance_reconciliation_private.contract_associations(workspace_id,contract_id,entry_id);
ALTER TABLE finance_reconciliation_private.contract_associations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON finance_reconciliation_private.contract_associations FROM PUBLIC,anon,authenticated,service_role,techerp_api_subject;
CREATE FUNCTION finance_reconciliation_private.immutable_association() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN RAISE EXCEPTION 'O histórico da conciliação é imutável.' USING ERRCODE='42501';END $$;
CREATE TRIGGER financial_contract_association_immutable BEFORE UPDATE OR DELETE ON finance_reconciliation_private.contract_associations FOR EACH ROW EXECUTE FUNCTION finance_reconciliation_private.immutable_association();
-- Only newly proved workflow DML earns this receipt. No historical inference or
-- backfill: an absent receipt never purports to prove how an old row was made.
CREATE TABLE finance_reconciliation_private.workflow_entry_receipts(
 entry_id uuid PRIMARY KEY,workspace_id uuid NOT NULL,workflow_id uuid NOT NULL,
 actor_id uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE finance_reconciliation_private.workflow_entry_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON finance_reconciliation_private.workflow_entry_receipts FROM PUBLIC,anon,authenticated,service_role,techerp_api_subject;
CREATE TRIGGER financial_workflow_receipt_immutable BEFORE UPDATE OR DELETE ON finance_reconciliation_private.workflow_entry_receipts FOR EACH ROW EXECUTE FUNCTION finance_reconciliation_private.immutable_association();
-- A checked write can carry multiple current source-contract references without
-- adding them to the financial document or guessing historical provenance.
CREATE TABLE finance_reconciliation_private.workflow_source_contract_receipts(
 entry_id uuid NOT NULL,workspace_id uuid NOT NULL,contract_id uuid NOT NULL,
 workflow_id uuid NOT NULL,actor_id uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(entry_id,contract_id)
);
CREATE INDEX financial_workflow_source_contract ON finance_reconciliation_private.workflow_source_contract_receipts(workspace_id,contract_id,entry_id);
ALTER TABLE finance_reconciliation_private.workflow_source_contract_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON finance_reconciliation_private.workflow_source_contract_receipts FROM PUBLIC,anon,authenticated,service_role,techerp_api_subject;
CREATE TRIGGER financial_workflow_source_contract_immutable BEFORE UPDATE OR DELETE ON finance_reconciliation_private.workflow_source_contract_receipts FOR EACH ROW EXECUTE FUNCTION finance_reconciliation_private.immutable_association();

CREATE FUNCTION finance_reconciliation_private.visible_entry(i uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$SELECT EXISTS(SELECT 1 FROM public.financial_entries WHERE id=i)$$;
ALTER FUNCTION finance_reconciliation_private.visible_entry(uuid) OWNER TO techerp_api_subject;
CREATE FUNCTION finance_reconciliation_private.visible_contract(i uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$SELECT EXISTS(SELECT 1 FROM public.contracts WHERE id=i)$$;
ALTER FUNCTION finance_reconciliation_private.visible_contract(uuid) OWNER TO techerp_api_subject;
CREATE FUNCTION finance_reconciliation_private.visible_service(i uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$SELECT EXISTS(SELECT 1 FROM public.services WHERE id=i)$$;
ALTER FUNCTION finance_reconciliation_private.visible_service(uuid) OWNER TO techerp_api_subject;
-- SELECT FOR UPDATE proves both actual SELECT and additional UPDATE RLS under
-- the non-bypass caller subject, without modifying or emitting a business row.
CREATE FUNCTION finance_reconciliation_private.writable_entry(i uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE found_id uuid;BEGIN SELECT id INTO found_id FROM public.financial_entries WHERE id=i FOR UPDATE;RETURN found_id IS NOT NULL;END $$;
ALTER FUNCTION finance_reconciliation_private.writable_entry(uuid) OWNER TO techerp_api_subject;
REVOKE CREATE ON SCHEMA finance_reconciliation_private FROM techerp_api_subject;

CREATE FUNCTION finance_reconciliation_private.entry_actor(i uuid,p_write boolean DEFAULT false) RETURNS public.financial_entries
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c jsonb:=public.finance_access_context();u uuid:=auth.uid();w uuid:=(c->>'workspace')::uuid;e public.financial_entries;BEGIN
 IF u IS NULL OR w IS NULL OR c->>'actor' IS DISTINCT FROM u::text OR NOT public.is_workspace_member(w,u)
  OR NOT public.finance_entry_access(i,'view') OR NOT finance_reconciliation_private.visible_entry(i) THEN RAISE EXCEPTION 'Lançamento indisponível ou sem permissão.' USING ERRCODE='42501';END IF;
 SELECT * INTO e FROM public.financial_entries WHERE id=i AND workspace_id=w;
 IF e.id IS NULL THEN RAISE EXCEPTION 'Lançamento indisponível ou sem permissão.' USING ERRCODE='42501';END IF;
 IF p_write AND(public.is_read_only_view() OR NOT public.finance_entry_access(i,'update')
  OR (c->'keys'?'techfinance.entries.reconcile_contract.workspace') IS DISTINCT FROM true
  OR NOT public.user_has_permission(u,w,'techfinance.entries.reconcile_contract.workspace'))
 THEN RAISE EXCEPTION 'Sem permissão para conciliar o lançamento com contrato.' USING ERRCODE='42501';END IF;
 RETURN e;
END $$;

-- These are existing canonical generators/claims, not guesses from amount or dates.
CREATE FUNCTION finance_reconciliation_private.manual_source(e public.financial_entries) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT e.id IS NOT NULL AND e.origin_type::text='manual' AND e.origin_id IS NULL
 AND coalesce(e.metadata->>'origin','')<>'workflow_hiring'
 AND coalesce(e.external_ref,'') NOT LIKE 'recurrence:%'
 AND coalesce(e.external_ref,'') NOT LIKE 'payment-terms:%'
 AND coalesce(e.external_ref,'') NOT LIKE 'purchase-payment-terms:%'
 AND coalesce(e.external_ref,'') NOT LIKE 'purchase-payables:%'
 AND coalesce(e.external_ref,'') NOT LIKE 'project_measurement:%'
 AND coalesce(e.external_ref,'') NOT LIKE 'wf:payable:%'
 AND coalesce(e.external_ref,'') NOT LIKE 'wf:receivable:%'
 AND NOT EXISTS(SELECT 1 FROM public.hiring_payable_installments x WHERE x.financial_entry_id=e.id)
 AND NOT EXISTS(SELECT 1 FROM public.hiring_payable_reconciliations x WHERE x.financial_entry_id=e.id AND x.decision='linked')
 AND NOT EXISTS(SELECT 1 FROM public.project_measurement_financial_links x WHERE x.financial_entry_id=e.id AND x.active)
 AND NOT EXISTS(SELECT 1 FROM finance_reconciliation_private.workflow_entry_receipts x WHERE x.entry_id=e.id)
$$;

CREATE FUNCTION finance_reconciliation_private.compatible_contract(e public.financial_entries,c public.contracts,p_service uuid DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE s public.services;BEGIN
 IF e.id IS NULL OR c.id IS NULL OR e.workspace_id IS DISTINCT FROM c.workspace_id
  OR NOT finance_reconciliation_private.manual_source(e) OR NOT finance_reconciliation_private.visible_contract(c.id)
  OR NOT public.work_record_access('techcontracts.contracts',c.id,'view')
  OR c.status::text IN('canceled','cancelled','terminated')
  OR EXISTS(SELECT 1 FROM public.contract_legacy_discards x WHERE x.contract_id=c.id)
  OR NOT EXISTS(SELECT 1 FROM public.legal_entities l WHERE l.id=coalesce(c.contracting_legal_entity_id,c.legal_entity_id) AND l.workspace_id=e.workspace_id AND l.active)
  OR (e.contract_id IS NOT NULL AND e.contract_id IS DISTINCT FROM c.id)
  OR e.service_id IS NOT NULL AND e.service_id IS DISTINCT FROM p_service
  OR(e.project_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.projects p WHERE p.id=e.project_id AND p.workspace_id=e.workspace_id AND(p.contract_id IS NULL OR p.contract_id=c.id)))
  OR e.direction::text IS DISTINCT FROM (CASE c.role::text WHEN 'provider' THEN 'receivable' WHEN 'client' THEN 'payable' END)
  OR e.currency IS NULL OR c.currency IS NULL OR e.currency IS DISTINCT FROM c.currency
  OR e.legal_entity_id IS NULL OR e.legal_entity_id IS DISTINCT FROM coalesce(c.contracting_legal_entity_id,c.legal_entity_id)
  OR e.counterparty_company_id IS NULL OR c.counterparty_company_id IS NULL
  OR e.counterparty_company_id IS DISTINCT FROM c.counterparty_company_id
  OR e.counterparty_legal_entity_id IS NOT NULL THEN RETURN false;END IF;
 IF p_service IS NOT NULL THEN
  IF NOT finance_reconciliation_private.visible_service(p_service) OR NOT public.work_record_access('techservice.services',p_service,'view') THEN RETURN false;END IF;
  SELECT * INTO s FROM public.services WHERE id=p_service AND workspace_id=e.workspace_id;
  IF s.id IS NULL OR s.contract_id IS NOT NULL OR s.role IS DISTINCT FROM c.role OR s.legal_entity_id IS DISTINCT FROM e.legal_entity_id
   OR NOT EXISTS(SELECT 1 FROM services_private.contract_associations a WHERE a.service_id=s.id AND a.workspace_id=e.workspace_id AND a.contract_id=c.id)
   OR NOT services_private.association_target_matches(s.id,c.id) THEN RETURN false;END IF;
 END IF;
 RETURN true;
END $$;
CREATE FUNCTION finance_reconciliation_private.contract_dto(c public.contracts) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public AS $$
 SELECT jsonb_build_object('id',c.id,'label',coalesce(nullif(concat_ws(' — ',nullif(c.number,''),nullif(c.title,'')),''),'Contrato'),'role',c.role,'status',c.status)
$$;
CREATE FUNCTION finance_reconciliation_private.contract_identity(c public.contracts) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT services_private.association_contract_identity(c.id)
$$;

CREATE FUNCTION public.finance_contract_reconciliation_context(p_entry uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE e public.financial_entries;a finance_reconciliation_private.contract_associations;c public.contracts;s public.services;dto jsonb;can_manage boolean;BEGIN
 e:=finance_reconciliation_private.entry_actor(p_entry,false);
 SELECT * INTO a FROM finance_reconciliation_private.contract_associations WHERE entry_id=e.id AND workspace_id=e.workspace_id;
 IF a.entry_id IS NULL THEN
  can_manage:=NOT public.is_read_only_view() AND public.finance_entry_access(e.id,'update')
   AND coalesce(public.finance_access_context()->'keys'?'techfinance.entries.reconcile_contract.workspace',false)
   AND public.user_has_permission(auth.uid(),e.workspace_id,'techfinance.entries.reconcile_contract.workspace') AND finance_reconciliation_private.manual_source(e);
  RETURN jsonb_build_object('linked',false,'association',NULL,'canManage',coalesce(can_manage,false));
 END IF;
 SELECT * INTO c FROM public.contracts WHERE id=a.contract_id AND workspace_id=e.workspace_id;
 IF NOT finance_reconciliation_private.compatible_contract(e,c,a.service_id) OR a.target_identity IS DISTINCT FROM finance_reconciliation_private.contract_identity(c)
 THEN RETURN jsonb_build_object('linked',true,'association',NULL,'canManage',false);END IF;
 IF a.service_id IS NOT NULL THEN SELECT * INTO s FROM public.services WHERE id=a.service_id AND workspace_id=e.workspace_id;END IF;
 dto:=jsonb_build_object('id',e.id,'contract',finance_reconciliation_private.contract_dto(c),'service',CASE WHEN s.id IS NOT NULL THEN jsonb_build_object('id',s.id,'name',s.name) END,
  'actorName',(SELECT p.full_name FROM public.profiles p WHERE p.id=a.actor_id AND EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.workspace_id=e.workspace_id AND m.user_id=p.id)),
  'createdAt',a.created_at,'reason',a.reason);
 RETURN jsonb_build_object('linked',true,'association',dto,'canManage',false);
END $$;

CREATE FUNCTION public.finance_contract_candidates(p_entry uuid,p_query text DEFAULT '') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE e public.financial_entries;r jsonb;BEGIN
 e:=finance_reconciliation_private.entry_actor(p_entry,true);
 IF length(coalesce(p_query,''))>160 THEN RAISE EXCEPTION 'Pesquise com até 160 caracteres.' USING ERRCODE='22023';END IF;
 IF NOT finance_reconciliation_private.manual_source(e) THEN RAISE EXCEPTION 'A origem deste lançamento exige seu fluxo financeiro canônico.' USING ERRCODE='23514';END IF;
 IF EXISTS(SELECT 1 FROM finance_reconciliation_private.contract_associations WHERE entry_id=e.id) THEN RETURN '[]';END IF;
 SELECT coalesce(jsonb_agg(finance_reconciliation_private.contract_dto(x) ORDER BY x.updated_at DESC,x.id),'[]') INTO r
 FROM(SELECT c.* FROM public.contracts c WHERE c.workspace_id=e.workspace_id AND finance_reconciliation_private.compatible_contract(e,c,e.service_id)
  AND(lower(coalesce(p_query,''))='' OR strpos(lower(coalesce(c.title,'')||' '||coalesce(c.number,'')),lower(btrim(p_query)))>0)
  ORDER BY c.updated_at DESC,c.id LIMIT 25)x;
 RETURN r;
END $$;

CREATE FUNCTION public.finance_contract_service_candidates(p_entry uuid,p_contract uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE e public.financial_entries;c public.contracts;r jsonb;BEGIN
 e:=finance_reconciliation_private.entry_actor(p_entry,true);
 SELECT * INTO c FROM public.contracts WHERE id=p_contract AND workspace_id=e.workspace_id;
 IF NOT finance_reconciliation_private.compatible_contract(e,c,e.service_id) THEN RAISE EXCEPTION 'Contrato indisponível ou incompatível com o lançamento.' USING ERRCODE='42501';END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'name',x.name) ORDER BY x.name,x.id),'[]') INTO r FROM(
  SELECT s.id,s.name FROM services_private.contract_associations a JOIN public.services s ON s.id=a.service_id AND s.workspace_id=a.workspace_id
  WHERE a.workspace_id=e.workspace_id AND a.contract_id=c.id AND finance_reconciliation_private.compatible_contract(e,c,s.id)
  ORDER BY s.name,s.id LIMIT 101)x;
 IF jsonb_array_length(r)>100 THEN RAISE EXCEPTION 'Mais de 100 serviços compatíveis. Consulte a listagem de serviços antes de escolher a associação.' USING ERRCODE='22023';END IF;
 RETURN r;
END $$;

CREATE FUNCTION public.finance_contract_reconcile(p_entry uuid,p_contract uuid,p_service uuid,p_request uuid,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE e public.financial_entries;c public.contracts;a finance_reconciliation_private.contract_associations;why text:=btrim(coalesce(p_reason,''));fingerprint text;BEGIN
 e:=finance_reconciliation_private.entry_actor(p_entry,true);
 IF p_contract IS NULL OR p_request IS NULL OR length(why) NOT BETWEEN 10 AND 2000 THEN RAISE EXCEPTION 'Informe contrato, operação e motivo (10 a 2000 caracteres).' USING ERRCODE='22023';END IF;
 fingerprint:=encode(extensions.digest(convert_to(jsonb_build_object('entry',p_entry,'contract',p_contract,'service',p_service,'reason',why)::text,'UTF8'),'sha256'),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended('finance-contract-request:'||e.workspace_id||':'||auth.uid()||':'||p_request,0));
 IF NOT finance_reconciliation_private.visible_contract(p_contract) THEN RAISE EXCEPTION 'Contrato indisponível.' USING ERRCODE='42501';END IF;
 -- Parent-first matches the existing contract generators. Shared locks remain
 -- compatible with their FK KEY SHARE checks; no advisory/parent inversion.
 SELECT * INTO c FROM public.contracts WHERE id=p_contract AND workspace_id=e.workspace_id FOR SHARE;
 IF c.id IS NULL THEN RAISE EXCEPTION 'Contrato indisponível.' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('finance-contract-model:'||e.workspace_id||':'||c.id,0));
 IF NOT finance_reconciliation_private.writable_entry(p_entry) THEN RAISE EXCEPTION 'A política atual não permite atualizar este lançamento.' USING ERRCODE='42501';END IF;
 SELECT * INTO e FROM public.financial_entries WHERE id=p_entry AND workspace_id=e.workspace_id FOR UPDATE;
 e:=finance_reconciliation_private.entry_actor(p_entry,true);
 SELECT * INTO a FROM finance_reconciliation_private.contract_associations WHERE workspace_id=e.workspace_id AND actor_id=auth.uid() AND request_id=p_request;
 IF a.entry_id IS NOT NULL THEN
  IF a.entry_id IS DISTINCT FROM e.id OR a.request_fingerprint IS DISTINCT FROM fingerprint THEN RAISE EXCEPTION 'A operação já foi usada com outros dados.' USING ERRCODE='23514';END IF;
  RETURN public.finance_contract_reconciliation_context(e.id)||jsonb_build_object('duplicate',true);
 END IF;
 IF EXISTS(SELECT 1 FROM finance_reconciliation_private.contract_associations WHERE entry_id=e.id) THEN RAISE EXCEPTION 'Este lançamento já possui associação financeira; o histórico não pode ser sobrescrito.' USING ERRCODE='23514';END IF;
 IF e.counterparty_company_id IS NULL THEN RAISE EXCEPTION 'Identifique a empresa contraparte no lançamento antes de conciliar. Esta operação exige a mesma empresa no contrato; contrapartes PF sem identidade financeira própria ainda não são compatíveis.' USING ERRCODE='23514';END IF;
 IF NOT finance_reconciliation_private.compatible_contract(e,c,p_service) THEN RAISE EXCEPTION 'Contrato ou serviço indisponível ou incompatível com a origem, direção, moeda, CNPJ ou contraparte do lançamento.' USING ERRCODE='23514';END IF;
 IF EXISTS(SELECT 1 FROM public.financial_entries f WHERE f.workspace_id=e.workspace_id AND f.status::text<>'cancelled'
  AND NOT finance_reconciliation_private.manual_source(f)
  AND(f.contract_id=c.id OR(f.origin_type::text='contract' AND f.origin_id=c.id)
   OR EXISTS(SELECT 1 FROM public.services s WHERE s.id=f.service_id AND s.workspace_id=e.workspace_id AND s.contract_id=c.id)
   OR EXISTS(SELECT 1 FROM public.projects p WHERE p.id=f.project_id AND p.workspace_id=e.workspace_id AND p.contract_id=c.id)
   OR EXISTS(SELECT 1 FROM public.projects p JOIN public.services s ON s.id=p.service_id AND s.workspace_id=p.workspace_id WHERE p.id=f.project_id AND p.workspace_id=e.workspace_id AND s.contract_id=c.id)
   OR EXISTS(SELECT 1 FROM public.projects p JOIN services_private.contract_associations sa ON sa.service_id=p.service_id AND sa.workspace_id=p.workspace_id WHERE p.id=f.project_id AND p.workspace_id=e.workspace_id AND sa.contract_id=c.id)
   OR EXISTS(SELECT 1 FROM finance_reconciliation_private.workflow_source_contract_receipts wr WHERE wr.entry_id=f.id AND wr.workspace_id=e.workspace_id AND wr.contract_id=c.id)
   OR c.id=ANY(finance_reconciliation_private.workflow_metadata_contract_refs(f,false))))
 THEN RAISE EXCEPTION 'O contrato já possui obrigação financeira gerada. Revise os lançamentos antes de conciliar; nenhum valor foi alterado.' USING ERRCODE='23514';END IF;
 INSERT INTO finance_reconciliation_private.contract_associations(entry_id,workspace_id,contract_id,service_id,actor_id,request_id,reason,request_fingerprint,target_identity)
 VALUES(e.id,e.workspace_id,c.id,p_service,auth.uid(),p_request,why,fingerprint,finance_reconciliation_private.contract_identity(c));
 RETURN public.finance_contract_reconciliation_context(e.id)||jsonb_build_object('duplicate',false);
END $$;

-- Keep later source retargeting from silently reinterpreting a reconciled record.
-- Ordinary Finance edits, due dates, statuses and payment-derived balances stay canonical.
CREATE FUNCTION finance_reconciliation_private.protect_financial_source() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF TG_OP='DELETE' THEN RETURN OLD;END IF;
 IF TG_OP='INSERT' THEN
  IF EXISTS(SELECT 1 FROM finance_reconciliation_private.contract_associations WHERE entry_id=NEW.id) THEN RAISE EXCEPTION 'Identificador com histórico financeiro não pode ser reutilizado.' USING ERRCODE='42501';END IF;RETURN NEW;
 END IF;
 IF EXISTS(SELECT 1 FROM finance_reconciliation_private.contract_associations WHERE entry_id=OLD.id)
 AND(NEW.id,NEW.workspace_id,NEW.origin_type,NEW.origin_id,NEW.contract_id,NEW.service_id,NEW.project_id,NEW.direction,NEW.currency,NEW.legal_entity_id,NEW.counterparty_company_id,NEW.counterparty_legal_entity_id,NEW.external_ref,NEW.metadata->>'origin',NEW.metadata->>'source_id',NEW.metadata->>'source_entity')
  IS DISTINCT FROM(OLD.id,OLD.workspace_id,OLD.origin_type,OLD.origin_id,OLD.contract_id,OLD.service_id,OLD.project_id,OLD.direction,OLD.currency,OLD.legal_entity_id,OLD.counterparty_company_id,OLD.counterparty_legal_entity_id,OLD.external_ref,OLD.metadata->>'origin',OLD.metadata->>'source_id',OLD.metadata->>'source_entity')
 THEN RAISE EXCEPTION 'Origem e partes do lançamento conciliado são imutáveis; use seu fluxo de revisão.' USING ERRCODE='42501';END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER aa_financial_contract_source_guard BEFORE INSERT OR UPDATE OR DELETE ON public.financial_entries FOR EACH ROW EXECUTE FUNCTION finance_reconciliation_private.protect_financial_source();

-- Real workflow DML binds its subject to this transaction in the protected
-- session table. A custom GUC or client-supplied JSON never establishes proof.
CREATE FUNCTION finance_reconciliation_private.proved_workflow_insert(e public.financial_entries) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM techerp_api.subject_sessions s JOIN public.workflows w ON w.id=s.api_key_id AND w.workspace_id=s.workspace_id
  WHERE s.txid=txid_current_if_assigned() AND s.user_id=auth.uid() AND s.workspace_id=e.workspace_id
  AND s.user_id=coalesce(w.execution_user_id,w.owner_id) AND e.owner_id=s.user_id AND w.enabled AND w.status::text='published')
$$;
CREATE FUNCTION finance_reconciliation_private.capture_workflow_receipt() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 INSERT INTO finance_reconciliation_private.workflow_entry_receipts(entry_id,workspace_id,workflow_id,actor_id)
 SELECT NEW.id,NEW.workspace_id,w.id,s.user_id
 FROM techerp_api.subject_sessions s JOIN public.workflows w ON w.id=s.api_key_id AND w.workspace_id=s.workspace_id
 WHERE s.txid=txid_current_if_assigned() AND s.user_id=auth.uid() AND s.workspace_id=NEW.workspace_id
  AND s.user_id=coalesce(w.execution_user_id,w.owner_id) AND NEW.owner_id=s.user_id AND w.enabled AND w.status::text='published';
 RETURN NEW;
END $$;
CREATE TRIGGER aa_financial_workflow_receipt AFTER INSERT ON public.financial_entries FOR EACH ROW EXECUTE FUNCTION finance_reconciliation_private.capture_workflow_receipt();
CREATE FUNCTION finance_reconciliation_private.prevent_derived_finance() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE automatic boolean;cid uuid;ids uuid[];metadata_refs uuid[];BEGIN
 IF TG_OP='UPDATE' THEN
  IF(NEW.id,NEW.workspace_id,NEW.origin_type,NEW.origin_id,NEW.contract_id,NEW.service_id,NEW.project_id,NEW.external_ref,NEW.metadata->>'origin',NEW.metadata->>'source_id',NEW.metadata->>'source_entity')
   IS NOT DISTINCT FROM(OLD.id,OLD.workspace_id,OLD.origin_type,OLD.origin_id,OLD.contract_id,OLD.service_id,OLD.project_id,OLD.external_ref,OLD.metadata->>'origin',OLD.metadata->>'source_id',OLD.metadata->>'source_entity') THEN RETURN NEW;END IF;
 END IF;
 automatic:=NEW.origin_type::text IN('contract','service','project_milestone','project_measurement')
  OR TG_OP='UPDATE'
  OR coalesce(NEW.metadata->>'origin','')='workflow_hiring'
  OR coalesce(NEW.external_ref,'') LIKE 'wf:payable:%' OR coalesce(NEW.external_ref,'') LIKE 'wf:receivable:%'
  OR coalesce(NEW.external_ref,'') LIKE 'recurrence:%'
  OR coalesce(NEW.external_ref,'') LIKE 'payment-terms:%' OR coalesce(NEW.external_ref,'') LIKE 'purchase-payment-terms:%'
  OR coalesce(NEW.external_ref,'') LIKE 'purchase-payables:%' OR coalesce(NEW.external_ref,'') LIKE 'project_measurement:%'
  OR finance_reconciliation_private.proved_workflow_insert(NEW);
 IF NOT coalesce(automatic,false) THEN RETURN NEW;END IF;
 metadata_refs:=finance_reconciliation_private.workflow_metadata_contract_refs(NEW,true);
 SELECT coalesce(array_agg(x.id ORDER BY x.id),'{}') INTO ids FROM(
  SELECT DISTINCT v.id FROM(
   SELECT NEW.contract_id AS id
   UNION ALL SELECT unnest(metadata_refs)
   UNION ALL SELECT NEW.origin_id WHERE NEW.origin_type::text='contract'
   UNION ALL SELECT s.contract_id FROM public.services s WHERE s.id=NEW.service_id AND s.workspace_id=NEW.workspace_id
   UNION ALL SELECT a.contract_id FROM services_private.contract_associations a WHERE a.service_id=NEW.service_id AND a.workspace_id=NEW.workspace_id
   UNION ALL SELECT p.contract_id FROM public.projects p WHERE p.id=NEW.project_id AND p.workspace_id=NEW.workspace_id
   UNION ALL SELECT s.contract_id FROM public.projects p JOIN public.services s ON s.id=p.service_id AND s.workspace_id=p.workspace_id WHERE p.id=NEW.project_id AND p.workspace_id=NEW.workspace_id
   UNION ALL SELECT a.contract_id FROM public.projects p JOIN services_private.contract_associations a ON a.service_id=p.service_id AND a.workspace_id=p.workspace_id WHERE p.id=NEW.project_id AND p.workspace_id=NEW.workspace_id
   UNION ALL SELECT s.contract_id FROM public.services s WHERE s.id=NEW.origin_id AND s.workspace_id=NEW.workspace_id AND NEW.origin_type::text='service'
   UNION ALL SELECT a.contract_id FROM services_private.contract_associations a WHERE a.service_id=NEW.origin_id AND a.workspace_id=NEW.workspace_id AND NEW.origin_type::text='service'
   UNION ALL SELECT p.contract_id FROM public.project_milestones m JOIN public.projects p ON p.id=m.project_id AND p.workspace_id=m.workspace_id WHERE m.id=NEW.origin_id AND m.workspace_id=NEW.workspace_id AND NEW.origin_type::text='project_milestone'
   UNION ALL SELECT m.contract_id FROM public.project_measurements m WHERE m.id=NEW.origin_id AND m.workspace_id=NEW.workspace_id AND NEW.origin_type::text='project_measurement'
  )v WHERE v.id IS NOT NULL)x;
 FOREACH cid IN ARRAY ids LOOP
  PERFORM 1 FROM public.contracts WHERE id=cid AND workspace_id=NEW.workspace_id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Contrato da origem financeira indisponível.' USING ERRCODE='42501';END IF;
 END LOOP;
 FOREACH cid IN ARRAY ids LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('finance-contract-model:'||NEW.workspace_id||':'||cid,0));
 END LOOP;
 IF NEW.metadata->>'origin'='workflow_hiring'
  AND NEW.metadata->>'source_entity' IN('contracts','services','financial_entries','projects','project_tasks','project_milestones') THEN
  PERFORM finance_reconciliation_private.lock_workflow_source(NEW.metadata->>'source_entity',(NEW.metadata->>'source_id')::uuid,NEW.workspace_id);
  IF metadata_refs IS DISTINCT FROM finance_reconciliation_private.workflow_metadata_contract_refs(NEW,true)
  THEN RAISE EXCEPTION 'A origem financeira foi alterada; confira os dados atuais.' USING ERRCODE='40001';END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM finance_reconciliation_private.contract_associations a WHERE a.workspace_id=NEW.workspace_id AND a.contract_id=ANY(ids))
 THEN RAISE EXCEPTION 'Contrato conciliado usa financeiro manual. A geração automática foi bloqueada para evitar duplicidade.' USING ERRCODE='23514';END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER aa_financial_contract_derived_guard BEFORE INSERT OR UPDATE ON public.financial_entries FOR EACH ROW EXECUTE FUNCTION finance_reconciliation_private.prevent_derived_finance();

-- Deny-only predicate for the canonical engine AFTER its live source/executor
-- proof. This service endpoint never reveals IDs, changes records or grants an
-- action. A stale/mismatched source fails closed instead of looking unlinked.
CREATE FUNCTION finance_reconciliation_private.source_contract_refs(p_table text,p_source uuid,p_workspace uuid) RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE refs uuid[];source_found boolean:=false;project_ref uuid;e public.financial_entries;BEGIN
 IF p_source IS NULL OR p_workspace IS NULL OR p_table IS NULL
  OR p_table NOT IN('contracts','services','financial_entries','projects','project_tasks','project_milestones')
 THEN RAISE EXCEPTION 'Origem financeira de workflow inválida.' USING ERRCODE='22023';END IF;
 CASE p_table
 WHEN 'contracts' THEN
  SELECT true,ARRAY[c.id] INTO source_found,refs FROM public.contracts c WHERE c.id=p_source AND c.workspace_id=p_workspace;
 WHEN 'services' THEN
  SELECT true,array_remove(ARRAY[s.contract_id,a.contract_id],NULL) INTO source_found,refs
  FROM public.services s LEFT JOIN services_private.contract_associations a ON a.service_id=s.id AND a.workspace_id=s.workspace_id
  WHERE s.id=p_source AND s.workspace_id=p_workspace;
 WHEN 'financial_entries' THEN
  SELECT * INTO e FROM public.financial_entries f WHERE f.id=p_source AND f.workspace_id=p_workspace;
  source_found:=e.id IS NOT NULL;
  IF source_found THEN
   SELECT array_agg(DISTINCT x.id) INTO refs FROM(
    SELECT e.contract_id AS id
    UNION ALL SELECT e.origin_id WHERE e.origin_type::text='contract'
    UNION ALL SELECT a.contract_id FROM finance_reconciliation_private.contract_associations a WHERE a.entry_id=e.id AND a.workspace_id=p_workspace
    UNION ALL SELECT a.contract_id FROM finance_reconciliation_private.workflow_source_contract_receipts a WHERE a.entry_id=e.id AND a.workspace_id=p_workspace
    UNION ALL SELECT s.contract_id FROM public.services s WHERE s.workspace_id=p_workspace AND(s.id=e.service_id OR(e.origin_type::text='service' AND s.id=e.origin_id))
    UNION ALL SELECT a.contract_id FROM services_private.contract_associations a WHERE a.workspace_id=p_workspace AND(a.service_id=e.service_id OR(e.origin_type::text='service' AND a.service_id=e.origin_id))
    UNION ALL SELECT p.contract_id FROM public.projects p WHERE p.id=e.project_id AND p.workspace_id=p_workspace
    UNION ALL SELECT s.contract_id FROM public.projects p JOIN public.services s ON s.id=p.service_id AND s.workspace_id=p.workspace_id WHERE p.id=e.project_id AND p.workspace_id=p_workspace
    UNION ALL SELECT a.contract_id FROM public.projects p JOIN services_private.contract_associations a ON a.service_id=p.service_id AND a.workspace_id=p.workspace_id WHERE p.id=e.project_id AND p.workspace_id=p_workspace
    UNION ALL SELECT p.contract_id FROM public.project_milestones m JOIN public.projects p ON p.id=m.project_id AND p.workspace_id=m.workspace_id WHERE m.id=e.origin_id AND m.workspace_id=p_workspace AND e.origin_type::text='project_milestone'
    UNION ALL SELECT m.contract_id FROM public.project_measurements m WHERE m.id=e.origin_id AND m.workspace_id=p_workspace AND e.origin_type::text='project_measurement'
   )x WHERE x.id IS NOT NULL;
  END IF;
 WHEN 'projects' THEN
  SELECT true,array_remove(ARRAY[p.contract_id,s.contract_id,a.contract_id],NULL) INTO source_found,refs
  FROM public.projects p LEFT JOIN public.services s ON s.id=p.service_id AND s.workspace_id=p.workspace_id
  LEFT JOIN services_private.contract_associations a ON a.service_id=p.service_id AND a.workspace_id=p.workspace_id
  WHERE p.id=p_source AND p.workspace_id=p_workspace;
 WHEN 'project_tasks' THEN
  SELECT true,t.project_id INTO source_found,project_ref FROM public.project_tasks t WHERE t.id=p_source AND t.workspace_id=p_workspace;
 WHEN 'project_milestones' THEN
  SELECT true,m.project_id INTO source_found,project_ref FROM public.project_milestones m WHERE m.id=p_source AND m.workspace_id=p_workspace;
 END CASE;
 IF source_found IS DISTINCT FROM true THEN RAISE EXCEPTION 'Origem financeira de workflow indisponível.' USING ERRCODE='42501';END IF;
 IF p_table IN('project_tasks','project_milestones') THEN
  SELECT array_remove(ARRAY[p.contract_id,s.contract_id,a.contract_id],NULL) INTO refs
  FROM public.projects p LEFT JOIN public.services s ON s.id=p.service_id AND s.workspace_id=p.workspace_id
  LEFT JOIN services_private.contract_associations a ON a.service_id=p.service_id AND a.workspace_id=p.workspace_id
  WHERE p.id=project_ref AND p.workspace_id=p_workspace;
  IF NOT FOUND THEN RAISE EXCEPTION 'Projeto da origem financeira indisponível.' USING ERRCODE='42501';END IF;
 END IF;
 RETURN coalesce((SELECT array_agg(x.id ORDER BY x.id) FROM(SELECT DISTINCT unnest(refs) AS id)x WHERE x.id IS NOT NULL),'{}'::uuid[]);
END $$;
-- Named financial actions already persist finite origin metadata. It is used
-- only to deny automation/duplication, never to establish access or a party.
CREATE FUNCTION finance_reconciliation_private.workflow_metadata_contract_refs(e public.financial_entries,p_strict boolean) RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE source_table text:=e.metadata->>'source_entity';source_text text:=e.metadata->>'source_id';BEGIN
 IF coalesce(e.metadata->>'origin','')<>'workflow_hiring' OR source_table IS NULL
  OR source_table NOT IN('contracts','services','financial_entries','projects','project_tasks','project_milestones') THEN RETURN '{}'::uuid[];END IF;
 IF source_text IS NULL OR source_text!~*'^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' THEN
  IF p_strict THEN RAISE EXCEPTION 'Origem financeira do workflow inválida.' USING ERRCODE='22023';END IF;
  RETURN '{}'::uuid[];
 END IF;
 BEGIN
  RETURN finance_reconciliation_private.source_contract_refs(source_table,source_text::uuid,e.workspace_id);
 EXCEPTION WHEN insufficient_privilege THEN
  IF p_strict THEN RAISE;END IF;
  RETURN '{}'::uuid[];
 END;
END $$;
CREATE FUNCTION public.finance_source_automation_blocked(p_table text,p_source uuid,p_workspace uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE refs uuid[];BEGIN
 refs:=finance_reconciliation_private.source_contract_refs(p_table,p_source,p_workspace);
 RETURN EXISTS(SELECT 1 FROM finance_reconciliation_private.contract_associations a WHERE a.workspace_id=p_workspace AND a.contract_id=ANY(refs));
END $$;

-- Lock only the finite, fresh source graph after locking its contract parents.
-- A concurrent retarget is rejected by the subsequent reference-set recheck;
-- no action is performed with an event snapshot or a guessed last workflow run.
CREATE FUNCTION finance_reconciliation_private.lock_workflow_source(p_table text,p_source uuid,p_workspace uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r jsonb;p jsonb;child jsonb;project_ref uuid;service_ids uuid[]:='{}';sid uuid;BEGIN
 IF p_table IS NULL OR p_table NOT IN('contracts','services','financial_entries','projects','project_tasks','project_milestones')
 THEN RAISE EXCEPTION 'Origem financeira de workflow inválida.' USING ERRCODE='22023';END IF;
 EXECUTE format('SELECT to_jsonb(t) FROM public.%I t WHERE id=$1 AND workspace_id=$2 FOR SHARE',p_table) INTO r USING p_source,p_workspace;
 IF r IS NULL THEN RAISE EXCEPTION 'Origem financeira de workflow indisponível.' USING ERRCODE='42501';END IF;
 IF p_table='services' AND r->>'contract_id' IS NULL THEN RAISE EXCEPTION 'Serviço sem contrato mantém financeiro manual; automação financeira indisponível.' USING ERRCODE='23514';END IF;
 IF p_table IN('project_tasks','project_milestones','financial_entries') THEN project_ref:=(r->>'project_id')::uuid;END IF;
 IF p_table='projects' THEN project_ref:=p_source;END IF;
 IF p_table='financial_entries' THEN
  service_ids:=array_append(service_ids,(r->>'service_id')::uuid);
  IF r->>'origin_type'='service' THEN service_ids:=array_append(service_ids,(r->>'origin_id')::uuid);END IF;
  IF r->>'origin_type' IN('project_milestone','project_measurement') THEN
   IF r->>'origin_type'='project_milestone' THEN
    SELECT to_jsonb(m) INTO child FROM public.project_milestones m WHERE m.id=(r->>'origin_id')::uuid AND m.workspace_id=p_workspace FOR SHARE;
   ELSE
    SELECT to_jsonb(m) INTO child FROM public.project_measurements m WHERE m.id=(r->>'origin_id')::uuid AND m.workspace_id=p_workspace FOR SHARE;
   END IF;
   IF child IS NOT NULL THEN project_ref:=coalesce(project_ref,(child->>'project_id')::uuid);END IF;
  END IF;
 END IF;
 IF project_ref IS NOT NULL THEN
  SELECT to_jsonb(t) INTO p FROM public.projects t WHERE t.id=project_ref AND t.workspace_id=p_workspace FOR SHARE;
  IF p IS NULL THEN RAISE EXCEPTION 'Projeto da origem financeira indisponível.' USING ERRCODE='42501';END IF;
  service_ids:=array_append(service_ids,(p->>'service_id')::uuid);
 END IF;
 FOR sid IN SELECT DISTINCT v FROM unnest(service_ids)v WHERE v IS NOT NULL ORDER BY v LOOP
  PERFORM 1 FROM public.services WHERE id=sid AND workspace_id=p_workspace FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Serviço da origem financeira indisponível.' USING ERRCODE='42501';END IF;
 END LOOP;
END $$;

-- The checked transport preserves the original RLS writer byte-for-byte. Locks,
-- live authorization, omitted-FK classification and DML share one transaction.
CREATE FUNCTION public.sales_workflow_record_reconciled(p_workflow uuid,p_table text,p_action text,p_id uuid,p_payload jsonb,p_version integer,p_source_table text,p_source_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE w public.workflows;refs uuid[];fresh uuid[];cid uuid;proof jsonb;result jsonb;made_entry uuid;BEGIN
 IF p_table IS NULL OR p_table NOT IN('financial_entries','bank_payments','recurring_plans','subscription_invoices','customer_invoices')
  OR p_action IS NULL OR p_action NOT IN('create','update','delete') OR p_source_id IS NULL
 THEN RAISE EXCEPTION 'Operação financeira de workflow inválida.' USING ERRCODE='22023';END IF;
 SELECT * INTO w FROM public.workflows WHERE id=p_workflow AND enabled AND status::text='published' FOR SHARE;
 IF w.id IS NULL OR(p_version IS NOT NULL AND w.published_version IS DISTINCT FROM p_version)
 THEN RAISE EXCEPTION 'Workflow indisponível ou alterado.' USING ERRCODE='42501';END IF;
 proof:=jsonb_build_array(jsonb_build_object('workflow_version',w.published_version),jsonb_build_object('record_table',p_source_table,'id',p_source_id));
 IF NOT coalesce(public.sales_worker_authorize('workflows',p_workflow,proof),false)
 THEN RAISE EXCEPTION 'Executor ou origem sem autorização atual.' USING ERRCODE='42501';END IF;
 refs:=finance_reconciliation_private.source_contract_refs(p_source_table,p_source_id,w.workspace_id);
 FOREACH cid IN ARRAY refs LOOP
  PERFORM 1 FROM public.contracts WHERE id=cid AND workspace_id=w.workspace_id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Contrato da origem financeira indisponível.' USING ERRCODE='42501';END IF;
 END LOOP;
 FOREACH cid IN ARRAY refs LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('finance-contract-model:'||w.workspace_id||':'||cid,0));
 END LOOP;
 PERFORM finance_reconciliation_private.lock_workflow_source(p_source_table,p_source_id,w.workspace_id);
 fresh:=finance_reconciliation_private.source_contract_refs(p_source_table,p_source_id,w.workspace_id);
 IF fresh IS DISTINCT FROM refs THEN RAISE EXCEPTION 'A origem financeira foi alterada; execute novamente a partir dos dados atuais.' USING ERRCODE='40001';END IF;
 IF NOT coalesce(public.sales_worker_authorize('workflows',p_workflow,proof),false)
 THEN RAISE EXCEPTION 'Executor ou origem sem autorização atual.' USING ERRCODE='42501';END IF;
 IF EXISTS(SELECT 1 FROM finance_reconciliation_private.contract_associations a WHERE a.workspace_id=w.workspace_id AND a.contract_id=ANY(refs))
 THEN RAISE EXCEPTION 'Contrato conciliado usa financeiro manual. A automação financeira foi bloqueada para evitar duplicidade.' USING ERRCODE='23514';END IF;
 result:=public.sales_workflow_record(p_workflow,p_table,p_action,p_id,p_payload,p_version);
 IF p_action='create' AND p_table='financial_entries' THEN
  made_entry:=(result->>'id')::uuid;
  IF made_entry IS NULL OR NOT EXISTS(SELECT 1 FROM finance_reconciliation_private.workflow_entry_receipts r WHERE r.entry_id=made_entry AND r.workspace_id=w.workspace_id AND r.workflow_id=w.id AND r.actor_id=coalesce(w.execution_user_id,w.owner_id))
  THEN RAISE EXCEPTION 'Não foi possível comprovar a origem do lançamento de workflow.' USING ERRCODE='42501';END IF;
  INSERT INTO finance_reconciliation_private.workflow_source_contract_receipts(entry_id,workspace_id,contract_id,workflow_id,actor_id)
  SELECT made_entry,w.workspace_id,x,w.id,coalesce(w.execution_user_id,w.owner_id) FROM unnest(refs)x;
 END IF;
 RETURN result;
END $$;

CREATE FUNCTION public.contract_financial_reconciliations(p_contract uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE w uuid;c public.contracts;ctx jsonb:=public.finance_access_context();rows jsonb;BEGIN
 w:=public.work_area_authorize('techcontracts.contracts','view',p_contract);
 IF NOT finance_reconciliation_private.visible_contract(p_contract) THEN RAISE EXCEPTION 'Contrato indisponível.' USING ERRCODE='42501';END IF;
 IF ctx->>'workspace' IS DISTINCT FROM w::text OR ctx->>'actor' IS NULL OR NOT EXISTS(SELECT 1 FROM jsonb_object_keys(ctx->'keys') k WHERE k IN('techfinance.entries.view.own','techfinance.entries.view.team','techfinance.entries.view.workspace'))
 THEN RETURN jsonb_build_object('available',false,'rows','[]'::jsonb,'hasMore',false);END IF;
 SELECT * INTO c FROM public.contracts WHERE id=p_contract AND workspace_id=w;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'description',x.description,'direction',x.direction,'status',x.status) ORDER BY x.id),'[]') INTO rows FROM(
  SELECT e.* FROM finance_reconciliation_private.contract_associations a JOIN public.financial_entries e ON e.id=a.entry_id AND e.workspace_id=a.workspace_id
  WHERE a.workspace_id=w AND a.contract_id=p_contract AND public.finance_entry_access(e.id,'view') AND finance_reconciliation_private.visible_entry(e.id)
   AND finance_reconciliation_private.compatible_contract(e,c,a.service_id) AND a.target_identity IS NOT DISTINCT FROM finance_reconciliation_private.contract_identity(c)
   ORDER BY e.id LIMIT 51)x;
 RETURN jsonb_build_object('available',true,'rows',CASE WHEN jsonb_array_length(rows)>50 THEN rows-50 ELSE rows END,'hasMore',jsonb_array_length(rows)>50);
END $$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA finance_reconciliation_private FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.finance_contract_reconciliation_context(uuid),public.finance_contract_candidates(uuid,text),public.finance_contract_service_candidates(uuid,uuid),public.finance_contract_reconcile(uuid,uuid,uuid,uuid,text),public.contract_financial_reconciliations(uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.finance_contract_reconciliation_context(uuid),public.finance_contract_candidates(uuid,text),public.finance_contract_service_candidates(uuid,uuid),public.finance_contract_reconcile(uuid,uuid,uuid,uuid,text),public.contract_financial_reconciliations(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.finance_source_automation_blocked(text,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.finance_source_automation_blocked(text,uuid,uuid) TO service_role;
REVOKE ALL ON FUNCTION public.sales_workflow_record_reconciled(uuid,text,text,uuid,jsonb,integer,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sales_workflow_record_reconciled(uuid,text,text,uuid,jsonb,integer,text,uuid) TO service_role;
NOTIFY pgrst,'reload schema';
