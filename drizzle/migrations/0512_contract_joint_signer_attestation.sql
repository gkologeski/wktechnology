ALTER TABLE public.contract_signature_attestations
  ADD COLUMN IF NOT EXISTS attestation_mode text NOT NULL DEFAULT 'independent'
    CHECK (attestation_mode IN ('independent', 'joint_signers')),
  ADD COLUMN IF NOT EXISTS approval_status text NOT NULL DEFAULT 'completed'
    CHECK (approval_status IN ('pending_second_approval', 'completed')),
  ADD COLUMN IF NOT EXISTS first_actor_is_signer boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS second_attested_by uuid NULL,
  ADD COLUMN IF NOT EXISTS second_attested_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS second_justification text NULL,
  ADD COLUMN IF NOT EXISTS second_checklist jsonb NULL,
  ADD COLUMN IF NOT EXISTS second_actor_is_signer boolean NULL;

ALTER TABLE public.contract_signature_attestations
  ADD CONSTRAINT contract_sig_attest_second_distinct_check
    CHECK (second_attested_by IS NULL OR second_attested_by <> attested_by),
  ADD CONSTRAINT contract_sig_attest_second_justification_check
    CHECK (second_justification IS NULL OR length(btrim(second_justification)) BETWEEN 20 AND 2000),
  ADD CONSTRAINT contract_sig_attest_joint_completion_check
    CHECK (
      NOT (
        decision = 'attested'
        AND attestation_mode = 'joint_signers'
        AND approval_status = 'completed'
        AND (
          second_attested_by IS NULL
          OR second_attested_at IS NULL
          OR second_justification IS NULL
        )
      )
    );

CREATE OR REPLACE FUNCTION public.contract_historical_attestation_valid(p_ws uuid, p_contract uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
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
REVOKE ALL ON FUNCTION public.contract_historical_attestation_valid(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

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
          second_attested_at = now(),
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
        attested_by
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
        auth.uid()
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
        attested_by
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
        auth.uid()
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
    SET revoked_at = now(),
        revoked_by = auth.uid(),
        revocation_reason = 'Pedido encerrado por registro de divergência material.'
    WHERE workspace_id = p_ws
      AND contract_id = c.id
      AND evidence_id = e.id
      AND current_fingerprint = v_current_fp
      AND decision = 'attested'
      AND approval_status = 'pending_second_approval'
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
      attested_by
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
      auth.uid()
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
REVOKE ALL ON FUNCTION public.contract_attest_historical_evidence(uuid, uuid, uuid, text, text, jsonb, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.contract_attest_historical_evidence(uuid, uuid, uuid, text, text, jsonb, text, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.contract_historical_evidence_diagnostic(p_ws uuid, p_contract uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  c public.contracts;
  v_fp text;
BEGIN
  IF NOT public.hiring_signature_access(p_ws, p_contract, 'view') THEN
    RAISE EXCEPTION 'Sem acesso à evidência do contrato.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO c
  FROM public.contracts
  WHERE id = p_contract AND workspace_id = p_ws;

  IF c.id IS NULL THEN
    RAISE EXCEPTION 'Contrato não encontrado no workspace ativo.';
  END IF;

  v_fp := public.hiring_contract_fingerprint(c.id);

  RETURN jsonb_build_object(
    'contract_id', c.id,
    'caller_user_id', auth.uid(),
    'current_fingerprint', v_fp,
    'journey_reason', public.deal_contract_signature_reason(c.id, p_ws, c.deal_id),
    'can_attest', public.contract_historical_attest_access(p_ws, c.id),
    'hiring_origin', c.hiring_request_origin IS NOT NULL,
    'has_service_anchor', EXISTS (
      SELECT 1 FROM public.contract_service_signature_anchors a
      WHERE a.contract_id = c.id AND a.workspace_id = p_ws
    ),
    'contract_summary', jsonb_build_object(
      'number', c.number,
      'title', c.title,
      'role', c.role::text,
      'document_kind', c.document_kind,
      'status', c.status::text,
      'starts_at', c.starts_at,
      'ends_at', c.ends_at,
      'total_value', c.total_value,
      'payment_terms', c.payment_terms,
      'deal_id', c.deal_id,
      'counterparty_name', (SELECT x.name FROM public.companies x WHERE x.id = c.counterparty_company_id AND x.workspace_id = p_ws),
      'counterparty_cnpj', (SELECT to_jsonb(x)->>'cnpj' FROM public.companies x WHERE x.id = c.counterparty_company_id AND x.workspace_id = p_ws),
      'issuer_name', (SELECT l.name FROM public.legal_entities l WHERE l.id = c.contracting_legal_entity_id AND l.workspace_id = p_ws),
      'issuer_cnpj', (SELECT l.cnpj FROM public.legal_entities l WHERE l.id = c.contracting_legal_entity_id AND l.workspace_id = p_ws),
      'services', coalesce((
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', s.id,
            'name', s.name,
            'status', s.status::text,
            'quantity', s.quantity,
            'unit_price', s.unit_price,
            'currency', s.currency,
            'starts_at', s.starts_at,
            'updated_at', s.updated_at
          ) ORDER BY s.created_at, s.id
        )
        FROM public.services s
        WHERE s.contract_id = c.id AND s.workspace_id = p_ws
      ), '[]'::jsonb)
    ),
    'candidates', coalesce((
      SELECT jsonb_agg(
        jsonb_build_object(
          'evidence_id', e.id,
          'signed_fingerprint', e.contract_hash,
          'file_hash', e.file_hash,
          'signed_on', e.signed_on,
          'recorded_at', e.recorded_at,
          'reference', e.reference,
          'note', e.note,
          'storage_verified', EXISTS (
            SELECT 1 FROM storage.objects o
            WHERE o.bucket_id = 'contract-signature-evidence'
              AND o.name = e.file_path
              AND o.user_metadata->>'sha256' = e.file_hash
          ),
          'caller_is_signer', public.contract_user_is_evidence_signer(p_ws, c.id, e.id, auth.uid()),
          'forsign_operation_id', (
            SELECT o.operation_id
            FROM public.contract_forsign_operations o
            WHERE o.workspace_id = p_ws
              AND o.contract_id = c.id
              AND (o.evidence_id = e.id OR o.contract_hash = e.contract_hash)
            ORDER BY o.completed_at DESC NULLS LAST, o.created_at DESC
            LIMIT 1
          ),
          'forsign_completed_at', (
            SELECT o.completed_at
            FROM public.contract_forsign_operations o
            WHERE o.workspace_id = p_ws
              AND o.contract_id = c.id
              AND (o.evidence_id = e.id OR o.contract_hash = e.contract_hash)
            ORDER BY o.completed_at DESC NULLS LAST, o.created_at DESC
            LIMIT 1
          ),
          'signers', coalesce((
            SELECT o.members
            FROM public.contract_forsign_operations o
            WHERE o.workspace_id = p_ws
              AND o.contract_id = c.id
              AND (o.evidence_id = e.id OR o.contract_hash = e.contract_hash)
            ORDER BY o.completed_at DESC NULLS LAST, o.created_at DESC
            LIMIT 1
          ), '[]'::jsonb),
          'subsequent_services', coalesce((
            SELECT jsonb_agg(
              jsonb_build_object(
                'id', s.id,
                'name', s.name,
                'status', s.status::text,
                'updated_at', s.updated_at
              ) ORDER BY s.updated_at DESC
            )
            FROM public.services s
            WHERE s.contract_id = c.id
              AND s.workspace_id = p_ws
              AND s.updated_at > e.recorded_at
          ), '[]'::jsonb),
          'subsequent_drafts', coalesce((
            SELECT jsonb_agg(
              jsonb_build_object(
                'id', d.id,
                'title', d.title,
                'status', d.status,
                'revision', d.revision,
                'client_decided_at', d.client_decided_at,
                'client_note', d.client_note,
                'updated_at', d.updated_at
              ) ORDER BY d.updated_at DESC
            )
            FROM public.contract_drafts d
            WHERE c.deal_id IS NOT NULL
              AND d.deal_id = c.deal_id
              AND d.workspace_id = p_ws
              AND d.updated_at > e.recorded_at
          ), '[]'::jsonb),
          'subsequent_events', coalesce((
            SELECT jsonb_agg(
              jsonb_build_object(
                'id', ev.id,
                'event_type', ev.event_type,
                'created_at', ev.created_at
              ) ORDER BY ev.created_at DESC
            )
            FROM (
              SELECT ce.id, ce.event_type, ce.created_at
              FROM public.contract_events ce
              WHERE ce.contract_id = c.id
                AND ce.workspace_id = p_ws
                AND ce.created_at > e.recorded_at
              ORDER BY ce.created_at DESC
              LIMIT 15
            ) ev
          ), '[]'::jsonb),
          'attestations', coalesce((
            SELECT jsonb_agg(
              jsonb_build_object(
                'id', a.id,
                'signed_fingerprint', a.signed_fingerprint,
                'current_fingerprint', a.current_fingerprint,
                'matches_current', a.current_fingerprint = v_fp,
                'decision', a.decision,
                'attestation_mode', a.attestation_mode,
                'approval_status', a.approval_status,
                'first_actor_is_signer', a.first_actor_is_signer,
                'justification', a.justification,
                'attested_by', a.attested_by,
                'attested_by_name', (SELECT p.full_name FROM public.profiles p WHERE p.id = a.attested_by),
                'attested_at', a.attested_at,
                'second_attested_by', a.second_attested_by,
                'second_attested_by_name', (SELECT p.full_name FROM public.profiles p WHERE p.id = a.second_attested_by),
                'second_attested_at', a.second_attested_at,
                'second_justification', a.second_justification,
                'second_actor_is_signer', a.second_actor_is_signer,
                'revoked_at', a.revoked_at,
                'revocation_reason', a.revocation_reason
              ) ORDER BY a.attested_at DESC
            )
            FROM public.contract_signature_attestations a
            WHERE a.workspace_id = p_ws
              AND a.contract_id = c.id
              AND a.evidence_id = e.id
          ), '[]'::jsonb)
        ) ORDER BY e.recorded_at DESC
      )
      FROM public.hiring_contract_evidence e
      WHERE e.contract_id = c.id
        AND e.workspace_id = p_ws
        AND e.kind = 'external'
        AND e.revoked_at IS NULL
        AND e.contract_hash IS DISTINCT FROM v_fp
    ), '[]'::jsonb)
  );
END $$;
REVOKE ALL ON FUNCTION public.contract_historical_evidence_diagnostic(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.contract_historical_evidence_diagnostic(uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.hiring_contract_signature_context(p_ws uuid, p_contract uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  c public.contracts;
  v_fp text;
BEGIN
  IF NOT public.hiring_signature_access(p_ws, p_contract, 'view') THEN
    RAISE EXCEPTION 'Sem acesso à evidência do contrato.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO c FROM public.contracts WHERE id = p_contract AND workspace_id = p_ws;
  v_fp := public.hiring_contract_fingerprint(c.id);
  RETURN jsonb_build_object(
    'witnesses_detected', upper(regexp_replace(c.body_html, '<[^>]*>', ' ', 'g')) ~ 'TESTEMUNHA',
    'hash', v_fp,
    'reason', public.hiring_contract_signature_reason(c.id, p_ws, c.deal_id),
    'journey_reason', public.deal_contract_signature_reason(c.id, p_ws, c.deal_id),
    'deal_id', c.deal_id,
    'entity_id', c.contracting_legal_entity_id,
    'entities', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', id, 'name', name, 'cnpj', cnpj) ORDER BY name)
      FROM public.legal_entities WHERE workspace_id = p_ws AND active
    ), '[]'),
    'can_manage', public.hiring_signature_access(p_ws, c.id, 'manage'),
    'can_attest_historical', public.contract_historical_attest_access(p_ws, c.id),
    'commercial_source', EXISTS(
      SELECT 1 FROM public.hiring_commercial_contracts WHERE contract_id = c.id AND workspace_id = p_ws
    ),
    'is_purchase', c.role = 'client',
    'evidence', coalesce((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', id,
          'kind', kind,
          'document_id', document_id,
          'contract_hash', contract_hash,
          'current_version', contract_hash = v_fp,
          'recorded_at', recorded_at,
          'signed_on', signed_on,
          'reference', reference,
          'note', note,
          'revoked_at', revoked_at,
          'revocation_reason', revocation_reason
        ) ORDER BY recorded_at DESC
      )
      FROM public.hiring_contract_evidence WHERE contract_id = c.id AND workspace_id = p_ws
    ), '[]'),
    'attestations', coalesce((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', a.id,
          'evidence_id', a.evidence_id,
          'signed_fingerprint', a.signed_fingerprint,
          'current_fingerprint', a.current_fingerprint,
          'matches_current', a.current_fingerprint = v_fp,
          'decision', a.decision,
          'attestation_mode', a.attestation_mode,
          'approval_status', a.approval_status,
          'first_actor_is_signer', a.first_actor_is_signer,
          'justification', a.justification,
          'attested_by', a.attested_by,
          'attested_by_name', (SELECT p.full_name FROM public.profiles p WHERE p.id = a.attested_by),
          'attested_at', a.attested_at,
          'second_attested_by', a.second_attested_by,
          'second_attested_by_name', (SELECT p.full_name FROM public.profiles p WHERE p.id = a.second_attested_by),
          'second_attested_at', a.second_attested_at,
          'second_justification', a.second_justification,
          'second_actor_is_signer', a.second_actor_is_signer,
          'revoked_at', a.revoked_at,
          'revocation_reason', a.revocation_reason
        ) ORDER BY a.attested_at DESC
      )
      FROM public.contract_signature_attestations a WHERE a.contract_id = c.id AND a.workspace_id = p_ws
    ), '[]')
  );
END $$;
REVOKE ALL ON FUNCTION public.hiring_contract_signature_context(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.hiring_contract_signature_context(uuid, uuid) TO authenticated;