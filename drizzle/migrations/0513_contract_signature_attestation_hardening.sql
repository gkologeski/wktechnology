-- Forward-only repair of 0511. No historical fingerprint, document, signature,
-- contract, financial entry, role or user permission is rewritten.
CREATE SCHEMA signature_attestation_private;
REVOKE ALL ON SCHEMA signature_attestation_private FROM PUBLIC, anon, authenticated, service_role;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='techerp_api_subject' AND NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls)
 THEN RAISE EXCEPTION 'Unsafe signature diagnostic RLS subject'; END IF;
END $$;
GRANT USAGE, CREATE ON SCHEMA signature_attestation_private TO techerp_api_subject;

-- This reader inherits the caller's actual restrictive RLS. Owner-only counts
-- are used only to reject incomplete comparisons, never projected to a caller.
CREATE FUNCTION signature_attestation_private.visible_snapshot(p_ws uuid,p_contract uuid,p_since timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c public.contracts; rules jsonb:=public.shared_field_context()->'rules'; j jsonb;
 cp jsonb;issuer jsonb; service_rows jsonb;service_count integer;services_readable boolean;
 draft_rows jsonb:='[]';event_rows jsonb:='[]';drafts_allowed boolean:=false;events_allowed boolean:=false;
 fields_readable boolean;parties_readable boolean:=false;person boolean;BEGIN
 IF NOT public.hiring_signature_access(p_ws,p_contract,'view') THEN
  RAISE EXCEPTION 'Contrato indisponível neste acesso.' USING ERRCODE='42501';END IF;
 SELECT * INTO c FROM public.contracts WHERE id=p_contract AND workspace_id=p_ws
  AND public.work_record_access('techcontracts.contracts',id,'view');
 IF c.id IS NULL OR jsonb_typeof(rules) IS DISTINCT FROM 'object' THEN
  RAISE EXCEPTION 'Contrato indisponível neste acesso.' USING ERRCODE='42501';END IF;
 j:=public.shared_field_mask_row('contracts',jsonb_build_object('number',c.number,'title',c.title,'role',c.role::text,
  'document_kind',c.document_kind,'status',c.status::text,'starts_at',c.starts_at,'ends_at',c.ends_at,
  'total_value',c.total_value,'payment_terms',c.payment_terms,'deal_id',CASE WHEN c.role::text='provider' THEN c.deal_id END));
 fields_readable:=NOT EXISTS(SELECT 1 FROM unnest(ARRAY['total_value','payment_terms','body_html','starts_at','ends_at']) f
  WHERE coalesce(public.shared_field_mode_for(rules,'contracts',f),'') IN('hidden','masked'));
 -- Party comparison never substitutes an unavailable PF/PJ record with another party.
 person:=coalesce(to_jsonb(c)->>'counterparty_kind','company')='person'
  OR(c.counterparty_company_id IS NULL AND nullif(to_jsonb(c)->>'counterparty_contact_id','') IS NOT NULL);
 IF person THEN
  SELECT public.shared_field_mask_row('contacts',jsonb_build_object('first_name',ct.first_name,'last_name',ct.last_name,
   'custom_fields',jsonb_build_object('cpf',ct.custom_fields->'cpf'))) INTO cp
  FROM public.contacts ct WHERE ct.id=nullif(to_jsonb(c)->>'counterparty_contact_id','')::uuid AND ct.workspace_id=p_ws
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
ALTER FUNCTION signature_attestation_private.visible_snapshot(uuid,uuid,timestamptz) OWNER TO techerp_api_subject;
REVOKE CREATE ON SCHEMA signature_attestation_private FROM techerp_api_subject;
REVOKE ALL ON FUNCTION signature_attestation_private.visible_snapshot(uuid,uuid,timestamptz)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION signature_attestation_private.contract_visible(p_ws uuid,p_contract uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM public.contracts WHERE id=p_contract AND workspace_id=p_ws
  AND public.work_record_access('techcontracts.contracts',id,'view'))
$$;
GRANT CREATE ON SCHEMA signature_attestation_private TO techerp_api_subject;
ALTER FUNCTION signature_attestation_private.contract_visible(uuid,uuid) OWNER TO techerp_api_subject;
REVOKE CREATE ON SCHEMA signature_attestation_private FROM techerp_api_subject;
REVOKE ALL ON FUNCTION signature_attestation_private.contract_visible(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION signature_attestation_private.snapshot(p_ws uuid,p_contract uuid,p_since timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r jsonb;complete_services boolean;all_services integer;all_drafts integer;drafts_available boolean;source public.contracts;BEGIN
 r:=signature_attestation_private.visible_snapshot(p_ws,p_contract,p_since);
 SELECT count(*)::integer INTO all_services FROM public.services WHERE workspace_id=p_ws AND contract_id=p_contract;
 complete_services:=(r->>'service_fields_available')::boolean AND (r->>'service_count')::integer=all_services;
 drafts_available:=(r->>'drafts_available')::boolean;
 IF drafts_available THEN
  SELECT * INTO source FROM public.contracts WHERE id=p_contract AND workspace_id=p_ws;
  SELECT count(*)::integer INTO all_drafts FROM public.contract_drafts WHERE workspace_id=p_ws AND deal_id=source.deal_id AND (p_since IS NULL OR updated_at>p_since);
  drafts_available:=all_drafts=jsonb_array_length(r->'drafts');
 END IF;
 RETURN jsonb_build_object('summary',(r->'summary')||jsonb_build_object('services',CASE WHEN complete_services THEN r->'services' ELSE '[]'::jsonb END),
  'services',CASE WHEN complete_services THEN (SELECT coalesce(jsonb_agg(x ORDER BY x->>'updated_at' DESC),'[]'::jsonb)
    FROM jsonb_array_elements(r->'services')x WHERE p_since IS NULL OR (x->>'updated_at')::timestamptz>p_since) ELSE '[]'::jsonb END,
  'drafts',CASE WHEN drafts_available THEN r->'drafts' ELSE '[]'::jsonb END,'events',r->'events',
  'comparison',jsonb_build_object('available',(r->>'contract_fields_available')::boolean AND (r->>'parties_available')::boolean AND complete_services,
   'contract_fields_available',(r->>'contract_fields_available')::boolean,'parties_available',(r->>'parties_available')::boolean,'services_available',complete_services,
   'drafts_available',drafts_available,'events_available',(r->>'events_available')::boolean));
END $$;
REVOKE ALL ON FUNCTION signature_attestation_private.snapshot(uuid,uuid,timestamptz) FROM PUBLIC,anon,authenticated,service_role;

-- A later decision for the same evidence and current fingerprint supersedes
-- the earlier decision. Equal legacy timestamps resolve conservatively to divergent.
CREATE FUNCTION signature_attestation_private.latest_decision(p_ws uuid,p_contract uuid,p_evidence uuid,p_fp text)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT a.id FROM public.contract_signature_attestations a WHERE a.workspace_id=p_ws AND a.contract_id=p_contract
  AND a.evidence_id=p_evidence AND a.current_fingerprint=p_fp
 ORDER BY a.attested_at DESC,(a.decision='divergent') DESC,a.id DESC LIMIT 1
$$;
REVOKE ALL ON FUNCTION signature_attestation_private.latest_decision(uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.contract_historical_attestation_valid(p_ws uuid, p_contract uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.contract_signature_attestations a
    JOIN public.hiring_contract_evidence e
      ON e.id = a.evidence_id
     AND e.workspace_id = p_ws
     AND e.contract_id = p_contract
     AND e.kind = 'external'
     AND e.revoked_at IS NULL
     AND e.contract_hash = a.signed_fingerprint
    WHERE a.workspace_id = p_ws
      AND a.contract_id = p_contract
      AND a.decision = 'attested'
      AND a.approval_status = 'completed'
      AND a.id=signature_attestation_private.latest_decision(p_ws,p_contract,e.id,a.current_fingerprint)
      AND a.revoked_at IS NULL
      AND a.current_fingerprint = public.hiring_contract_fingerprint(p_contract)
      AND EXISTS (
        SELECT 1
        FROM storage.objects o
        WHERE o.bucket_id = 'contract-signature-evidence'
          AND o.name = e.file_path
          AND o.user_metadata->>'sha256' = e.file_hash
      )
      AND (
        (
          a.attestation_mode = 'independent'
          AND NOT public.contract_user_is_evidence_signer(p_ws, p_contract, e.id, a.attested_by)
        )
        OR (
          a.attestation_mode = 'joint_signers'
          AND a.second_attested_by IS NOT NULL
          AND a.second_attested_by <> a.attested_by
          AND a.second_attested_at IS NOT NULL
          AND length(btrim(coalesce(a.second_justification, ''))) BETWEEN 20 AND 2000
        )
      )
  );
$$;
REVOKE ALL ON FUNCTION public.contract_historical_attestation_valid(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.contract_historical_attest_access(p_ws uuid, p_contract uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL
    OR public.is_read_only_view()
    OR NOT public.is_workspace_member(p_ws, auth.uid())
    OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND active_workspace_id = p_ws)
    OR NOT EXISTS (SELECT 1 FROM public.workspace_members WHERE workspace_id = p_ws AND user_id = auth.uid() AND status = 'active')
    OR NOT EXISTS (SELECT 1 FROM public.contracts WHERE id = p_contract AND workspace_id = p_ws)
    OR NOT public.hiring_signature_access(p_ws, p_contract, 'view')
    OR NOT public.user_has_permission(auth.uid(), p_ws, 'techcontracts.signature_evidence.attest.workspace')
  THEN
    RETURN false;
  END IF;
  RETURN (signature_attestation_private.snapshot(p_ws,p_contract,NULL)->'comparison'->>'available')::boolean;
END $$;

CREATE OR REPLACE FUNCTION public.contract_attest_historical_evidence(
  p_ws uuid,
  p_contract uuid,
  p_evidence uuid,
  p_expected_current_fingerprint text,
  p_decision text,
  p_checklist jsonb,
  p_justification text,
  p_confirmed boolean
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  c public.contracts;
  e public.hiring_contract_evidence;
  v_current_fp text;
  v_active public.contract_signature_attestations;
  v_id uuid;
  v_checklist jsonb := coalesce(p_checklist, '{}'::jsonb);
  v_is_signer boolean;
  v_trimmed_just text := btrim(coalesce(p_justification, ''));
BEGIN
  IF NOT public.contract_historical_attest_access(p_ws, p_contract) THEN
    RAISE EXCEPTION 'Sem permissão para atestar evidência histórica.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO c
  FROM public.contracts
  WHERE id = p_contract AND workspace_id = p_ws
  FOR UPDATE;

  IF c.id IS NULL THEN
    RAISE EXCEPTION 'Contrato não encontrado no workspace ativo.';
  END IF;

  IF c.hiring_request_origin IS NOT NULL THEN
    RAISE EXCEPTION 'Contratos de formalização TechHire não aceitam atestação histórica comercial.';
  END IF;

  SELECT * INTO e
  FROM public.hiring_contract_evidence
  WHERE id = p_evidence AND workspace_id = p_ws AND contract_id = p_contract
  FOR UPDATE;

  IF e.id IS NULL OR e.kind <> 'external' OR e.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'Evidência externa ativa não encontrada para este contrato.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM storage.objects o
    WHERE o.bucket_id = 'contract-signature-evidence'
      AND o.name = e.file_path
      AND o.user_metadata->>'sha256' = e.file_hash
  ) THEN
    RAISE EXCEPTION 'PDF assinado original não verificado no armazenamento privado.';
  END IF;

  v_current_fp := public.hiring_contract_fingerprint(c.id);
  IF p_expected_current_fingerprint IS DISTINCT FROM v_current_fp THEN
    RAISE EXCEPTION 'O contrato foi alterado durante a conferência. Recarregue antes de decidir.';
  END IF;

  IF e.contract_hash = v_current_fp THEN
    RAISE EXCEPTION 'A evidência já corresponde à versão atual do contrato.';
  END IF;

  IF p_decision NOT IN ('attested', 'divergent') THEN
    RAISE EXCEPTION 'Decisão inválida.';
  END IF;

  IF p_confirmed IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Confirmação explícita obrigatória.';
  END IF;

  IF length(v_trimmed_just) NOT BETWEEN 20 AND 2000 THEN
    RAISE EXCEPTION 'Informe uma justificativa entre 20 e 2000 caracteres.';
  END IF;

  v_is_signer := public.contract_user_is_evidence_signer(p_ws, c.id, e.id, auth.uid());

  IF p_decision = 'attested' THEN
    IF coalesce((v_checklist->>'pdf_reviewed')::boolean, false) IS NOT TRUE
      OR coalesce((v_checklist->>'parties_match')::boolean, false) IS NOT TRUE
      OR coalesce((v_checklist->>'values_and_payment_match')::boolean, false) IS NOT TRUE
      OR coalesce((v_checklist->>'term_and_scope_match')::boolean, false) IS NOT TRUE
      OR coalesce((v_checklist->>'no_material_changes')::boolean, false) IS NOT TRUE
    THEN
      RAISE EXCEPTION 'Conclua todos os itens obrigatórios do checklist antes de atestar.';
    END IF;

    SELECT a.* INTO v_active
    FROM public.contract_signature_attestations a
    WHERE a.workspace_id = p_ws
      AND a.contract_id = c.id
      AND a.evidence_id = e.id
      AND a.current_fingerprint = v_current_fp
      AND a.decision = 'attested'
      AND a.revoked_at IS NULL
      AND a.id=signature_attestation_private.latest_decision(p_ws,c.id,e.id,v_current_fp)
    FOR UPDATE;

    IF v_active.id IS NOT NULL THEN
      IF v_active.approval_status = 'completed' THEN
        RETURN v_active.id;
      END IF;

      IF v_active.attested_by = auth.uid() THEN
        RAISE EXCEPTION 'A mesma pessoa não pode registrar a 1ª e a 2ª aprovação da evidência histórica.' USING ERRCODE = '42501';
      END IF;

      UPDATE public.contract_signature_attestations
      SET approval_status = 'completed',
          second_attested_by = auth.uid(),
          second_attested_at = clock_timestamp(),
          second_justification = v_trimmed_just,
          second_checklist = v_checklist,
          second_actor_is_signer = v_is_signer
      WHERE id = v_active.id;

      INSERT INTO public.hiring_signature_events(workspace_id, contract_id, actor_id, kind, details)
      VALUES (
        p_ws,
        c.id,
        auth.uid(),
        'external_attested',
        jsonb_build_object(
          'attestation_id', v_active.id,
          'evidence_id', e.id,
          'signed_fingerprint', e.contract_hash,
          'current_fingerprint', v_current_fp,
          'decision', 'attested',
          'attestation_mode', v_active.attestation_mode,
          'approval_status', 'completed',
          'approval_step', 2,
          'first_attested_by', v_active.attested_by,
          'second_attested_by', auth.uid(),
          'second_actor_is_signer', v_is_signer,
          'reduced_segregation', (v_active.first_actor_is_signer AND v_is_signer),
          'checklist', v_checklist,
          'justification', v_trimmed_just,
          'historical_reconciliation', true
        )
      );

      RETURN v_active.id;
    END IF;

    -- A retained legacy active row may have been superseded by a divergent
    -- decision. Preserve it and end its authority before a fresh explicit review.
    UPDATE public.contract_signature_attestations
    SET revoked_at=clock_timestamp(),revoked_by=auth.uid(),
        revocation_reason='Superada por nova conferência humana após decisão posterior.'
    WHERE workspace_id=p_ws AND contract_id=c.id AND evidence_id=e.id
      AND current_fingerprint=v_current_fp AND decision='attested' AND revoked_at IS NULL;

    IF v_is_signer THEN
      INSERT INTO public.contract_signature_attestations(
        workspace_id,
        contract_id,
        evidence_id,
        signed_fingerprint,
        current_fingerprint,
        decision,
        attestation_mode,
        approval_status,
        first_actor_is_signer,
        checklist,
        justification,
        attested_by,
        attested_at
      )
      VALUES (
        p_ws,
        c.id,
        e.id,
        e.contract_hash,
        v_current_fp,
        'attested',
        'joint_signers',
        'pending_second_approval',
        true,
        v_checklist,
        v_trimmed_just,
        auth.uid(),
        clock_timestamp()
      )
      RETURNING id INTO v_id;

      INSERT INTO public.hiring_signature_events(workspace_id, contract_id, actor_id, kind, details)
      VALUES (
        p_ws,
        c.id,
        auth.uid(),
        'historical_attestation_first_approved',
        jsonb_build_object(
          'attestation_id', v_id,
          'evidence_id', e.id,
          'signed_fingerprint', e.contract_hash,
          'current_fingerprint', v_current_fp,
          'decision', 'attested',
          'attestation_mode', 'joint_signers',
          'approval_status', 'pending_second_approval',
          'approval_step', 1,
          'first_actor_is_signer', true,
          'reduced_segregation', true,
          'checklist', v_checklist,
          'justification', v_trimmed_just,
          'historical_reconciliation', true
        )
      );

      RETURN v_id;
    ELSE
      INSERT INTO public.contract_signature_attestations(
        workspace_id,
        contract_id,
        evidence_id,
        signed_fingerprint,
        current_fingerprint,
        decision,
        attestation_mode,
        approval_status,
        first_actor_is_signer,
        checklist,
        justification,
        attested_by,
        attested_at
      )
      VALUES (
        p_ws,
        c.id,
        e.id,
        e.contract_hash,
        v_current_fp,
        'attested',
        'independent',
        'completed',
        false,
        v_checklist,
        v_trimmed_just,
        auth.uid(),
        clock_timestamp()
      )
      RETURNING id INTO v_id;

      INSERT INTO public.hiring_signature_events(workspace_id, contract_id, actor_id, kind, details)
      VALUES (
        p_ws,
        c.id,
        auth.uid(),
        'external_attested',
        jsonb_build_object(
          'attestation_id', v_id,
          'evidence_id', e.id,
          'signed_fingerprint', e.contract_hash,
          'current_fingerprint', v_current_fp,
          'decision', 'attested',
          'attestation_mode', 'independent',
          'approval_status', 'completed',
          'approval_step', 1,
          'first_actor_is_signer', false,
          'reduced_segregation', false,
          'checklist', v_checklist,
          'justification', v_trimmed_just,
          'historical_reconciliation', true
        )
      );

      RETURN v_id;
    END IF;
  ELSE
    IF coalesce((v_checklist->>'pdf_reviewed')::boolean, false) IS NOT TRUE THEN
      RAISE EXCEPTION 'Confirme a leitura do PDF assinado antes de registrar divergência.';
    END IF;

    UPDATE public.contract_signature_attestations
    SET revoked_at = clock_timestamp(),
        revoked_by = auth.uid(),
        revocation_reason = 'Pedido encerrado por registro de divergência material.'
    WHERE workspace_id = p_ws
      AND contract_id = c.id
      AND evidence_id = e.id
      AND current_fingerprint = v_current_fp
      AND decision = 'attested'
      AND revoked_at IS NULL;

    INSERT INTO public.contract_signature_attestations(
      workspace_id,
      contract_id,
      evidence_id,
      signed_fingerprint,
      current_fingerprint,
      decision,
      attestation_mode,
      approval_status,
      first_actor_is_signer,
      checklist,
      justification,
      attested_by,
      attested_at
    )
    VALUES (
      p_ws,
      c.id,
      e.id,
      e.contract_hash,
      v_current_fp,
      'divergent',
      CASE WHEN v_is_signer THEN 'joint_signers' ELSE 'independent' END,
      'completed',
      v_is_signer,
      v_checklist,
      v_trimmed_just,
      auth.uid(),
      clock_timestamp()
    )
    RETURNING id INTO v_id;

    INSERT INTO public.hiring_signature_events(workspace_id, contract_id, actor_id, kind, details)
    VALUES (
      p_ws,
      c.id,
      auth.uid(),
      'historical_evidence_divergent',
      jsonb_build_object(
        'attestation_id', v_id,
        'evidence_id', e.id,
        'signed_fingerprint', e.contract_hash,
        'current_fingerprint', v_current_fp,
        'decision', 'divergent',
        'attestation_mode', CASE WHEN v_is_signer THEN 'joint_signers' ELSE 'independent' END,
        'actor_is_signer', v_is_signer,
        'checklist', v_checklist,
        'justification', v_trimmed_just,
        'historical_reconciliation', true
      )
    );

    RETURN v_id;
  END IF;
END $$;
CREATE FUNCTION signature_attestation_private.history_flags(p_ws uuid,p_contract uuid,p_rows jsonb,p_fp text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT coalesce(jsonb_agg(x||jsonb_build_object(
  'superseded',a.id IS DISTINCT FROM signature_attestation_private.latest_decision(p_ws,p_contract,a.evidence_id,a.current_fingerprint),
  'effective',a.decision='attested' AND a.approval_status='completed' AND a.revoked_at IS NULL AND a.current_fingerprint=p_fp
   AND a.id=signature_attestation_private.latest_decision(p_ws,p_contract,a.evidence_id,a.current_fingerprint)
   AND EXISTS(SELECT 1 FROM public.hiring_contract_evidence e WHERE e.id=a.evidence_id AND e.workspace_id=p_ws
    AND e.contract_id=p_contract AND e.kind='external' AND e.revoked_at IS NULL AND e.contract_hash=a.signed_fingerprint
    AND EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='contract-signature-evidence' AND o.name=e.file_path AND o.user_metadata->>'sha256'=e.file_hash)
    AND((a.attestation_mode='independent' AND NOT public.contract_user_is_evidence_signer(p_ws,p_contract,e.id,a.attested_by))
      OR(a.attestation_mode='joint_signers' AND a.second_attested_by IS NOT NULL AND a.second_attested_by<>a.attested_by
       AND a.second_attested_at IS NOT NULL AND length(btrim(coalesce(a.second_justification,'')))BETWEEN 20 AND 2000)))) ORDER BY a.attested_at DESC),'[]'::jsonb)
 FROM jsonb_array_elements(coalesce(p_rows,'[]'::jsonb))x
 JOIN public.contract_signature_attestations a ON a.id=(x->>'id')::uuid AND a.workspace_id=p_ws AND a.contract_id=p_contract
$$;
REVOKE ALL ON FUNCTION signature_attestation_private.history_flags(uuid,uuid,jsonb,text) FROM PUBLIC,anon,authenticated,service_role;

ALTER FUNCTION public.contract_historical_evidence_diagnostic(uuid,uuid) RENAME TO contract_historical_evidence_diagnostic_before_hardening;
REVOKE ALL ON FUNCTION public.contract_historical_evidence_diagnostic_before_hardening(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.contract_historical_evidence_diagnostic(p_ws uuid,p_contract uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r jsonb;s jsonb;candidate jsonb;detail jsonb;candidates jsonb:='[]';BEGIN
 -- Authorize actual source RLS before invoking the private historical formatter.
 s:=signature_attestation_private.snapshot(p_ws,p_contract,NULL);
 r:=public.contract_historical_evidence_diagnostic_before_hardening(p_ws,p_contract);
 FOR candidate IN SELECT value FROM jsonb_array_elements(r->'candidates') LOOP
  detail:=signature_attestation_private.snapshot(p_ws,p_contract,(candidate->>'recorded_at')::timestamptz);
  candidate:=candidate||jsonb_build_object('subsequent_services',detail->'services','subsequent_drafts',detail->'drafts',
   'subsequent_events',detail->'events','comparison',detail->'comparison',
   'attestations',signature_attestation_private.history_flags(p_ws,p_contract,candidate->'attestations',r->>'current_fingerprint'));
  candidates:=candidates||jsonb_build_array(candidate);
 END LOOP;
 RETURN r||jsonb_build_object('contract_summary',s->'summary','comparison',s->'comparison',
  'can_attest',coalesce((r->>'can_attest')::boolean,false) AND (s->'comparison'->>'available')::boolean,'candidates',candidates);
END $$;
REVOKE ALL ON FUNCTION public.contract_historical_evidence_diagnostic(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.contract_historical_evidence_diagnostic(uuid,uuid) TO authenticated,service_role;

ALTER FUNCTION public.hiring_contract_signature_context(uuid,uuid) RENAME TO hiring_contract_signature_context_before_attestation_hardening;
REVOKE ALL ON FUNCTION public.hiring_contract_signature_context_before_attestation_hardening(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.hiring_contract_signature_context(p_ws uuid,p_contract uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r jsonb;BEGIN
 IF NOT signature_attestation_private.contract_visible(p_ws,p_contract) THEN RAISE EXCEPTION 'Contrato indisponível neste acesso.' USING ERRCODE='42501';END IF;
 r:=public.hiring_contract_signature_context_before_attestation_hardening(p_ws,p_contract);
 RETURN r||jsonb_build_object('attestations',signature_attestation_private.history_flags(p_ws,p_contract,r->'attestations',r->>'hash'));
END $$;
REVOKE ALL ON FUNCTION public.hiring_contract_signature_context(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.hiring_contract_signature_context(uuid,uuid) TO authenticated,service_role;

-- Direct API history reads must also retain the actual source SELECT policies.
DROP POLICY contract_sig_attest_read ON public.contract_signature_attestations;
CREATE POLICY contract_sig_attest_read ON public.contract_signature_attestations FOR SELECT TO authenticated
 USING(public.hiring_signature_access(workspace_id,contract_id,'view')
  AND EXISTS(SELECT 1 FROM public.contracts c WHERE c.id=contract_signature_attestations.contract_id
   AND c.workspace_id=contract_signature_attestations.workspace_id));
