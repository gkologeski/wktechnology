SET LOCAL lock_timeout='1s';
CREATE TABLE migration_private.p2_fence (singleton boolean PRIMARY KEY CHECK(singleton), barrier_version bigint, until_at timestamptz, CHECK (until_at IS NULL OR (barrier_version IS NOT NULL AND until_at <= clock_timestamp()+interval '5 minutes')));
REVOKE ALL ON migration_private.p2_fence FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO migration_private.p2_fence VALUES(true,NULL,NULL);
CREATE FUNCTION migration_private.p2_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE f migration_private.p2_fence;
BEGIN
 SELECT * INTO STRICT f FROM migration_private.p2_fence FOR SHARE;
 IF f.until_at > pg_catalog.clock_timestamp() THEN
  RAISE EXCEPTION 'maintenance' USING ERRCODE='55000';
 END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION migration_private.p2_guard() FROM PUBLIC,anon,authenticated,service_role;
DO $$
DECLARE r record;
BEGIN
 IF NOT EXISTS (SELECT FROM (select count(*) as n, count(*) filter(where c.relispartition) as parts,encode(sha256(convert_to(jsonb_agg(jsonb_build_array(n.nspname,c.relname,c.relkind) order by n.nspname collate "C",c.relname collate "C")::text,'UTF8')),'hex') as signature from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','techerp_api') and c.relkind in ('r','p')) inventory WHERE n=619 AND parts=0 AND signature='61c56a18bb483ddf772686b68da7a2cc43525cbe2b0aa4ff69373f0e4cf4c126') THEN RAISE EXCEPTION 'inventory mismatch'; END IF;
 FOR r IN SELECT c.relowner,c.oid::regclass AS rel FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
 WHERE c.relkind IN ('r','p') AND n.nspname IN ('public','techerp_api') ORDER BY c.oid LOOP
 IF NOT pg_has_role(r.relowner,'USAGE') THEN RAISE EXCEPTION 'rollback owner required'; END IF;
 EXECUTE format('CREATE TRIGGER p2_final_guard BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION migration_private.p2_guard()',r.rel);
 END LOOP;
END $$;