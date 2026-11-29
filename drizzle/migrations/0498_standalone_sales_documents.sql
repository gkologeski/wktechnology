-- Entradas avulsas são exceções auditadas, nunca aprovações ou fatos históricos.
-- O marcador transitório é consumido antes da RLS; uma falha no INSERT desfaz também a trilha.
INSERT INTO public.permissions(key,module,resource,action,scope,label_pt,description,is_system) VALUES
('techsales.proposals.create_without_quote.workspace','techsales','proposals','create','workspace','Criar proposta sem cotação','Exige criação e leitura normais, motivo e trilha interna. Não aprova nem envia documentos.',true),
('techcontracts.contract_drafts.create_without_proposal.workspace','techcontracts','contract_drafts','create','workspace','Preparar minuta sem proposta','Exige leitura do negócio, criação e leitura de minutas, motivo e revisão jurídica normal.',true),
('techcontracts.contracts.create_without_origin.workspace','techcontracts','contracts','create','workspace','Criar contrato de venda sem etapas anteriores','Exige criação e leitura normais, motivo e aprovações próprias. Não inicia serviços nem libera financeiro.',true)
ON CONFLICT(key) DO NOTHING;

CREATE SCHEMA IF NOT EXISTS sales_private;
CREATE TABLE sales_private.document_standalone_entries(
 kind text NOT NULL CHECK(kind IN('proposal','draft','contract')),
 document_id uuid NOT NULL,
 workspace_id uuid NOT NULL,
 deal_id uuid,
 actor_id uuid NOT NULL,
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 10 AND 2000),
 skipped_steps text[] NOT NULL CHECK(cardinality(skipped_steps)>0),
 source_draft_id uuid,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(kind,document_id),
 CHECK(source_draft_id IS NULL OR kind='contract')
);
-- One-use insertion ticket; private ledger history alone can never authorize a caller to reuse an id.
CREATE TABLE sales_private.document_entry_insert_tickets(document_id uuid PRIMARY KEY,workspace_id uuid NOT NULL,actor_id uuid NOT NULL,transaction_id bigint NOT NULL);
ALTER TABLE sales_private.document_entry_insert_tickets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON sales_private.document_entry_insert_tickets FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX document_standalone_entries_workspace ON sales_private.document_standalone_entries(workspace_id,created_at DESC);
CREATE UNIQUE INDEX document_standalone_contract_draft ON sales_private.document_standalone_entries(source_draft_id) WHERE source_draft_id IS NOT NULL;
ALTER TABLE sales_private.document_standalone_entries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON sales_private.document_standalone_entries FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION sales_private.document_entry_immutable()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN RAISE EXCEPTION 'A trilha de entrada avulsa é imutável.' USING ERRCODE='23514';END $$;
REVOKE ALL ON FUNCTION sales_private.document_entry_immutable() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER document_standalone_entry_immutable BEFORE UPDATE OR DELETE ON sales_private.document_standalone_entries
FOR EACH ROW EXECUTE FUNCTION sales_private.document_entry_immutable();

CREATE OR REPLACE FUNCTION sales_private.document_entry_capture()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE c jsonb:=public.work_access_context();j jsonb;m jsonb;k text;special text;steps text[];need boolean:=false;u uuid:=auth.uid();
BEGIN
 CASE TG_TABLE_NAME
 WHEN 'proposals' THEN j:=coalesce(NEW.variables,'{}');k:='proposal';special:='techsales.proposals.create_without_quote.workspace';steps:=ARRAY['quote'];
 WHEN 'contract_drafts' THEN j:=coalesce(NEW.prepared_terms,'{}');k:='draft';special:='techcontracts.contract_drafts.create_without_proposal.workspace';steps:=ARRAY['quote','proposal'];
 WHEN 'contracts' THEN j:=coalesce(NEW.metadata,'{}');k:='contract';special:='techcontracts.contracts.create_without_origin.workspace';steps:=ARRAY['quote','proposal','draft'];
 ELSE RAISE EXCEPTION 'Origem inválida.';END CASE;
 IF j ? '__standalone_entry' THEN
  IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Não é possível fabricar origem histórica.' USING ERRCODE='23514';END IF;
  m:=j->'__standalone_entry';
  IF jsonb_typeof(m) IS DISTINCT FROM 'object' OR jsonb_typeof(m->'reason') IS DISTINCT FROM 'string'
   OR EXISTS(SELECT 1 FROM jsonb_object_keys(m)x WHERE x<>'reason') OR length(btrim(m->>'reason')) NOT BETWEEN 10 AND 2000 THEN
   RAISE EXCEPTION 'Informe um motivo entre 10 e 2000 caracteres, sem outros dados de origem.' USING ERRCODE='22023';END IF;
 END IF;
 IF TG_OP='UPDATE' THEN
  IF auth.uid() IS NULL AND pg_trigger_depth()>1 AND (session_user IN('postgres','supabase_admin') OR auth.role()='service_role')
   AND NOT EXISTS(SELECT 1 FROM public.workspaces WHERE id=OLD.workspace_id) THEN RETURN NEW;END IF;
  IF k='proposal' THEN
   IF OLD.quote_id IS NOT NULL AND NEW.quote_id IS NULL THEN
    RAISE EXCEPTION 'A cotação de origem não pode ser removida. Crie uma nova entrada avulsa com motivo e permissão próprios.' USING ERRCODE='23514';END IF;
  END IF;
  IF EXISTS(SELECT 1 FROM sales_private.document_standalone_entries e WHERE e.kind=k AND e.document_id=OLD.id) THEN
   IF (NEW.id,NEW.workspace_id,NEW.deal_id) IS DISTINCT FROM (OLD.id,OLD.workspace_id,OLD.deal_id) THEN
    RAISE EXCEPTION 'A origem da entrada avulsa é imutável.' USING ERRCODE='23514';END IF;
   IF k='proposal' THEN
    IF NEW.quote_id IS DISTINCT FROM OLD.quote_id THEN RAISE EXCEPTION 'A origem da entrada avulsa é imutável.' USING ERRCODE='23514';END IF;
   ELSIF k='draft' THEN
    IF (NEW.proposal_id,NEW.hiring_request_origin) IS DISTINCT FROM (OLD.proposal_id,OLD.hiring_request_origin) THEN RAISE EXCEPTION 'A origem da entrada avulsa é imutável.' USING ERRCODE='23514';END IF;
    IF NEW.template_id IS DISTINCT FROM OLD.template_id AND NEW.template_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.contract_templates t WHERE t.id=NEW.template_id AND t.workspace_id=NEW.workspace_id AND t.role::text='provider') THEN
     RAISE EXCEPTION 'Minuta de venda exige modelo de venda; não utilize o instrumento da prestadora.' USING ERRCODE='42501';END IF;
   ELSE
    IF (NEW.proposal_id,NEW.quote_id,NEW.hiring_request_origin,NEW.role,NEW.document_kind) IS DISTINCT FROM (OLD.proposal_id,OLD.quote_id,OLD.hiring_request_origin,OLD.role,OLD.document_kind) THEN RAISE EXCEPTION 'A origem da entrada avulsa é imutável.' USING ERRCODE='23514';END IF;
   END IF;
  END IF;
  RETURN NEW;
 END IF;
 -- Only the server-owned RPC may pre-register a real, accepted standalone draft.
 IF EXISTS(SELECT 1 FROM sales_private.document_standalone_entries e WHERE e.kind=k AND e.document_id=NEW.id) THEN
  IF k<>'contract' OR m IS NOT NULL OR NOT EXISTS(SELECT 1 FROM sales_private.document_standalone_entries e
   WHERE e.kind='contract' AND e.document_id=NEW.id AND e.workspace_id=NEW.workspace_id AND e.actor_id=u AND e.source_draft_id IS NOT NULL) THEN
   RAISE EXCEPTION 'Proveniência avulsa inválida.' USING ERRCODE='23514';END IF;
  DELETE FROM sales_private.document_entry_insert_tickets t WHERE t.document_id=NEW.id AND t.workspace_id=NEW.workspace_id AND t.actor_id=u AND t.transaction_id=txid_current();
  IF NOT FOUND THEN RAISE EXCEPTION 'A criação desta origem exige a operação oficial.' USING ERRCODE='23514';END IF;
  RETURN NEW;
 END IF;
 IF k='proposal' THEN need:=NEW.quote_id IS NULL;
 ELSIF k='draft' THEN need:=NEW.proposal_id IS NULL AND NEW.hiring_request_origin IS NULL;
 ELSE need:=NEW.role::text='provider' AND NEW.document_kind='main' AND NEW.proposal_id IS NULL AND NEW.hiring_request_origin IS NULL;
  IF NEW.quote_id IS NOT NULL THEN steps:=ARRAY['proposal','draft'];END IF;
 END IF;
 IF NOT need THEN
  IF m IS NOT NULL THEN RAISE EXCEPTION 'Esta origem possui fluxo próprio; não use uma exceção avulsa.' USING ERRCODE='22023';END IF;
  RETURN NEW;
 END IF;
 -- Trusted workers retain their existing source validation and delegated authority.
 IF m IS NULL AND (u IS NULL OR auth.role()='service_role') THEN RETURN NEW;END IF;
 IF u IS NULL OR NEW.workspace_id IS DISTINCT FROM (c->>'workspace')::uuid OR NOT public.is_workspace_member(NEW.workspace_id,u)
  OR coalesce((c->>'read_only')::boolean,true) OR NOT public.user_has_permission(u,NEW.workspace_id,special) THEN
  RAISE EXCEPTION 'Sem permissão para iniciar nesta etapa.' USING ERRCODE='42501';END IF;
 IF m IS NULL THEN RAISE EXCEPTION 'Informe o motivo para iniciar sem as etapas anteriores.' USING ERRCODE='22023';END IF;
 IF k='proposal' THEN
  IF NOT public.sales_context_access(c,NEW.workspace_id,'techsales.proposals','create',ARRAY[coalesce(NEW.assigned_to,NEW.owner_id)])
   OR NOT public.sales_context_access(c,NEW.workspace_id,'techsales.proposals','view',ARRAY[coalesce(NEW.assigned_to,NEW.owner_id)])
   OR NEW.owner_id IS DISTINCT FROM u THEN RAISE EXCEPTION 'Sem permissão para criar esta proposta.' USING ERRCODE='42501';END IF;
 ELSIF k='draft' THEN
  IF NOT public.user_has_permission(u,NEW.workspace_id,'techcontracts.contract_drafts.create.workspace')
   OR NOT public.user_has_permission(u,NEW.workspace_id,'techcontracts.contract_drafts.view.workspace')
   OR NEW.deal_id IS NULL OR NOT public.sales_record_access('deals',NEW.deal_id,'view') OR NEW.created_by IS DISTINCT FROM u
   OR NEW.status<>'pending_legal' OR NEW.decided_by IS NOT NULL OR NEW.decided_at IS NOT NULL OR NEW.client_decided_at IS NOT NULL THEN
   RAISE EXCEPTION 'Sem permissão para preparar esta minuta.' USING ERRCODE='42501';END IF;
 ELSE
  IF NOT public.work_context_access(c,NEW.workspace_id,'techcontracts.contracts','create',ARRAY[coalesce(NEW.assigned_to,NEW.owner_id)])
   OR NOT public.work_context_access(c,NEW.workspace_id,'techcontracts.contracts','view',ARRAY[coalesce(NEW.assigned_to,NEW.owner_id)])
   OR NEW.owner_id IS DISTINCT FROM u OR NEW.status::text<>'draft' THEN RAISE EXCEPTION 'Sem permissão para criar este contrato.' USING ERRCODE='42501';END IF;
 END IF;
 IF NEW.deal_id IS NOT NULL AND NOT public.sales_record_access('deals',NEW.deal_id,'view') THEN RAISE EXCEPTION 'Negócio indisponível.' USING ERRCODE='42501';END IF;
 INSERT INTO sales_private.document_standalone_entries(kind,document_id,workspace_id,deal_id,actor_id,reason,skipped_steps)
 VALUES(k,NEW.id,NEW.workspace_id,NEW.deal_id,u,btrim(m->>'reason'),steps);
 CASE k WHEN 'proposal' THEN NEW.variables:=j-'__standalone_entry';WHEN 'draft' THEN NEW.prepared_terms:=j-'__standalone_entry';ELSE NEW.metadata:=j-'__standalone_entry';END CASE;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION sales_private.document_entry_capture() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER aa_document_standalone_entry BEFORE INSERT OR UPDATE ON public.proposals FOR EACH ROW EXECUTE FUNCTION sales_private.document_entry_capture();
CREATE TRIGGER aa_document_standalone_entry BEFORE INSERT OR UPDATE ON public.contract_drafts FOR EACH ROW EXECUTE FUNCTION sales_private.document_entry_capture();
CREATE TRIGGER aa_document_standalone_entry BEFORE INSERT OR UPDATE ON public.contracts FOR EACH ROW EXECUTE FUNCTION sales_private.document_entry_capture();

CREATE OR REPLACE FUNCTION public.sales_document_entry_get(p_kind text,p_document uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE c jsonb:=public.work_access_context();w uuid:=(c->>'workspace')::uuid;e sales_private.document_standalone_entries;ok boolean:=false;
BEGIN
 IF p_kind NOT IN('proposal','draft','contract') THEN RAISE EXCEPTION 'Documento inválido.' USING ERRCODE='22023';END IF;
 IF auth.uid() IS NULL OR w IS NULL OR NOT public.is_workspace_member(w,auth.uid()) THEN RAISE EXCEPTION 'Documento indisponível.' USING ERRCODE='42501';END IF;
 CASE p_kind
 WHEN 'proposal' THEN ok:=public.sales_record_access('proposals',p_document,'view');
 WHEN 'contract' THEN ok:=public.work_record_access('techcontracts.contracts',p_document,'view');
 ELSE ok:=EXISTS(SELECT 1 FROM public.contract_drafts d WHERE d.id=p_document AND d.workspace_id=w AND
  public.user_has_permission(auth.uid(),w,'techcontracts.contract_drafts.view.workspace'));END CASE;
 IF NOT coalesce(ok,false) THEN RAISE EXCEPTION 'Documento indisponível.' USING ERRCODE='42501';END IF;
 SELECT * INTO e FROM sales_private.document_standalone_entries WHERE kind=p_kind AND document_id=p_document AND workspace_id=w;
 IF e.document_id IS NULL THEN RETURN NULL;END IF;
 RETURN jsonb_build_object('kind',e.kind,'document_id',e.document_id,'workspace_id',e.workspace_id,'reason',e.reason,'actor_id',e.actor_id,
  'actor_name',(SELECT full_name FROM public.profiles WHERE id=e.actor_id),'created_at',e.created_at,'skipped_steps',e.skipped_steps,'source_draft_id',e.source_draft_id);
END $$;
REVOKE ALL ON FUNCTION public.sales_document_entry_get(text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.sales_document_entry_get(text,uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.sales_standalone_draft_prepare(p_deal uuid,p_reason text,p_title text,p_body text DEFAULT '',p_legal_entity uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE c jsonb:=public.work_access_context();w uuid:=(c->>'workspace')::uuid;i uuid:=gen_random_uuid();t public.contract_templates;ap record;n integer:=0;
BEGIN
 IF auth.uid() IS NULL OR w IS NULL OR NOT public.is_workspace_member(w,auth.uid()) OR coalesce((c->>'read_only')::boolean,true)
  OR NOT public.user_has_permission(auth.uid(),w,'techcontracts.contract_drafts.create.workspace')
  OR NOT public.user_has_permission(auth.uid(),w,'techcontracts.contract_drafts.view.workspace')
  OR NOT public.user_has_permission(auth.uid(),w,'techcontracts.contract_drafts.create_without_proposal.workspace')
  OR NOT public.sales_record_access('deals',p_deal,'view') THEN RAISE EXCEPTION 'Sem permissão para preparar esta minuta.' USING ERRCODE='42501';END IF;
 IF length(btrim(coalesce(p_reason,''))) NOT BETWEEN 10 AND 2000 OR length(btrim(coalesce(p_title,''))) NOT BETWEEN 1 AND 255 OR length(coalesce(p_body,''))>500000 THEN
  RAISE EXCEPTION 'Confira o motivo, título e texto da minuta.' USING ERRCODE='22023';END IF;
 IF NOT EXISTS(SELECT 1 FROM public.deals WHERE id=p_deal AND workspace_id=w AND deleted_at IS NULL) THEN RAISE EXCEPTION 'Negócio indisponível.' USING ERRCODE='42501';END IF;
 IF p_legal_entity IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.legal_entities WHERE id=p_legal_entity AND workspace_id=w AND active) THEN
  RAISE EXCEPTION 'Entidade legal indisponível.' USING ERRCODE='42501';END IF;
 SELECT ct.* INTO t FROM public.deal_line_items li
 JOIN public.contract_template_services s ON s.service_catalog_id=li.service_catalog_id AND s.workspace_id=w
 JOIN public.contract_templates ct ON ct.id=s.template_id AND ct.workspace_id=w AND ct.role::text='provider' AND coalesce(ct.status,'active')<>'archived'
 WHERE li.deal_id=p_deal ORDER BY ct.is_default DESC,li.created_at,ct.name LIMIT 1;
 INSERT INTO public.contract_drafts(id,workspace_id,deal_id,proposal_id,template_id,legal_entity_id,title,body_html,missing_template,created_by,prepared_terms)
 VALUES(i,w,p_deal,NULL,t.id,p_legal_entity,btrim(p_title),coalesce(nullif(p_body,''),t.body_html,''),t.id IS NULL,auth.uid(),jsonb_build_object('__standalone_entry',jsonb_build_object('reason',p_reason)));
 INSERT INTO public.contract_draft_events(workspace_id,draft_id,actor_id,kind,detail) VALUES(w,i,auth.uid(),'opened',jsonb_build_object('standalone',true,'template_id',t.id,'missing_template',t.id IS NULL));
 PERFORM public.contract_handoff_enqueue('legal',i);
 FOR ap IN SELECT a.user_id FROM public.contract_draft_approvers a WHERE a.workspace_id=w LOOP
  IF public.contract_draft_is_approver(w,ap.user_id) THEN
   INSERT INTO public.notifications(owner_id,user_id,workspace_id,type,title,body,link,entity,entity_id,dedupe_key)
   VALUES(ap.user_id,ap.user_id,w,'approval','Revisar minuta de contrato','Minuta iniciada sem proposta: confira o texto e aprove o envio ao cliente.','/contracts/drafts/'||i,'contract_drafts',i,'contract_draft:'||i||':'||ap.user_id);
   n:=n+1;
  END IF;
 END LOOP;
 IF n=0 THEN
  INSERT INTO public.contract_draft_events(workspace_id,draft_id,actor_id,kind,detail) VALUES(w,i,auth.uid(),'no_approvers','{}');
  INSERT INTO public.notifications(owner_id,user_id,workspace_id,type,title,body,link,entity,entity_id,dedupe_key)
  VALUES(auth.uid(),auth.uid(),w,'approval','Minuta sem aprovador jurídico','Configure os responsáveis em TechContracts → Fluxo de contratação.','/contracts/drafts/'||i,'contract_drafts',i,'contract_draft:'||i||':noapprover');
 END IF;
 RETURN jsonb_build_object('draft_id',i,'created',true,'notified',n,'template_id',t.id);
END $$;
REVOKE ALL ON FUNCTION public.sales_standalone_draft_prepare(uuid,text,text,text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.sales_standalone_draft_prepare(uuid,text,text,text,uuid) TO authenticated;

-- Integrity guard reads only server-owned provenance; caller INSERT/UPDATE RLS remains unchanged.
CREATE OR REPLACE FUNCTION public.contract_accepted_draft_guard()
 RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE d public.contract_drafts;s jsonb;e sales_private.document_standalone_entries;
BEGIN
 IF current_user IN('postgres','supabase_admin','service_role') AND pg_trigger_depth()>1 THEN
  IF NOT EXISTS(SELECT 1 FROM public.workspaces WHERE id=NEW.workspace_id) THEN RETURN NEW;END IF;
 END IF;
 IF TG_OP='UPDATE' THEN
  IF coalesce(OLD.metadata ? 'accepted_contract_draft',false) AND
    (NEW.body_html,NEW.contracting_legal_entity_id,NEW.legal_entity_id,NEW.total_value,NEW.currency,NEW.payment_method,NEW.payment_terms,NEW.metadata->'accepted_contract_draft') IS DISTINCT FROM
    (OLD.body_html,OLD.contracting_legal_entity_id,OLD.legal_entity_id,OLD.total_value,OLD.currency,OLD.payment_method,OLD.payment_terms,OLD.metadata->'accepted_contract_draft') THEN
   RAISE EXCEPTION 'Condições aprovadas são imutáveis. Formalize mudanças por aditivo.' USING ERRCODE='23514';
  END IF;
  IF NOT coalesce(OLD.metadata ? 'accepted_contract_draft',false) AND NEW.metadata ? 'accepted_contract_draft' THEN
   RAISE EXCEPTION 'Não é possível fabricar um aceite histórico da minuta.' USING ERRCODE='23514';
  END IF;
  IF nullif(OLD.metadata#>>'{accepted_contract_draft,prepared_terms,starts_at}','') IS NOT NULL AND (NEW.starts_at,NEW.ends_at) IS DISTINCT FROM (OLD.starts_at,OLD.ends_at) THEN
   RAISE EXCEPTION 'Vigência aprovada é imutável. Formalize mudanças por aditivo.' USING ERRCODE='23514';END IF;
  IF coalesce(OLD.metadata->>'commercial_journey_version','')='1' THEN
   IF NEW.metadata->>'commercial_journey_version' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'Origem da jornada protegida.' USING ERRCODE='23514';END IF;
   IF (NEW.proposal_id,NEW.deal_id,NEW.role,NEW.document_kind) IS NOT DISTINCT FROM (OLD.proposal_id,OLD.deal_id,OLD.role,OLD.document_kind) THEN RETURN NEW;END IF;
   IF NEW.proposal_id IS NULL AND OLD.proposal_id IS NULL AND (NEW.role,NEW.document_kind) IS NOT DISTINCT FROM (OLD.role,OLD.document_kind)
    AND public.contract_legacy_validated(OLD.id,OLD.workspace_id) THEN RETURN NEW;END IF;
  ELSE
   IF NEW.metadata ? 'commercial_journey_version' THEN RAISE EXCEPTION 'Não é possível fabricar origem histórica.' USING ERRCODE='23514';END IF;
   RETURN NEW;
  END IF;
 ELSE
  IF NEW.metadata IS NOT NULL AND jsonb_typeof(NEW.metadata)<>'object' THEN RAISE EXCEPTION 'Metadados inválidos.' USING ERRCODE='22023';END IF;
  NEW.metadata:=coalesce(NEW.metadata,'{}')||jsonb_build_object('commercial_journey_version',1);
 END IF;
 IF NEW.metadata ? 'accepted_contract_draft' THEN RAISE EXCEPTION 'Proveniência de minuta é gerada pelo banco.' USING ERRCODE='23514';END IF;
 IF NEW.document_kind='amendment' OR NEW.role::text<>'provider' OR NEW.hiring_request_origin IS NOT NULL THEN RETURN NEW;END IF;
 IF NEW.proposal_id IS NOT NULL AND NEW.deal_id IS NULL THEN RETURN NEW;END IF;
 -- Preserve trusted bootstrap/worker creation without a deal; never applies to a real human subject.
 IF NEW.deal_id IS NULL AND auth.uid() IS NULL AND (session_user IN('postgres','supabase_admin') OR auth.role()='service_role') THEN RETURN NEW;END IF;
 IF NEW.proposal_id IS NULL THEN
  SELECT * INTO e FROM sales_private.document_standalone_entries WHERE kind='contract' AND document_id=NEW.id AND workspace_id=NEW.workspace_id AND deal_id IS NOT DISTINCT FROM NEW.deal_id;
  IF e.document_id IS NULL THEN RAISE EXCEPTION 'Inicie o contrato com motivo e permissão para omitir etapas, ou use uma proposta e minuta aceitas.' USING ERRCODE='23514';END IF;
  IF e.source_draft_id IS NULL THEN RETURN NEW;END IF;
  SELECT * INTO d FROM public.contract_drafts WHERE id=e.source_draft_id AND workspace_id=NEW.workspace_id AND deal_id IS NOT DISTINCT FROM NEW.deal_id AND proposal_id IS NULL AND hiring_request_origin IS NULL FOR SHARE;
  IF d.id IS NULL OR d.status<>'accepted' OR d.client_decided_at IS NULL OR d.decided_at IS NULL OR d.decided_by IS NULL
   OR NOT EXISTS(SELECT 1 FROM sales_private.document_standalone_entries x WHERE x.kind='draft' AND x.document_id=d.id AND x.workspace_id=d.workspace_id) THEN
   RAISE EXCEPTION 'A minuta precisa da revisão jurídica e do aceite real do cliente.' USING ERRCODE='23514';END IF;
 ELSE

 PERFORM pg_advisory_xact_lock(hashtextextended(NEW.proposal_id::text,0));
 SELECT * INTO d FROM public.contract_drafts WHERE proposal_id=NEW.proposal_id AND workspace_id=NEW.workspace_id
 AND status='accepted' ORDER BY updated_at DESC LIMIT 1;
 IF d.id IS NULL OR d.client_decided_at IS NULL OR d.decided_at IS NULL OR d.deal_id IS DISTINCT FROM NEW.deal_id THEN
  RAISE EXCEPTION 'O contrato só pode ser criado após a aprovação jurídica e o aceite da minuta pelo cliente.' USING ERRCODE='23514';
 END IF;
 END IF;
 IF length(btrim(regexp_replace(d.body_html,'<[^>]*>','','g')))<20 OR d.body_html ~ '\{\{[^}]+\}\}' THEN
  RAISE EXCEPTION 'A minuta aceita possui texto incompleto. Obtenha novo aceite de uma minuta preenchida.' USING ERRCODE='23514';
 END IF;
 s:=CASE WHEN NEW.proposal_id IS NOT NULL THEN proposal_contract_source(NEW.proposal_id) ELSE NULL END;
 IF NEW.proposal_id IS NOT NULL AND s->'proposal'->>'total_amount' IS NULL THEN RAISE EXCEPTION 'A proposta aceita precisa ter valor estruturado. Obtenha novo aceite antes de preparar o contrato.' USING ERRCODE='23514';END IF;
 IF NEW.proposal_id IS NOT NULL THEN
  NEW.total_value:=(s->'proposal'->>'total_amount')::numeric;
  NEW.currency:=coalesce(s->'proposal'->>'currency',NEW.currency);
 END IF;
 NEW.body_html:=d.body_html;
 IF d.legal_entity_id IS NOT NULL THEN
  NEW.contracting_legal_entity_id:=d.legal_entity_id;
  NEW.legal_entity_id:=d.legal_entity_id;
 END IF;
 NEW.number:=coalesce(nullif(d.prepared_terms->>'number',''),NEW.number);
 IF nullif(d.prepared_terms->>'starts_at','') IS NOT NULL THEN
  NEW.starts_at:=(d.prepared_terms->>'starts_at')::date;NEW.ends_at:=nullif(d.prepared_terms->>'ends_at','')::date;
 END IF;
 NEW.metadata:=coalesce(NEW.metadata,'{}')||jsonb_build_object('accepted_contract_draft',jsonb_build_object('id',d.id,'revision',d.revision,'client_decided_at',d.client_decided_at,'decided_at',d.decided_at,'prepared_terms',d.prepared_terms));
 RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.contract_accepted_draft_guard() FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.contract_draft_reopen(p_draft uuid,p_revision integer,p_note text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE d public.contract_drafts;
BEGIN
 SELECT * INTO d FROM contract_drafts WHERE id=p_draft;
 IF d.id IS NULL OR d.workspace_id IS DISTINCT FROM (work_access_context()->>'workspace')::uuid OR is_read_only_view() OR NOT contract_draft_is_approver(d.workspace_id,auth.uid()) THEN
  RAISE EXCEPTION 'Sem permissão para revisar esta minuta.' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(coalesce(d.proposal_id,d.id)::text,0));
 SELECT * INTO d FROM contract_drafts WHERE id=p_draft FOR UPDATE;
 IF d.revision<>p_revision THEN RAISE EXCEPTION 'A minuta foi alterada. Recarregue a página.' USING ERRCODE='40001';END IF;
 IF length(btrim(coalesce(p_note,'')))<10 THEN RAISE EXCEPTION 'Informe o motivo da nova revisão.' USING ERRCODE='22023';END IF;
 IF EXISTS(SELECT 1 FROM public.contracts WHERE workspace_id=d.workspace_id AND ((d.proposal_id IS NOT NULL AND proposal_id=d.proposal_id) OR metadata#>>'{accepted_contract_draft,id}'=d.id::text)) THEN
  RAISE EXCEPTION 'Já existe contrato desta proposta. Formalize mudanças por aditivo.' USING ERRCODE='23514';END IF;
 UPDATE contract_drafts SET status='pending_legal',revision=revision+1,decided_at=NULL,decided_by=NULL,
 decision_note=NULL,client_decided_at=NULL,client_name=NULL,client_note=NULL,public_token=NULL,sent_at=NULL,sent_by=NULL,sent_to=NULL,updated_at=now() WHERE id=d.id;
 INSERT INTO contract_draft_events(workspace_id,draft_id,actor_id,kind,detail)
 VALUES(d.workspace_id,d.id,auth.uid(),'reopened',jsonb_build_object('note',left(btrim(p_note),2000),'previous_revision',d.revision));
 RETURN jsonb_build_object('id',d.id,'revision',d.revision+1,'status','pending_legal');
END $$;
REVOKE ALL ON FUNCTION public.contract_draft_reopen(uuid,integer,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.contract_draft_reopen(uuid,integer,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.contract_handoff_enqueue(p_step text,p_source uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE w uuid;deal uuid;proposal uuid;draft uuid;co uuid;cycle_key text;title text;at_time timestamptz;h uuid;s contract_handoff_settings;p proposals;d contract_drafts;c contracts;a contract_approvals;BEGIN
 IF p_step='legal' THEN
  SELECT * INTO d FROM contract_drafts WHERE id=p_source AND proposal_id IS NULL AND hiring_request_origin IS NULL;
  IF d.id IS NOT NULL AND EXISTS(SELECT 1 FROM sales_private.document_standalone_entries e WHERE e.kind='draft' AND e.document_id=d.id AND e.workspace_id=d.workspace_id) THEN
   IF d.status NOT IN('pending_legal','changes_requested','approved','sent','accepted') THEN RETURN NULL;END IF;
   IF EXISTS(SELECT 1 FROM contracts WHERE workspace_id=d.workspace_id AND metadata#>>'{accepted_contract_draft,id}'=d.id::text) THEN RETURN NULL;END IF;
   w:=d.workspace_id;deal:=d.deal_id;draft:=d.id;cycle_key:=d.revision::text;title:=CASE WHEN d.status='changes_requested' THEN 'Revisar ajustes solicitados pelo cliente na minuta' ELSE 'Revisar e encaminhar minuta ao cliente' END;at_time:=coalesce(d.client_decided_at,d.created_at);
  ELSE
  SELECT * INTO p FROM proposals WHERE id=p_source;
  IF p.id IS NULL OR p.status::text<>'accepted' OR NOT coalesce(p.locked,false) OR p.decided_at IS NULL THEN RETURN NULL;END IF;
  IF EXISTS(SELECT 1 FROM contracts WHERE workspace_id=p.workspace_id AND proposal_id=p.id AND role::text='provider' AND document_kind='main') THEN RETURN NULL;END IF;
  w:=p.workspace_id;deal:=p.deal_id;proposal:=p.id;cycle_key:=p.version::text;title:='Revisar e encaminhar minuta ao cliente';at_time:=p.decided_at;
  SELECT * INTO d FROM contract_drafts WHERE workspace_id=w AND proposal_id=p.id AND status='changes_requested' ORDER BY updated_at DESC LIMIT 1;IF d.id IS NOT NULL THEN cycle_key:=cycle_key||':changes:'||d.revision;title:='Revisar ajustes solicitados pelo cliente na minuta';at_time:=coalesce(d.client_decided_at,now());END IF;
  END IF;
 ELSIF p_step='finance' THEN
  SELECT * INTO d FROM contract_drafts WHERE id=p_source;
  IF d.id IS NULL OR d.status<>'accepted' OR d.client_decided_at IS NULL THEN RETURN NULL;END IF;
  SELECT * INTO p FROM proposals WHERE id=d.proposal_id AND workspace_id=d.workspace_id;
  IF d.proposal_id IS NOT NULL THEN
   IF p.id IS NULL OR p.status::text<>'accepted' OR NOT coalesce(p.locked,false) THEN RETURN NULL;END IF;
  ELSIF d.hiring_request_origin IS NOT NULL OR NOT EXISTS(SELECT 1 FROM sales_private.document_standalone_entries e WHERE e.kind='draft' AND e.document_id=d.id AND e.workspace_id=d.workspace_id) OR d.decided_at IS NULL OR d.decided_by IS NULL THEN RETURN NULL;END IF;
  w:=d.workspace_id;deal:=d.deal_id;proposal:=p.id;draft:=d.id;cycle_key:=d.revision::text;title:='Preparar contrato e conduzir aprovações';at_time:=d.client_decided_at;
 ELSIF p_step IN('approval_legal','approval_finance') THEN
  SELECT * INTO a FROM contract_approvals WHERE id=p_source;
  IF a.id IS NULL OR a.superseded_at IS NOT NULL OR a.status::text<>'pending' OR ('approval_'||a.stage::text)<>p_step THEN RETURN NULL;END IF;
  SELECT * INTO c FROM contracts WHERE id=a.contract_id AND workspace_id=a.workspace_id AND role::text='provider' AND status::text='in_review';
  IF c.id IS NULL OR EXISTS(SELECT 1 FROM contract_approvals WHERE contract_id=c.id AND superseded_at IS NULL AND sort_order<a.sort_order AND status::text<>'approved') THEN RETURN NULL;END IF;
  w:=c.workspace_id;deal:=c.deal_id;proposal:=c.proposal_id;co:=c.id;cycle_key:=coalesce(a.generation::text,a.id::text);title:=CASE p_step WHEN 'approval_legal' THEN 'Aprovar contrato — Jurídico' ELSE 'Aprovar contrato — Financeiro' END;at_time:=now();
 ELSIF p_step='signature' THEN
  SELECT * INTO c FROM contracts WHERE id=p_source;
  IF c.id IS NULL OR c.role::text<>'provider' OR c.status::text<>'awaiting_signature' THEN RETURN NULL;END IF;
  IF NOT EXISTS(SELECT 1 FROM contract_approvals WHERE contract_id=c.id AND workspace_id=c.workspace_id AND superseded_at IS NULL AND stage::text='legal' AND status::text='approved') OR NOT EXISTS(SELECT 1 FROM contract_approvals WHERE contract_id=c.id AND workspace_id=c.workspace_id AND superseded_at IS NULL AND stage::text='finance' AND status::text='approved') OR EXISTS(SELECT 1 FROM contract_approvals WHERE contract_id=c.id AND superseded_at IS NULL AND status::text<>'approved') THEN RETURN NULL;END IF;
  w:=c.workspace_id;deal:=c.deal_id;proposal:=c.proposal_id;co:=c.id;SELECT coalesce(max(generation::text),'legacy')||':'||coalesce(max(decided_at)::text,'') INTO cycle_key FROM contract_approvals WHERE contract_id=c.id AND superseded_at IS NULL;title:='Conferir signatários e enviar contrato para assinatura';SELECT max(decided_at) INTO at_time FROM contract_approvals WHERE contract_id=c.id AND superseded_at IS NULL;
 ELSE RAISE EXCEPTION 'Etapa inválida.';END IF;
 SELECT * INTO s FROM contract_handoff_settings WHERE workspace_id=w AND enabled;
 IF s.workspace_id IS NULL OR deal IS NULL OR NOT EXISTS(SELECT 1 FROM deals WHERE id=deal AND workspace_id=w AND deleted_at IS NULL) THEN RETURN NULL;END IF;
 INSERT INTO contract_handoffs(workspace_id,deal_id,proposal_id,draft_id,contract_id,step,source_id,cycle,subject,href,due_at,requested_user_id,assignee_name)
 VALUES(w,deal,proposal,draft,co,p_step,p_source,cycle_key,title,CASE WHEN p_step='legal' THEN '/deals/'||deal WHEN p_step='finance' THEN '/deals/'||deal ELSE '/contracts/'||co END,contract_handoff_due(coalesce(at_time,now()),CASE p_step WHEN 'legal' THEN s.legal_days WHEN 'approval_legal' THEN s.legal_days WHEN 'finance' THEN s.finance_days WHEN 'approval_finance' THEN s.finance_days ELSE s.signature_days END,s.timezone),CASE WHEN p_step='legal' THEN s.legal_user_id WHEN p_step='finance' THEN s.finance_user_id WHEN p_step='signature' THEN s.signature_user_id ELSE coalesce(a.approver_id,CASE p_step WHEN 'approval_legal' THEN s.legal_user_id ELSE s.finance_user_id END) END,(SELECT full_name FROM profiles WHERE id=CASE WHEN p_step='legal' THEN s.legal_user_id WHEN p_step='finance' THEN s.finance_user_id WHEN p_step='signature' THEN s.signature_user_id ELSE coalesce(a.approver_id,CASE p_step WHEN 'approval_legal' THEN s.legal_user_id ELSE s.finance_user_id END) END))
 ON CONFLICT(workspace_id,step,source_id,cycle) DO UPDATE SET status='queued',due_at=excluded.due_at,closed_at=NULL,blocked_reason=NULL,escalated_at=NULL,next_check_at=now(),updated_at=now() WHERE contract_handoffs.status='canceled' RETURNING id INTO h;
 RETURN h;
END $$;

CREATE OR REPLACE FUNCTION public.contract_handoff_source_event()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE x record;BEGIN
 IF auth.uid() IS NOT NULL AND is_read_only_view() THEN RETURN NEW;END IF;
 IF TG_TABLE_NAME='proposals' THEN PERFORM contract_handoff_enqueue('legal',NEW.id);
 ELSIF TG_TABLE_NAME='contract_approvals' THEN
  FOR x IN SELECT id,stage FROM contract_approvals WHERE contract_id=NEW.contract_id AND workspace_id=NEW.workspace_id AND superseded_at IS NULL AND status::text='pending' LOOP IF x.stage::text IN('legal','finance') THEN PERFORM contract_handoff_enqueue('approval_'||x.stage::text,x.id);END IF;END LOOP;
 ELSIF TG_TABLE_NAME='contract_drafts' THEN IF NEW.status='changes_requested' OR (NEW.proposal_id IS NULL AND NEW.status='pending_legal') THEN PERFORM contract_handoff_enqueue('legal',coalesce(NEW.proposal_id,NEW.id));ELSE PERFORM contract_handoff_enqueue('finance',NEW.id);END IF;
 ELSE
  UPDATE contract_handoffs SET contract_id=NEW.id WHERE workspace_id=NEW.workspace_id AND ((NEW.proposal_id IS NOT NULL AND proposal_id=NEW.proposal_id) OR draft_id::text=NEW.metadata#>>'{accepted_contract_draft,id}') AND step='finance' AND status IN('queued','pending','blocked');
  PERFORM contract_handoff_enqueue('signature',NEW.id);
  IF NEW.status::text='in_review' THEN FOR x IN SELECT id,stage FROM contract_approvals WHERE contract_id=NEW.id AND workspace_id=NEW.workspace_id AND superseded_at IS NULL AND status::text='pending' LOOP IF x.stage::text IN('legal','finance') THEN PERFORM contract_handoff_enqueue('approval_'||x.stage::text,x.id);END IF;END LOOP;END IF;
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.contract_handoff_state(p_h public.contract_handoffs)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE c contracts;d contract_drafts;a contract_approvals;BEGIN
 IF NOT EXISTS(SELECT 1 FROM deals WHERE id=p_h.deal_id AND workspace_id=p_h.workspace_id AND deleted_at IS NULL) THEN RETURN 'canceled';END IF;
 IF NOT EXISTS(SELECT 1 FROM proposals WHERE id=p_h.proposal_id AND workspace_id=p_h.workspace_id AND status::text='accepted' AND locked) AND p_h.proposal_id IS NOT NULL THEN RETURN 'canceled';END IF;
 IF p_h.step='legal' THEN
  SELECT * INTO d FROM contract_drafts WHERE workspace_id=p_h.workspace_id AND ((p_h.proposal_id IS NOT NULL AND proposal_id=p_h.proposal_id) OR (p_h.proposal_id IS NULL AND id=p_h.draft_id AND EXISTS(SELECT 1 FROM sales_private.document_standalone_entries e WHERE e.kind='draft' AND e.document_id=contract_drafts.id AND e.workspace_id=p_h.workspace_id))) AND status NOT IN('rejected','canceled') ORDER BY created_at DESC LIMIT 1;
  IF d.id IS NULL AND p_h.proposal_id IS NULL THEN RETURN 'canceled';END IF;
  IF d.status IN('sent','accepted') THEN RETURN 'done';END IF;RETURN 'pending';
 ELSIF p_h.step IN('approval_legal','approval_finance') THEN
  SELECT * INTO a FROM contract_approvals WHERE id=p_h.source_id AND workspace_id=p_h.workspace_id;
  IF a.id IS NULL OR a.superseded_at IS NOT NULL OR coalesce(a.generation::text,a.id::text)<>p_h.cycle OR a.status::text='rejected' THEN RETURN 'canceled';END IF;
  IF a.status::text='approved' THEN RETURN 'done';END IF;
  IF NOT EXISTS(SELECT 1 FROM contracts WHERE id=a.contract_id AND workspace_id=p_h.workspace_id AND status::text='in_review') THEN RETURN 'canceled';END IF;
  RETURN 'pending';
 ELSIF p_h.step='finance' THEN
  SELECT * INTO d FROM contract_drafts WHERE id=p_h.source_id AND workspace_id=p_h.workspace_id;
  IF d.id IS NULL OR d.status<>'accepted' OR d.revision::text<>p_h.cycle THEN RETURN 'canceled';END IF;
  SELECT * INTO c FROM contracts WHERE workspace_id=p_h.workspace_id AND ((p_h.proposal_id IS NOT NULL AND proposal_id=p_h.proposal_id) OR metadata#>>'{accepted_contract_draft,id}'=d.id::text) AND role::text='provider' AND document_kind='main' ORDER BY created_at DESC LIMIT 1;
  IF c.id IS NOT NULL AND c.status::text IN('awaiting_signature','active','renewing') AND EXISTS(SELECT 1 FROM contract_approvals WHERE contract_id=c.id AND superseded_at IS NULL AND stage::text='legal' AND status::text='approved') AND EXISTS(SELECT 1 FROM contract_approvals WHERE contract_id=c.id AND superseded_at IS NULL AND stage::text='finance' AND status::text='approved') AND NOT EXISTS(SELECT 1 FROM contract_approvals WHERE contract_id=c.id AND superseded_at IS NULL AND status::text<>'approved') THEN RETURN 'done';END IF;RETURN 'pending';
 ELSE
  SELECT * INTO c FROM contracts WHERE id=p_h.contract_id AND workspace_id=p_h.workspace_id;
  IF c.id IS NULL OR c.status::text IN('draft','in_review','in_negotiation','terminated','ended','canceled') OR EXISTS(SELECT 1 FROM contract_approvals WHERE contract_id=c.id AND superseded_at IS NULL AND status::text<>'approved') THEN RETURN 'canceled';END IF;
  IF EXISTS(SELECT 1 FROM contract_forsign_operations o WHERE o.workspace_id=p_h.workspace_id AND o.contract_id=c.id AND o.contract_hash=hiring_contract_fingerprint(c.id) AND o.operation_id IS NOT NULL AND o.status IN('sent','partially_signed','completed','evidence_recorded')) THEN RETURN 'done';END IF;
  IF EXISTS(SELECT 1 FROM hiring_contract_evidence e JOIN esign_documents doc ON doc.id=e.document_id WHERE e.workspace_id=p_h.workspace_id AND e.contract_id=c.id AND e.kind='native' AND e.revoked_at IS NULL AND e.contract_hash=hiring_contract_fingerprint(c.id) AND doc.status::text IN('sent','partially_signed','completed') AND ((doc.status::text='completed' AND EXISTS(SELECT 1 FROM esign_signers z WHERE z.document_id=doc.id AND z.workspace_id=p_h.workspace_id) AND NOT EXISTS(SELECT 1 FROM esign_signers z WHERE z.document_id=doc.id AND z.workspace_id=p_h.workspace_id AND z.status::text<>'signed')) OR (NOT EXISTS(SELECT 1 FROM esign_signers z WHERE z.document_id=doc.id AND z.workspace_id=p_h.workspace_id AND z.status::text IN('pending','viewed') AND NOT EXISTS(SELECT 1 FROM contract_esign_deliveries x WHERE x.document_id=doc.id AND x.signer_id=z.id AND x.workspace_id=p_h.workspace_id AND x.status='accepted')) AND EXISTS(SELECT 1 FROM contract_esign_deliveries x WHERE x.document_id=doc.id AND x.workspace_id=p_h.workspace_id AND x.status='accepted')))) THEN RETURN 'done';END IF;
  RETURN 'pending';
 END IF;
END $$;

CREATE OR REPLACE FUNCTION public.contract_handoff_tick(p_limit int DEFAULT 30)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE h contract_handoffs;s contract_handoff_settings;target uuid;fallback uuid;state text;why text;r jsonb;processed int:=0;finished int:=0;blocked int:=0;BEGIN
 FOR h IN SELECT * FROM contract_handoffs WHERE status IN('queued','pending','blocked') AND next_check_at<=now() ORDER BY CASE status WHEN 'queued' THEN 0 ELSE 1 END,next_check_at,id LIMIT least(greatest(coalesce(p_limit,30),1),100) FOR UPDATE SKIP LOCKED LOOP
  processed:=processed+1;
  BEGIN
   SELECT * INTO s FROM contract_handoff_settings WHERE workspace_id=h.workspace_id;
   state:=contract_handoff_state(h);
   IF NOT coalesce(s.enabled,false) THEN state:='canceled';END IF;
   IF state IN('done','canceled') THEN
    UPDATE contract_handoffs SET status=state,closed_at=now(),updated_at=now() WHERE id=h.id;
    UPDATE activities SET completed=true,task_status='COMPLETED',body=coalesce(body,'')||CASE state WHEN 'canceled' THEN E'\nEncaminhamento cancelado: a origem deixou de atender às condições.' ELSE E'\nConcluído pela ação confirmada na origem.' END WHERE id=h.activity_id AND workspace_id=h.workspace_id;
    INSERT INTO contract_handoff_events(workspace_id,handoff_id,kind,detail) VALUES(h.workspace_id,h.id,state,'{}');finished:=finished+1;CONTINUE;
   END IF;
   IF h.status='blocked' THEN UPDATE contract_handoffs SET next_check_at=now()+interval '2 minutes' WHERE id=h.id;CONTINUE;END IF;
   IF h.status='queued' THEN
    target:=CASE h.step WHEN 'legal' THEN s.legal_user_id WHEN 'finance' THEN s.finance_user_id WHEN 'signature' THEN s.signature_user_id ELSE coalesce((SELECT approver_id FROM contract_approvals WHERE id=h.source_id AND workspace_id=h.workspace_id),CASE h.step WHEN 'approval_legal' THEN s.legal_user_id ELSE s.finance_user_id END) END;
    why:=NULL;
    IF NOT contract_handoff_user_ready(h.workspace_id,s.operator_user_id,'operator') THEN why:='Operador da automação inativo ou sem autorização.';
    ELSIF NOT contract_handoff_user_ready(h.workspace_id,target,h.step) THEN why:='Responsável da etapa inativo ou sem as permissões necessárias.';END IF;
    IF why IS NULL AND h.step='legal' THEN
     IF h.proposal_id IS NULL THEN
      IF NOT EXISTS(SELECT 1 FROM contract_drafts d JOIN sales_private.document_standalone_entries e ON e.kind='draft' AND e.document_id=d.id AND e.workspace_id=d.workspace_id WHERE d.id=h.draft_id AND d.workspace_id=h.workspace_id AND d.status NOT IN('rejected','canceled')) THEN RAISE EXCEPTION 'Minuta avulsa indisponível.' USING ERRCODE='42501';END IF;
      r:=jsonb_build_object('draft_id',h.draft_id,'created',false);
     ELSE r:=contract_draft_open(h.workspace_id,h.proposal_id,s.operator_user_id);END IF;
     UPDATE contract_handoffs SET draft_id=(r->>'draft_id')::uuid,href='/contracts/drafts/'||(r->>'draft_id') WHERE id=h.id;
    END IF;
    IF why IS NULL AND h.step IN('approval_legal','approval_finance') THEN UPDATE contract_approvals SET approver_id=target,assigned_to=target WHERE id=h.source_id AND workspace_id=h.workspace_id AND approver_id IS NULL;END IF;
    fallback:=contract_handoff_escalation(h.workspace_id,s.escalation_user_id);
    UPDATE contract_handoffs SET actor_id=CASE WHEN contract_handoff_user_ready(h.workspace_id,s.operator_user_id,'operator') THEN s.operator_user_id WHEN contract_handoff_user_ready(h.workspace_id,fallback,'operator') THEN fallback END,requested_user_id=target,assignee_id=CASE WHEN why IS NULL THEN target ELSE fallback END,
      assignee_name=(SELECT full_name FROM profiles WHERE id=CASE WHEN why IS NULL THEN target ELSE fallback END),
      status=CASE WHEN why IS NULL THEN 'pending' ELSE 'blocked' END,blocked_reason=why,attempt=attempt+1,
      body=CASE WHEN why IS NULL THEN subject ELSE 'Resolver impedimento: '||why END||E'\nOrigem: '||href||E'\nPrazo: '||to_char(due_at AT TIME ZONE s.timezone,'DD/MM/YYYY HH24:MI')||' ('||s.timezone||').',updated_at=now(),next_check_at=now()+interval '2 minutes' WHERE id=h.id RETURNING * INTO h;
    IF h.assignee_id IS NOT NULL AND contract_handoff_member(h.workspace_id,h.assignee_id) AND contract_handoff_member(h.workspace_id,h.actor_id) THEN
     INSERT INTO activities(id,workspace_id,owner_id,assigned_to,created_by,type,subject,body,due_date,completed,task_status,task_priority,related_deal_id,remind_before_minutes,wa_reminders_disabled,external_ids)
     VALUES(h.activity_id,h.workspace_id,h.actor_id,h.assignee_id,h.actor_id,'task',CASE WHEN why IS NULL THEN h.subject ELSE 'Resolver impedimento contratual' END,h.body,h.due_at,false,'NOT_STARTED','HIGH',h.deal_id,60,true,jsonb_build_object('contract_handoff_id',h.id)) ON CONFLICT(id) DO UPDATE SET owner_id=excluded.owner_id,assigned_to=excluded.assigned_to,subject=excluded.subject,body=excluded.body,due_date=excluded.due_date,completed=false,task_status='NOT_STARTED',reminder_sent_at=NULL;
    END IF;
    IF h.assignee_id IS NOT NULL AND contract_handoff_member(h.workspace_id,h.assignee_id) THEN
     INSERT INTO notifications(owner_id,user_id,workspace_id,type,title,body,link,entity,entity_id,dedupe_key) VALUES(h.assignee_id,h.assignee_id,h.workspace_id,'task',CASE WHEN why IS NULL THEN h.subject ELSE 'Encaminhamento contratual bloqueado' END,h.body,h.href,'deal',h.deal_id,'contract_handoff:'||h.id||':ready:'||h.attempt) ON CONFLICT DO NOTHING;
    END IF;
    INSERT INTO contract_handoff_events(workspace_id,handoff_id,actor_id,kind,detail) VALUES(h.workspace_id,h.id,h.actor_id,h.status,jsonb_build_object('assignee_id',h.assignee_id,'requested_user_id',target,'reason',why));
    IF why IS NOT NULL THEN blocked:=blocked+1;CONTINUE;END IF;
   END IF;
   IF NOT contract_handoff_user_ready(h.workspace_id,h.actor_id,'operator') OR NOT contract_handoff_user_ready(h.workspace_id,h.assignee_id,h.step) THEN
    PERFORM contract_handoff_block(h.id,'O operador ou responsável perdeu acesso ou foi desativado.');blocked:=blocked+1;CONTINUE;
   END IF;
   IF h.due_at<=now() AND h.escalated_at IS NULL THEN
    FOR target IN SELECT DISTINCT x FROM unnest(ARRAY[h.assignee_id,s.escalation_user_id]) x WHERE contract_handoff_member(h.workspace_id,x) LOOP
     INSERT INTO notifications(owner_id,user_id,workspace_id,type,title,body,link,entity,entity_id,dedupe_key) VALUES(target,target,h.workspace_id,'task','Prazo vencido: '||h.subject,'O encaminhamento continua pendente. Responsável: '||coalesce(h.assignee_name,'não definido')||'. Abra a origem para concluir ou tratar o impedimento.',h.href,'deal',h.deal_id,'contract_handoff:'||h.id||':overdue:'||target) ON CONFLICT DO NOTHING;
    END LOOP;
    UPDATE contract_handoffs SET escalated_at=now() WHERE id=h.id;
   END IF;
   UPDATE contract_handoffs SET next_check_at=now()+interval '2 minutes',updated_at=now() WHERE id=h.id;
  EXCEPTION WHEN OTHERS THEN
   PERFORM contract_handoff_block(h.id,'Falha no processamento ('||SQLSTATE||'). Confira a origem e as permissões antes de reprocessar.');blocked:=blocked+1;
  END;
 END LOOP;
 RETURN jsonb_build_object('processed',processed,'finished',finished,'blocked',blocked);
END $$;

CREATE OR REPLACE FUNCTION public.contract_draft_template_body(p_draft uuid,p_template uuid)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE w uuid;b text;BEGIN
 SELECT workspace_id INTO w FROM contract_drafts WHERE id=p_draft;
 IF w IS NULL OR w IS DISTINCT FROM (work_access_context()->>'workspace')::uuid OR NOT is_workspace_member(w,auth.uid()) OR NOT contract_draft_is_approver(w,auth.uid()) THEN RAISE EXCEPTION 'Sem permissão para revisar esta minuta.' USING ERRCODE='42501';END IF;
 SELECT body_html INTO b FROM contract_templates WHERE id=p_template AND workspace_id=w AND (NOT EXISTS(SELECT 1 FROM sales_private.document_standalone_entries e WHERE e.kind='draft' AND e.document_id=p_draft) OR role::text='provider');
 IF b IS NULL THEN RAISE EXCEPTION 'Modelo não encontrado neste workspace.' USING ERRCODE='22023';END IF;
 RETURN b;
END $$;

CREATE OR REPLACE FUNCTION public.contract_draft_templates(p_draft uuid)
RETURNS TABLE(id uuid,name text,is_default boolean) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE w uuid;BEGIN
 SELECT d.workspace_id INTO w FROM contract_drafts d WHERE d.id=p_draft;
 IF w IS NULL OR w IS DISTINCT FROM (work_access_context()->>'workspace')::uuid OR NOT is_workspace_member(w,auth.uid()) OR NOT contract_draft_is_approver(w,auth.uid()) THEN RAISE EXCEPTION 'Sem permissão para revisar esta minuta.' USING ERRCODE='42501';END IF;
 RETURN QUERY SELECT ct.id,ct.name,ct.is_default FROM contract_templates ct
  WHERE ct.workspace_id=w AND coalesce(ct.status,'active')<>'archived' AND (NOT EXISTS(SELECT 1 FROM sales_private.document_standalone_entries e WHERE e.kind='draft' AND e.document_id=p_draft) OR ct.role::text='provider') ORDER BY ct.is_default DESC,ct.name LIMIT 200;
END $$;

CREATE OR REPLACE FUNCTION public.contract_draft_review(p_draft uuid,p_revision integer,p_decision text,p_template uuid,p_body text,p_note text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE d record;u uuid:=auth.uid();BEGIN
 IF is_read_only_view() THEN RAISE EXCEPTION 'Sessão somente leitura.' USING ERRCODE='42501';END IF;
 SELECT * INTO d FROM contract_drafts WHERE id=p_draft FOR UPDATE;
 IF d.id IS NULL OR d.workspace_id IS DISTINCT FROM (work_access_context()->>'workspace')::uuid OR NOT is_workspace_member(d.workspace_id,u) OR NOT contract_draft_is_approver(d.workspace_id,u) THEN RAISE EXCEPTION 'Sem permissão para revisar esta minuta.' USING ERRCODE='42501';END IF;
 IF d.status NOT IN('pending_legal','changes_requested') THEN RAISE EXCEPTION 'Esta minuta já foi decidida.' USING ERRCODE='22023';END IF;
 IF d.revision<>p_revision THEN RAISE EXCEPTION 'A minuta foi alterada por outra pessoa. Recarregue a página.' USING ERRCODE='40001';END IF;
 IF p_decision NOT IN('save','approve','reject') THEN RAISE EXCEPTION 'Decisão inválida.';END IF;
 IF p_template IS NOT NULL AND NOT EXISTS(SELECT 1 FROM contract_templates WHERE id=p_template AND workspace_id=d.workspace_id) THEN
  RAISE EXCEPTION 'Modelo não encontrado neste workspace.' USING ERRCODE='22023';END IF;
 IF EXISTS(SELECT 1 FROM sales_private.document_standalone_entries e WHERE e.kind='draft' AND e.document_id=d.id) AND
   ((p_template IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.contract_templates WHERE id=p_template AND workspace_id=d.workspace_id AND role::text='provider')) OR d.hiring_request_origin IS NOT NULL) THEN
   RAISE EXCEPTION 'Minuta de venda exige modelo de venda; não utilize o instrumento da prestadora.' USING ERRCODE='42501';END IF;
 IF length(coalesce(p_body,''))>500000 THEN RAISE EXCEPTION 'Texto da minuta muito longo.';END IF;
 IF p_decision='approve' AND length(btrim(regexp_replace(coalesce(p_body,d.body_html),'<[^>]*>','','g')))<20 THEN
  RAISE EXCEPTION 'A minuta precisa ter texto antes de ser aprovada.' USING ERRCODE='22023';END IF;
 IF p_decision='reject' AND length(btrim(coalesce(p_note,'')))<5 THEN
  RAISE EXCEPTION 'Informe o motivo da recusa.' USING ERRCODE='22023';END IF;
 UPDATE contract_drafts SET
  template_id=coalesce(p_template,template_id),
  body_html=coalesce(p_body,body_html),
  missing_template=(coalesce(p_template,template_id) IS NULL),
  status=CASE p_decision WHEN 'approve' THEN 'approved' WHEN 'reject' THEN 'rejected' ELSE status END,
  decided_by=CASE WHEN p_decision='save' THEN decided_by ELSE u END,
  decided_at=CASE WHEN p_decision='save' THEN decided_at ELSE now() END,
  decision_note=CASE WHEN p_decision='save' THEN decision_note ELSE nullif(btrim(p_note),'') END,
  revision=revision+1,updated_at=now()
 WHERE id=d.id;
 INSERT INTO contract_draft_events(workspace_id,draft_id,actor_id,kind,detail)
  VALUES(d.workspace_id,d.id,u,CASE p_decision WHEN 'approve' THEN 'approved' WHEN 'reject' THEN 'rejected' ELSE 'edited' END,
   jsonb_build_object('template_id',coalesce(p_template,d.template_id),'template_changed',p_template IS DISTINCT FROM d.template_id AND p_template IS NOT NULL,
    'body_changed',p_body IS NOT NULL AND p_body IS DISTINCT FROM d.body_html,'note',nullif(btrim(coalesce(p_note,'')),'')));
 RETURN jsonb_build_object('id',d.id,'revision',d.revision+1,
  'status',CASE p_decision WHEN 'approve' THEN 'approved' WHEN 'reject' THEN 'rejected' ELSE d.status END);
END $$;

CREATE OR REPLACE FUNCTION public.contract_draft_merge_source(p_draft uuid, p_template uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
 d public.contract_drafts;
 t public.contract_templates;
 r public.hiring_preparation_requests;
 v_entity_id uuid;
 v_entity jsonb;
 v_prop_le uuid;
 v_quote_id uuid;
 v_quote_le uuid;
BEGIN
 SELECT * INTO d FROM contract_drafts WHERE id=p_draft;
 IF d.id IS NULL OR d.workspace_id IS DISTINCT FROM (work_access_context()->>'workspace')::uuid OR NOT contract_draft_is_approver(d.workspace_id,auth.uid()) OR is_read_only_view() THEN
  RAISE EXCEPTION 'Sem permissão para preparar o texto desta minuta.' USING ERRCODE='42501';
 END IF;
 SELECT * INTO t FROM contract_templates WHERE id=p_template AND workspace_id=d.workspace_id AND coalesce(status,'active')<>'archived';
 IF t.id IS NULL THEN RAISE EXCEPTION 'Modelo indisponível neste workspace.' USING ERRCODE='42501'; END IF;
 SELECT q.* INTO r FROM hiring_formalizations f JOIN hiring_preparation_requests q ON q.id=f.request_id
  WHERE f.draft_id=d.id AND q.workspace_id=d.workspace_id LIMIT 1;

 IF EXISTS(SELECT 1 FROM sales_private.document_standalone_entries e WHERE e.kind='draft' AND e.document_id=d.id) AND
   ((p_template IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.contract_templates WHERE id=p_template AND workspace_id=d.workspace_id AND role::text='provider')) OR d.hiring_request_origin IS NOT NULL) THEN
   RAISE EXCEPTION 'Minuta de venda exige modelo de venda; não utilize o instrumento da prestadora.' USING ERRCODE='42501';END IF;
 -- Fallback chain: draft -> supplier request -> proposal -> quote -> workspace default.
 v_entity_id := coalesce(d.legal_entity_id, r.legal_entity_id);
 IF v_entity_id IS NULL AND d.proposal_id IS NOT NULL THEN
  SELECT p.legal_entity_id, p.quote_id INTO v_prop_le, v_quote_id
  FROM proposals p WHERE p.id=d.proposal_id AND p.workspace_id=d.workspace_id;
  v_entity_id := v_prop_le;
  IF v_entity_id IS NULL AND v_quote_id IS NOT NULL THEN
   SELECT q.legal_entity_id INTO v_quote_le
   FROM quotes q WHERE q.id=v_quote_id AND q.workspace_id=d.workspace_id;
   v_entity_id := v_quote_le;
  END IF;
 END IF;
 IF v_entity_id IS NULL THEN
  SELECT id INTO v_entity_id
  FROM legal_entities
  WHERE workspace_id=d.workspace_id AND active=true AND is_default=true
  LIMIT 1;
 END IF;
 IF v_entity_id IS NOT NULL THEN
  SELECT jsonb_build_object('id', id, 'name', name, 'cnpj', cnpj, 'address_json', address_json)
  INTO v_entity
  FROM legal_entities
  WHERE id=v_entity_id AND workspace_id=d.workspace_id AND active=true;
 END IF;

 RETURN jsonb_build_object(
  'workspace_id', d.workspace_id,
  'proposal_id', d.proposal_id,
  'deal_id', d.deal_id,
  'legal_entity_id', v_entity_id,
  'legal_entity', v_entity,
  'prepared_terms', d.prepared_terms,
  'template', jsonb_build_object('id',t.id,'body_html',t.body_html,'defaults',t.defaults,'service_type',t.service_type),
  'supplier', CASE WHEN r.id IS NULL THEN NULL ELSE jsonb_build_object('company_id',r.company_id,'contact_id',r.contact_id,'legal_entity_id',coalesce(d.legal_entity_id, r.legal_entity_id)) END
 );
END $function$;

-- Callback/private worker identities retain no direct API execution.
REVOKE ALL ON FUNCTION public.contract_handoff_enqueue(text,uuid),public.contract_handoff_source_event(),public.contract_handoff_state(public.contract_handoffs),public.contract_handoff_tick(int) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.contract_handoff_tick(int) TO service_role;

-- Creates only a draft contract; its legal/financial approval chain and signature remain independent.
CREATE OR REPLACE FUNCTION public.sales_standalone_contract_from_draft(p_draft uuid,p_reason text,p_fields jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE x jsonb:=public.work_access_context();w uuid:=(x->>'workspace')::uuid;d public.contract_drafts;de public.deals;i uuid:=gen_random_uuid();existing uuid;f jsonb:=coalesce(p_fields,'{}');v_total numeric;v_currency text;v_start date;v_end date;
BEGIN
 IF auth.uid() IS NULL OR w IS NULL OR NOT public.is_workspace_member(w,auth.uid()) OR coalesce((x->>'read_only')::boolean,true)
  OR NOT public.user_has_permission(auth.uid(),w,'techcontracts.contracts.create_without_origin.workspace')
  OR NOT public.user_has_permission(auth.uid(),w,'techcontracts.contract_drafts.view.workspace')
  OR NOT public.work_context_access(x,w,'techcontracts.contracts','create',ARRAY[auth.uid()])
  OR NOT public.work_context_access(x,w,'techcontracts.contracts','view',ARRAY[auth.uid()]) THEN
  RAISE EXCEPTION 'Sem permissão para criar este contrato.' USING ERRCODE='42501';END IF;
 IF length(btrim(coalesce(p_reason,''))) NOT BETWEEN 10 AND 2000 THEN RAISE EXCEPTION 'Informe um motivo entre 10 e 2000 caracteres.' USING ERRCODE='22023';END IF;
 IF jsonb_typeof(f) IS DISTINCT FROM 'object' OR octet_length(f::text)>4096 OR EXISTS(SELECT 1 FROM jsonb_object_keys(f)k WHERE k NOT IN('total_value','currency','starts_at','ends_at','title','number')) THEN
  RAISE EXCEPTION 'Condições comerciais inválidas.' USING ERRCODE='22023';END IF;
 IF jsonb_typeof(f->'total_value') IS DISTINCT FROM 'number' OR jsonb_typeof(f->'currency') IS DISTINCT FROM 'string' OR EXISTS(SELECT 1 FROM jsonb_each(f)x WHERE x.key IN('starts_at','ends_at','title','number') AND jsonb_typeof(x.value) NOT IN('string','null')) THEN
  RAISE EXCEPTION 'Valor e moeda inválidos.' USING ERRCODE='22023';END IF;
 v_total:=(f->>'total_value')::numeric;v_currency:=coalesce(nullif(btrim(f->>'currency'),''),'BRL');
 IF v_total IS NULL OR v_total::text IN('NaN','Infinity','-Infinity') OR v_total<0 OR v_total>999999999999.99 OR v_total<>round(v_total,2) OR v_currency !~ '^[A-Z]{3}$' OR length(coalesce(f->>'title',''))>255 OR length(coalesce(f->>'number',''))>100 THEN
  RAISE EXCEPTION 'Confira valor, moeda, título e número.' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_draft::text,0));
 SELECT * INTO d FROM public.contract_drafts WHERE id=p_draft AND workspace_id=w FOR UPDATE;
 IF d.id IS NULL OR d.proposal_id IS NOT NULL OR d.hiring_request_origin IS NOT NULL OR d.deal_id IS NULL
  OR d.status<>'accepted' OR d.decided_at IS NULL OR d.decided_by IS NULL OR d.client_decided_at IS NULL
  OR NOT public.sales_record_access('deals',d.deal_id,'view')
  OR NOT EXISTS(SELECT 1 FROM sales_private.document_standalone_entries e WHERE e.kind='draft' AND e.document_id=d.id AND e.workspace_id=w) THEN
  RAISE EXCEPTION 'Selecione uma minuta avulsa com revisão jurídica e aceite real do cliente.' USING ERRCODE='42501';END IF;
 SELECT * INTO de FROM public.deals WHERE id=d.deal_id AND workspace_id=w AND deleted_at IS NULL;
 IF de.id IS NULL THEN RAISE EXCEPTION 'Negócio indisponível.' USING ERRCODE='42501';END IF;
 IF de.company_id IS NOT NULL AND NOT public.sales_record_access('companies',de.company_id,'view') THEN RAISE EXCEPTION 'Cliente indisponível.' USING ERRCODE='42501';END IF;
 IF d.legal_entity_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.legal_entities e WHERE e.id=d.legal_entity_id AND e.workspace_id=w AND e.active) THEN
  RAISE EXCEPTION 'A entidade legal da minuta aceita deve estar definida e ativa neste workspace. Solicite revisão jurídica e novo aceite se precisar alterá-la.' USING ERRCODE='23514';END IF;
 SELECT document_id INTO existing FROM sales_private.document_standalone_entries WHERE kind='contract' AND source_draft_id=d.id;
 IF existing IS NOT NULL THEN
  IF NOT public.work_record_access('techcontracts.contracts',existing,'view') THEN RAISE EXCEPTION 'Contrato indisponível.' USING ERRCODE='42501';END IF;
  RETURN jsonb_build_object('contract_id',existing,'created',false);END IF;
 v_start:=coalesce(nullif(d.prepared_terms->>'starts_at',''),nullif(f->>'starts_at',''))::date;
 v_end:=CASE WHEN nullif(d.prepared_terms->>'starts_at','') IS NOT NULL THEN nullif(d.prepared_terms->>'ends_at','')::date ELSE nullif(f->>'ends_at','')::date END;
 IF v_end IS NOT NULL AND (v_start IS NULL OR v_end<v_start) THEN RAISE EXCEPTION 'Confira a vigência.' USING ERRCODE='22023';END IF;
 INSERT INTO sales_private.document_standalone_entries(kind,document_id,workspace_id,deal_id,actor_id,reason,skipped_steps,source_draft_id)
 VALUES('contract',i,w,d.deal_id,auth.uid(),btrim(p_reason),ARRAY['quote','proposal'],d.id);
 INSERT INTO sales_private.document_entry_insert_tickets(document_id,workspace_id,actor_id,transaction_id) VALUES(i,w,auth.uid(),txid_current());
 INSERT INTO public.contracts(id,workspace_id,owner_id,assigned_to,title,role,document_kind,status,deal_id,counterparty_company_id,
   contracting_legal_entity_id,legal_entity_id,body_html,total_value,currency,starts_at,ends_at,number,metadata,public_token)
 VALUES(i,w,auth.uid(),auth.uid(),coalesce(nullif(btrim(f->>'title'),''),d.title),'provider','main','draft',d.deal_id,de.company_id,
   d.legal_entity_id,d.legal_entity_id,d.body_html,v_total,v_currency,v_start,v_end,nullif(f->>'number',''),'{}',encode(extensions.gen_random_bytes(24),'hex'));
 INSERT INTO public.contract_events(workspace_id,contract_id,actor_id,event_type,payload)
 VALUES(w,i,auth.uid(),'standalone_draft_converted',jsonb_build_object('draft_id',d.id,'revision',d.revision,'skipped_steps',ARRAY['quote','proposal']));
 RETURN jsonb_build_object('contract_id',i,'created',true);
END $$;
REVOKE ALL ON FUNCTION public.sales_standalone_contract_from_draft(uuid,text,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.sales_standalone_contract_from_draft(uuid,text,jsonb) TO authenticated;

NOTIFY pgrst,'reload schema';
