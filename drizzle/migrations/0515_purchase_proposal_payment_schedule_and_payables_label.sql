CREATE OR REPLACE FUNCTION public.purchase_proposal_validate_data(p_data jsonb,p_total numeric) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path=public,pg_temp AS $$
DECLARE m jsonb;h numeric;r numeric;sum_hours numeric:=0;k text;n numeric;seen text[]:='{}';ps jsonb;
BEGIN
 IF jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR octet_length(p_data::text)>200000 OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_data) x WHERE x<>ALL(ARRAY['title','scope','exclusions','acceptanceCriteria','hours','hourlyRate','businessDays','startsOn','endsOn','paymentTerms','paymentSchedule','responsibilities','warrantyDays','milestones'])) THEN RAISE EXCEPTION 'Campos da proposta técnica inválidos.' USING ERRCODE='23514';END IF;
 FOREACH k IN ARRAY ARRAY['title','scope','acceptanceCriteria','paymentTerms','responsibilities'] LOOP
  IF jsonb_typeof(p_data->k) IS DISTINCT FROM 'string' OR length(btrim(p_data->>k)) NOT BETWEEN 1 AND (CASE WHEN k='title' THEN 200 WHEN k='scope' THEN 30000 ELSE 12000 END) THEN RAISE EXCEPTION 'Preencha % na proposta técnica.',k USING ERRCODE='23514';END IF;
 END LOOP;
 IF p_data ? 'paymentSchedule' AND jsonb_typeof(p_data->'paymentSchedule') IS DISTINCT FROM 'null' THEN
  ps:=p_data->'paymentSchedule';
  IF jsonb_typeof(ps) IS DISTINCT FROM 'object' OR octet_length(ps::text)>20000 OR jsonb_typeof(ps->'downPayment') IS DISTINCT FROM 'object' OR jsonb_typeof(ps->'plan') IS DISTINCT FROM 'object' THEN
   RAISE EXCEPTION 'Condições estruturadas de pagamento inválidas.' USING ERRCODE='23514';
  END IF;
 END IF;
 IF jsonb_typeof(p_data->'exclusions') IS DISTINCT FROM 'string' OR length(p_data->>'exclusions')>12000 THEN RAISE EXCEPTION 'Exclusões inválidas.' USING ERRCODE='23514';END IF;
 FOREACH k IN ARRAY ARRAY['hours','hourlyRate','businessDays','warrantyDays'] LOOP
  IF jsonb_typeof(p_data->k) IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'Número inválido: %.',k USING ERRCODE='23514';END IF;
  n:=(p_data->>k)::numeric;
  IF n<(CASE WHEN k='warrantyDays' THEN 0 ELSE 0.000001 END) OR n>(CASE WHEN k='hours' THEN 1000000 WHEN k='hourlyRate' THEN 100000000 WHEN k='businessDays' THEN 10000 ELSE 3650 END) OR (k IN('businessDays','warrantyDays') AND trunc(n)<>n) THEN RAISE EXCEPTION 'Número fora do intervalo: %.',k USING ERRCODE='23514';END IF;
 END LOOP;
 h:=(p_data->>'hours')::numeric;r:=(p_data->>'hourlyRate')::numeric;
 IF round(h*r*100,0)>9007199254740991 THEN RAISE EXCEPTION 'O valor da compra excede o limite de precisão monetária.' USING ERRCODE='23514';END IF;
 IF p_total>0 AND abs(round(h*r,2)-p_total)>0.01 THEN RAISE EXCEPTION 'O total da proposta de compra difere do valor do contrato. Atualize os valores do próprio contrato antes de gerar.' USING ERRCODE='23514';END IF;
 FOREACH k IN ARRAY ARRAY['startsOn','endsOn'] LOOP
  IF NOT p_data ? k OR jsonb_typeof(p_data->k) NOT IN('string','null') THEN RAISE EXCEPTION 'Data inválida.' USING ERRCODE='23514';END IF;
  IF jsonb_typeof(p_data->k)='string' THEN
   IF (p_data->>k)!~ '^\d{4}-\d{2}-\d{2}$' THEN RAISE EXCEPTION 'Data inválida.' USING ERRCODE='23514';END IF;
   PERFORM (p_data->>k)::date;
  END IF;
 END LOOP;
 IF p_data->>'startsOn' IS NOT NULL AND p_data->>'endsOn' IS NOT NULL AND (p_data->>'endsOn')::date<(p_data->>'startsOn')::date THEN RAISE EXCEPTION 'Término anterior ao início.' USING ERRCODE='23514';END IF;
 IF jsonb_typeof(p_data->'milestones') IS DISTINCT FROM 'array' OR jsonb_array_length(p_data->'milestones') NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'Defina entre 1 e 50 marcos.' USING ERRCODE='23514';END IF;
 FOR m IN SELECT value FROM jsonb_array_elements(p_data->'milestones') LOOP
  IF jsonb_typeof(m) IS DISTINCT FROM 'object' OR EXISTS(SELECT 1 FROM jsonb_object_keys(m) x WHERE x<>ALL(ARRAY['id','title','description','acceptanceCriteria','hours','businessDays'])) THEN RAISE EXCEPTION 'Marco inválido.' USING ERRCODE='23514';END IF;
  FOREACH k IN ARRAY ARRAY['id','title','description','acceptanceCriteria'] LOOP
   IF jsonb_typeof(m->k) IS DISTINCT FROM 'string' OR length(btrim(m->>k)) NOT BETWEEN 1 AND (CASE WHEN k='id' THEN 100 WHEN k='title' THEN 200 ELSE 12000 END) THEN RAISE EXCEPTION 'Preencha os dados de cada marco.' USING ERRCODE='23514';END IF;
  END LOOP;
  IF (m->>'id')=ANY(seen) THEN RAISE EXCEPTION 'Marco duplicado.' USING ERRCODE='23514';END IF;seen:=array_append(seen,m->>'id');
  IF jsonb_typeof(m->'hours') IS DISTINCT FROM 'number' OR jsonb_typeof(m->'businessDays') IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'Horas e prazo do marco inválidos.' USING ERRCODE='23514';END IF;
  IF (m->>'hours')::numeric<=0 OR (m->>'hours')::numeric>1000000 OR (m->>'businessDays')::numeric NOT BETWEEN 1 AND 10000 OR trunc((m->>'businessDays')::numeric)<>(m->>'businessDays')::numeric THEN RAISE EXCEPTION 'Horas e prazo do marco inválidos.' USING ERRCODE='23514';END IF;
  sum_hours:=sum_hours+(m->>'hours')::numeric;
 END LOOP;
 IF abs(sum_hours-h)>0.000001 THEN RAISE EXCEPTION 'A soma das horas dos marcos deve corresponder às horas da compra.' USING ERRCODE='23514';END IF;
END $$;

CREATE OR REPLACE FUNCTION public.purchase_proposal_document_json(d public.contract_purchase_proposals) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $$
 SELECT jsonb_build_object('id',d.id,'version',d.version,'templateId',d.template_id,'templateRevision',d.template_revision,'data',d.data,'design',d.design,'parties',d.parties,'contractHash',d.contract_hash,'createdAt',d.created_at,'attachmentId',d.attachment_id,'status',d.status,'sha256',d.sha256)
$$;

CREATE OR REPLACE FUNCTION public.purchase_proposal_context(p_contract uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c public.contracts;v boolean;problem text;t jsonb;d jsonb;parties jsonb;
BEGIN
 v:=public.purchase_proposal_access(p_contract,'view');
 IF NOT v THEN RETURN jsonb_build_object('canView',false,'canManage',false,'canGenerate',false,'canManageTemplates',false,'isPurchase',false,'contractHash',NULL,'blockedReason','Sem acesso à proposta técnica de compra e seus valores.','templates','[]'::jsonb,'documents','[]'::jsonb);END IF;
 SELECT * INTO c FROM public.contracts WHERE id=p_contract;
 problem:=public.purchase_proposal_mutation_problem(c.id);
 BEGIN parties:=public.purchase_proposal_parties(c.id);EXCEPTION WHEN SQLSTATE '23514' THEN parties:=NULL;END;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'name',x.name,'revision',x.revision,'design',x.design) ORDER BY x.name),'[]') INTO t FROM public.purchase_proposal_templates x WHERE x.workspace_id=c.workspace_id;
 SELECT coalesce(jsonb_agg(public.purchase_proposal_document_json(x) ORDER BY x.version DESC),'[]') INTO d FROM public.contract_purchase_proposals x WHERE x.contract_id=c.id AND x.workspace_id=c.workspace_id;
 RETURN jsonb_build_object('canView',true,'canManage',problem IS NULL,'canGenerate',problem IS NULL,'canManageTemplates',public.purchase_proposal_access(c.id,'templates'),'isPurchase',true,'contractHash',public.hiring_contract_fingerprint(c.id),'blockedReason',problem,'contract',jsonb_build_object('id',c.id,'totalValue',c.total_value,'currency',c.currency,'startsOn',c.starts_at,'endsOn',c.ends_at,'paymentTerms',c.payment_terms),'parties',parties,'branding',jsonb_build_object('logoUrl',(SELECT b.logo_url FROM public.workspace_branding b WHERE b.workspace_id=c.workspace_id)),'templates',t,'documents',d);
END $$;

CREATE OR REPLACE FUNCTION public.purchase_proposal_save(p_contract uuid,p_template uuid,p_data jsonb,p_design jsonb,p_expected_version integer,p_expected_contract_hash text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c public.contracts;t public.purchase_proposal_templates;d public.contract_purchase_proposals;problem text;current_version integer;final_hash text;
BEGIN
 IF NOT public.purchase_proposal_access(p_contract,'manage') THEN RAISE EXCEPTION 'Sem permissão para preparar proposta técnica de compra.' USING ERRCODE='42501';END IF;
 SELECT * INTO c FROM public.contracts WHERE id=p_contract FOR UPDATE;
 problem:=public.purchase_proposal_mutation_problem(c.id);IF problem IS NOT NULL THEN RAISE EXCEPTION '%',problem USING ERRCODE='23514';END IF;
 IF public.hiring_contract_fingerprint(c.id) IS DISTINCT FROM p_expected_contract_hash THEN RAISE EXCEPTION 'Contrato alterado; atualize antes de salvar.' USING ERRCODE='40001';END IF;
 SELECT coalesce(max(version),0) INTO current_version FROM public.contract_purchase_proposals WHERE contract_id=c.id;
 IF current_version IS DISTINCT FROM p_expected_version THEN RAISE EXCEPTION 'Proposta alterada; atualize antes de salvar.' USING ERRCODE='40001';END IF;
 SELECT * INTO t FROM public.purchase_proposal_templates WHERE id=p_template AND workspace_id=c.workspace_id FOR SHARE;
 IF t.id IS NULL THEN RAISE EXCEPTION 'Modelo indisponível.' USING ERRCODE='42501';END IF;
 PERFORM public.purchase_proposal_validate_data(p_data,c.total_value);
 IF jsonb_typeof(p_design) IS DISTINCT FROM 'object' OR octet_length(p_design::text)>500000 OR jsonb_typeof(p_design->'pages') IS DISTINCT FROM 'array' OR jsonb_array_length(p_design->'pages') NOT BETWEEN 1 AND 40 THEN RAISE EXCEPTION 'Documento visual inválido.' USING ERRCODE='23514';END IF;
 IF p_data ? 'paymentSchedule' AND jsonb_typeof(p_data->'paymentSchedule')='object' THEN
  UPDATE public.contracts SET payment_terms=p_data->'paymentSchedule',updated_at=now() WHERE id=c.id;
  final_hash:=public.hiring_contract_fingerprint(c.id);
 ELSE
  final_hash:=p_expected_contract_hash;
 END IF;
 INSERT INTO public.contract_purchase_proposals(workspace_id,contract_id,version,template_id,template_revision,data,design,parties,contract_hash,created_by)
 VALUES(c.workspace_id,c.id,current_version+1,t.id,t.revision,p_data,p_design,public.purchase_proposal_parties(c.id),final_hash,auth.uid()) RETURNING * INTO d;
 RETURN public.purchase_proposal_document_json(d);
END $$;

CREATE OR REPLACE FUNCTION public.contract_purchase_payables_generate(p_contract uuid, p_installments jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $function$
DECLARE actor uuid:=auth.uid();f jsonb;c contracts;item jsonb;n int:=0;len int;total numeric:=0;cnt int;amt numeric;due date;supplier_name text;contract_num text;cp_kind text;raw_label text;fallback_desc text;
BEGIN
 IF actor IS NULL THEN RAISE EXCEPTION 'Sessão obrigatória.' USING ERRCODE='42501';END IF;
 SELECT * INTO c FROM contracts WHERE id=p_contract FOR UPDATE;
 IF c.id IS NULL OR NOT work_context_access(work_access_context(),c.workspace_id,'techcontracts.contracts','view',ARRAY[c.owner_id,c.assigned_to]) THEN
  RAISE EXCEPTION 'Contrato indisponível.' USING ERRCODE='42501';END IF;
 f:=finance_access_context();
 IF f->>'workspace' IS DISTINCT FROM c.workspace_id::text OR coalesce((f->>'read_only')::boolean,false)
  OR NOT ((f->'keys') ? 'techfinance.entries.create.workspace' OR (f->'keys') ? 'techfinance.entries.create.own') THEN
  RAISE EXCEPTION 'Sem permissão para gerar contas a pagar.' USING ERRCODE='42501';END IF;
 IF c.role::text<>'client' THEN RAISE EXCEPTION 'Use apenas em contratos de compra.' USING ERRCODE='23514';END IF;
 IF NOT (c.signed_at IS NOT NULL OR c.status::text IN('active','renewing','ended')) THEN
  RAISE EXCEPTION 'O contrato de compra ainda não foi assinado.' USING ERRCODE='23514';END IF;
 IF c.total_value IS NULL OR c.total_value<=0 THEN RAISE EXCEPTION 'Informe o valor total do contrato antes.' USING ERRCODE='23514';END IF;
 IF jsonb_typeof(p_installments)<>'array' THEN RAISE EXCEPTION 'Parcelas inválidas.' USING ERRCODE='22023';END IF;
 len:=jsonb_array_length(p_installments);
 IF len<1 OR len>60 THEN RAISE EXCEPTION 'Informe de 1 a 60 parcelas.' USING ERRCODE='22023';END IF;
 SELECT count(*) INTO cnt FROM financial_entries WHERE workspace_id=c.workspace_id
  AND (external_ref LIKE 'purchase-payables:'||c.id::text||':%' OR external_ref LIKE 'payment-terms:'||c.id::text||':%');
 IF cnt>0 THEN RETURN jsonb_build_object('generated',0,'duplicate',true);END IF;
 FOR item IN SELECT * FROM jsonb_array_elements(p_installments) LOOP
  amt:=(item->>'amount')::numeric;due:=(item->>'due_on')::date;
  IF amt IS NULL OR amt<=0 OR round(amt,2)<>amt OR due IS NULL THEN RAISE EXCEPTION 'Toda parcela precisa de valor e vencimento.' USING ERRCODE='22023';END IF;
  total:=total+amt;
 END LOOP;
 IF abs(total-c.total_value)>0.004 THEN RAISE EXCEPTION 'A soma das parcelas deve fechar o valor do contrato.' USING ERRCODE='23514';END IF;
 contract_num:=nullif(btrim(to_jsonb(c)->>'number'),'');
 cp_kind:=nullif(btrim(to_jsonb(c)->>'counterparty_kind'),'');
 IF cp_kind='person' AND c.counterparty_contact_id IS NOT NULL THEN
  SELECT nullif(btrim(concat_ws(' ',ct.first_name,ct.last_name)),'') INTO supplier_name FROM public.contacts ct WHERE ct.id=c.counterparty_contact_id AND ct.workspace_id=c.workspace_id;
 ELSIF c.counterparty_company_id IS NOT NULL THEN
  SELECT nullif(btrim(co.name),'') INTO supplier_name FROM public.companies co WHERE co.id=c.counterparty_company_id AND co.workspace_id=c.workspace_id;
 END IF;
 FOR item IN SELECT * FROM jsonb_array_elements(p_installments) LOOP
  n:=n+1;
  raw_label:=nullif(btrim(item->>'label'),'');
  fallback_desc:=concat_ws(' · ','Parcela '||n||'/'||len,supplier_name,contract_num);
  INSERT INTO financial_entries(workspace_id,owner_id,direction,origin_type,origin_id,contract_id,counterparty_company_id,description,amount,currency,competence_date,due_date,status,external_ref,installment_number,installment_total,metadata)
  VALUES(c.workspace_id,actor,'payable','contract',c.id,c.id,c.counterparty_company_id,
   left(coalesce(raw_label,fallback_desc),300),
   (item->>'amount')::numeric,coalesce(c.currency,'BRL'),(item->>'due_on')::date,(item->>'due_on')::date,'open',
   'purchase-payables:'||c.id::text||':'||n::text,n,len,
   jsonb_build_object('purchase_payables',true,'confirmed_by',actor,'counterparty_contact_id',c.counterparty_contact_id));
 END LOOP;
 RETURN jsonb_build_object('generated',n,'duplicate',false);
END $function$;

DO $$ DECLARE f record;r text;
BEGIN
 FOR f IN SELECT oid::regprocedure AS signature FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN('purchase_proposal_validate_data','purchase_proposal_document_json','purchase_proposal_context','purchase_proposal_save','contract_purchase_payables_generate') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',f.signature);
  FOREACH r IN ARRAY ARRAY['sandbox_exec','techerp_request_writer'] LOOP
   IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I',f.signature,r);END IF;
  END LOOP;
 END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION public.purchase_proposal_context(uuid),public.purchase_proposal_save(uuid,uuid,jsonb,jsonb,integer,text),public.contract_purchase_payables_generate(uuid,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';