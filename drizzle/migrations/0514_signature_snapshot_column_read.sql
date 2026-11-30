-- Preserve the scoped diagnostic under existing column-level SELECT grants.
-- Body-only replacement: owner, ACL, RLS, masks and human decisions stay intact.
CREATE OR REPLACE FUNCTION signature_attestation_private.visible_snapshot(p_ws uuid,p_contract uuid,p_since timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c record; rules jsonb:=public.shared_field_context()->'rules'; j jsonb;
 cp jsonb;issuer jsonb; service_rows jsonb;service_count integer;services_readable boolean;
 draft_rows jsonb:='[]';event_rows jsonb:='[]';drafts_allowed boolean:=false;events_allowed boolean:=false;
 fields_readable boolean;parties_readable boolean:=false;person boolean;BEGIN
 IF NOT public.hiring_signature_access(p_ws,p_contract,'view') THEN
  RAISE EXCEPTION 'Contrato indisponível neste acesso.' USING ERRCODE='42501';END IF;
 SELECT k.id,k.workspace_id,k.number,k.title,k.role,k.document_kind,k.status,k.starts_at,k.ends_at,
  k.total_value,k.payment_terms,k.deal_id,k.counterparty_company_id,k.counterparty_kind,
  k.counterparty_contact_id,k.contracting_legal_entity_id INTO c
 FROM public.contracts k WHERE k.id=p_contract AND k.workspace_id=p_ws
  AND public.work_record_access('techcontracts.contracts',k.id,'view');
 IF c.id IS NULL OR jsonb_typeof(rules) IS DISTINCT FROM 'object' THEN
  RAISE EXCEPTION 'Contrato indisponível neste acesso.' USING ERRCODE='42501';END IF;
 j:=public.shared_field_mask_row('contracts',jsonb_build_object('number',c.number,'title',c.title,'role',c.role::text,
  'document_kind',c.document_kind,'status',c.status::text,'starts_at',c.starts_at,'ends_at',c.ends_at,
  'total_value',c.total_value,'payment_terms',c.payment_terms,'deal_id',CASE WHEN c.role::text='provider' THEN c.deal_id END));
 fields_readable:=NOT EXISTS(SELECT 1 FROM unnest(ARRAY['total_value','payment_terms','body_html','starts_at','ends_at']) f
  WHERE coalesce(public.shared_field_mode_for(rules,'contracts',f),'') IN('hidden','masked'));
 -- Party comparison never substitutes an unavailable PF/PJ record with another party.
 person:=coalesce(c.counterparty_kind::text,'company')='person'
  OR(c.counterparty_company_id IS NULL AND c.counterparty_contact_id IS NOT NULL);
 IF person THEN
  SELECT public.shared_field_mask_row('contacts',jsonb_build_object('first_name',ct.first_name,'last_name',ct.last_name,
   'custom_fields',jsonb_build_object('cpf',ct.custom_fields->'cpf'))) INTO cp
  FROM public.contacts ct WHERE ct.id=c.counterparty_contact_id AND ct.workspace_id=p_ws
   AND public.sales_record_access('contacts',ct.id,'view');
  parties_readable:=cp IS NOT NULL AND NOT EXISTS(SELECT 1 FROM unnest(ARRAY['first_name','last_name','custom_fields']) f
   WHERE coalesce(public.shared_field_mode_for(rules,'contacts',f),'') IN('hidden','masked'));
  cp:=jsonb_build_object('name',nullif(btrim(concat_ws(' ',cp->>'first_name',cp->>'last_name')),''),
   'document',CASE WHEN jsonb_typeof(cp->'custom_fields'->'cpf')='string' THEN nullif(btrim(cp->'custom_fields'->>'cpf'),'') END,
   'document_kind','CPF');
 ELSE
  SELECT public.shared_field_mask_row('companies',jsonb_build_object('name',x.name,'legal_name',x.legal_name,'cnpj',x.cnpj)) INTO cp
  FROM public.companies x WHERE x.id=c.counterparty_company_id AND x.workspace_id=p_ws
   AND public.sales_record_access('companies',x.id,'view');
  parties_readable:=cp IS NOT NULL AND NOT EXISTS(SELECT 1 FROM unnest(ARRAY['name','legal_name','cnpj']) f
   WHERE coalesce(public.shared_field_mode_for(rules,'companies',f),'') IN('hidden','masked'));
  cp:=jsonb_build_object('name',coalesce(nullif(btrim(cp->>'legal_name'),''),nullif(btrim(cp->>'name'),'')),
   'document',nullif(btrim(cp->>'cnpj'),''),'document_kind','CNPJ');
 END IF;
 SELECT public.shared_field_mask_row('legal_entities',jsonb_build_object('name',l.name,'cnpj',l.cnpj)) INTO issuer
  FROM public.legal_entities l WHERE l.id=c.contracting_legal_entity_id AND l.workspace_id=p_ws;
 -- Current historical fingerprints do not bind a contact's CPF. Do not issue
 -- PF equivalence attestations until a separately versioned identity proof exists.
 parties_readable:=coalesce(NOT person AND parties_readable AND issuer IS NOT NULL
  AND nullif(btrim(cp->>'name'),'') IS NOT NULL AND nullif(btrim(cp->>'document'),'') IS NOT NULL
  AND nullif(btrim(issuer->>'name'),'') IS NOT NULL AND nullif(btrim(issuer->>'cnpj'),'') IS NOT NULL
  AND NOT EXISTS(SELECT 1 FROM unnest(ARRAY['name','cnpj']) f
   WHERE coalesce(public.shared_field_mode_for(rules,'legal_entities',f),'') IN('hidden','masked')),false);
 j:=j||jsonb_build_object('counterparty_name',cp->'name','counterparty_cnpj',cp->'document',
  'counterparty_document_kind',cp->'document_kind','issuer_name',issuer->'name','issuer_cnpj',issuer->'cnpj');
 services_readable:=NOT EXISTS(SELECT 1 FROM unnest(ARRAY['quantity','unit_price','currency','name']) f
  WHERE coalesce(public.shared_field_mode_for(rules,'services',f),'') IN('hidden','masked'));
 SELECT count(*)::integer,coalesce(jsonb_agg(public.shared_field_mask_row('services',jsonb_build_object(
  'id',s.id,'name',s.name,'status',s.status::text,'quantity',s.quantity,'unit_price',s.unit_price,
  'currency',s.currency,'starts_at',s.starts_at,'updated_at',s.updated_at)) ORDER BY s.created_at,s.id),'[]'::jsonb)
 INTO service_count,service_rows FROM public.services s WHERE s.contract_id=c.id AND s.workspace_id=p_ws
  AND public.work_record_access('techservice.services',s.id,'view');
 -- A purchase never traverses a historical sales deal, even if old imports kept that FK.
 IF c.role::text='provider' AND c.deal_id IS NOT NULL
  AND public.sales_record_access('deals',c.deal_id,'view')
  AND EXISTS(SELECT 1 FROM public.deals d WHERE d.id=c.deal_id AND d.workspace_id=p_ws)
  AND public.user_has_permission(auth.uid(),p_ws,'techcontracts.contract_drafts.view.workspace') THEN
  drafts_allowed:=true;
  SELECT coalesce(jsonb_agg(public.shared_field_mask_row('contract_drafts',jsonb_build_object(
   'id',d.id,'title',d.title,'status',d.status,'revision',d.revision,'client_decided_at',d.client_decided_at,
   'client_note',d.client_note,'updated_at',d.updated_at)) ORDER BY d.updated_at DESC),'[]'::jsonb)
  INTO draft_rows FROM public.contract_drafts d WHERE d.deal_id=c.deal_id AND d.workspace_id=p_ws
   AND (p_since IS NULL OR d.updated_at>p_since);
 END IF;
 events_allowed:=public.user_has_permission(auth.uid(),p_ws,'techcontracts.audit.view.workspace')
  OR public.user_has_permission(auth.uid(),p_ws,'techcontracts.audit.view.own')
  OR public.user_has_permission(auth.uid(),p_ws,'techcontracts.audit.view.team');
 IF events_allowed THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',ev.id,'event_type',ev.event_type,'created_at',ev.created_at)
   ORDER BY ev.created_at DESC),'[]'::jsonb) INTO event_rows FROM(
   SELECT id,event_type,created_at FROM public.contract_events WHERE contract_id=c.id AND workspace_id=p_ws
    AND (p_since IS NULL OR created_at>p_since) AND public.work_record_access('techcontracts.audit',id,'view')
    ORDER BY created_at DESC LIMIT 15)ev;
 END IF;
 RETURN jsonb_build_object('summary',j,'services',service_rows,'service_count',service_count,
  'contract_fields_available',fields_readable,'parties_available',parties_readable,'service_fields_available',services_readable,
  'drafts_available',drafts_allowed,'drafts',draft_rows,'events_available',events_allowed,'events',event_rows);
END $$;
