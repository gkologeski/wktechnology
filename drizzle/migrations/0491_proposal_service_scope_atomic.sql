-- Package 5: technical scope uses the real quote/deal line IDs. Legacy scope_brief and
-- unrelated variables are preserved by the authenticated atomic draft writer.
-- Invoker checks retain the source tables' own restrictive visibility policies
-- before a private validator inspects their line items.
CREATE OR REPLACE FUNCTION public.proposal_source_visibility_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE verify_source boolean:=TG_OP='INSERT';
BEGIN
 IF auth.role() IS DISTINCT FROM 'authenticated' THEN RETURN NEW;END IF;
 IF TG_OP='UPDATE' THEN
  verify_source:=(NEW.quote_id,NEW.deal_id,NEW.variables->'service_scope') IS DISTINCT FROM (OLD.quote_id,OLD.deal_id,OLD.variables->'service_scope')
   OR (NEW.status::text='sent' AND NOT OLD.locked AND NEW.variables ? 'service_scope');
 END IF;
 IF verify_source THEN
  IF NEW.quote_id IS NOT NULL AND NOT public.sales_record_access('quotes',NEW.quote_id,'view') THEN RAISE EXCEPTION 'Cotação de origem indisponível.' USING ERRCODE='42501';END IF;
  IF NEW.deal_id IS NOT NULL AND NOT public.sales_record_access('deals',NEW.deal_id,'view') THEN RAISE EXCEPTION 'Negócio de origem indisponível.' USING ERRCODE='42501';END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.proposal_source_visibility_guard() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER zzzx_proposal_source_visibility BEFORE INSERT OR UPDATE ON public.proposals FOR EACH ROW EXECUTE FUNCTION public.proposal_source_visibility_guard();

CREATE OR REPLACE FUNCTION public.proposal_service_scope_validate(p_scope jsonb,p_previous jsonb,p_workspace uuid,p_quote uuid,p_deal uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE s jsonb;a jsonb;k text;allowed text[];ids text[]:='{}';archived_ids text[]:='{}';source_ids text[]:='{}';catalog uuid;has_source boolean;chars integer:=0;
BEGIN
 IF p_scope IS NULL THEN
  IF p_previous IS NOT NULL THEN RAISE EXCEPTION 'O escopo estruturado existente deve ser preservado.' USING ERRCODE='23514';END IF;
  RETURN;
 END IF;
 IF jsonb_typeof(p_scope) IS DISTINCT FROM 'object' OR p_scope->'version' IS DISTINCT FROM '2'::jsonb
  OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_scope) x WHERE x<>ALL(ARRAY['version','general','services','archivedServices']))
  OR jsonb_typeof(p_scope->'general') IS DISTINCT FROM 'object'
  OR jsonb_typeof(p_scope->'services') IS DISTINCT FROM 'array'
  OR jsonb_typeof(p_scope->'archivedServices') IS DISTINCT FROM 'array' THEN
  RAISE EXCEPTION 'Estrutura do escopo técnico inválida.' USING ERRCODE='23514';
 END IF;
 IF jsonb_array_length(p_scope->'services')>100 OR octet_length((p_scope-'archivedServices')::text)>131072
  OR jsonb_array_length(p_scope->'archivedServices')>1000 OR octet_length(p_scope::text)>1048576 THEN
  RAISE EXCEPTION 'O escopo técnico excede o limite permitido.' USING ERRCODE='23514';
 END IF;
 allowed:=ARRAY['objective','expected_result','deliverables','acceptance','timeline','client_responsibilities','general_exclusions'];
 IF EXISTS(SELECT 1 FROM jsonb_object_keys(p_scope->'general') x WHERE x<>ALL(allowed)) THEN RAISE EXCEPTION 'Campos gerais do escopo inválidos.' USING ERRCODE='23514';END IF;
 FOREACH k IN ARRAY allowed LOOP
  IF jsonb_typeof(p_scope->'general'->k) IS DISTINCT FROM 'string' OR length(p_scope->'general'->>k)>4000 THEN RAISE EXCEPTION 'Campo geral do escopo inválido: %.',k USING ERRCODE='23514';END IF;
  chars:=chars+length(p_scope->'general'->>k);
 END LOOP;
 IF p_quote IS NOT NULL THEN
  SELECT coalesce(array_agg(i.id::text),'{}') INTO source_ids FROM quote_line_items i WHERE i.quote_id=p_quote AND i.workspace_id=p_workspace;
 END IF;
 IF cardinality(source_ids)=0 AND p_deal IS NOT NULL THEN
  SELECT coalesce(array_agg(i.id::text),'{}') INTO source_ids FROM deal_line_items i WHERE i.deal_id=p_deal AND i.workspace_id=p_workspace;
 END IF;
 has_source:=cardinality(source_ids)>0;
 FOR s IN SELECT value FROM jsonb_array_elements(p_scope->'services') LOOP
  IF jsonb_typeof(s) IS DISTINCT FROM 'object' OR EXISTS(SELECT 1 FROM jsonb_object_keys(s) x WHERE x<>ALL(ARRAY['id','origin','service_catalog_id','name','serviceType','modality','answers','freeNotes','modalityNotes'])) THEN RAISE EXCEPTION 'Campos do serviço técnico inválidos.' USING ERRCODE='23514';END IF;
  IF jsonb_typeof(s->'id') IS DISTINCT FROM 'string' OR (s->>'id')!~*'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR lower(s->>'id')=ANY(ids) THEN RAISE EXCEPTION 'Identificador do item técnico inválido ou repetido.' USING ERRCODE='23514';END IF;
  ids:=array_append(ids,lower(s->>'id'));
  IF s->>'origin' IS NULL OR s->>'origin'<>ALL(ARRAY['item','manual']) OR (has_source AND s->>'origin'<>'item') OR (NOT has_source AND s->>'origin'<>'manual') THEN RAISE EXCEPTION 'Origem do item técnico inválida.' USING ERRCODE='23514';END IF;
  IF jsonb_typeof(s->'name') IS DISTINCT FROM 'string' OR length(btrim(s->>'name')) NOT BETWEEN 1 AND 240
   OR s->>'modality' IS NULL OR s->>'modality'<>ALL(ARRAY['fixed_price','hourly','monthly'])
   OR jsonb_typeof(s->'freeNotes') IS DISTINCT FROM 'string' OR length(s->>'freeNotes')>6000
   OR jsonb_typeof(s->'modalityNotes') IS DISTINCT FROM 'string' OR length(s->>'modalityNotes')>4000
   OR jsonb_typeof(s->'answers') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Dados do serviço técnico inválidos.' USING ERRCODE='23514';END IF;
  IF NOT(s ? 'service_catalog_id') OR jsonb_typeof(s->'service_catalog_id') NOT IN('string','null') THEN RAISE EXCEPTION 'Serviço do catálogo inválido.' USING ERRCODE='23514';END IF;
  IF jsonb_typeof(s->'service_catalog_id')='string' AND (s->>'service_catalog_id')!~*'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RAISE EXCEPTION 'Serviço do catálogo inválido.' USING ERRCODE='23514';END IF;
  catalog:=nullif(s->>'service_catalog_id','')::uuid;
  IF s->>'origin'='manual' AND catalog IS NOT NULL THEN RAISE EXCEPTION 'Escopo manual não cria vínculo de catálogo.' USING ERRCODE='23514';END IF;
  IF has_source THEN
   IF NOT(lower(s->>'id')=ANY(source_ids)) THEN RAISE EXCEPTION 'Item fora da origem da proposta.' USING ERRCODE='23514';END IF;
   IF p_quote IS NOT NULL AND EXISTS(SELECT 1 FROM quote_line_items i WHERE i.quote_id=p_quote AND i.workspace_id=p_workspace) THEN
    IF NOT EXISTS(SELECT 1 FROM quote_line_items i WHERE i.id=(s->>'id')::uuid AND i.quote_id=p_quote AND i.workspace_id=p_workspace AND i.service_catalog_id IS NOT DISTINCT FROM catalog) THEN RAISE EXCEPTION 'Serviço diferente do item da cotação.' USING ERRCODE='23514';END IF;
   ELSE
    IF NOT EXISTS(SELECT 1 FROM deal_line_items i WHERE i.id=(s->>'id')::uuid AND i.deal_id=p_deal AND i.workspace_id=p_workspace AND i.service_catalog_id IS NOT DISTINCT FROM catalog) THEN RAISE EXCEPTION 'Serviço diferente do item do negócio.' USING ERRCODE='23514';END IF;
   END IF;
  END IF;
  IF catalog IS NOT NULL AND NOT EXISTS(SELECT 1 FROM service_catalog c WHERE c.id=catalog AND c.workspace_id=p_workspace) THEN RAISE EXCEPTION 'Serviço do catálogo fora do workspace.' USING ERRCODE='42501';END IF;
  allowed:=CASE s->>'serviceType'
   WHEN 'consultoria' THEN ARRAY['methodology','activities','participation']
   WHEN 'fabrica_software' THEN ARRAY['features','milestones','effort','acceptance','changes']
   WHEN 'outsourcing' THEN ARRAY['profile','seniority','headcount','workload','workmodel','replacement']
   WHEN 'squad' THEN ARRAY['composition','capacity','rituals','replacement']
   WHEN 'hunting' THEN ARRAY['profile','selection','deadlines','replacement']
   WHEN 'ia_governanca' THEN ARRAY['goal','data','evaluation','security','deliverables']
   WHEN 'suporte' THEN ARRAY['covered_systems','coverage_hours','channels','sla_priorities','hours_allowance_overage']
   WHEN 'implantacao' THEN ARRAY['systems_environments','migration_integrations','training','golive_criteria']
   WHEN 'personalizado' THEN ARRAY['activities','deliverables','rules_exclusions'] ELSE NULL END;
  IF allowed IS NULL OR EXISTS(SELECT 1 FROM jsonb_each(s->'answers') x WHERE x.key<>ALL(allowed) OR jsonb_typeof(x.value)<>'string' OR length(x.value#>>'{}')>4000) THEN RAISE EXCEPTION 'Respostas incompatíveis com a família do serviço.' USING ERRCODE='23514';END IF;
  chars:=chars+length(s->>'name')+length(s->>'freeNotes')+length(s->>'modalityNotes')+coalesce((SELECT sum(length(value#>>'{}')) FROM jsonb_each(s->'answers')),0);
 END LOOP;
 IF chars>80000 THEN RAISE EXCEPTION 'O escopo técnico excede 80 mil caracteres ativos.' USING ERRCODE='23514';END IF;
 IF has_source AND cardinality(ids)<>cardinality(source_ids) THEN RAISE EXCEPTION 'Preencha o escopo de todos os itens atuais da proposta.' USING ERRCODE='23514';END IF;
 FOR a IN SELECT value FROM jsonb_array_elements(p_scope->'archivedServices') LOOP
  IF jsonb_typeof(a) IS DISTINCT FROM 'object' OR a->>'id' IS NULL OR lower(a->>'id')=ANY(ids) OR lower(a->>'id')=ANY(archived_ids)
   OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(p_previous->'services','[]')||coalesce(p_previous->'archivedServices','[]')) x WHERE x.value=a) THEN RAISE EXCEPTION 'Item arquivado desconhecido ou alterado.' USING ERRCODE='23514';END IF;
  archived_ids:=array_append(archived_ids,lower(a->>'id'));
 END LOOP;
 FOR a IN SELECT value FROM jsonb_array_elements(coalesce(p_previous->'services','[]')||coalesce(p_previous->'archivedServices','[]')) LOOP
  IF NOT(lower(a->>'id')=ANY(ids)) AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_scope->'archivedServices') x WHERE x.value=a) THEN RAISE EXCEPTION 'Preserve os itens removidos no histórico do escopo.' USING ERRCODE='23514';END IF;
 END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.proposal_service_scope_validate(jsonb,jsonb,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.proposal_service_scope_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE previous jsonb;
BEGIN
 IF TG_OP='UPDATE' THEN
  previous:=OLD.variables->'service_scope';
  -- Customer decisions use the frozen document; later source edits must not
  -- rewrite its specifications or prevent a response to that published version.
  IF OLD.locked AND NEW.variables->'service_scope' IS NOT DISTINCT FROM previous
   AND NEW.quote_id IS NOT DISTINCT FROM OLD.quote_id AND NEW.deal_id IS NOT DISTINCT FROM OLD.deal_id THEN RETURN NEW;END IF;
 END IF;
 -- An absent v2 value on a historical proposal does not reconstruct or publish legacy answers.
 IF NEW.variables ? 'service_scope' OR previous IS NOT NULL THEN
  PERFORM proposal_service_scope_validate(NEW.variables->'service_scope',previous,NEW.workspace_id,NEW.quote_id,NEW.deal_id);
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.proposal_service_scope_guard() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER zzzy_proposal_service_scope BEFORE INSERT OR UPDATE ON public.proposals FOR EACH ROW EXECUTE FUNCTION public.proposal_service_scope_guard();

-- Only the validated active projection belongs in public documents and snapshots.
CREATE OR REPLACE FUNCTION public.proposal_service_scope_public(p_scope jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $$
 SELECT CASE WHEN jsonb_typeof(p_scope)='object' AND p_scope->'version'='2'::jsonb
 THEN jsonb_build_object('version',2,'general',p_scope->'general','services',p_scope->'services','archivedServices','[]'::jsonb) ELSE NULL END
$$;
REVOKE ALL ON FUNCTION public.proposal_service_scope_public(jsonb) FROM PUBLIC,anon,authenticated;

-- Draft edits invalidate the reviewed version, including visual and contractual terms.
CREATE OR REPLACE FUNCTION public.sales_proposal_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE c jsonb:=sales_access_context();changed boolean;can_edit boolean;BEGIN
 IF auth.uid() IS NULL OR auth.role()='service_role' THEN RETURN NEW;END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.status::text<>'draft' OR NEW.locked OR NEW.sent_at IS NOT NULL OR NEW.decided_at IS NOT NULL THEN RAISE EXCEPTION 'Crie a proposta em rascunho.' USING ERRCODE='42501';END IF;
  RETURN NEW;
 END IF;
 can_edit:=sales_record_context_access(c,'proposals',OLD.id,'update');
 -- Approval/sending authority cannot edit commercial fields or the source links.
 IF NOT can_edit AND (to_jsonb(NEW)-ARRAY['status','locked','sent_at','decided_at','updated_at','variables','public_token']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','locked','sent_at','decided_at','updated_at','variables','public_token']) THEN RAISE EXCEPTION 'Sem permissão de edição.' USING ERRCODE='42501';END IF;
 changed:=(NEW.title,NEW.body,NEW.design_json,NEW.total_amount,NEW.currency,NEW.expires_at,NEW.deal_id,NEW.quote_id,NEW.contact_id,NEW.company_id,NEW.legal_entity_id,NEW.assigned_to,NEW.proposal_template_id,NEW.installments_count,NEW.installments_due_day,NEW.validity_days,NEW.payment_method,NEW.payment_notes,NEW.payment_terms,(NEW.variables-'document_hash'-'content_hash')) IS DISTINCT FROM (OLD.title,OLD.body,OLD.design_json,OLD.total_amount,OLD.currency,OLD.expires_at,OLD.deal_id,OLD.quote_id,OLD.contact_id,OLD.company_id,OLD.legal_entity_id,OLD.assigned_to,OLD.proposal_template_id,OLD.installments_count,OLD.installments_due_day,OLD.validity_days,OLD.payment_method,OLD.payment_notes,OLD.payment_terms,(OLD.variables-'document_hash'-'content_hash'));
 IF NOT can_edit AND (NEW.variables-'document_hash'-'content_hash') IS DISTINCT FROM (OLD.variables-'document_hash'-'content_hash') THEN RAISE EXCEPTION 'Sem permissão de edição.' USING ERRCODE='42501';END IF;
 IF NEW.decided_at IS DISTINCT FROM OLD.decided_at THEN RAISE EXCEPTION 'Resposta do cliente imutável.' USING ERRCODE='42501';END IF;
 IF NEW.sent_at IS DISTINCT FROM OLD.sent_at AND NOT(NEW.status::text='sent' AND OLD.status::text IN('draft','approved')) THEN RAISE EXCEPTION 'Data de envio imutável.' USING ERRCODE='42501';END IF;
 IF NEW.version IS DISTINCT FROM OLD.version THEN RAISE EXCEPTION 'Versão calculada pelo servidor.' USING ERRCODE='42501';END IF;
 IF (OLD.locked OR OLD.status::text IN('sent','accepted','rejected')) AND (to_jsonb(NEW)-ARRAY['status','decided_at','updated_at','public_token']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','decided_at','updated_at','public_token']) THEN RAISE EXCEPTION 'Proposta publicada está selada.' USING ERRCODE='42501';END IF;
 IF changed THEN
  IF NOT sales_record_context_access(c,'proposals',OLD.id,'update') THEN RAISE EXCEPTION 'Sem permissão de edição.' USING ERRCODE='42501';END IF;
  NEW.version:=OLD.version+1;NEW.status:='draft';
 END IF;
 IF NEW.status::text IS DISTINCT FROM OLD.status::text THEN
  IF NEW.status::text='approved' THEN
   IF OLD.status::text<>'in_review' OR NOT sales_record_context_access(c,'proposals',OLD.id,'approve') OR NOT EXISTS(SELECT 1 FROM proposal_approvals a WHERE a.proposal_id=OLD.id AND a.status::text='approved' AND a.reviewer_id=auth.uid() AND a.requested_by<>auth.uid() AND a.review_version=OLD.version) THEN RAISE EXCEPTION 'Aprovação interna obrigatória.' USING ERRCODE='42501';END IF;
  ELSIF NEW.status::text='sent' THEN
   IF NOT sales_context_access(c,OLD.workspace_id,'techsales.proposal_send','manage',ARRAY[coalesce(OLD.assigned_to,OLD.owner_id)]) OR NOT NEW.locked OR NEW.sent_at IS NULL THEN RAISE EXCEPTION 'Envio não autorizado.' USING ERRCODE='42501';END IF;
   IF EXISTS(SELECT 1 FROM proposal_approvals WHERE proposal_id=OLD.id AND status::text='pending') OR (EXISTS(SELECT 1 FROM proposal_approvals WHERE proposal_id=OLD.id) AND NOT EXISTS(SELECT 1 FROM proposal_approvals WHERE proposal_id=OLD.id AND status::text='approved' AND review_version=NEW.version)) THEN RAISE EXCEPTION 'Aprovação vigente obrigatória.' USING ERRCODE='42501';END IF;
   IF OLD.status::text NOT IN('draft','approved') OR (NEW.expires_at IS NOT NULL AND NEW.expires_at<=clock_timestamp()) THEN RAISE EXCEPTION 'Proposta indisponível para envio.' USING ERRCODE='42501';END IF;
   NEW.sent_at:=clock_timestamp();
   NEW.variables:=coalesce(NEW.variables,'{}')||jsonb_build_object('document_hash',encode(extensions.digest(jsonb_build_object('id',NEW.id,'title',NEW.title,'body',NEW.body,'design_json',NEW.design_json,'service_scope',public.proposal_service_scope_public(NEW.variables->'service_scope'),'total',NEW.total_amount,'currency',NEW.currency,'legal_entity_id',NEW.legal_entity_id,'version',NEW.version,'sent_at',NEW.sent_at)::text,'sha256'),'hex'));
  ELSIF NEW.status::text='in_review' THEN
   IF NOT can_edit OR OLD.status::text<>'draft' OR OLD.locked THEN RAISE EXCEPTION 'Revisão não autorizada.' USING ERRCODE='42501';END IF;
  ELSIF NEW.status::text='draft' THEN
   IF OLD.locked OR (NOT can_edit AND NOT EXISTS(SELECT 1 FROM proposal_approvals WHERE proposal_id=OLD.id AND reviewer_id=auth.uid() AND status::text='rejected' AND review_version=OLD.version)) THEN RAISE EXCEPTION 'Retorno a rascunho não autorizado.' USING ERRCODE='42501';END IF;
   -- A canceled review always becomes stale, even if only the status changed.
   IF OLD.status::text='in_review' AND NOT changed THEN NEW.version:=OLD.version+1;END IF;
  ELSIF NEW.status::text IN('accepted','rejected') THEN RAISE EXCEPTION 'A resposta do cliente exige o link público válido.' USING ERRCODE='42501';
  END IF;
 END IF;
 IF NEW.locked IS DISTINCT FROM OLD.locked AND NOT(NEW.locked AND NEW.status::text='sent') THEN RAISE EXCEPTION 'Selo imutável.' USING ERRCODE='42501';END IF;
 RETURN NEW;
END $function$;

-- Capture active technical scope only; private variables and archived services stay internal.
CREATE OR REPLACE FUNCTION public.capture_proposal_document_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE line_items jsonb; client jsonb; person jsonb; agent_name text;
BEGIN
 IF NEW.status::text<>'sent' OR NOT NEW.locked OR NEW.sent_at IS NULL THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND OLD.locked THEN RETURN NEW; END IF;
 IF NEW.quote_id IS NOT NULL THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',i.id,'name',i.name,'description',i.description,'quantity',i.quantity,'unit_price',i.unit_price,'discount_pct',i.discount_pct,'discount_amount',i.discount_amount,'discount_type',i.discount_type,'tax_rate',i.tax_rate,'unit',i.unit,'billing_model',i.billing_model,'percent',i.percent,'percent_base_amount',i.percent_base_amount,'cadence',i.cadence,'job_profile_id',i.job_profile_id,'seniority',i.seniority,'service_catalog_id',i.service_catalog_id,'contracting_preset_id',i.contracting_preset_id)||jsonb_build_object('service',jsonb_build_object('name',s.name),'preset',jsonb_build_object('name',c.name)) ORDER BY i.position,i.id),'[]') INTO line_items
  FROM quote_line_items i LEFT JOIN service_catalog s ON s.id=i.service_catalog_id AND s.workspace_id=NEW.workspace_id LEFT JOIN contracting_presets c ON c.id=i.contracting_preset_id AND c.workspace_id=NEW.workspace_id WHERE i.quote_id=NEW.quote_id AND i.workspace_id=NEW.workspace_id;
 ELSE line_items:='[]'; END IF;
 IF jsonb_array_length(line_items)=0 AND NEW.deal_id IS NOT NULL THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',i.id,'name',i.name,'description',i.description,'quantity',i.quantity,'unit_price',i.unit_price,'discount_pct',i.discount_pct,'discount_amount',i.discount_amount,'discount_type',i.discount_type,'tax_rate',i.tax_rate,'unit',i.unit,'billing_model',i.billing_model,'percent',i.percent,'percent_base_amount',i.percent_base_amount,'cadence',i.cadence,'job_profile_id',i.job_profile_id,'seniority',i.seniority,'service_catalog_id',i.service_catalog_id,'contracting_preset_id',i.contracting_preset_id)||jsonb_build_object('service',jsonb_build_object('name',s.name),'preset',jsonb_build_object('name',c.name)) ORDER BY i.position,i.id),'[]') INTO line_items
  FROM deal_line_items i LEFT JOIN service_catalog s ON s.id=i.service_catalog_id AND s.workspace_id=NEW.workspace_id LEFT JOIN contracting_presets c ON c.id=i.contracting_preset_id AND c.workspace_id=NEW.workspace_id WHERE i.deal_id=NEW.deal_id AND i.workspace_id=NEW.workspace_id;
 END IF;
 SELECT jsonb_build_object('id',id,'name',name,'legal_name',legal_name,'trade_name',trade_name,'cnpj',cnpj,'address',address,'city',city,'state',state) INTO client FROM companies WHERE id=NEW.company_id AND workspace_id=NEW.workspace_id;
 SELECT jsonb_build_object('first_name',first_name,'last_name',last_name,'email',email) INTO person FROM contacts WHERE id=NEW.contact_id AND workspace_id=NEW.workspace_id;
 SELECT full_name INTO agent_name FROM profiles WHERE id=NEW.owner_id;
 INSERT INTO proposal_document_versions(proposal_id,version,workspace_id,document)
 VALUES(NEW.id,NEW.version,NEW.workspace_id,jsonb_build_object('proposal',jsonb_build_object('id',NEW.id,'title',NEW.title,'body',NEW.body,'design_json',NEW.design_json,'version',NEW.version,'total_amount',NEW.total_amount,'currency',NEW.currency,'deal_id',NEW.deal_id,'quote_id',NEW.quote_id,'company_id',NEW.company_id,'assigned_to',NEW.assigned_to)||CASE WHEN public.proposal_service_scope_public(NEW.variables->'service_scope') IS NOT NULL THEN jsonb_build_object('service_scope',public.proposal_service_scope_public(NEW.variables->'service_scope')) ELSE '{}'::jsonb END,'items',line_items,'company',client,'contact',person,'agent',agent_name));
 RETURN NEW;
END $function$;
