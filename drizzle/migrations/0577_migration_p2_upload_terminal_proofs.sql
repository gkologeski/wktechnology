-- P2 migration controls: terminal upload proofs.
-- A terminal state of an upload admission is accepted only with a stored,
-- bound, single terminal receipt. Object presence/absence, expiry, timeouts,
-- client reports and inventories are never accepted as proof. Nothing here
-- activates the barrier, marks coverage or changes any admission.
CREATE TABLE migration_private.upload_terminal_proofs (
  admission_id uuid PRIMARY KEY REFERENCES migration_private.write_admissions (id),
  request_id uuid NOT NULL UNIQUE,
  writer text NOT NULL,
  operation text NOT NULL,
  bucket text NOT NULL,
  object_hash text NOT NULL,
  barrier_version bigint NOT NULL,
  proof_sha256 text UNIQUE NOT NULL CHECK (proof_sha256 ~ '^[a-f0-9]{64}$'),
  outcome text NOT NULL CHECK (outcome IN ('completed', 'replaced', 'failed', 'voided', 'deleted')),
  finished_at timestamptz NOT NULL,
  verified_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (finished_at <= verified_at)
);
REVOKE ALL ON migration_private.upload_terminal_proofs FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE migration_private.upload_terminal_proofs ENABLE ROW LEVEL SECURITY;

-- Only independently verified terminal receipts. No public ingestion.
CREATE FUNCTION migration_private.upload_proven(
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
REVOKE ALL ON FUNCTION migration_private.upload_proven(migration_private.write_admissions, text)
  FROM PUBLIC, anon, authenticated, service_role;

-- Private ingestion of a terminal receipt, server only (service_role). The
-- only receipt the platform gives today is the storage service's explicit
-- answer to the server's own authenticated request, so the only outcome
-- accepted here is 'failed' (the service refused the operation: no upload
-- link exists, nothing can be sent or reused). A browser upload through a
-- signed link gives the server no receipt: those stay open and block the seal.
CREATE FUNCTION public.migration_p2_upload_proof(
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
REVOKE ALL ON FUNCTION public.migration_p2_upload_proof(uuid, uuid, text, text, text, text, bigint, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.migration_p2_upload_proof(uuid, uuid, text, text, text, text, bigint, text, text)
  TO service_role;

-- A terminal state now needs the matching stored receipt. Same signature, so
-- owner and ACL (service_role only) are kept.
CREATE OR REPLACE FUNCTION public.migration_p2_complete(p_admission uuid, p_state text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE a migration_private.write_admissions%ROWTYPE;
BEGIN
  IF p_state IS NULL OR p_state NOT IN ('completed', 'replaced', 'deleted', 'failed') THEN
    RETURN false;
  END IF;
  SELECT * INTO a FROM migration_private.write_admissions WHERE id = p_admission FOR UPDATE;
  IF NOT FOUND OR a.state <> 'admitted' THEN
    RETURN false;
  END IF;
  IF NOT migration_private.upload_proven(a, p_state) THEN
    INSERT INTO migration_private.control_events (control, event, detail)
    VALUES ('barrier', 'complete_refused_terminal_proof_required',
            jsonb_build_object('admission_id', p_admission, 'state', p_state));
    RETURN false;
  END IF;
  UPDATE migration_private.write_admissions w
  SET state = p_state,
      terminal_at = (SELECT p.finished_at FROM migration_private.upload_terminal_proofs p
                     WHERE p.admission_id = w.id)
  WHERE w.id = p_admission;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.migration_p2_complete(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.migration_p2_complete(uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION migration_private.barrier_reconcile() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_count integer;
BEGIN
  UPDATE migration_private.write_admissions a
  SET state = p.outcome, terminal_at = p.finished_at
  FROM migration_private.upload_terminal_proofs p
  WHERE a.id = p.admission_id AND a.state = 'admitted'
    AND a.operation IN ('create', 'replace', 'delete')
    AND migration_private.upload_proven(a, p.outcome);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END $$;

CREATE OR REPLACE FUNCTION migration_private.barrier_void(p_admission uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE a migration_private.write_admissions%ROWTYPE;
BEGIN
  SELECT * INTO a FROM migration_private.write_admissions WHERE id = p_admission FOR UPDATE;
  IF NOT FOUND OR a.state <> 'admitted' THEN
    RETURN jsonb_build_object('voided', false, 'reason', 'not_open');
  END IF;
  IF NOT migration_private.upload_proven(a, 'voided') THEN
    RETURN jsonb_build_object('voided', false, 'reason', 'terminal_proof_required');
  END IF;
  UPDATE migration_private.write_admissions
  SET state = 'voided', terminal_at = pg_catalog.clock_timestamp() WHERE id = p_admission;
  INSERT INTO migration_private.control_events (control, event, detail)
  VALUES ('barrier', 'admission_voided', jsonb_build_object('admission_id', p_admission));
  RETURN jsonb_build_object('voided', true);
END $$;

-- Every call re-checks everything, also when the barrier is already sealed:
-- a seal that no longer holds is withdrawn (back to draining), never kept.
CREATE OR REPLACE FUNCTION migration_private.barrier_seal() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  b migration_private.write_barrier%ROWTYPE; v_now timestamptz;
  v_uncovered integer; v_old integer; v_open integer; v_jobs integer;
  v_reason text; v_blockers jsonb;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(7202612240576);
  SELECT * INTO b FROM migration_private.write_barrier FOR UPDATE;
  v_now := pg_catalog.clock_timestamp();
  IF b.state = 'open' OR v_now >= b.expires_at THEN
    INSERT INTO migration_private.control_events (control, event, version)
    VALUES ('barrier', 'seal_refused_not_active', b.version);
    RETURN jsonb_build_object('sealed', false, 'reason', 'barrier_not_active');
  END IF;
  IF EXISTS (
       SELECT FROM unnest(ARRAY['auth_admin_server', 'auth_service', 'cron_jobs', 'data_api_table_writes',
         'direct_upload_browser', 'media_signed_url', 'meetings_signed_url', 'other_webhooks_inline',
         'people_signed_url', 'privileged_upload_server', 'proposals_signed_url', 'sdr_signed_url',
         'whatsapp_webhook_inline']) wanted
       WHERE NOT EXISTS (
         SELECT FROM migration_private.writers w
         WHERE w.writer = wanted AND w.coverage = 'ledger' AND w.covered_since IS NOT NULL
           AND w.covered_since <= b.activated_at
           AND (w.writer NOT LIKE '%signed_url'
                OR w.covered_since + greatest(w.put_ttl, interval '2 hours') <= b.activated_at)))
     OR (SELECT count(*) FROM migration_private.writers) <> 13 THEN
    v_reason := 'coverage_required';
  ELSIF EXISTS (
       SELECT FROM migration_private.write_admissions a
       WHERE (a.operation IN ('create', 'replace', 'delete') OR a.writer LIKE '%signed_url'
              OR a.writer IN ('privileged_upload_server', 'direct_upload_browser'))
         AND a.state <> 'admitted'
         AND (a.terminal_at IS NULL OR NOT migration_private.upload_proven(a, a.state))) THEN
    v_reason := 'terminal_proof_required';
  ELSE
    PERFORM migration_private.barrier_reconcile();
    SELECT count(*) INTO v_uncovered FROM migration_private.writers w WHERE w.coverage <> 'ledger';
    SELECT count(*) INTO v_old FROM migration_private.writers w
    WHERE w.coverage = 'ledger'
      AND (w.covered_since IS NULL
           OR (w.put_ttl IS NOT NULL AND w.covered_since + w.put_ttl > b.activated_at));
    SELECT count(*) INTO v_open FROM migration_private.write_admissions a WHERE a.state = 'admitted';
    SELECT count(*) INTO v_jobs FROM public.cron_run_logs l
    WHERE l.status = 'running' AND l.finished_at IS NULL;
    IF v_uncovered > 0 OR v_old > 0 OR v_open > 0 OR v_jobs > 0 THEN
      v_reason := 'blockers';
      v_blockers := jsonb_build_object(
        'uncovered_writers', v_uncovered, 'old_put_risk_writers', v_old,
        'admissions_without_terminal_proof', v_open, 'jobs_without_terminal_proof', v_jobs);
    END IF;
  END IF;
  IF v_reason IS NOT NULL THEN
    IF b.state = 'sealed' THEN
      UPDATE migration_private.write_barrier SET state = 'draining', sealed_at = NULL;
      INSERT INTO migration_private.control_events (control, event, version, detail)
      VALUES ('barrier', 'seal_withdrawn', b.version, jsonb_build_object('reason', v_reason));
    END IF;
    INSERT INTO migration_private.control_events (control, event, version, detail)
    VALUES ('barrier', 'seal_refused_' || v_reason, b.version, coalesce(v_blockers, '{}'::jsonb));
    RETURN jsonb_build_object('sealed', false, 'reason', v_reason)
      || CASE WHEN v_blockers IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('blockers', v_blockers) END;
  END IF;
  IF b.state = 'sealed' THEN
    INSERT INTO migration_private.control_events (control, event, version)
    VALUES ('barrier', 'seal_reverified', b.version);
    RETURN jsonb_build_object('sealed', true, 'version', b.version, 'sealed_at', b.sealed_at);
  END IF;
  UPDATE migration_private.write_barrier SET state = 'sealed', sealed_at = v_now;
  INSERT INTO migration_private.control_events (control, event, version)
  VALUES ('barrier', 'sealed', b.version);
  RETURN jsonb_build_object('sealed', true, 'version', b.version, 'sealed_at', v_now);
END $$;

CREATE OR REPLACE FUNCTION migration_private.barrier_state() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'state', b.state,
    'effective', CASE WHEN b.state = 'open' THEN 'open'
                      WHEN clock_timestamp() < b.expires_at THEN b.state
                      ELSE 'expired_open' END,
    'version', b.version, 'activated_at', b.activated_at, 'expires_at', b.expires_at,
    'sealed_at', b.sealed_at, 'deactivated_at', b.deactivated_at,
    'seconds_left', CASE WHEN b.state <> 'open' AND clock_timestamp() < b.expires_at
                         THEN floor(extract(epoch FROM (b.expires_at - clock_timestamp()))) END,
    'admissions', coalesce((SELECT jsonb_object_agg(s.state, s.n) FROM (
        SELECT a.state, count(*) AS n FROM migration_private.write_admissions a GROUP BY a.state) s), '{}'::jsonb),
    'terminal_proofs', coalesce((SELECT jsonb_object_agg(s.outcome, s.n) FROM (
        SELECT p.outcome, count(*) AS n FROM migration_private.upload_terminal_proofs p GROUP BY p.outcome) s), '{}'::jsonb),
    'terminal_admissions_without_proof', (SELECT count(*) FROM migration_private.write_admissions a
        WHERE a.state <> 'admitted'
          AND (a.terminal_at IS NULL OR NOT migration_private.upload_proven(a, a.state))),
    'jobs_without_terminal_proof', (SELECT count(*) FROM public.cron_run_logs l
        WHERE l.status = 'running' AND l.finished_at IS NULL),
    'writers', (SELECT jsonb_agg(jsonb_build_object('writer', w.writer, 'coverage', w.coverage,
        'covered_since', w.covered_since) ORDER BY w.writer) FROM migration_private.writers w),
    'recent_events', coalesce((SELECT jsonb_agg(jsonb_build_object('at', e.at, 'event', e.event,
        'version', e.version, 'detail', e.detail) ORDER BY e.id DESC) FROM (
        SELECT * FROM migration_private.control_events x WHERE x.control = 'barrier'
        ORDER BY x.id DESC LIMIT 15) e), '[]'::jsonb))
  FROM migration_private.write_barrier b;
$$;

REVOKE ALL ON ALL TABLES IN SCHEMA migration_private FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA migration_private FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION migration_private.gate_open() TO anon, authenticated;
