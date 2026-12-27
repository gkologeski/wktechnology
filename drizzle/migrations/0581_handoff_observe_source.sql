-- Install only in one transaction. No modification of managed schemas.
-- Origin remains primary. No change of authority during installation.
SET LOCAL lock_timeout='800ms';
SET LOCAL statement_timeout='35s';
SET LOCAL search_path=pg_catalog;
CREATE SCHEMA techerp_handoff26;
REVOKE ALL ON SCHEMA techerp_handoff26 FROM PUBLIC, anon, authenticated, service_role;
CREATE TABLE techerp_handoff26.state (
 singleton boolean PRIMARY KEY CHECK(singleton), pair uuid NOT NULL CHECK(pair='76b03ef1-b805-435b-bf69-ee05606e8089'),
 site text NOT NULL CHECK(site='source'), seq bigint NOT NULL CHECK(seq>=0),
 phase text NOT NULL CHECK(phase IN ('primary','prepared','sealed','frozen','released')),
 turn bigint NOT NULL CHECK(turn>=0), xid xid8 NOT NULL,
 stamp uuid NOT NULL, evidence text, peer_stamp uuid
);
CREATE TABLE techerp_handoff26.log (
 seq bigint PRIMARY KEY, phase text NOT NULL, turn bigint NOT NULL,
 stamp uuid NOT NULL UNIQUE, peer_stamp uuid, evidence text,
 xid xid8 UNIQUE NOT NULL, actor name NOT NULL DEFAULT session_user,
 at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX accepted_once ON techerp_handoff26.log(peer_stamp) WHERE phase='primary' AND peer_stamp IS NOT NULL;
CREATE VIEW techerp_handoff26.scope AS select n.nspname,c.relname,c.oid,c.relowner,c.relispartition from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind in ('r','p') and c.relpersistence='p' and n.nspname in ('public','techerp_api','sales_private','techerp_offers','services_private','techerp_scheduling','member_person_private','operational_schedule_private','purchase_allocations_private','operational_execution_private','finance_reconciliation_private','hiring_lifecycle_draft_20261105','purchase_regularization_private');
CREATE FUNCTION techerp_handoff26.guard() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE p text;
BEGIN
 SELECT phase INTO STRICT p FROM techerp_handoff26.state WHERE singleton FOR SHARE;
 IF p NOT IN ('prepared','primary') THEN
  RAISE EXCEPTION 'maintenance write closed' USING ERRCODE='55000';
 END IF;
 RETURN NULL;
END $$;
CREATE FUNCTION techerp_handoff26.verify_scope(installed boolean) RETURNS int
 LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE n int; s text; bad int; t int;
BEGIN
 SELECT count(*),encode(sha256(convert_to(string_agg(format('%I.%I',nspname,relname),E'\n' order by nspname collate "C",relname collate "C"),'UTF8')),'hex'),count(*) filter(where relispartition OR NOT pg_has_role(relowner,'USAGE') OR NOT has_table_privilege(oid,'TRIGGER'))
 INTO n,s,bad FROM techerp_handoff26.scope;
 IF n<>650 OR s IS DISTINCT FROM '87c6c575594e401d525dadf7e724b95c3e574fe8348ac0dfa0257889bed772c8' OR bad<>0 THEN
  RAISE EXCEPTION 'scope drift' USING ERRCODE='55000'; END IF;
 IF installed THEN
  SELECT count(*) INTO t FROM pg_trigger g JOIN techerp_handoff26.scope c ON g.tgrelid=c.oid
   WHERE g.tgname='a00_techerp_handoff26' AND g.tgenabled='A' AND g.tgtype=62
    AND NOT g.tgisinternal AND g.tgqual IS NULL AND g.tgnargs=0
    AND g.tgfoid='techerp_handoff26.guard()'::regprocedure;
  IF t<>n THEN RAISE EXCEPTION 'guard drift' USING ERRCODE='55000'; END IF;
 END IF;
 RETURN n;
END $$;
INSERT INTO techerp_handoff26.state VALUES(true,'76b03ef1-b805-435b-bf69-ee05606e8089','source',0,'primary',0,pg_current_xact_id(),gen_random_uuid(),NULL,NULL);
INSERT INTO techerp_handoff26.log(seq,phase,turn,stamp,xid) SELECT seq,phase,turn,stamp,xid FROM techerp_handoff26.state;
-- Operator only. No grants to application identities. Never infer a peer
-- receipt from a timer. The separate coordinator must witness a committed peer.
CREATE FUNCTION techerp_handoff26.step(run uuid, local_stamp uuid, expected bigint, op text, peer uuid, proof text)
RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE a techerp_handoff26.state%ROWTYPE; dest text; next_turn bigint;
BEGIN
 SELECT * INTO STRICT a FROM techerp_handoff26.state WHERE singleton FOR UPDATE NOWAIT;
 IF run IS DISTINCT FROM a.pair OR local_stamp IS DISTINCT FROM a.stamp OR expected IS DISTINCT FROM a.seq
 OR a.xid=pg_current_xact_id() OR proof IS NULL OR proof !~ '^[a-f0-9]{64}$' THEN
  RAISE EXCEPTION 'stale or missing evidence' USING ERRCODE='55000'; END IF;
 PERFORM techerp_handoff26.verify_scope(true);
 next_turn:=a.turn;
 IF a.phase='prepared' AND a.site='target' AND op='seal' AND peer IS NULL THEN dest:='sealed';
 ELSIF a.phase='primary' AND op='freeze' AND peer IS NULL THEN dest:='frozen';
 ELSIF a.phase='frozen' AND op='abort' AND peer IS NULL THEN dest:='primary';
 ELSIF a.phase='frozen' AND op='release' AND peer IS NOT NULL THEN dest:='released'; next_turn:=a.turn+1;
 ELSIF a.phase IN ('sealed','released') AND op='accept' AND peer IS NOT NULL THEN
  dest:='primary'; next_turn:=a.turn+1;
 ELSE RAISE EXCEPTION 'invalid transition' USING ERRCODE='55000'; END IF;
 UPDATE techerp_handoff26.state SET seq=a.seq+1,phase=dest,turn=next_turn,stamp=gen_random_uuid(),
  xid=pg_current_xact_id(),peer_stamp=peer,evidence=proof WHERE singleton RETURNING * INTO STRICT a;
 INSERT INTO techerp_handoff26.log(seq,phase,turn,stamp,peer_stamp,xid,evidence)
 VALUES(a.seq,a.phase,a.turn,a.stamp,a.peer_stamp,a.xid,a.evidence);
 RETURN a.seq;
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA techerp_handoff26 FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON ALL TABLES IN SCHEMA techerp_handoff26 FROM PUBLIC,anon,authenticated,service_role;
DO $$
DECLARE r record;
BEGIN
 PERFORM techerp_handoff26.verify_scope(false);
 FOR r IN SELECT oid::regclass rel FROM techerp_handoff26.scope ORDER BY oid LOOP
  EXECUTE format('CREATE TRIGGER a00_techerp_handoff26 BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION techerp_handoff26.guard()',r.rel);
  EXECUTE format('ALTER TABLE %s ENABLE ALWAYS TRIGGER a00_techerp_handoff26',r.rel);
 END LOOP;
 PERFORM techerp_handoff26.verify_scope(true);
END $$;

-- Observe managed tables strictly read-only. This is not logical decoding.
-- No URL, email, token, path, metadata payload or physical content stored.
SET LOCAL lock_timeout='800ms';
SET LOCAL statement_timeout='12s';
SET LOCAL search_path=pg_catalog;
CREATE SCHEMA techerp_watch26;
REVOKE ALL ON SCHEMA techerp_watch26 FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE techerp_watch26.control (
 single boolean PRIMARY KEY CHECK(single), started_at timestamptz, end_at timestamptz NOT NULL,
 stopped text CHECK(stopped IN ('end','operator','size'))
);
INSERT INTO techerp_watch26.control VALUES(true,NULL,least(now()+interval '96 hours','2026-12-30T19:04:00Z'),NULL);
CREATE TABLE techerp_watch26.samples(
 ts timestamptz PRIMARY KEY, inventory text NOT NULL, counters text NOT NULL,
 reset_at timestamptz, n_tables integer NOT NULL, multipart bigint NOT NULL, n_keys bigint NOT NULL,
 n_delta bigint NOT NULL, flags text[] NOT NULL
);
CREATE TABLE techerp_watch26.versions(
 kind text NOT NULL, key_hash bytea NOT NULL CHECK(octet_length(key_hash)=32),
 ts timestamptz NOT NULL REFERENCES techerp_watch26.samples(ts) DEFERRABLE INITIALLY DEFERRED,
 version_hash bytea CHECK(octet_length(version_hash)=32),
 op text NOT NULL CHECK(op IN ('baseline','added','replaced','missing')),
 PRIMARY KEY(kind,key_hash,ts)
);
CREATE FUNCTION techerp_watch26.capture() RETURNS integer
 LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET timezone='UTC' SET jit=off AS $watch$
DECLARE
 p techerp_watch26.samples%ROWTYPE; ctl techerp_watch26.control%ROWTYPE;
 stamp timestamptz:=statement_timestamp(); stop_reason text; n int; sz bigint;
BEGIN
 SELECT * INTO STRICT ctl FROM techerp_watch26.control WHERE single FOR UPDATE NOWAIT;
 IF ctl.stopped IS NOT NULL THEN RETURN -1; END IF;
 IF ctl.started_at IS NULL OR ctl.started_at>stamp THEN RETURN -2; END IF;
 SELECT sum(pg_total_relation_size(c.oid)) INTO sz FROM pg_class c
 WHERE c.relnamespace='techerp_watch26'::regnamespace AND c.relkind='r';
 IF clock_timestamp()>=ctl.end_at THEN stop_reason:='end';
 ELSIF sz>16777216 THEN stop_reason:='size'; END IF;
 IF stop_reason IS NOT NULL THEN
  UPDATE techerp_watch26.control SET stopped=stop_reason WHERE single;
  RETURN -1;
 END IF;
 SELECT * INTO p FROM techerp_watch26.samples ORDER BY ts DESC LIMIT 1;
 IF p.ts IS NOT NULL AND p.ts>=stamp THEN RAISE EXCEPTION 'sample out of sequence'; END IF;
 WITH records AS (
 
select 'users' kind,id::text k,jsonb_build_array(created_at,updated_at,deleted_at,banned_until,email_confirmed_at,phone_confirmed_at,last_sign_in_at,role,is_sso_user,is_anonymous) v from auth.users
union all select 'identities',id::text,jsonb_build_array(user_id,provider,created_at,updated_at,last_sign_in_at) from auth.identities
union all select 'sessions',id::text,jsonb_build_array(user_id,created_at,updated_at,refreshed_at,not_after) from auth.sessions
union all select 'objects',jsonb_build_array(bucket_id,name)::text,jsonb_build_array(id,version,metadata->>'eTag',metadata->>'size',updated_at) from storage.objects

union all select 'buckets',id::text,jsonb_build_array(updated_at,public,file_size_limit,allowed_mime_types) from storage.buckets
union all select 'multipart',id::text,jsonb_build_array(bucket_id,key,version,created_at,in_progress_size) from storage.s3_multipart_uploads
union all select 'parts',id::text,jsonb_build_array(upload_id,part_number,version,size,etag,created_at) from storage.s3_multipart_uploads_parts
 ), cur AS MATERIALIZED(
    SELECT kind,sha256(convert_to(k,'UTF8')) key_hash,sha256(convert_to(v::text,'UTF8')) version_hash FROM records
 ), last_seen AS (
    SELECT DISTINCT ON(kind,key_hash) kind,key_hash,version_hash FROM techerp_watch26.versions ORDER BY kind,key_hash,ts DESC
 ), marks AS (
   INSERT INTO techerp_watch26.versions(kind,key_hash,ts,version_hash,op)
    SELECT coalesce(c.kind,l.kind),coalesce(c.key_hash,l.key_hash),stamp,c.version_hash,
      CASE WHEN p.ts IS NULL THEN 'baseline' WHEN c.key_hash IS NULL THEN 'missing'
           WHEN l.version_hash IS NULL THEN 'added' ELSE 'replaced' END
    FROM cur c FULL JOIN last_seen l USING(kind,key_hash) WHERE c.version_hash IS DISTINCT FROM l.version_hash
   RETURNING 1
 ), meta AS (
   SELECT (SELECT count(*) FROM marks) changes,
    (SELECT count(*) FROM cur) keys_now,
    (SELECT count(*) FROM storage.s3_multipart_uploads) mp,
    (SELECT stats_reset FROM pg_stat_database WHERE datname=current_database()) reset,
    (SELECT encode(sha256(convert_to(coalesce(string_agg(kind||encode(key_hash,'hex')||encode(version_hash,'hex'),'' ORDER BY kind,key_hash),''),'UTF8')),'hex') FROM cur) inv,
    count(*) nt,encode(sha256(convert_to(coalesce(string_agg(concat_ws(':',relid,n_tup_ins,n_tup_upd,n_tup_del),',' ORDER BY relid),''),'UTF8')),'hex') stats
    FROM pg_stat_user_tables WHERE schemaname IN ('auth','storage')
 )
 INSERT INTO techerp_watch26.samples
 SELECT stamp,inv,stats,reset,nt,mp,keys_now,changes,
  array_remove(ARRAY[
    CASE WHEN p.ts IS NULL THEN 'baseline' END,
    CASE WHEN nt<>37 OR current_setting('track_counts')<>'on' THEN 'counter_coverage' END,
    CASE WHEN stamp-p.ts>interval '90 seconds' THEN 'gap' END,
    CASE WHEN p.ts IS NOT NULL AND reset IS DISTINCT FROM p.reset_at THEN 'counter_reset' END,
    CASE WHEN p.ts IS NOT NULL AND p.counters<>stats THEN 'review_dml' END,
    CASE WHEN p.ts IS NOT NULL AND changes<>0 THEN 'reconcile' END,
    CASE WHEN mp<>0 THEN 'multipart' END
  ],NULL) FROM meta RETURNING n_delta INTO STRICT n;
 RETURN n;
END $watch$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA techerp_watch26 FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON ALL TABLES IN SCHEMA techerp_watch26 FROM PUBLIC,anon,authenticated,service_role;