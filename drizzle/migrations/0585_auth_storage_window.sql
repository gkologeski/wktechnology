-- Dormant source-only transaction lock. Not evidence of physical upload completion.
DO $install$
BEGIN
 IF to_regclass('techerp_handoff26.state') IS NULL THEN RETURN; END IF;
 IF NOT EXISTS (SELECT FROM techerp_handoff26.state WHERE singleton AND site='source' AND pair='76b03ef1-b805-435b-bf69-ee05606e8089') THEN RETURN; END IF;
 IF current_user <> 'postgres' OR current_setting('server_version_num')::int < 170000 THEN RAISE EXCEPTION 'unexpected environment'; END IF;
 EXECUTE $ddl$
 CREATE FUNCTION migration_private.lock_metadata_0585() RETURNS integer
 LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $body$
 DECLARE r text; targets constant text[] := ARRAY['auth.audit_log_entries','auth.custom_oauth_providers','auth.flow_state','auth.identities','auth.instances','auth.mfa_amr_claims','auth.mfa_challenges','auth.mfa_factors','auth.mfa_recovery_code_sets','auth.mfa_recovery_codes','auth.oauth_authorizations','auth.oauth_client_states','auth.oauth_clients','auth.oauth_consents','auth.one_time_tokens','auth.refresh_tokens','auth.saml_providers','auth.saml_relay_states','auth.scim_tokens','auth.scim_users','auth.sessions','auth.sso_domains','auth.sso_providers','auth.users','auth.webauthn_challenges','auth.webauthn_credentials','storage.bucket_lifecycle_states','storage.buckets','storage.buckets_analytics','storage.lifecycle_abandoned_artifacts','storage.objects','storage.s3_multipart_uploads','storage.s3_multipart_uploads_parts'];
 BEGIN
 IF current_user <> 'postgres' OR current_setting('transaction_isolation') <> 'read committed'
 OR current_setting('transaction_timeout')::interval NOT BETWEEN interval '1 second' AND interval '30 seconds'
 OR NOT pg_try_advisory_xact_lock(852261036) THEN RAISE EXCEPTION 'unsafe window'; END IF;
 PERFORM 1 FROM techerp_handoff26.state WHERE singleton AND site='source' AND phase='primary' AND seq=0 AND turn=0 AND pair='76b03ef1-b805-435b-bf69-ee05606e8089' FOR SHARE NOWAIT;
 IF NOT FOUND THEN RAISE EXCEPTION 'authority'; END IF;
 IF EXISTS(SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('auth','storage') AND c.relkind IN ('r','p') AND (n.nspname||'.'||c.relname) <> ALL(targets) AND (n.nspname||'.'||c.relname) NOT IN ('auth.schema_migrations','storage.migrations','storage.vector_indexes','storage.buckets_vectors')) THEN RAISE EXCEPTION 'inventory changed'; END IF;
 FOREACH r IN ARRAY targets LOOP
 EXECUTE format('LOCK TABLE %I.%I IN SHARE MODE NOWAIT', split_part(r,'.',1),split_part(r,'.',2));
 END LOOP;
 IF EXISTS(TABLE storage.s3_multipart_uploads) OR EXISTS(TABLE storage.s3_multipart_uploads_parts) OR EXISTS(TABLE storage.vector_indexes) OR EXISTS(TABLE storage.buckets_vectors) THEN RAISE EXCEPTION 'uncovered storage'; END IF;
 RETURN cardinality(targets);
 END $body$
 $ddl$;
 REVOKE ALL ON FUNCTION migration_private.lock_metadata_0585() FROM PUBLIC,anon,authenticated,service_role;
END $install$;
