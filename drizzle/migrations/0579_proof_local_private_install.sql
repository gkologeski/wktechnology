SET LOCAL lock_timeout='1s';
SET LOCAL statement_timeout='10s';
CREATE ROLE proof_owner NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
GRANT proof_owner TO CURRENT_USER;
CREATE SCHEMA proof_local;
REVOKE ALL ON SCHEMA proof_local FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE,CREATE ON SCHEMA proof_local TO proof_owner;
CREATE TABLE proof_local.ticket (id uuid primary key, actor uuid not null, workspace uuid not null, business uuid not null, bucket text not null, obj text not null, digest text not null, size integer not null, until_at timestamptz not null, active boolean not null default true, renewal uuid, admission uuid);
CREATE TABLE proof_local.receipt (id uuid primary key references proof_local.ticket(id), digest text not null, size integer not null, issued timestamptz default clock_timestamp());
CREATE TABLE proof_local.confirmed (id uuid primary key, actor uuid not null, workspace uuid not null, business uuid not null, bucket text not null, obj text not null, digest text not null, size bigint not null, until_at timestamptz not null, issued timestamptz not null, used_at timestamptz, sealed boolean not null default false);
CREATE TABLE proof_local.spent (ticket uuid not null, action text not null, nonce uuid not null, primary key(ticket,action,nonce));
CREATE TABLE proof_local.pending_identity (sid uuid primary key, actor_sid uuid not null check(actor_sid<>sid), actor uuid not null, workspace uuid not null, business uuid not null, ticket uuid not null, action text not null, nonce uuid not null, deadline timestamptz not null, foreign key(ticket,action,nonce) references proof_local.spent);
CREATE TABLE proof_local.service_identity (singleton boolean primary key default true check(singleton),technical_user uuid not null,enabled boolean not null default false);
REVOKE ALL ON ALL TABLES IN SCHEMA proof_local FROM PUBLIC,anon,authenticated,service_role,proof_owner;
GRANT SELECT,INSERT,UPDATE ON proof_local.ticket TO proof_owner;
GRANT SELECT,INSERT ON proof_local.receipt TO proof_owner;
GRANT SELECT,INSERT,UPDATE ON proof_local.confirmed TO proof_owner;
GRANT SELECT,INSERT ON proof_local.spent TO proof_owner;
GRANT SELECT,INSERT ON proof_local.pending_identity TO proof_owner;
GRANT SELECT ON proof_local.service_identity TO proof_owner;
CREATE FUNCTION proof_local.lookup(uuid, uuid, uuid, uuid, text, uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
 IF NOT EXISTS (SELECT FROM proof_local.service_identity WHERE enabled AND technical_user <> $2) THEN RETURN NULL; END IF;
 PERFORM set_config('proof.w',$1::text,true),set_config('proof.a',$2::text,true),set_config('proof.b',$3::text,true),set_config('proof.r',$4::text,true);
 RETURN (SELECT jsonb_build_object('reservation',t.id,'workspace',t.workspace,'user',t.actor,'bucket',t.bucket,'path',t.obj,'size',t.size,'sha256',t.digest,'action',$5,'nonce',$6,'until',floor(extract(epoch FROM least(t.until_at,clock_timestamp()+interval '40 seconds'))*1000),'type',CASE WHEN t.bucket='contract-signature-evidence' THEN 'application/pdf' ELSE (SELECT f.mime_type FROM public.hiring_fiscal_documents f WHERE f.id=t.id AND f.workspace_id=t.workspace AND f.request_id=t.business AND f.uploaded_by=t.actor AND f.storage_path=t.obj) END)
 FROM proof_local.ticket t WHERE t.actor=$2 AND t.workspace=$1 AND t.business=$3 AND t.id=$4 AND t.active AND t.admission IS NULL AND t.until_at>clock_timestamp()
 AND (($5='putOnce' AND t.renewal IS NULL AND $6=t.id) OR ($5='read' AND t.renewal=$6))
 AND ((t.bucket='hiring-fiscal-documents' AND EXISTS(SELECT FROM public.hiring_fiscal_documents f WHERE f.id=t.id AND f.workspace_id=t.workspace AND f.request_id=t.business AND f.storage_path=t.obj AND f.uploaded_by=t.actor AND f.mime_type IN ('application/pdf','application/xml','text/xml','image/png','image/jpeg') AND f.status='pending_upload' AND f.size_bytes=t.size AND public.hiring_ops_subject(f.workspace_id,f.uploaded_by,f.kind,'fiscal_documents.create')))
 OR (t.bucket='contract-signature-evidence' AND EXISTS(SELECT FROM public.contract_legacy_evidence e JOIN public.contracts c ON c.id=e.contract_id AND c.workspace_id=e.workspace_id JOIN public.contract_legacy_records r ON r.id=e.legacy_id AND r.contract_id=c.id AND r.workspace_id=c.workspace_id WHERE e.id=t.id AND e.storage_path=t.obj AND e.status='pending_upload' AND e.workspace_id=t.workspace AND e.uploaded_by=t.actor AND c.id=t.business AND e.sha256=t.digest AND e.size_bytes=t.size AND r.status='pending' AND r.revision=e.legacy_revision AND public.contract_legacy_subject(e.workspace_id,e.uploaded_by,jsonb_populate_record(NULL::public.contracts,jsonb_build_object('id',c.id,'workspace_id',c.workspace_id,'assigned_to',c.assigned_to,'owner_id',c.owner_id)),'approve')))));
END $function$;
REVOKE ALL ON FUNCTION proof_local.lookup(uuid, uuid, uuid, uuid, text, uuid) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION proof_local.lookup(uuid, uuid, uuid, uuid, text, uuid) OWNER TO proof_owner;
CREATE FUNCTION proof_local.consume(uuid, uuid, uuid, uuid, text, uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
 IF proof_local.lookup($1,$2,$3,$4,$5,$6) IS NULL THEN RETURN false; END IF;
 INSERT INTO proof_local.spent VALUES($4,$5,$6) ON CONFLICT DO NOTHING;
 RETURN FOUND;
END $function$;
REVOKE ALL ON FUNCTION proof_local.consume(uuid, uuid, uuid, uuid, text, uuid) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION proof_local.consume(uuid, uuid, uuid, uuid, text, uuid) OWNER TO proof_owner;
CREATE FUNCTION proof_local.enqueue(uuid, uuid, uuid, uuid, text, uuid, uuid, uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
 IF NOT EXISTS (SELECT FROM proof_local.service_identity WHERE enabled AND technical_user <> $2) THEN RETURN false; END IF;
 IF $7 IS NULL OR $8 IS NULL OR $7=$8 OR NOT EXISTS (SELECT FROM proof_local.service_identity WHERE technical_user <> $2 AND enabled) OR NOT proof_local.consume($1,$2,$3,$4,$5,$6) THEN RETURN false; END IF;
 INSERT INTO proof_local.pending_identity(sid,actor_sid,actor,workspace,business,ticket,action,nonce,deadline)
 VALUES($8,$7,$2,$1,$3,$4,$5,$6,clock_timestamp()+interval '22 seconds');
 RETURN true;
END $function$;
REVOKE ALL ON FUNCTION proof_local.enqueue(uuid, uuid, uuid, uuid, text, uuid, uuid, uuid) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION proof_local.enqueue(uuid, uuid, uuid, uuid, text, uuid, uuid, uuid) OWNER TO proof_owner;
CREATE FUNCTION proof_local.record_fiscal(uuid, uuid, uuid, uuid, text, bigint, text, text, boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
 IF $8 IS DISTINCT FROM 'hiring-fiscal-documents' OR $7 IS NULL OR $7 !~ '^[0-9a-f]{64}$' OR NOT (-- Trusted server parameters only: workspace, actor, business, reservation, path.
-- Precondition only. Never use this result to certify stored bytes.
SELECT EXISTS (
 SELECT 1 FROM public.hiring_fiscal_documents f
 JOIN public.profiles p ON p.id=f.uploaded_by AND p.active_workspace_id=f.workspace_id
 WHERE f.workspace_id=$1::uuid AND f.uploaded_by=$2::uuid AND f.request_id=$3::uuid
 AND f.id=$4::uuid AND f.storage_path=$5 AND f.status='pending_upload'
 AND f.server_sha256 IS NULL AND f.size_bytes=$6 AND f.mime_type IN ('application/pdf','application/xml','text/xml','image/png','image/jpeg')
 AND public.hiring_ops_subject(f.workspace_id,f.uploaded_by,f.kind,'fiscal_documents.create')
 AND public.hiring_ops_proof_problem(f.workspace_id,f.request_id) IS NULL
) AS matches)
 THEN RETURN false; END IF;
 IF $9 IS TRUE THEN
 INSERT INTO proof_local.confirmed(id,workspace,actor,business,obj,size,digest,bucket,issued,until_at)
 VALUES($4,$1,$2,$3,$5,$6,$7,$8,clock_timestamp(),clock_timestamp()+interval '2 minutes')
 ON CONFLICT(id) DO NOTHING;
 END IF;
 RETURN EXISTS(SELECT FROM proof_local.confirmed z WHERE z.id=$4 AND z.workspace=$1 AND z.actor=$2
 AND z.business=$3 AND z.obj=$5 AND z.size=$6 AND z.digest=$7 AND z.bucket=$8
 AND z.used_at IS NULL AND z.until_at>clock_timestamp());
END $function$;
REVOKE ALL ON FUNCTION proof_local.record_fiscal(uuid, uuid, uuid, uuid, text, bigint, text, text, boolean) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION proof_local.record_fiscal(uuid, uuid, uuid, uuid, text, bigint, text, text, boolean) OWNER TO proof_owner;
CREATE FUNCTION proof_local.record_legacy(uuid, uuid, uuid, uuid, text, bigint, text, text, boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
 IF $8 IS DISTINCT FROM 'contract-signature-evidence' OR $7 IS NULL OR $7 !~ '^[0-9a-f]{64}$' OR NOT (-- Trusted server parameters only: workspace, actor, business, reservation, path.
-- User metadata is not a trusted digest of the stored object.
SELECT EXISTS (
 SELECT 1 FROM public.contract_legacy_evidence e
 JOIN public.contracts c ON c.id=e.contract_id AND c.workspace_id=e.workspace_id
 JOIN public.contract_legacy_records r ON r.id=e.legacy_id AND r.workspace_id=e.workspace_id AND r.contract_id=c.id
 WHERE e.workspace_id=$1::uuid AND e.uploaded_by=$2::uuid AND c.id=$3::uuid
 AND e.id=$4::uuid AND e.storage_path=$5 AND e.status='pending_upload'
 AND e.reserved_at>=now()-interval '1 hour' AND r.status='pending' AND r.revision=e.legacy_revision
 AND e.size_bytes=$6 AND e.sha256=$7 AND public.contract_legacy_subject(e.workspace_id,e.uploaded_by,jsonb_populate_record(NULL::public.contracts,jsonb_build_object('id',c.id,'workspace_id',c.workspace_id,'assigned_to',c.assigned_to,'owner_id',c.owner_id)),'approve')
) AS matches)
 THEN RETURN false; END IF;
 IF $9 IS TRUE THEN
 INSERT INTO proof_local.confirmed(id,workspace,actor,business,obj,size,digest,bucket,issued,until_at)
 VALUES($4,$1,$2,$3,$5,$6,$7,$8,clock_timestamp(),clock_timestamp()+interval '2 minutes')
 ON CONFLICT(id) DO NOTHING;
 END IF;
 RETURN EXISTS(SELECT FROM proof_local.confirmed z WHERE z.id=$4 AND z.workspace=$1 AND z.actor=$2
 AND z.business=$3 AND z.obj=$5 AND z.size=$6 AND z.digest=$7 AND z.bucket=$8
 AND z.used_at IS NULL AND z.until_at>clock_timestamp());
END $function$;
REVOKE ALL ON FUNCTION proof_local.record_legacy(uuid, uuid, uuid, uuid, text, bigint, text, text, boolean) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION proof_local.record_legacy(uuid, uuid, uuid, uuid, text, bigint, text, text, boolean) OWNER TO proof_owner;
CREATE FUNCTION proof_local.issue(uuid, uuid, uuid, uuid, text, bigint, text, text, text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
 IF NOT EXISTS (SELECT FROM proof_local.service_identity WHERE enabled AND technical_user <> $2) THEN RETURN 'denied'; END IF;
 IF current_user <> 'proof_owner' OR num_nulls($1,$2,$3,$4,$5,$6,$7,$8,$9)>0 OR $7 !~ '^[0-9a-f]{64}$' OR $6<=0 THEN RETURN 'denied'; END IF;
 PERFORM set_config('proof.w',$1::text,true),set_config('proof.a',$2::text,true),set_config('proof.b',$3::text,true),set_config('proof.r',$4::text,true);
 IF NOT (($8='contract-signature-evidence' AND $9='application/pdf' AND EXISTS(
 SELECT 1 FROM public.contract_legacy_evidence e
 JOIN public.contracts c ON c.id=e.contract_id AND c.workspace_id=e.workspace_id
 JOIN public.contract_legacy_records r ON r.id=e.legacy_id AND r.workspace_id=e.workspace_id AND r.contract_id=c.id
 WHERE e.workspace_id=$1::uuid AND e.uploaded_by=$2::uuid AND c.id=$3::uuid
 AND e.id=$4::uuid AND e.storage_path=$5 AND e.status='pending_upload'
 AND e.reserved_at>=now()-interval '1 hour' AND r.status='pending' AND r.revision=e.legacy_revision
 AND e.size_bytes=$6 AND e.sha256=$7 AND public.contract_legacy_subject(e.workspace_id,e.uploaded_by,jsonb_populate_record(NULL::public.contracts,jsonb_build_object('id',c.id,'workspace_id',c.workspace_id,'assigned_to',c.assigned_to,'owner_id',c.owner_id)),'approve')

 )) OR ($8='hiring-fiscal-documents' AND EXISTS(

 SELECT 1 FROM public.hiring_fiscal_documents f
 JOIN public.profiles p ON p.id=f.uploaded_by AND p.active_workspace_id=f.workspace_id
 WHERE f.workspace_id=$1::uuid AND f.uploaded_by=$2::uuid AND f.request_id=$3::uuid
 AND f.id=$4::uuid AND f.storage_path=$5 AND f.status='pending_upload'
 AND f.server_sha256 IS NULL AND f.size_bytes=$6 AND f.mime_type IN ('application/pdf','application/xml','text/xml','image/png','image/jpeg')
 AND public.hiring_ops_subject(f.workspace_id,f.uploaded_by,f.kind,'fiscal_documents.create')
 AND public.hiring_ops_proof_problem(f.workspace_id,f.request_id) IS NULL
 AND f.mime_type=$9 AND f.reserved_at>clock_timestamp()-interval '1 hour'
 ))) THEN RETURN 'denied'; END IF;
 INSERT INTO proof_local.ticket(id,actor,workspace,business,bucket,obj,digest,size,until_at,active)
 VALUES($4,$2,$1,$3,$8,$5,$7,$6,clock_timestamp()+interval '5 minutes',true) ON CONFLICT(id) DO NOTHING;
 IF FOUND THEN RETURN 'issued'; END IF;
 IF EXISTS(SELECT FROM proof_local.ticket t WHERE t.id=$4 AND t.workspace=$1 AND t.actor=$2 AND t.business=$3 AND t.obj=$5 AND t.size=$6 AND t.digest=$7 AND t.bucket=$8 AND t.active AND t.renewal IS NULL AND t.admission IS NULL AND t.until_at<=clock_timestamp()) THEN RETURN 'resume'; END IF;
 RETURN 'denied';
END $function$;
REVOKE ALL ON FUNCTION proof_local.issue(uuid, uuid, uuid, uuid, text, bigint, text, text, text) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION proof_local.issue(uuid, uuid, uuid, uuid, text, bigint, text, text, text) OWNER TO proof_owner;
CREATE FUNCTION proof_local.recover(uuid, uuid, uuid, uuid, text, bigint, text, text, text, uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE t proof_local.ticket; nonce uuid; ok boolean;
BEGIN
 IF NOT EXISTS (SELECT FROM proof_local.service_identity WHERE enabled AND technical_user <> $2) THEN RETURN 'denied'; END IF;
 IF current_user <> 'proof_owner' THEN RAISE EXCEPTION 'unexpected owner'; END IF;
 PERFORM set_config('proof.w',$1::text,true),set_config('proof.a',$2::text,true),set_config('proof.b',$3::text,true),set_config('proof.r',$4::text,true);
 SELECT * INTO t FROM proof_local.ticket WHERE id=$4 AND workspace=$1 AND actor=$2 AND business=$3 AND obj=$5 AND size=$6 AND digest=$7 AND bucket=$8 FOR UPDATE;
 IF NOT FOUND OR $10 IS NULL THEN RETURN 'denied'; END IF;
 IF $9='status' THEN
  IF t.active OR t.admission IS NULL OR NOT EXISTS(SELECT FROM proof_local.confirmed WHERE id=t.id AND digest=t.digest AND actor=t.actor AND workspace=t.workspace AND business=t.business AND obj=t.obj AND bucket=t.bucket AND size=t.size)
  THEN RETURN 'denied'; END IF;
  RETURN t.admission::text;
 END IF;
 IF $9='close' THEN
  IF t.admission IS DISTINCT FROM $10 OR t.active THEN RETURN 'denied'; END IF;
  UPDATE proof_local.confirmed SET sealed=true WHERE id=t.id AND digest=t.digest AND NOT sealed;
  IF FOUND THEN
   INSERT INTO proof_local.receipt(id,digest,size) VALUES(t.id,t.digest,t.size);
   RETURN 'closed';
  END IF;
  IF EXISTS(SELECT FROM proof_local.receipt WHERE id=t.id AND digest=t.digest AND size=t.size) THEN RETURN 'replayed'; END IF;
  RETURN 'denied';
 END IF;
 IF NOT t.active OR EXISTS(SELECT FROM proof_local.receipt WHERE id=t.id) OR EXISTS(SELECT FROM proof_local.confirmed WHERE id=t.id) THEN RETURN 'denied'; END IF;
 IF $9='renew' AND t.renewal IS NULL AND t.until_at<=clock_timestamp() AND ((SELECT EXISTS (
 SELECT 1 FROM public.contract_legacy_evidence e
 JOIN public.contracts c ON c.id=e.contract_id AND c.workspace_id=e.workspace_id
 JOIN public.contract_legacy_records r ON r.id=e.legacy_id AND r.workspace_id=e.workspace_id AND r.contract_id=c.id
 WHERE e.workspace_id=$1::uuid AND e.uploaded_by=$2::uuid AND c.id=$3::uuid
 AND e.id=$4::uuid AND e.storage_path=$5 AND e.status='pending_upload'
 AND e.reserved_at>=now()-interval '1 hour' AND r.status='pending' AND r.revision=e.legacy_revision
 AND e.size_bytes=$6 AND e.sha256=$7 AND public.contract_legacy_subject(e.workspace_id,e.uploaded_by,jsonb_populate_record(NULL::public.contracts,jsonb_build_object('id',c.id,'workspace_id',c.workspace_id,'assigned_to',c.assigned_to,'owner_id',c.owner_id)),'approve')
)) OR (SELECT EXISTS (
 SELECT 1 FROM public.hiring_fiscal_documents f
 JOIN public.profiles p ON p.id=f.uploaded_by AND p.active_workspace_id=f.workspace_id
 WHERE f.workspace_id=$1::uuid AND f.uploaded_by=$2::uuid AND f.request_id=$3::uuid
 AND f.id=$4::uuid AND f.storage_path=$5 AND f.status='pending_upload'
 AND f.server_sha256 IS NULL AND f.size_bytes=$6 AND f.mime_type IN ('application/pdf','application/xml','text/xml','image/png','image/jpeg')
 AND public.hiring_ops_subject(f.workspace_id,f.uploaded_by,f.kind,'fiscal_documents.create')
 AND public.hiring_ops_proof_problem(f.workspace_id,f.request_id) IS NULL
))) THEN
  nonce:=gen_random_uuid();
  UPDATE proof_local.ticket SET renewal=nonce,until_at=clock_timestamp()+interval '45 seconds' WHERE id=t.id;
  RETURN nonce::text;
 END IF;
 IF $9='admit' AND t.renewal=$10 AND t.until_at>clock_timestamp() THEN
  IF $8='hiring-fiscal-documents' THEN ok:=proof_local.record_fiscal($1,$2,$3,$4,$5,$6,$7,$8,true);
  ELSIF $8='contract-signature-evidence' THEN ok:=proof_local.record_legacy($1,$2,$3,$4,$5,$6,$7,$8,true); END IF;
  IF ok THEN UPDATE proof_local.ticket SET admission=$10,active=false WHERE id=t.id; RETURN 'admitted'; END IF;
 END IF;
 RETURN 'denied';
END $function$;
REVOKE ALL ON FUNCTION proof_local.recover(uuid, uuid, uuid, uuid, text, bigint, text, text, text, uuid) FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION proof_local.recover(uuid, uuid, uuid, uuid, text, bigint, text, text, text, uuid) OWNER TO proof_owner;
CREATE FUNCTION proof_local.enforce_close()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
 IF NEW.used_at IS NOT NULL AND NOT OLD.sealed THEN RAISE EXCEPTION 'close pending'; END IF;
 RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION proof_local.enforce_close() FROM PUBLIC,anon,authenticated,service_role;
ALTER FUNCTION proof_local.enforce_close() OWNER TO proof_owner;
CREATE TRIGGER must_close BEFORE UPDATE OF used_at ON proof_local.confirmed FOR EACH ROW EXECUTE FUNCTION proof_local.enforce_close();
REVOKE CREATE ON SCHEMA proof_local FROM proof_owner;
REVOKE proof_owner FROM CURRENT_USER;