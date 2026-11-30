INSERT INTO public.permissions(key, module, resource, action, scope, label_pt, description, is_system)
VALUES (
  'techcontracts.signature_evidence.attest.workspace',
  'techcontracts',
  'signature_evidence',
  'approve',
  'workspace',
  'Atestar evidência histórica de assinatura',
  'Confirma humanamente que um PDF externo assinado corresponde à versão atual do contrato quando o fingerprint divergir por evento operacional histórico. Não assina contratos nem libera TechHire ou faturamento.',
  true
) ON CONFLICT (key) DO NOTHING;

CREATE TABLE public.contract_signature_attestations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id),
  contract_id uuid NOT NULL REFERENCES public.contracts(id),
  evidence_id uuid NOT NULL REFERENCES public.hiring_contract_evidence(id),
  signed_fingerprint text NOT NULL CHECK (signed_fingerprint ~ '^[a-f0-9]{64}$'),
  current_fingerprint text NOT NULL CHECK (current_fingerprint ~ '^[a-f0-9]{64}$'),
  decision text NOT NULL CHECK (decision IN ('attested', 'divergent')),
  checklist jsonb NOT NULL DEFAULT '{}'::jsonb,
  justification text NOT NULL CHECK (length(btrim(justification)) BETWEEN 20 AND 2000),
  attested_by uuid NOT NULL,
  attested_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz NULL,
  revoked_by uuid NULL,
  revocation_reason text NULL
);

CREATE INDEX contract_sig_attest_lookup
  ON public.contract_signature_attestations(workspace_id, contract_id, attested_at DESC);

CREATE UNIQUE INDEX contract_sig_attest_active_unique
  ON public.contract_signature_attestations(workspace_id, contract_id, evidence_id, current_fingerprint)
  WHERE decision = 'attested' AND revoked_at IS NULL;

REVOKE ALL ON public.contract_signature_attestations FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.contract_signature_attestations TO authenticated;
GRANT ALL ON public.contract_signature_attestations TO service_role;

ALTER TABLE public.contract_signature_attestations ENABLE ROW LEVEL SECURITY;

CREATE POLICY contract_sig_attest_read
  ON public.contract_signature_attestations
  FOR SELECT
  TO authenticated
  USING (public.hiring_signature_access(workspace_id, contract_id, 'view'));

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
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.contract_historical_attest_access(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.contract_user_is_evidence_signer(
  p_ws uuid,
  p_contract uuid,
  p_evidence uuid,
  p_user uuid
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_email text;
  v_evidence_hash text;
  v_document_id uuid;
BEGIN
  IF p_user IS NULL THEN RETURN false; END IF;
  SELECT lower(btrim(email)) INTO v_email FROM auth.users WHERE id = p_user;
  IF v_email IS NULL OR v_email = '' THEN RETURN false; END IF;

  SELECT e.contract_hash, e.document_id
    INTO v_evidence_hash, v_document_id
  FROM public.hiring_contract_evidence e
  WHERE e.id = p_evidence AND e.workspace_id = p_ws AND e.contract_id = p_contract;

  IF v_evidence_hash IS NULL THEN RETURN false; END IF;

  IF EXISTS (
    SELECT 1
    FROM public.contract_forsign_operations o
    WHERE o.workspace_id = p_ws
      AND o.contract_id = p_contract
      AND (o.evidence_id = p_evidence OR o.contract_hash = v_evidence_hash)
      AND (
        EXISTS (
          SELECT 1
          FROM jsonb_array_elements(coalesce(o.members, '[]'::jsonb)) m
          WHERE lower(btrim(coalesce(m->>'email', ''))) = v_email
        )
        OR EXISTS (
          SELECT 1
          FROM jsonb_array_elements(coalesce(o.requested_members, '[]'::jsonb)) m
          WHERE lower(btrim(coalesce(m->>'email', ''))) = v_email
        )
      )
  ) THEN
    RETURN true;
  END IF;

  IF v_document_id IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.esign_signers s
    WHERE s.workspace_id = p_ws
      AND s.document_id = v_document_id
      AND lower(btrim(coalesce(s.email, ''))) = v_email
  ) THEN
    RETURN true;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.contract_signature_participants sp
    JOIN public.contacts ct ON ct.id = sp.contact_id AND ct.workspace_id = p_ws
    WHERE sp.workspace_id = p_ws
      AND sp.evidence_id = p_evidence
      AND lower(btrim(coalesce(ct.email, ''))) = v_email
  ) THEN
    RETURN true;
  END IF;

  RETURN false;
END $$;
REVOKE ALL ON FUNCTION public.contract_user_is_evidence_signer(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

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
      AND a.revoked_at IS NULL
      AND a.current_fingerprint = public.hiring_contract_fingerprint(p_contract)
      AND EXISTS (
        SELECT 1
        FROM storage.objects o
        WHERE o.bucket_id = 'contract-signature-evidence'
          AND o.name = e.file_path
          AND o.user_metadata->>'sha256' = e.file_hash
      )
      AND NOT public.contract_user_is_evidence_signer(p_ws, p_contract, e.id, a.attested_by)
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
  v_existing uuid;
  v_id uuid;
  v_checklist jsonb := coalesce(p_checklist, '{}'::jsonb);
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

  IF public.contract_user_is_evidence_signer(p_ws, c.id, e.id, auth.uid()) THEN
    RAISE EXCEPTION 'Signatário do documento não pode atestar a própria evidência histórica.' USING ERRCODE = '42501';
  END IF;

  IF p_decision NOT IN ('attested', 'divergent') THEN
    RAISE EXCEPTION 'Decisão inválida.';
  END IF;

  IF p_confirmed IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Confirmação explícita obrigatória.';
  END IF;

  IF length(btrim(coalesce(p_justification, ''))) NOT BETWEEN 20 AND 2000 THEN
    RAISE EXCEPTION 'Informe uma justificativa entre 20 e 2000 caracteres.';
  END IF;

  IF p_decision = 'attested' THEN
    IF coalesce((v_checklist->>'pdf_reviewed')::boolean, false) IS NOT TRUE
      OR coalesce((v_checklist->>'parties_match')::boolean, false) IS NOT TRUE
      OR coalesce((v_checklist->>'values_and_payment_match')::boolean, false) IS NOT TRUE
      OR coalesce((v_checklist->>'term_and_scope_match')::boolean, false) IS NOT TRUE
      OR coalesce((v_checklist->>'no_material_changes')::boolean, false) IS NOT TRUE
    THEN
      RAISE EXCEPTION 'Conclua todos os itens obrigatórios do checklist antes de atestar.';
    END IF;

    SELECT a.id INTO v_existing
    FROM public.contract_signature_attestations a
    WHERE a.workspace_id = p_ws
      AND a.contract_id = c.id
      AND a.evidence_id = e.id
      AND a.current_fingerprint = v_current_fp
      AND a.decision = 'attested'
      AND a.revoked_at IS NULL
    LIMIT 1;
    IF v_existing IS NOT NULL THEN
      RETURN v_existing;
    END IF;
  ELSE
    IF coalesce((v_checklist->>'pdf_reviewed')::boolean, false) IS NOT TRUE THEN
      RAISE EXCEPTION 'Confirme a leitura do PDF assinado antes de registrar divergência.';
    END IF;
  END IF;

  INSERT INTO public.contract_signature_attestations(
    workspace_id,
    contract_id,
    evidence_id,
    signed_fingerprint,
    current_fingerprint,
    decision,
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
    p_decision,
    v_checklist,
    btrim(p_justification),
    auth.uid()
  )
  RETURNING id INTO v_id;

  INSERT INTO public.hiring_signature_events(workspace_id, contract_id, actor_id, kind, details)
  VALUES (
    p_ws,
    c.id,
    auth.uid(),
    CASE WHEN p_decision = 'attested' THEN 'external_attested' ELSE 'historical_evidence_divergent' END,
    jsonb_build_object(
      'attestation_id', v_id,
      'evidence_id', e.id,
      'signed_fingerprint', e.contract_hash,
      'current_fingerprint', v_current_fp,
      'decision', p_decision,
      'checklist', v_checklist,
      'justification', btrim(p_justification),
      'historical_reconciliation', true
    )
  );

  RETURN v_id;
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
                'justification', a.justification,
                'attested_by', a.attested_by,
                'attested_by_name', (SELECT p.full_name FROM public.profiles p WHERE p.id = a.attested_by),
                'attested_at', a.attested_at,
                'revoked_at', a.revoked_at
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

CREATE OR REPLACE FUNCTION public.deal_contract_signature_reason(p_contract uuid, p_ws uuid, p_deal uuid DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  c public.contracts;
  e public.hiring_contract_evidence;
  d public.esign_documents;
  v_reason text;
BEGIN
  IF NOT public.hiring_signature_access(p_ws, p_contract, 'view') THEN
    RAISE EXCEPTION 'Sem acesso à evidência do contrato.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO c FROM public.contracts WHERE id = p_contract AND workspace_id = p_ws;

  IF c.document_kind IS DISTINCT FROM 'amendment' THEN
    v_reason := public.hiring_contract_signature_reason(p_contract, p_ws, p_deal);
    IF v_reason IS NULL THEN RETURN NULL; END IF;
    IF c.id IS NOT NULL
      AND c.hiring_request_origin IS NULL
      AND v_reason = 'Assinatura verificável da versão atual ausente, incompleta, alterada ou revogada.'
      AND public.contract_historical_attestation_valid(p_ws, c.id)
    THEN
      RETURN NULL;
    END IF;
    RETURN v_reason;
  END IF;

  IF c.parent_contract_id IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM public.contracts parent
    WHERE parent.id = c.parent_contract_id
      AND parent.workspace_id = p_ws
      AND parent.role::text = 'provider'
      AND parent.document_kind IS DISTINCT FROM 'amendment'
      AND parent.status::text IN ('active', 'renewing')
      AND parent.counterparty_company_id = c.counterparty_company_id
      AND parent.contracting_legal_entity_id = c.contracting_legal_entity_id
  ) THEN
    RETURN 'Aditivo sem contrato principal ativo do mesmo cliente e entidade WK.';
  END IF;

  IF c.hiring_request_origin IS NOT NULL THEN
    IF NOT hiring_formalization_valid(c.hiring_request_origin) THEN
      RETURN 'Cadeia de formalização da revisão atual pendente ou invalidada.';
    END IF;
    IF hiring_formalization_signed(p_ws, c.id) THEN RETURN NULL; END IF;
    RETURN 'Assinatura pendente: todos os signatários e testemunhas incluídos devem concluir; depois aguarda autorização de início.';
  END IF;

  IF c.id IS NULL THEN RETURN 'Selecione um contrato comercial do mesmo workspace.'; END IF;
  IF c.role::text <> 'provider' THEN RETURN 'Use o contrato principal de prestação ao cliente.'; END IF;
  IF p_deal IS NOT NULL AND (
    c.deal_id IS DISTINCT FROM p_deal
    OR NOT EXISTS(
      SELECT 1 FROM public.deals x
      WHERE x.id = p_deal AND x.workspace_id = p_ws AND x.deleted_at IS NULL
        AND x.company_id IS NOT NULL AND x.company_id = c.counterparty_company_id
    )
  ) THEN
    RETURN 'Contrato e negócio precisam ter o mesmo cliente e vínculo explícito.';
  END IF;
  IF c.counterparty_company_id IS NULL OR NOT EXISTS(
    SELECT 1 FROM public.companies x
    WHERE x.id = c.counterparty_company_id AND x.workspace_id = p_ws AND x.deleted_at IS NULL
  ) THEN
    RETURN 'Defina a contraparte do contrato.';
  END IF;
  IF c.contracting_legal_entity_id IS NULL OR NOT EXISTS(
    SELECT 1 FROM public.legal_entities l
    WHERE l.id = c.contracting_legal_entity_id AND l.workspace_id = p_ws
      AND l.active AND nullif(trim(l.cnpj), '') IS NOT NULL
  ) THEN
    RETURN 'Defina uma entidade WK ativa com CNPJ.';
  END IF;
  IF c.status::text NOT IN ('active', 'renewing') THEN
    RETURN 'Ative o contrato pelo fluxo de aprovação contratual.';
  END IF;
  IF c.starts_at IS NULL OR (c.ends_at IS NOT NULL AND (c.ends_at < current_date OR c.ends_at < c.starts_at)) THEN
    RETURN 'Contrato sem início definido, com vigência inválida ou expirada.';
  END IF;

  FOR e IN
    SELECT * FROM public.hiring_contract_evidence
    WHERE contract_id = c.id AND workspace_id = p_ws AND revoked_at IS NULL
      AND contract_hash = public.hiring_contract_fingerprint(c.id)
    ORDER BY recorded_at DESC
  LOOP
    IF e.kind = 'external' AND EXISTS(
      SELECT 1 FROM storage.objects o
      WHERE o.bucket_id = 'contract-signature-evidence'
        AND o.name = e.file_path AND o.user_metadata->>'sha256' = e.file_hash
    ) THEN
      RETURN NULL;
    END IF;
    IF e.kind = 'native' THEN
      SELECT * INTO d FROM public.esign_documents WHERE id = e.document_id AND workspace_id = p_ws;
      IF d.status::text = 'completed' AND d.sealed_at IS NOT NULL AND d.completed_at IS NOT NULL
        AND d.content_hash = e.document_hash
        AND encode(extensions.digest(convert_to(d.body, 'UTF8'), 'sha256'), 'hex') = e.document_hash
        AND (d.expires_at IS NULL OR d.completed_at <= d.expires_at)
        AND NOT EXISTS(SELECT 1 FROM public.ats_offers WHERE esign_document_id = d.id)
        AND NOT EXISTS(SELECT 1 FROM public.esign_signers WHERE document_id = d.id AND (workspace_id <> p_ws OR status::text <> 'signed' OR signed_at IS NULL))
        AND EXISTS(SELECT 1 FROM public.esign_signers WHERE id = e.customer_signer_id AND document_id = d.id AND workspace_id = p_ws AND status::text = 'signed')
        AND EXISTS(SELECT 1 FROM public.esign_signers WHERE id = e.issuer_signer_id AND document_id = d.id AND workspace_id = p_ws AND status::text = 'signed')
      THEN
        RETURN NULL;
      END IF;
    END IF;
  END LOOP;

  IF public.contract_historical_attestation_valid(p_ws, c.id) THEN
    RETURN NULL;
  END IF;

  RETURN 'Assinatura verificável da versão atual ausente, incompleta, alterada ou revogada.';
END $$;
REVOKE ALL ON FUNCTION public.deal_contract_signature_reason(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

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
          'justification', a.justification,
          'attested_by', a.attested_by,
          'attested_by_name', (SELECT p.full_name FROM public.profiles p WHERE p.id = a.attested_by),
          'attested_at', a.attested_at,
          'revoked_at', a.revoked_at
        ) ORDER BY a.attested_at DESC
      )
      FROM public.contract_signature_attestations a WHERE a.contract_id = c.id AND a.workspace_id = p_ws
    ), '[]')
  );
END $$;
REVOKE ALL ON FUNCTION public.hiring_contract_signature_context(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.hiring_contract_signature_context(uuid, uuid) TO authenticated;