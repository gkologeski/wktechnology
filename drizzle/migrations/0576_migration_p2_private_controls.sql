-- P2 migration controls: temporary, private and disabled by default.
-- 1) reversible write barrier (max 60 min, database clock, manual off)
-- 2) selective server-to-server transfer of one fixed, hash-sealed manifest
CREATE SCHEMA IF NOT EXISTS migration_private;
REVOKE ALL ON SCHEMA migration_private FROM PUBLIC;
GRANT USAGE ON SCHEMA migration_private TO anon, authenticated;

CREATE TABLE migration_private.write_barrier (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'draining', 'sealed')),
  version bigint NOT NULL DEFAULT 0,
  activated_at timestamptz,
  expires_at timestamptz,
  sealed_at timestamptz,
  deactivated_at timestamptz,
  CONSTRAINT write_barrier_window CHECK (
    state = 'open'
    OR (activated_at IS NOT NULL AND expires_at IS NOT NULL AND expires_at > activated_at
        AND extract(epoch FROM (expires_at - activated_at)) <= 3600)
  )
);
INSERT INTO migration_private.write_barrier DEFAULT VALUES;

CREATE TABLE migration_private.control_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  control text NOT NULL CHECK (control IN ('barrier', 'transfer')),
  event text NOT NULL,
  version bigint,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE migration_private.writers (
  writer text PRIMARY KEY,
  coverage text NOT NULL CHECK (coverage IN ('ledger', 'gate_only', 'none')),
  put_ttl interval,
  covered_since timestamptz
);
INSERT INTO migration_private.writers (writer, coverage, put_ttl) VALUES
  ('media_signed_url', 'ledger', interval '2 hours'),
  ('meetings_signed_url', 'ledger', interval '2 hours'),
  ('people_signed_url', 'ledger', interval '2 hours'),
  ('proposals_signed_url', 'ledger', interval '2 hours'),
  ('sdr_signed_url', 'ledger', interval '2 hours'),
  ('cron_jobs', 'ledger', NULL),
  ('direct_upload_browser', 'gate_only', NULL),
  ('whatsapp_webhook_inline', 'gate_only', NULL),
  ('privileged_upload_server', 'none', NULL),
  ('auth_service', 'none', NULL),
  ('auth_admin_server', 'none', NULL),
  ('other_webhooks_inline', 'none', NULL),
  ('data_api_table_writes', 'none', NULL);

CREATE TABLE migration_private.write_admissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  writer text NOT NULL REFERENCES migration_private.writers (writer),
  operation text NOT NULL CHECK (operation IN ('create', 'replace', 'delete')),
  barrier_version bigint NOT NULL,
  bucket text NOT NULL,
  object_hash text NOT NULL CHECK (object_hash ~ '^[0-9a-f]{64}$'),
  state text NOT NULL DEFAULT 'admitted'
    CHECK (state IN ('admitted', 'completed', 'replaced', 'deleted', 'failed', 'voided')),
  admitted_at timestamptz NOT NULL,
  valid_until timestamptz NOT NULL,
  terminal_at timestamptz
);
CREATE INDEX write_admissions_open_idx ON migration_private.write_admissions (admitted_at)
  WHERE state = 'admitted';
CREATE INDEX write_admissions_writer_idx ON migration_private.write_admissions (writer);

CREATE TABLE migration_private.transfer_control (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  enabled boolean NOT NULL DEFAULT false,
  armed_until timestamptz,
  manifest_digest text CHECK (manifest_digest ~ '^[0-9a-f]{64}$'),
  manifest_sealed_at timestamptz
);
INSERT INTO migration_private.transfer_control DEFAULT VALUES;

CREATE TABLE migration_private.transfer_manifest (
  table_name text NOT NULL CHECK (table_name IN (
    'whatsapp_conversations', 'whatsapp_messages', 'sdr_enrollments',
    'sdr_turn_jobs', 'sdr_actions', 'workspaces')),
  row_id uuid NOT NULL,
  row_sha256 text NOT NULL CHECK (row_sha256 ~ '^[0-9a-f]{64}$'),
  PRIMARY KEY (table_name, row_id)
);

CREATE TABLE migration_private.transfer_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  manifest_digest text NOT NULL CHECK (manifest_digest ~ '^[0-9a-f]{64}$'),
  state text NOT NULL DEFAULT 'claimed'
    CHECK (state IN ('claimed', 'accepted', 'rejected', 'failed', 'uncertain')),
  barrier_state text NOT NULL,
  claimed_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  finished_at timestamptz,
  http_status integer,
  receipt_digest text CHECK (receipt_digest ~ '^[0-9a-f]{64}$')
);
CREATE UNIQUE INDEX transfer_attempts_one_accepted
  ON migration_private.transfer_attempts (manifest_digest) WHERE state = 'accepted';

ALTER TABLE migration_private.write_barrier ENABLE ROW LEVEL SECURITY;
ALTER TABLE migration_private.control_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE migration_private.writers ENABLE ROW LEVEL SECURITY;
ALTER TABLE migration_private.write_admissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE migration_private.transfer_control ENABLE ROW LEVEL SECURITY;
ALTER TABLE migration_private.transfer_manifest ENABLE ROW LEVEL SECURITY;
ALTER TABLE migration_private.transfer_attempts ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------- barrier
-- Admission takes the shared advisory lock, closing takes the exclusive one:
-- an admission either commits before the barrier closes or sees it closed.
CREATE FUNCTION migration_private.gate_open() RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock_shared(7202612240576);
  RETURN NOT EXISTS (
    SELECT 1 FROM migration_private.write_barrier b
    WHERE b.state <> 'open' AND pg_catalog.clock_timestamp() < b.expires_at
  );
END $$;

CREATE FUNCTION migration_private.object_present(p_bucket text, p_hash text, p_since timestamptz)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM storage.objects o
    WHERE o.bucket_id = p_bucket
      AND (p_since IS NULL OR GREATEST(o.created_at, o.updated_at) >= p_since)
      AND encode(sha256(convert_to(o.name, 'UTF8')), 'hex') = p_hash
  );
$$;

CREATE FUNCTION migration_private.barrier_reconcile() RETURNS integer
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

CREATE FUNCTION migration_private.barrier_activate(p_minutes integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE b migration_private.write_barrier%ROWTYPE; v_now timestamptz;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(7202612240576);
  SELECT * INTO b FROM migration_private.write_barrier FOR UPDATE;
  v_now := pg_catalog.clock_timestamp();
  IF p_minutes IS NULL OR p_minutes < 1 OR p_minutes > 60 THEN
    INSERT INTO migration_private.control_events (control, event, version)
    VALUES ('barrier', 'activate_refused_duration', b.version);
    RETURN jsonb_build_object('ok', false, 'reason', 'duration_must_be_1_to_60_minutes');
  END IF;
  IF b.state <> 'open' AND v_now < b.expires_at THEN
    INSERT INTO migration_private.control_events (control, event, version)
    VALUES ('barrier', 'activate_refused_already_active', b.version);
    RETURN jsonb_build_object('ok', false, 'reason', 'already_active_no_extension',
      'version', b.version, 'expires_at', b.expires_at);
  END IF;
  IF b.state <> 'open' THEN
    INSERT INTO migration_private.control_events (control, event, version)
    VALUES ('barrier', 'expired', b.version);
  END IF;
  UPDATE migration_private.write_barrier
  SET state = 'draining', version = b.version + 1, activated_at = v_now,
      expires_at = v_now + make_interval(mins => p_minutes), sealed_at = NULL, deactivated_at = NULL;
  INSERT INTO migration_private.control_events (control, event, version, detail)
  VALUES ('barrier', 'activated', b.version + 1, jsonb_build_object('minutes', p_minutes));
  RETURN jsonb_build_object('ok', true, 'version', b.version + 1,
    'expires_at', v_now + make_interval(mins => p_minutes));
END $$;

CREATE FUNCTION migration_private.barrier_deactivate() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE b migration_private.write_barrier%ROWTYPE;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(7202612240576);
  SELECT * INTO b FROM migration_private.write_barrier FOR UPDATE;
  UPDATE migration_private.write_barrier
  SET state = 'open', deactivated_at = pg_catalog.clock_timestamp();
  INSERT INTO migration_private.control_events (control, event, version, detail)
  VALUES ('barrier', 'deactivated', b.version, jsonb_build_object('previous_state', b.state));
  RETURN jsonb_build_object('ok', true, 'version', b.version, 'previous_state', b.state);
END $$;

-- Sealing declares the drain proven. Expiry, timeouts and empty queues are
-- never accepted as proof: every blocker below must be zero.
CREATE FUNCTION migration_private.barrier_seal() RETURNS jsonb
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

-- Explicit, per-admission operator decision: only when the upload link can no
-- longer be used and the object is verifiably absent. Never automatic.
CREATE FUNCTION migration_private.barrier_void(p_admission uuid) RETURNS jsonb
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

CREATE FUNCTION migration_private.barrier_mark_covered(p_writer text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE migration_private.writers SET covered_since = pg_catalog.clock_timestamp()
  WHERE writer = p_writer AND coverage = 'ledger';
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'writer_not_ledger_covered'); END IF;
  INSERT INTO migration_private.control_events (control, event, detail)
  VALUES ('barrier', 'writer_marked_covered', jsonb_build_object('writer', p_writer));
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE FUNCTION migration_private.barrier_state() RETURNS jsonb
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

-- Server-only entry points (service_role). No administrative power here.
CREATE FUNCTION public.migration_p2_admit(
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

CREATE FUNCTION public.migration_p2_complete(p_admission uuid, p_state text) RETURNS boolean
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

-- Opens the scheduled-job run log inside the admission lock, so a job either
-- has its run row committed before the barrier closes or does not start.
CREATE FUNCTION public.migration_p2_job_begin(p_job text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' SET lock_timeout = '5s' AS $$
DECLARE b migration_private.write_barrier%ROWTYPE; v_now timestamptz; v_id uuid;
BEGIN
  IF p_job IS NULL OR length(p_job) NOT BETWEEN 1 AND 120 THEN
    RETURN jsonb_build_object('admitted', false, 'reason', 'invalid_request');
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock_shared(7202612240576);
  v_now := pg_catalog.clock_timestamp();
  SELECT * INTO b FROM migration_private.write_barrier;
  IF b.state <> 'open' AND v_now < b.expires_at THEN
    RETURN jsonb_build_object('admitted', false, 'reason', 'barrier_active', 'version', b.version);
  END IF;
  UPDATE migration_private.writers SET covered_since = v_now
  WHERE writer = 'cron_jobs' AND covered_since IS NULL;
  INSERT INTO public.cron_run_logs (job_name, started_at, status)
  VALUES (p_job, v_now, 'running') RETURNING id INTO v_id;
  RETURN jsonb_build_object('admitted', true, 'log_id', v_id);
END $$;

CREATE FUNCTION public.migration_p2_gate() RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
  SELECT migration_private.gate_open();
$$;

-- Direct browser uploads: refused while the barrier is active. Reads untouched.
CREATE POLICY migration_p2_gate_insert ON storage.objects AS RESTRICTIVE FOR INSERT
  TO anon, authenticated WITH CHECK ((SELECT migration_private.gate_open()));
CREATE POLICY migration_p2_gate_update ON storage.objects AS RESTRICTIVE FOR UPDATE
  TO anon, authenticated USING ((SELECT migration_private.gate_open()))
  WITH CHECK ((SELECT migration_private.gate_open()));
CREATE POLICY migration_p2_gate_delete ON storage.objects AS RESTRICTIVE FOR DELETE
  TO anon, authenticated USING ((SELECT migration_private.gate_open()));

-- --------------------------------------------------------------- transfer
-- The manifest is derived from one fixed profile, never from caller input:
-- 1 conversation, 14 messages, 1 paused enrollment, 9 terminal turn jobs,
-- 6 actions, 1 workspace. Any other shape refuses.
CREATE FUNCTION migration_private.transfer_manifest_seal() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  c migration_private.transfer_control%ROWTYPE;
  v_conv uuid[]; v_enr uuid; v_ws uuid; v_rows integer; v_digest text;
BEGIN
  SELECT * INTO c FROM migration_private.transfer_control FOR UPDATE;
  IF c.manifest_digest IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'manifest_already_sealed');
  END IF;
  SELECT array_agg(x.id) INTO v_conv
  FROM public.whatsapp_conversations x
  JOIN public.sdr_enrollments e
    ON e.id = x.sdr_enrollment_id AND e.workspace_id = x.workspace_id AND e.status = 'paused'
  WHERE (SELECT count(*) FROM public.whatsapp_messages m WHERE m.conversation_id = x.id) = 14
    AND (SELECT count(*) FROM public.sdr_turn_jobs j WHERE j.enrollment_id = e.id) = 9
    AND (SELECT count(*) FROM public.sdr_turn_jobs j WHERE j.enrollment_id = e.id
           AND j.status IN ('sent', 'discarded', 'failed', 'skipped')) = 9
    AND (SELECT count(*) FROM public.sdr_actions a WHERE a.enrollment_id = e.id) = 6;
  IF coalesce(array_length(v_conv, 1), 0) <> 1 THEN
    INSERT INTO migration_private.control_events (control, event, detail)
    VALUES ('transfer', 'manifest_refused_profile', jsonb_build_object(
      'matches', coalesce(array_length(v_conv, 1), 0)));
    RETURN jsonb_build_object('ok', false, 'reason', 'profile_must_match_exactly_one',
      'matches', coalesce(array_length(v_conv, 1), 0));
  END IF;
  SELECT x.sdr_enrollment_id, x.workspace_id INTO v_enr, v_ws
  FROM public.whatsapp_conversations x WHERE x.id = v_conv[1];
  INSERT INTO migration_private.transfer_manifest (table_name, row_id, row_sha256)
  SELECT s.t, s.id, encode(sha256(convert_to(s.txt, 'UTF8')), 'hex') FROM (
    SELECT 'whatsapp_conversations'::text AS t, x.id, to_jsonb(x)::text AS txt
      FROM public.whatsapp_conversations x WHERE x.id = v_conv[1]
    UNION ALL SELECT 'whatsapp_messages', x.id, to_jsonb(x)::text
      FROM public.whatsapp_messages x WHERE x.conversation_id = v_conv[1]
    UNION ALL SELECT 'sdr_enrollments', x.id, to_jsonb(x)::text
      FROM public.sdr_enrollments x WHERE x.id = v_enr
    UNION ALL SELECT 'sdr_turn_jobs', x.id, to_jsonb(x)::text
      FROM public.sdr_turn_jobs x WHERE x.enrollment_id = v_enr
    UNION ALL SELECT 'sdr_actions', x.id, to_jsonb(x)::text
      FROM public.sdr_actions x WHERE x.enrollment_id = v_enr
    UNION ALL SELECT 'workspaces', x.id, to_jsonb(x)::text
      FROM public.workspaces x WHERE x.id = v_ws
  ) s;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 32 OR migration_private.transfer_snapshot() IS NULL THEN
    RAISE EXCEPTION 'migration_p2: manifest shape changed while sealing' USING ERRCODE = 'P0001';
  END IF;
  SELECT encode(sha256(convert_to(string_agg(m.table_name || ':' || m.row_id::text || ':' || m.row_sha256,
           E'\n' ORDER BY m.table_name, m.row_id), 'UTF8')), 'hex')
  INTO v_digest FROM migration_private.transfer_manifest m;
  UPDATE migration_private.transfer_control
  SET manifest_digest = v_digest, manifest_sealed_at = pg_catalog.clock_timestamp();
  INSERT INTO migration_private.control_events (control, event, detail)
  VALUES ('transfer', 'manifest_sealed', jsonb_build_object('rows', v_rows));
  RETURN jsonb_build_object('ok', true, 'rows', v_rows, 'manifest_digest', v_digest);
END $$;

-- One statement = one snapshot: every manifest row must still exist with the
-- sealed hash and no extra row may have joined the conversation graph.
CREATE FUNCTION migration_private.transfer_snapshot() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH m AS (SELECT * FROM migration_private.transfer_manifest),
  conv AS (SELECT row_id FROM m WHERE table_name = 'whatsapp_conversations'),
  enr AS (SELECT row_id FROM m WHERE table_name = 'sdr_enrollments'),
  cur AS (
    SELECT 'whatsapp_conversations'::text AS t, x.id, to_jsonb(x)::text AS txt
      FROM public.whatsapp_conversations x WHERE x.id IN (SELECT row_id FROM conv)
    UNION ALL SELECT 'whatsapp_messages', x.id, to_jsonb(x)::text
      FROM public.whatsapp_messages x WHERE x.conversation_id IN (SELECT row_id FROM conv)
    UNION ALL SELECT 'sdr_enrollments', x.id, to_jsonb(x)::text
      FROM public.sdr_enrollments x WHERE x.id IN (SELECT row_id FROM enr)
    UNION ALL SELECT 'sdr_turn_jobs', x.id, to_jsonb(x)::text
      FROM public.sdr_turn_jobs x WHERE x.enrollment_id IN (SELECT row_id FROM enr)
    UNION ALL SELECT 'sdr_actions', x.id, to_jsonb(x)::text
      FROM public.sdr_actions x WHERE x.enrollment_id IN (SELECT row_id FROM enr)
    UNION ALL SELECT 'workspaces', x.id, to_jsonb(x)::text
      FROM public.workspaces x
      WHERE x.id IN (SELECT row_id FROM m WHERE table_name = 'workspaces')
  ),
  j AS (
    SELECT coalesce(m.table_name, cur.t) AS t, coalesce(m.row_id, cur.id) AS id,
           m.row_sha256, cur.txt,
           (m.row_id IS NOT NULL AND cur.id IS NOT NULL
            AND encode(sha256(convert_to(cur.txt, 'UTF8')), 'hex') = m.row_sha256) AS ok
    FROM m FULL JOIN cur ON cur.t = m.table_name AND cur.id = m.row_id
  )
  SELECT CASE WHEN count(*) = 32 AND bool_and(j.ok)
      AND count(*) FILTER (WHERE j.t = 'whatsapp_conversations') = 1
      AND count(*) FILTER (WHERE j.t = 'whatsapp_messages') = 14
      AND count(*) FILTER (WHERE j.t = 'sdr_enrollments') = 1
      AND count(*) FILTER (WHERE j.t = 'sdr_turn_jobs') = 9
      AND count(*) FILTER (WHERE j.t = 'sdr_actions') = 6
      AND count(*) FILTER (WHERE j.t = 'workspaces') = 1
    THEN jsonb_agg(jsonb_build_object('table', j.t, 'id', j.id, 'sha256', j.row_sha256,
           'row_text', j.txt) ORDER BY j.t, j.id)
    END
  FROM j;
$$;

CREATE FUNCTION migration_private.transfer_arm(p_minutes integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE c migration_private.transfer_control%ROWTYPE; v_until timestamptz;
BEGIN
  SELECT * INTO c FROM migration_private.transfer_control FOR UPDATE;
  IF c.manifest_digest IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'manifest_not_sealed');
  END IF;
  IF p_minutes IS NULL OR p_minutes < 1 OR p_minutes > 15 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'window_must_be_1_to_15_minutes');
  END IF;
  IF EXISTS (SELECT 1 FROM migration_private.transfer_attempts a
             WHERE a.manifest_digest = c.manifest_digest AND a.state = 'accepted') THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'already_accepted');
  END IF;
  v_until := pg_catalog.clock_timestamp() + make_interval(mins => p_minutes);
  UPDATE migration_private.transfer_control SET enabled = true, armed_until = v_until;
  INSERT INTO migration_private.control_events (control, event, detail)
  VALUES ('transfer', 'armed', jsonb_build_object('minutes', p_minutes));
  RETURN jsonb_build_object('ok', true, 'armed_until', v_until);
END $$;

CREATE FUNCTION migration_private.transfer_disarm() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE migration_private.transfer_control SET enabled = false, armed_until = NULL;
  INSERT INTO migration_private.control_events (control, event) VALUES ('transfer', 'disarmed');
  RETURN jsonb_build_object('ok', true);
END $$;

-- Rollback of the preparation only: forgets the manifest. Refused once the
-- destination has accepted it or while an attempt has no recorded outcome.
CREATE FUNCTION migration_private.transfer_reset() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE c migration_private.transfer_control%ROWTYPE;
BEGIN
  SELECT * INTO c FROM migration_private.transfer_control FOR UPDATE;
  IF EXISTS (SELECT 1 FROM migration_private.transfer_attempts a
             WHERE a.state IN ('claimed', 'uncertain', 'accepted')) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'attempt_open_or_accepted');
  END IF;
  DELETE FROM migration_private.transfer_manifest WHERE table_name IS NOT NULL;
  UPDATE migration_private.transfer_control
  SET enabled = false, armed_until = NULL, manifest_digest = NULL, manifest_sealed_at = NULL;
  INSERT INTO migration_private.control_events (control, event) VALUES ('transfer', 'reset');
  RETURN jsonb_build_object('ok', true);
END $$;

-- Operator resolution of an attempt whose outcome is unknown, after checking
-- the destination by its own means. Allows one more armed attempt.
CREATE FUNCTION migration_private.transfer_resolve_uncertain(p_transfer uuid, p_state text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_state IS NULL OR p_state NOT IN ('accepted', 'failed') THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'state_must_be_accepted_or_failed');
  END IF;
  UPDATE migration_private.transfer_attempts
  SET state = p_state, finished_at = coalesce(finished_at, pg_catalog.clock_timestamp())
  WHERE id = p_transfer AND state IN ('claimed', 'uncertain');
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'attempt_not_open'); END IF;
  INSERT INTO migration_private.control_events (control, event, detail)
  VALUES ('transfer', 'attempt_resolved', jsonb_build_object('transfer_id', p_transfer, 'state', p_state));
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE FUNCTION migration_private.transfer_state() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'enabled', c.enabled,
    'armed', (c.enabled AND c.armed_until IS NOT NULL AND clock_timestamp() < c.armed_until),
    'armed_until', c.armed_until,
    'manifest_sealed_at', c.manifest_sealed_at,
    'manifest_digest', c.manifest_digest,
    'manifest_rows', coalesce((SELECT jsonb_object_agg(s.table_name, s.n) FROM (
        SELECT m.table_name, count(*) AS n FROM migration_private.transfer_manifest m
        GROUP BY m.table_name) s), '{}'::jsonb),
    'manifest_still_valid', CASE WHEN c.manifest_digest IS NULL THEN NULL
        ELSE migration_private.transfer_snapshot() IS NOT NULL END,
    'attempts', coalesce((SELECT jsonb_agg(jsonb_build_object('transfer_id', a.id, 'state', a.state,
        'claimed_at', a.claimed_at, 'finished_at', a.finished_at, 'http_status', a.http_status,
        'barrier_state', a.barrier_state) ORDER BY a.claimed_at DESC)
        FROM migration_private.transfer_attempts a), '[]'::jsonb),
    'recent_events', coalesce((SELECT jsonb_agg(jsonb_build_object('at', e.at, 'event', e.event,
        'detail', e.detail) ORDER BY e.id DESC) FROM (
        SELECT * FROM migration_private.control_events x WHERE x.control = 'transfer'
        ORDER BY x.id DESC LIMIT 15) e), '[]'::jsonb))
  FROM migration_private.transfer_control c;
$$;

-- One armed window = at most one attempt. The payload leaves the database
-- only here, to the server, and only when every hash still matches.
CREATE FUNCTION public.migration_p2_transfer_claim() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  c migration_private.transfer_control%ROWTYPE; b migration_private.write_barrier%ROWTYPE;
  v_now timestamptz; v_rows jsonb; v_id uuid; v_barrier text;
BEGIN
  SELECT * INTO c FROM migration_private.transfer_control FOR UPDATE;
  v_now := pg_catalog.clock_timestamp();
  IF NOT c.enabled OR c.armed_until IS NULL OR v_now >= c.armed_until
     OR c.manifest_digest IS NULL THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'not_armed');
  END IF;
  UPDATE migration_private.transfer_control SET armed_until = NULL;
  IF EXISTS (SELECT 1 FROM migration_private.transfer_attempts a
             WHERE a.manifest_digest = c.manifest_digest AND a.state = 'accepted') THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'already_accepted');
  END IF;
  IF EXISTS (SELECT 1 FROM migration_private.transfer_attempts a
             WHERE a.state IN ('claimed', 'uncertain')) THEN
    INSERT INTO migration_private.control_events (control, event)
    VALUES ('transfer', 'claim_refused_unresolved_attempt');
    RETURN jsonb_build_object('claimed', false, 'reason', 'unresolved_attempt');
  END IF;
  v_rows := migration_private.transfer_snapshot();
  IF v_rows IS NULL THEN
    INSERT INTO migration_private.control_events (control, event)
    VALUES ('transfer', 'claim_refused_manifest_mismatch');
    RETURN jsonb_build_object('claimed', false, 'reason', 'manifest_mismatch');
  END IF;
  SELECT * INTO b FROM migration_private.write_barrier;
  v_barrier := CASE WHEN b.state = 'open' OR v_now >= b.expires_at THEN 'open' ELSE b.state END;
  INSERT INTO migration_private.transfer_attempts
    (manifest_digest, barrier_state, claimed_at, expires_at)
  VALUES (c.manifest_digest, v_barrier, v_now, v_now + interval '5 minutes')
  RETURNING id INTO v_id;
  INSERT INTO migration_private.control_events (control, event, detail)
  VALUES ('transfer', 'claimed', jsonb_build_object('transfer_id', v_id));
  RETURN jsonb_build_object('claimed', true, 'transfer_id', v_id,
    'manifest_digest', c.manifest_digest,
    'issued_at', floor(extract(epoch FROM v_now))::bigint,
    'expires_at', floor(extract(epoch FROM v_now))::bigint + 300,
    'rows', v_rows);
END $$;

CREATE FUNCTION public.migration_p2_transfer_receipt(
  p_transfer uuid, p_state text, p_http_status integer, p_receipt_digest text
) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_state IS NULL OR p_state NOT IN ('accepted', 'rejected', 'failed', 'uncertain')
     OR (p_receipt_digest IS NOT NULL AND p_receipt_digest !~ '^[0-9a-f]{64}$')
     OR (p_state = 'accepted' AND p_receipt_digest IS NULL) THEN
    RETURN false;
  END IF;
  UPDATE migration_private.transfer_attempts
  SET state = p_state, finished_at = pg_catalog.clock_timestamp(),
      http_status = p_http_status, receipt_digest = p_receipt_digest
  WHERE id = p_transfer AND state = 'claimed';
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO migration_private.control_events (control, event, detail)
  VALUES ('transfer', 'receipt_' || p_state, jsonb_build_object('transfer_id', p_transfer));
  RETURN true;
END $$;

-- ----------------------------------------------------------------- grants
REVOKE ALL ON ALL TABLES IN SCHEMA migration_private FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA migration_private FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION migration_private.gate_open() TO anon, authenticated;

REVOKE ALL ON FUNCTION public.migration_p2_admit(text, text, text, text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.migration_p2_complete(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.migration_p2_job_begin(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.migration_p2_gate() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.migration_p2_transfer_claim() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.migration_p2_transfer_receipt(uuid, text, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.migration_p2_admit(text, text, text, text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.migration_p2_complete(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.migration_p2_job_begin(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.migration_p2_gate() TO service_role;
GRANT EXECUTE ON FUNCTION public.migration_p2_transfer_claim() TO service_role;
GRANT EXECUTE ON FUNCTION public.migration_p2_transfer_receipt(uuid, text, integer, text) TO service_role;