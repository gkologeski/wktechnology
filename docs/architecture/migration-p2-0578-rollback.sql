-- Reversão da 0578 (envio pelo servidor) — NÃO é migração e não roda sozinha.
-- Uso: administração direta do banco, com a barreira desligada (estado 'open').
-- Preserva as evidências: admissões (inclusive as colunas transport e request_id),
-- comprovantes e eventos ficam intactos; nada é apagado.
-- Efeito: o servidor deixa de conseguir admitir envios (falha fechada) e os
-- comprovantes de conclusão voltam a ser recusados (comportamento da 0577).
-- Com o código da 0578 ainda no ar, os envios dos cinco fluxos ficam recusados até
-- o código também ser revertido: nunca reabre link de envio por conta própria.

DO $$ BEGIN
  IF (SELECT state FROM migration_private.write_barrier) <> 'open' THEN
    RAISE EXCEPTION 'migration_p2: desligue a barreira antes de reverter a 0578';
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.migration_p2_admit_server(uuid, text, text, text, text, integer)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.migration_p2_admit(
  p_writer text, p_operation text, p_bucket text, p_object_hash text, p_ttl_seconds integer
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  b migration_private.write_barrier%ROWTYPE; w migration_private.writers%ROWTYPE;
  v_now timestamptz; v_id uuid;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock_shared(7202612240576);
  v_now := pg_catalog.clock_timestamp();
  SELECT * INTO b FROM migration_private.write_barrier;
  IF b.state <> 'open' AND v_now < b.expires_at THEN
    RETURN jsonb_build_object('admitted', false, 'reason', 'barrier_active', 'version', b.version);
  END IF;
  SELECT * INTO w FROM migration_private.writers WHERE writer = p_writer;
  IF NOT FOUND OR w.coverage <> 'ledger' OR w.put_ttl IS NULL THEN
    RETURN jsonb_build_object('admitted', false, 'reason', 'unknown_writer');
  END IF;
  IF p_operation IS NULL OR p_operation NOT IN ('create', 'replace', 'delete')
     OR p_bucket IS NULL OR length(p_bucket) NOT BETWEEN 1 AND 100
     OR p_object_hash IS NULL OR p_object_hash !~ '^[0-9a-f]{64}$'
     OR p_ttl_seconds IS NULL OR p_ttl_seconds NOT BETWEEN 1 AND 86400 THEN
    RETURN jsonb_build_object('admitted', false, 'reason', 'invalid_request');
  END IF;
  UPDATE migration_private.writers SET covered_since = v_now
  WHERE writer = p_writer AND covered_since IS NULL;
  INSERT INTO migration_private.write_admissions
    (writer, operation, barrier_version, bucket, object_hash, admitted_at, valid_until)
  VALUES (p_writer, p_operation, b.version, p_bucket, p_object_hash, v_now,
          v_now + make_interval(secs => p_ttl_seconds))
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('admitted', true, 'admission_id', v_id, 'version', b.version);
END $$;

CREATE OR REPLACE FUNCTION migration_private.upload_proven(
  a migration_private.write_admissions, outcome_expected text
) RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT FROM migration_private.upload_terminal_proofs p
    WHERE (p.admission_id, p.writer, p.operation, p.bucket, p.object_hash, p.barrier_version, p.outcome)
        = (a.id, a.writer, a.operation, a.bucket, a.object_hash, a.barrier_version, outcome_expected)
      AND p.finished_at >= a.admitted_at
      AND p.verified_at <= pg_catalog.statement_timestamp()
      AND (p.outcome IN ('failed', 'voided')
           OR (a.operation, p.outcome) IN (('create', 'completed'), ('replace', 'replaced'), ('delete', 'deleted')))
  )
$$;

CREATE OR REPLACE FUNCTION public.migration_p2_upload_proof(
  p_admission uuid, p_request uuid, p_writer text, p_operation text, p_bucket text,
  p_object_hash text, p_barrier_version bigint, p_outcome text, p_receipt_sha256 text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  a migration_private.write_admissions%ROWTYPE;
  p migration_private.upload_terminal_proofs%ROWTYPE;
  v_hash text; v_now timestamptz;
BEGIN
  IF p_admission IS NULL OR p_request IS NULL OR p_writer IS NULL OR p_operation IS NULL
     OR p_bucket IS NULL OR p_object_hash IS NULL OR p_barrier_version IS NULL OR p_outcome IS NULL
     OR p_receipt_sha256 IS NULL OR p_receipt_sha256 !~ '^[a-f0-9]{64}$' THEN
    RETURN jsonb_build_object('recorded', false, 'reason', 'invalid_request');
  END IF;
  IF p_outcome <> 'failed' THEN
    INSERT INTO migration_private.control_events (control, event, detail)
    VALUES ('barrier', 'upload_proof_refused_no_trusted_receipt',
            jsonb_build_object('admission_id', p_admission, 'outcome', p_outcome));
    RETURN jsonb_build_object('recorded', false, 'reason', 'no_trusted_receipt_for_outcome');
  END IF;
  SELECT * INTO a FROM migration_private.write_admissions WHERE id = p_admission FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('recorded', false, 'reason', 'unknown_admission');
  END IF;
  IF (a.writer, a.operation, a.bucket, a.object_hash, a.barrier_version)
     IS DISTINCT FROM (p_writer, p_operation, p_bucket, p_object_hash, p_barrier_version) THEN
    INSERT INTO migration_private.control_events (control, event, detail)
    VALUES ('barrier', 'upload_proof_refused_binding', jsonb_build_object('admission_id', p_admission));
    RETURN jsonb_build_object('recorded', false, 'reason', 'binding_mismatch');
  END IF;
  v_hash := encode(sha256(convert_to(
    'p2-upload-proof:v1|' || p_admission::text || '|' || p_request::text || '|' || a.writer || '|'
    || a.operation || '|' || a.bucket || '|' || a.object_hash || '|' || a.barrier_version::text || '|'
    || p_outcome || '|' || p_receipt_sha256, 'UTF8')), 'hex');
  SELECT * INTO p FROM migration_private.upload_terminal_proofs WHERE admission_id = p_admission;
  IF FOUND THEN
    IF p.proof_sha256 = v_hash THEN
      RETURN jsonb_build_object('recorded', true, 'idempotent', true);
    END IF;
    INSERT INTO migration_private.control_events (control, event, detail)
    VALUES ('barrier', 'upload_proof_refused_conflict', jsonb_build_object('admission_id', p_admission));
    RETURN jsonb_build_object('recorded', false, 'reason', 'conflicting_receipt');
  END IF;
  IF a.state <> 'admitted' THEN
    RETURN jsonb_build_object('recorded', false, 'reason', 'admission_already_terminal');
  END IF;
  v_now := pg_catalog.clock_timestamp();
  BEGIN
    INSERT INTO migration_private.upload_terminal_proofs
      (admission_id, request_id, writer, operation, bucket, object_hash, barrier_version,
       proof_sha256, outcome, finished_at)
    VALUES (a.id, p_request, a.writer, a.operation, a.bucket, a.object_hash, a.barrier_version,
            v_hash, p_outcome, v_now);
  EXCEPTION WHEN unique_violation THEN
    INSERT INTO migration_private.control_events (control, event, detail)
    VALUES ('barrier', 'upload_proof_refused_reused', jsonb_build_object('admission_id', p_admission));
    RETURN jsonb_build_object('recorded', false, 'reason', 'receipt_reused');
  END;
  INSERT INTO migration_private.control_events (control, event, version, detail)
  VALUES ('barrier', 'upload_proof_recorded', a.barrier_version,
          jsonb_build_object('admission_id', p_admission, 'outcome', p_outcome));
  RETURN jsonb_build_object('recorded', true, 'idempotent', false);
END $$;

INSERT INTO migration_private.control_events (control, event, detail)
VALUES ('barrier', 'revision_0578_reverted', '{}'::jsonb);

REVOKE ALL ON ALL TABLES IN SCHEMA migration_private FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA migration_private FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION migration_private.gate_open() TO anon, authenticated;
