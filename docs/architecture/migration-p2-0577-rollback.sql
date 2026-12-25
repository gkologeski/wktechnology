-- Reversão da 0577 (comprovantes terminais de envio) — NÃO é migração e não roda sozinha.
-- Uso: administração direta do banco, com a barreira desligada (estado 'open').
-- Preserva as evidências: a tabela migration_private.upload_terminal_proofs, as
-- admissões e os eventos ficam intactos; nada é apagado.
-- ATENÇÃO: volta a aceitar a presença do objeto como prova (comportamento da 0576).
-- Só use para desfazer a correção; o selo deixa de ter o valor exigido pela P2.

DO $$ BEGIN
  IF (SELECT state FROM migration_private.write_barrier) <> 'open' THEN
    RAISE EXCEPTION 'migration_p2: desligue a barreira antes de reverter a 0577';
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.migration_p2_upload_proof(uuid, uuid, text, text, text, text, bigint, text, text)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.migration_p2_complete(p_admission uuid, p_state text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_state IS NULL OR p_state NOT IN ('completed', 'replaced', 'deleted', 'failed') THEN
    RETURN false;
  END IF;
  UPDATE migration_private.write_admissions
  SET state = p_state, terminal_at = pg_catalog.clock_timestamp()
  WHERE id = p_admission AND state = 'admitted';
  RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION migration_private.barrier_reconcile() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_count integer;
BEGIN
  UPDATE migration_private.write_admissions a
  SET state = CASE WHEN a.operation = 'replace' THEN 'replaced' ELSE 'completed' END,
      terminal_at = pg_catalog.clock_timestamp()
  WHERE a.state = 'admitted' AND a.operation IN ('create', 'replace')
    AND migration_private.object_present(a.bucket, a.object_hash, a.admitted_at - interval '5 minutes');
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
  IF pg_catalog.clock_timestamp() < a.valid_until + interval '10 minutes' THEN
    RETURN jsonb_build_object('voided', false, 'reason', 'link_still_usable');
  END IF;
  IF migration_private.object_present(a.bucket, a.object_hash, NULL) THEN
    RETURN jsonb_build_object('voided', false, 'reason', 'object_present_run_seal_or_state');
  END IF;
  UPDATE migration_private.write_admissions
  SET state = 'voided', terminal_at = pg_catalog.clock_timestamp() WHERE id = p_admission;
  INSERT INTO migration_private.control_events (control, event, detail)
  VALUES ('barrier', 'admission_voided', jsonb_build_object('admission_id', p_admission));
  RETURN jsonb_build_object('voided', true);
END $$;

CREATE OR REPLACE FUNCTION migration_private.barrier_seal() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE
  b migration_private.write_barrier%ROWTYPE; v_now timestamptz;
  v_uncovered integer; v_old integer; v_open integer; v_jobs integer;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(7202612240576);
  SELECT * INTO b FROM migration_private.write_barrier FOR UPDATE;
  v_now := pg_catalog.clock_timestamp();
  IF b.state = 'open' OR v_now >= b.expires_at THEN
    INSERT INTO migration_private.control_events (control, event, version)
    VALUES ('barrier', 'seal_refused_not_active', b.version);
    RETURN jsonb_build_object('sealed', false, 'reason', 'barrier_not_active');
  END IF;
  IF b.state = 'sealed' THEN
    RETURN jsonb_build_object('sealed', true, 'version', b.version, 'sealed_at', b.sealed_at);
  END IF;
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
    INSERT INTO migration_private.control_events (control, event, version, detail)
    VALUES ('barrier', 'seal_refused_blockers', b.version, jsonb_build_object(
      'uncovered_writers', v_uncovered, 'old_put_risk_writers', v_old,
      'admissions_without_terminal_proof', v_open, 'jobs_without_terminal_proof', v_jobs));
    RETURN jsonb_build_object('sealed', false, 'reason', 'blockers', 'blockers', jsonb_build_object(
      'uncovered_writers', v_uncovered, 'old_put_risk_writers', v_old,
      'admissions_without_terminal_proof', v_open, 'jobs_without_terminal_proof', v_jobs));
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

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA migration_private FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION migration_private.gate_open() TO anon, authenticated;
REVOKE ALL ON FUNCTION public.migration_p2_complete(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.migration_p2_complete(uuid, text) TO service_role;
INSERT INTO migration_private.control_events (control, event) VALUES ('barrier', 'proof_enforcement_reverted');
