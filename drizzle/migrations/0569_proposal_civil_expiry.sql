-- A validade da proposta é um dia civil. O seletor grava YYYY-MM-DD como meia-noite UTC;
-- a data atual é avaliada no calendário comercial de São Paulo.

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
   IF OLD.status::text NOT IN('draft','approved') THEN RAISE EXCEPTION 'Proposta indisponível para envio.' USING ERRCODE='42501';END IF;
   IF NEW.expires_at IS NOT NULL AND (NEW.expires_at AT TIME ZONE 'UTC')::date<(clock_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date THEN RAISE EXCEPTION 'A validade da proposta expirou. Edite a data antes de enviar ou copiar o link para aprovação.' USING ERRCODE='42501';END IF;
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

CREATE OR REPLACE FUNCTION public.proposal_publish_with_esign(p_id uuid,p_hash text,p_sent_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE p record;h text;ts timestamptz:=clock_timestamp();BEGIN
 PERFORM sales_area_authorize('techsales.proposal_send','manage');
 IF NOT sales_record_access('proposals',p_id,'view') THEN RAISE EXCEPTION 'Proposta indisponível.' USING ERRCODE='42501';END IF;
 SELECT id,workspace_id,title,body,total_amount,currency,version,status,locked,expires_at,esign_document_id,variables INTO p FROM proposals WHERE id=p_id FOR UPDATE;
 IF p.id IS NULL OR p.locked OR p.status::text NOT IN('draft','approved') THEN RAISE EXCEPTION 'Proposta não pode ser publicada.';END IF;
 IF p.expires_at IS NOT NULL AND (p.expires_at AT TIME ZONE 'UTC')::date<(ts AT TIME ZONE 'America/Sao_Paulo')::date THEN RAISE EXCEPTION 'A validade da proposta expirou. Edite a data antes de enviar ou copiar o link para aprovação.';END IF;
 IF EXISTS(SELECT 1 FROM proposal_approvals WHERE proposal_id=p.id) AND NOT EXISTS(SELECT 1 FROM proposal_approvals WHERE proposal_id=p.id AND status::text='approved' AND review_version=p.version) THEN RAISE EXCEPTION 'É necessária nova aprovação do conteúdo atual.';END IF;
 IF EXISTS(SELECT 1 FROM proposal_approvals WHERE proposal_id=p.id AND status::text='pending') THEN RAISE EXCEPTION 'A revisão ainda está pendente.';END IF;
 h:=encode(extensions.digest(jsonb_build_object('id',p.id,'title',p.title,'body',p.body,'total',p.total_amount,'currency',p.currency,'version',p.version,'sent_at',ts)::text,'sha256'),'hex');
 IF p.esign_document_id IS NOT NULL THEN PERFORM contract_esign_manage('send',p.esign_document_id,'{}');END IF;
 UPDATE proposals SET status='sent',sent_at=ts,locked=true,variables=coalesce(p.variables,'{}')||jsonb_build_object('document_hash',h) WHERE id=p.id RETURNING variables->>'document_hash' INTO h;
 RETURN jsonb_build_object('ok',true,'contentHash',h);
END $$;

CREATE OR REPLACE FUNCTION public.sales_public_decision(p_kind text,p_token text,p_action text,p_signature text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE q quotes;p proposals;ts timestamptz:=clock_timestamp();BEGIN
 IF length(p_token) NOT BETWEEN 16 AND 128 OR p_action NOT IN('accept','decline') THEN RAISE EXCEPTION 'Solicitação inválida.';END IF;
 IF p_kind='quotes' THEN
  SELECT * INTO q FROM quotes WHERE public_token=p_token FOR UPDATE;
  IF q.id IS NULL OR q.status::text NOT IN('published','sent') OR (q.valid_until IS NOT NULL AND q.valid_until<(ts AT TIME ZONE 'America/Sao_Paulo')::date) THEN RAISE EXCEPTION 'Cotação indisponível ou já respondida.' USING ERRCODE='42501';END IF;
  UPDATE quotes SET status=CASE WHEN p_action='accept' THEN 'accepted'::quote_status ELSE 'declined'::quote_status END,accepted_at=CASE WHEN p_action='accept' THEN ts END,declined_at=CASE WHEN p_action='decline' THEN ts END,signature_name=CASE WHEN p_action='accept' THEN nullif(left(trim(p_signature),255),'') END WHERE id=q.id;
 ELSIF p_kind='proposals' THEN
  SELECT * INTO p FROM proposals WHERE public_token=p_token FOR UPDATE;
  IF p.id IS NULL OR p.status::text<>'sent' OR NOT p.locked OR p.sent_at IS NULL OR (p.expires_at IS NOT NULL AND (p.expires_at AT TIME ZONE 'UTC')::date<(ts AT TIME ZONE 'America/Sao_Paulo')::date) THEN RAISE EXCEPTION 'Proposta indisponível ou já respondida.' USING ERRCODE='42501';END IF;
  UPDATE proposals SET status=CASE WHEN p_action='accept' THEN 'accepted'::proposal_status ELSE 'rejected'::proposal_status END,decided_at=ts WHERE id=p.id;
 ELSE RAISE EXCEPTION 'Documento inválido.';END IF;
 RETURN jsonb_build_object('ok',true);
END $$;

REVOKE ALL ON FUNCTION public.sales_proposal_guard() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.proposal_publish_with_esign(uuid,text,timestamptz) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.proposal_publish_with_esign(uuid,text,timestamptz) TO authenticated;
REVOKE ALL ON FUNCTION public.sales_public_decision(text,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sales_public_decision(text,text,text,text) TO service_role;
