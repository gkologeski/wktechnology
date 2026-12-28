SET LOCAL lock_timeout='500ms';
DO $guard$
BEGIN
 IF to_regclass('techerp_handoff26.state') IS NULL THEN RETURN; END IF;
 IF NOT EXISTS(SELECT FROM techerp_handoff26.state WHERE singleton AND site='source' AND pair='76b03ef1-b805-435b-bf69-ee05606e8089') THEN RETURN; END IF;
 IF current_user <> 'postgres' OR NOT pg_try_advisory_xact_lock(852261036) OR NOT EXISTS(SELECT FROM techerp_handoff26.state WHERE singleton AND site='source' AND phase='primary' AND seq=0 AND pair='76b03ef1-b805-435b-bf69-ee05606e8089') OR EXISTS(SELECT FROM cron.job WHERE jobname LIKE 'techerp-recover36-%') OR encode(sha256(convert_to(pg_get_functiondef('migration_private.recover36_v63(bigint,bigint)'::regprocedure),'UTF8')),'hex') IS DISTINCT FROM '736e235a2a4378325c6be18e9327e47cf764567663023f3201a88f821781a187' THEN RAISE EXCEPTION 'unexpected baseline'; END IF;
EXECUTE $ddl$CREATE FUNCTION migration_private.recover36_v82(x bigint, d bigint)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE e jsonb := '{"42":"043d4a347c74601f228309e7649613beb065bd8b62af377a735dbb4f8114c5d5","56":"17ffea583f0c0130aaad1b846ea1ab7b0628808994479cb604d891fbf0a2fd02","58":"487d83bd419f6ab095a2f9d7c75269d1f32ff97c18abcb7c5bf4d4dcdeb19973","100":"ad76bf4b3e556fe9636d6b61de79349789e324846206fa571421da4c3443f4dc","103":"19117eadebec50421a1a912263d1ea88c4dd9f7985176a24596c628a3dca00b6","151":"cc5da4a28bb64ee376ff502dc865cb624f502023fc61138a745647f1b225a73e","210":"2a18e638fcf2ff2c3f0134b7dc29e7f2123f1baebc9efd1cd5e9c30fc5d9e499","211":"8b1417411cf85ba34e025a734ba9bd1b42498547490902ceaef14797dfe35eef","217":"0e198438d2659f30132cc0c098a036512c3d155a4d198913e0fd800798def23f","290":"3e2e3451096896728552e92a5fa45648c39cfae189b66b5dc9c642af38728351","291":"3dfde7010087b833361e7a9bba0ebef83f1d8f68e5fa5ecc229a72a1a8bd7aff","292":"6e468f484fc9323fdea00733e051844db24f8d63d6264a87d0e9f74d37982bda","303":"07043e0d73a2ecb5b5d298b7c430e2502881aa81e94b034016042e313744dc64","304":"b13b6a8e0035f8b7182ba6476954c638d568bb415e1aad0f9b243ee95070dfd6","305":"890788b314447679541af91d4e1a24a37f83699ed2399c653758a86de69cb500","306":"f112b26359feefbdbca354ecdb5baa35db9582740d4c9fe45ccf90b308507d1c","307":"bd283f0e0d43eec6501c95633e7c8742626f07c5fcf6f1c4d53200459d1d5fb7","308":"0fa733c57598ec110034e88ae794c13a139c1c7eb5d60c25f95772b26b201c24","309":"2664f9e301a65ea64faa0d49e1268f0475026cae201e7b241c166f2b0301cbd2","310":"ce18aee437239c119bb3ca6fae950e0f491c3749d2e76829574c810fa5f4d7bc","311":"dc8239d81620d69472fde3a67c66ed8fdb006854d8f7de82630a2c434e70232b","312":"f9dcca7583ad934b39f0db5e9260edf8350cd034b0ffa19ae2de345339eb0981","313":"10dc2953779359d84c2dd18a5bfce148627cbb4b9cd9b63372fee26b6287345c","314":"3ef18516065410bd770ce4654af62de5203a9b5535c5b1ab726614416d106bea","315":"32465ff4349c63be83f5837e45ca5625177575b2239d55fbd6d8edd0c15bbd46","316":"d5fd54bcb4b1f0d1cd2a52e4c0c771bbcef8042009cae7391553ebf7b1b449cb","336":"b1ebb60e19795f5e41cc1706ccb9858c4ac024e8c054ba652e660447dd1209b4","363":"3a14ad70e4e90907b3e22ce2b00cef71ca5922539275663421d4b7b8b23afe34","364":"18750019090b61e4de760aa8cff4d913483184b3082be0d554fdee231ee5db95","365":"1d0e1941a8c6906ec4335f460fbbe145bf5d034d5895bf4c2fe71dd88c3ab554","367":"7e90a5877056f5d83133fb48da4e79b6ea06e45342a3b831ebf4e9ae683b94cf","368":"8380ea9c109d6a3323b254cea4f4c32cfb7e965a0408dd206cf53cb735de709b","370":"b6bb494738b9a91be60ad36f80481efb3932bf5fc873e1e2c785dbfabe392e1b","371":"08d01506bfb19a817988ad0e685b70583c80c934e6f52d13476d6828a6e62f2a","372":"0f82741ae246654dc10eabb9d17edf39dd7d0a7e7c04c55cfb866b5a4f87170a","373":"db043a345c2262d551d85477bc99533dcd6dcf2d97437027dffd4d5731c88074"}';
 j bigint; ownver text:=(x % 4294967296)::text; selfname text:='techerp-recover36-'||x::text; cid bigint;
BEGIN
 IF current_setting('transaction_isolation') <> 'serializable' OR NOT pg_try_advisory_xact_lock(852261036) THEN RAISE EXCEPTION 'serializable required'; END IF;
 PERFORM set_config('lock_timeout','500ms',true);
   IF NOT pg_catalog.pg_try_advisory_xact_lock_shared(7202612240576) THEN
     RAISE EXCEPTION 'maintenance transition in progress';
   END IF;
   PERFORM 1 FROM techerp_handoff26.state a
    WHERE a.singleton AND a.site='source' AND a.phase='primary' AND a.seq=0 AND a.turn=0
      AND a.pair='76b03ef1-b805-435b-bf69-ee05606e8089' AND a.peer_stamp IS NULL
      AND EXISTS (SELECT FROM techerp_handoff26.log b WHERE b.seq=0 AND b.turn=a.turn
        AND b.phase=a.phase AND b.xid=a.xid AND b.stamp=a.stamp AND b.peer_stamp IS NULL)
      AND NOT EXISTS (SELECT FROM techerp_handoff26.log b WHERE b.seq<>0)
    FOR SHARE OF a NOWAIT;
   IF NOT FOUND THEN RAISE EXCEPTION 'source authority unconfirmed'; END IF;
   PERFORM 1 FROM migration_private.write_barrier WHERE singleton AND state='open' AND version=0 FOR SHARE NOWAIT;
   IF NOT FOUND THEN RAISE EXCEPTION 'barrier changed'; END IF;
   PERFORM 1 FROM migration_private.p2_fence WHERE singleton AND ((until_at IS NULL AND barrier_version IS NULL) OR (xmin::text=ownver AND until_at=to_timestamp(d) AND barrier_version=0)) FOR UPDATE NOWAIT;
   IF NOT FOUND THEN RAISE EXCEPTION 'fence changed'; END IF;
   PERFORM 1 FROM migration_private.transfer_control WHERE singleton AND enabled IS FALSE AND armed_until IS NULL FOR SHARE NOWAIT;
   IF NOT FOUND THEN RAISE EXCEPTION 'transfer not confirmed idle'; END IF;

 IF EXISTS(SELECT FROM migration_private.p2_fence WHERE singleton AND until_at IS NULL) AND (SELECT count(*) FROM cron.job WHERE active AND username=current_user AND database=current_database() AND e->>jobid::text=encode(sha256(convert_to(jsonb_build_array(jobid,jobname,schedule,command,database,username,nodename,nodeport)::text,'UTF8')),'hex'))=36 AND (SELECT count(*) FROM cron.job)=37 THEN RETURN 'idle36'; END IF;
 SELECT jobid INTO STRICT cid FROM cron.job WHERE username=current_user AND database=current_database() AND active AND schedule='5 seconds' AND jobname=selfname AND xmin::text=ownver AND command=format('BEGIN ISOLATION LEVEL SERIALIZABLE; SELECT migration_private.recover36_v82(%s,%s); COMMIT;',x,d);
 IF clock_timestamp()<to_timestamp(d) THEN RETURN 'waiting'; END IF;
 IF (SELECT count(*) FROM cron.job)<>38 OR NOT EXISTS(SELECT FROM cron.job WHERE jobid=378 AND active AND username=current_user AND database=current_database() AND xmin::text='32980979') THEN RAISE EXCEPTION 'inventory drift'; END IF;
   FOR j IN SELECT jobid FROM cron.job WHERE username=current_user AND database=current_database() AND NOT active
       AND jobid<>378 AND xmin::text=ownver AND e->>jobid::text=encode(sha256(convert_to(jsonb_build_array(jobid,jobname,schedule,command,database,username,nodename,nodeport)::text,'UTF8')),'hex') ORDER BY jobid LOOP
     PERFORM cron.alter_job(j,active=>true);
     IF NOT EXISTS(SELECT 1 FROM cron.job WHERE jobid=j AND username=current_user AND active AND e->>jobid::text=encode(sha256(convert_to(jsonb_build_array(jobid,jobname,schedule,command,database,username,nodename,nodeport)::text,'UTF8')),'hex'))
       THEN RAISE EXCEPTION 'concurrent edit'; END IF;
   END LOOP;
   IF (SELECT count(*) FROM cron.job WHERE username=current_user AND database=current_database() AND active AND e->>jobid::text=encode(sha256(convert_to(jsonb_build_array(jobid,jobname,schedule,command,database,username,nodename,nodeport)::text,'UTF8')),'hex'))=36 THEN
     UPDATE migration_private.p2_fence SET until_at=NULL, barrier_version=NULL WHERE singleton AND xmin::text=ownver AND until_at=to_timestamp(d) AND barrier_version=0 AND until_at<=clock_timestamp();
   IF NOT FOUND AND NOT EXISTS(SELECT FROM migration_private.p2_fence WHERE singleton AND until_at IS NULL AND barrier_version IS NULL) THEN RAISE EXCEPTION 'foreign fence'; END IF;
   IF cron.unschedule(cid) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'controller retirement failed'; END IF;
     IF EXISTS(SELECT FROM cron.job WHERE jobid=cid OR jobname=selfname) THEN RAISE EXCEPTION 'controller still present'; END IF;
   ELSE
     RETURN 'conflict';
   END IF;

 RETURN 'restored';
END $function$
;
CREATE FUNCTION migration_private.arm36_v82(seconds integer) RETURNS bigint LANGUAGE plpgsql SET search_path TO pg_catalog,pg_temp AS $arm$
DECLARE x bigint:=txid_current(); d bigint:=floor(extract(epoch from clock_timestamp()))::bigint+seconds; j bigint; cid bigint;
BEGIN
IF (SELECT count(*) FROM migration_private.writers)<>13 OR EXISTS(SELECT FROM migration_private.writers WHERE coverage IS DISTINCT FROM 'ledger') THEN RAISE EXCEPTION 'not drained'; END IF;
IF seconds IS NULL OR seconds NOT BETWEEN 60 AND 270 OR migration_private.recover36_v82(x,d) IS DISTINCT FROM 'idle36' THEN RAISE EXCEPTION 'invalid window'; END IF;
IF (SELECT count(*) FROM migration_private.writers)<>13 OR EXISTS(SELECT FROM migration_private.writers WHERE coverage IS DISTINCT FROM 'ledger') OR EXISTS(SELECT FROM migration_private.write_admissions WHERE terminal_at IS NULL) OR EXISTS(SELECT FROM net.http_request_queue) OR EXISTS(SELECT FROM storage.s3_multipart_uploads) OR EXISTS(SELECT FROM cron.job_run_details WHERE jobid<>378 AND end_time IS NULL AND start_time>now()-interval '1 day') OR NOT EXISTS(SELECT FROM cron.job WHERE jobid=378 AND active AND username=current_user AND xmin::text='32980979') THEN RAISE EXCEPTION 'not drained'; END IF;
SELECT cron.schedule('techerp-recover36-'||x::text,'5 seconds',format('BEGIN ISOLATION LEVEL SERIALIZABLE; SELECT migration_private.recover36_v82(%s,%s); COMMIT;',x,d)) INTO cid;
FOR j IN SELECT jobid FROM cron.job WHERE jobid NOT IN(378,cid) AND active AND username=current_user ORDER BY jobid LOOP
PERFORM cron.alter_job(j,active=>false);
END LOOP;
UPDATE migration_private.p2_fence SET until_at=to_timestamp(d),barrier_version=0 WHERE singleton AND until_at IS NULL AND barrier_version IS NULL;
IF NOT FOUND OR (SELECT count(*) FROM cron.job WHERE NOT active AND xmin::text=(x%4294967296)::text)<>36 OR (SELECT count(*) FROM cron.job)<>38 OR migration_private.recover36_v82(x,d) IS DISTINCT FROM 'waiting' THEN RAISE EXCEPTION 'rollback pause'; END IF;
RETURN cid;
END $arm$;$ddl$;
REVOKE ALL ON FUNCTION migration_private.arm36_v82(integer),migration_private.recover36_v82(bigint,bigint) FROM PUBLIC, anon, authenticated, service_role;

 IF EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) g WHERE p.pronamespace='migration_private'::regnamespace AND p.proname IN ('arm36_v82','recover36_v82') AND (p.prosecdef OR p.proowner<>'postgres'::regrole OR g.grantee<>p.proowner)) THEN RAISE EXCEPTION 'unexpected grants'; END IF;
END $guard$;
