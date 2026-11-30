CREATE OR REPLACE FUNCTION public.deal_contract_signature_reason(p_contract uuid,p_ws uuid,p_deal uuid DEFAULT NULL)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c public.contracts;e public.hiring_contract_evidence;d public.esign_documents;
BEGIN
 IF NOT public.hiring_signature_access(p_ws,p_contract,'view') THEN RAISE EXCEPTION 'Sem acesso à evidência do contrato.' USING ERRCODE='42501';END IF;
 SELECT * INTO c FROM public.contracts WHERE id=p_contract AND workspace_id=p_ws;
 IF c.document_kind IS DISTINCT FROM 'amendment' THEN RETURN public.hiring_contract_signature_reason(p_contract,p_ws,p_deal);END IF;
 IF c.parent_contract_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.contracts parent WHERE parent.id=c.parent_contract_id AND parent.workspace_id=p_ws AND parent.role::text='provider' AND parent.document_kind IS DISTINCT FROM 'amendment' AND parent.status::text IN('active','renewing') AND parent.counterparty_company_id=c.counterparty_company_id AND parent.contracting_legal_entity_id=c.contracting_legal_entity_id) THEN RETURN 'Aditivo sem contrato principal ativo do mesmo cliente e entidade WK.';END IF;
 IF c.hiring_request_origin IS NOT NULL THEN
 IF NOT hiring_formalization_valid(c.hiring_request_origin) THEN RETURN 'Cadeia de formalização da revisão atual pendente ou invalidada.';END IF;
 IF hiring_formalization_signed(p_ws,c.id) THEN RETURN NULL;END IF;RETURN 'Assinatura pendente: todos os signatários e testemunhas incluídos devem concluir; depois aguarda autorização de início.';END IF;
 IF c.id IS NULL THEN RETURN 'Selecione um contrato comercial do mesmo workspace.';END IF;
 IF c.role::text<>'provider' THEN RETURN 'Use o contrato principal de prestação ao cliente.';END IF;
 IF p_deal IS NOT NULL AND (c.deal_id IS DISTINCT FROM p_deal OR NOT EXISTS(SELECT 1 FROM public.deals x WHERE x.id=p_deal AND x.workspace_id=p_ws AND x.deleted_at IS NULL AND x.company_id IS NOT NULL AND x.company_id=c.counterparty_company_id)) THEN RETURN 'Contrato e negócio precisam ter o mesmo cliente e vínculo explícito.';END IF;
 IF c.counterparty_company_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.companies x WHERE x.id=c.counterparty_company_id AND x.workspace_id=p_ws AND x.deleted_at IS NULL) THEN RETURN 'Defina a contraparte do contrato.';END IF;
 IF c.contracting_legal_entity_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.legal_entities l WHERE l.id=c.contracting_legal_entity_id AND l.workspace_id=p_ws AND l.active AND nullif(trim(l.cnpj),'') IS NOT NULL) THEN RETURN 'Defina uma entidade WK ativa com CNPJ.';END IF;
 IF c.status::text NOT IN('active','renewing') THEN RETURN 'Ative o contrato pelo fluxo de aprovação contratual.';END IF;
 IF c.starts_at IS NULL OR (c.ends_at IS NOT NULL AND (c.ends_at<current_date OR c.ends_at<c.starts_at)) THEN RETURN 'Contrato sem início definido, com vigência inválida ou expirada.';END IF;
 FOR e IN SELECT * FROM public.hiring_contract_evidence WHERE contract_id=c.id AND workspace_id=p_ws AND revoked_at IS NULL AND contract_hash=public.hiring_contract_fingerprint(c.id) ORDER BY recorded_at DESC LOOP
  IF e.kind='external' AND EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='contract-signature-evidence' AND o.name=e.file_path AND o.user_metadata->>'sha256'=e.file_hash) THEN RETURN NULL;END IF;
  IF e.kind='native' THEN
   SELECT * INTO d FROM public.esign_documents WHERE id=e.document_id AND workspace_id=p_ws;
   IF d.status::text='completed' AND d.sealed_at IS NOT NULL AND d.completed_at IS NOT NULL AND d.content_hash=e.document_hash
   AND encode(extensions.digest(convert_to(d.body,'UTF8'),'sha256'),'hex')=e.document_hash
   AND (d.expires_at IS NULL OR d.completed_at<=d.expires_at)
   AND NOT EXISTS(SELECT 1 FROM public.ats_offers WHERE esign_document_id=d.id)
   AND NOT EXISTS(SELECT 1 FROM public.esign_signers WHERE document_id=d.id AND (workspace_id<>p_ws OR status::text<>'signed' OR signed_at IS NULL))
   AND EXISTS(SELECT 1 FROM public.esign_signers WHERE id=e.customer_signer_id AND document_id=d.id AND workspace_id=p_ws AND status::text='signed')
   AND EXISTS(SELECT 1 FROM public.esign_signers WHERE id=e.issuer_signer_id AND document_id=d.id AND workspace_id=p_ws AND status::text='signed') THEN RETURN NULL;END IF;
  END IF;
 END LOOP;
 RETURN 'Assinatura verificável da versão atual ausente, incompleta, alterada ou revogada.';
END $$;
REVOKE ALL ON FUNCTION public.deal_contract_signature_reason(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.hiring_contract_signature_context(p_ws uuid, p_contract uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c public.contracts;
BEGIN
 IF NOT public.hiring_signature_access(p_ws,p_contract,'view') THEN RAISE EXCEPTION 'Sem acesso à evidência do contrato.' USING ERRCODE='42501';END IF;
 SELECT * INTO c FROM public.contracts WHERE id=p_contract AND workspace_id=p_ws;
 RETURN jsonb_build_object('witnesses_detected',upper(regexp_replace(c.body_html,'<[^>]*>',' ','g')) ~ 'TESTEMUNHA', 'hash',public.hiring_contract_fingerprint(c.id),'reason',public.hiring_contract_signature_reason(c.id,p_ws,c.deal_id),'journey_reason',public.deal_contract_signature_reason(c.id,p_ws,c.deal_id),'deal_id',c.deal_id,
 'entity_id',c.contracting_legal_entity_id,'entities',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name,'cnpj',cnpj) ORDER BY name) FROM public.legal_entities WHERE workspace_id=p_ws AND active),'[]'),'can_manage',public.hiring_signature_access(p_ws,c.id,'manage'),'commercial_source',EXISTS(SELECT 1 FROM public.hiring_commercial_contracts WHERE contract_id=c.id AND workspace_id=p_ws),
 'is_purchase',c.role='client',
 'evidence',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'kind',kind,'document_id',document_id,'current_version',contract_hash=public.hiring_contract_fingerprint(c.id),'recorded_at',recorded_at,'signed_on',signed_on,'reference',reference,'note',note,'revoked_at',revoked_at,'revocation_reason',revocation_reason) ORDER BY recorded_at DESC) FROM public.hiring_contract_evidence WHERE contract_id=c.id AND workspace_id=p_ws),'[]'));
END $$;