-- P2 migration controls: uploads routed through the server.
-- The five upload emitters stop issuing signed upload links; the server sends
-- the bytes itself and the storage service's definitive answer to that request
-- is the terminal receipt. Nothing here activates the barrier, marks coverage,
-- closes old runs or changes any admission. Evidence tables are only extended.
ALTER TABLE migration_private.write_admissions
  ADD COLUMN transport text NOT NULL DEFAULT 'signed_url' CHECK (transport IN ('signed_url', 'server')),
  ADD COLUMN request_id uuid,
  ADD CONSTRAINT write_admissions_server_request CHECK ((transport = 'server') = (request_id IS NOT NULL));
CREATE UNIQUE INDEX write_admissions_request_idx ON migration_private.write_admissions (request_id)
  WHERE request_id IS NOT NULL;

-- Signed-link admissions no longer start the coverage clock by themselves:
-- the end of link issuance is declared by the operator (barrier_mark_covered)
-- after the server-routed code is published, never inferred from first use.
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
  INSERT INTO migration_private.write_admissions
    (writer, operation, barrier_version, bucket, object_hash, admitted_at, valid_until)
  VALUES (p_writer, p_operation, b.version, p_bucket, p_object_hash, v_now,
          v_now + make_interval(secs => p_ttl_seconds))
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('admitted', true, 'admission_id', v_id, 'version', b.version);
END $$;
REVOKE ALL ON FUNCTION public.migration_p2_admit(text, text, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.migration_p2_admit(text, text, text, text, integer) TO service_role;

-- Durable admission of one server-routed storage write, before any byte is
-- sent. Same shared lock as every admission, so it cannot interleave with the
-- closing of the barrier. One request id admits at most one write, forever.
CREATE FUNCTION public.migration_p2_admit_server(
  p_request uuid, p_writer text, p_operation text, p_bucket text, p_object_hash text, p_ttl_seconds integer
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  b migration_private.write_barrier%ROWTYPE; w migration_private.writers%ROWTYPE;
  a migration_private.write_admissions%ROWTYPE;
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
  IF p_request IS NULL
     OR p_operation IS NULL OR p_operation NOT IN ('create', 'replace', 'delete')
     OR p_bucket IS NULL OR length(p_bucket) NOT BETWEEN 1 AND 100
     OR p_object_hash IS NULL OR p_object_hash !~ '^[0-9a-f]{64}$'
     OR p_ttl_seconds IS NULL OR p_ttl_seconds NOT BETWEEN 1 AND 3600 THEN
    RETURN jsonb_build_object('admitted', false, 'reason', 'invalid_request');
  END IF;
  BEGIN
    INSERT INTO migration_private.write_admissions
      (writer, operation, barrier_version, bucket, object_hash, admitted_at, valid_until, transport, request_id)
    VALUES (p_writer, p_operation, b.version, p_bucket, p_object_hash, v_now,
            v_now + make_interval(secs => p_ttl_seconds), 'server', p_request)
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    SELECT * INTO a FROM migration_private.write_admissions WHERE request_id = p_request;
    RETURN jsonb_build_object('admitted', false, 'reason', 'duplicate_request', 'state', a.state,
      'same_binding', (a.writer, a.operation, a.bucket, a.object_hash)
                      IS NOT DISTINCT FROM (p_writer, p_operation, p_bucket, p_object_hash));
  END;
  RETURN jsonb_build_object('admitted', true, 'admission_id', v_id, 'version', b.version);
END $$;
REVOKE ALL ON FUNCTION public.migration_p2_admit_server(uuid, text, text, text, text, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.migration_p2_admit_server(uuid, text, text, text, text, integer)
  TO service_role;

-- A finished write is provable only for a server-routed admission: the server
-- made the storage request itself and holds the service's definitive answer.
-- A signed-link admission still has no receipt for a finished upload.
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
           OR (a.transport = 'server' AND p.request_id = a.request_id
               AND (a.operation, p.outcome) IN (('create', 'completed'), ('replace', 'replaced'), ('delete', 'deleted'))))
  )
$$;
REVOKE ALL ON FUNCTION migration_private.upload_proven(migration_private.write_admissions, text)
  FROM PUBLIC, anon, authenticated, service_role;

-- Private ingestion of a terminal receipt, server only (service_role).
-- 'failed': the storage service explicitly refused the server's request.
-- 'completed' / 'replaced' / 'deleted': only for a server-routed admission,
-- for the matching operation and with the request id of that admission.
-- 'voided' has no receipt. Same signature as before: owner and ACL are kept.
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
  IF p_outcome NOT IN ('failed', 'completed', 'replaced', 'deleted') THEN
    INSERT INTO migration_private.control_events (control, event, detail)
    VALUES ('barrier', 'upload_proof_refused_no_trusted_receipt',
            jsonb_build_object('admission_id', p_admission, 'outcome', p_outcome));
    RETURN jsonb_build_object('recorded', false, 'reason', 'no_trusted_receipt_for_outcome');
  END IF;
  SELECT * INTO a FROM migration_private.write_admissions WHERE id = p_admission FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('recorded', false, 'reason', 'unknown_admission');
  END IF;
  IF p_outcome <> 'failed'
     AND (a.transport <> 'server'
          OR (a.operation, p_outcome) NOT IN (('create', 'completed'), ('replace', 'replaced'), ('delete', 'deleted'))) THEN
    INSERT INTO migration_private.control_events (control, event, detail)
    VALUES ('barrier', 'upload_proof_refused_no_trusted_receipt',
            jsonb_build_object('admission_id', p_admission, 'outcome', p_outcome));
    RETURN jsonb_build_object('recorded', false, 'reason', 'no_trusted_receipt_for_outcome');
  END IF;
  IF (a.writer, a.operation, a.bucket, a.object_hash, a.barrier_version)
     IS DISTINCT FROM (p_writer, p_operation, p_bucket, p_object_hash, p_barrier_version)
     OR (a.transport = 'server' AND a.request_id IS DISTINCT FROM p_request) THEN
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
REVOKE ALL ON FUNCTION public.migration_p2_upload_proof(uuid, uuid, text, text, text, text, bigint, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.migration_p2_upload_proof(uuid, uuid, text, text, text, text, bigint, text, text)
  TO service_role;

-- State query: open admissions are reported per transport, so links issued
-- before the change and server writes still in flight are never mixed up.
CREATE FUNCTION migration_private.barrier_open_admissions() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'open_by_transport', coalesce((SELECT jsonb_object_agg(s.transport, s.n) FROM (
        SELECT a.transport, count(*) AS n FROM migration_private.write_admissions a
        WHERE a.state = 'admitted' GROUP BY a.transport) s), '{}'::jsonb),
    'oldest_open_at', (SELECT min(a.admitted_at) FROM migration_private.write_admissions a
        WHERE a.state = 'admitted'),
    'signed_link_writers_without_declared_end', (SELECT count(*) FROM migration_private.writers w
        WHERE w.put_ttl IS NOT NULL AND w.covered_since IS NULL));
$$;

REVOKE ALL ON ALL TABLES IN SCHEMA migration_private FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA migration_private FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION migration_private.gate_open() TO anon, authenticated;
