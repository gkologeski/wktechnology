-- Explicit account/person identity. Existing active memberships are not disabled.
-- people.profile_id is the single canonical association; no role or access grant.
INSERT INTO public.permissions(key,module,resource,action,scope,label_pt,description,is_system) VALUES
 ('techpeople.member_links.view.workspace','techpeople','member_links','view','workspace','Consultar vínculo entre pessoa e membro','Identificação mínima; a ficha da pessoa e seus campos mantêm a RLS e as permissões próprias.',true),
 ('techpeople.member_links.manage.workspace','techpeople','member_links','manage','workspace','Gerenciar vínculo entre pessoa e membro','Exige administração de membros e edição das pessoas envolvidas; alterações de identidade são auditadas.',true)
ON CONFLICT(key) DO NOTHING;

CREATE SCHEMA member_person_private;
REVOKE ALL ON SCHEMA member_person_private FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE member_person_private.heads(
 workspace_id uuid NOT NULL,member_id uuid NOT NULL,revision integer NOT NULL CHECK(revision>0),
 identity_kind text NOT NULL CHECK(identity_kind IN('collaborator','external','technical')),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 10 AND 2000),
 actor_id uuid NOT NULL,updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(workspace_id,member_id)
);
CREATE TABLE member_person_private.events(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid NOT NULL,member_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision>0),previous_person_id uuid,person_id uuid,
 identity_kind text NOT NULL CHECK(identity_kind IN('collaborator','external','technical')),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 10 AND 2000),actor_id uuid NOT NULL,
 origin text NOT NULL CHECK(origin IN('manual','invite','hiring','bootstrap','test')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),UNIQUE(workspace_id,member_id,revision)
);
CREATE TABLE member_person_private.operations(
 transaction_id bigint NOT NULL,backend_id integer NOT NULL,person_id uuid NOT NULL,
 previous_member uuid,next_member uuid,PRIMARY KEY(transaction_id,backend_id,person_id)
);
CREATE TABLE member_person_private.policies(
 workspace_id uuid PRIMARY KEY,required boolean NOT NULL,revision integer NOT NULL CHECK(revision>0),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 10 AND 2000),actor_id uuid NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE member_person_private.policy_events(
 workspace_id uuid NOT NULL,revision integer NOT NULL CHECK(revision>0),required boolean NOT NULL,
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 10 AND 2000),actor_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(workspace_id,revision)
);
CREATE TABLE member_person_private.security_snapshot(id boolean PRIMARY KEY CHECK(id),fingerprint text NOT NULL);
ALTER TABLE member_person_private.heads ENABLE ROW LEVEL SECURITY;
ALTER TABLE member_person_private.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE member_person_private.operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE member_person_private.policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE member_person_private.policy_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE member_person_private.security_snapshot ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA member_person_private FROM PUBLIC,anon,authenticated,service_role,techerp_api_subject;
CREATE FUNCTION member_person_private.immutable() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN RAISE EXCEPTION 'O histórico do vínculo é imutável.' USING ERRCODE='42501';END $$;
CREATE TRIGGER member_person_events_immutable BEFORE UPDATE OR DELETE ON member_person_private.events
 FOR EACH ROW EXECUTE FUNCTION member_person_private.immutable();
CREATE TRIGGER member_person_policy_events_immutable BEFORE UPDATE OR DELETE ON member_person_private.policy_events
 FOR EACH ROW EXECUTE FUNCTION member_person_private.immutable();

ALTER TABLE public.workspace_invites ADD COLUMN person_id uuid REFERENCES public.people(id),
 ADD COLUMN member_identity_kind text NOT NULL DEFAULT 'collaborator'
 CHECK(member_identity_kind IN('collaborator','external','technical')),
 ADD COLUMN member_identity_reason text,
 ADD CONSTRAINT workspace_invite_identity_exception_reason CHECK(member_identity_kind='collaborator'
  OR length(btrim(coalesce(member_identity_reason,''))) BETWEEN 10 AND 2000);

-- Table-wide legacy SELECT would automatically expose newly added identity
-- fields, including fields added by the following migration. Retain exactly
-- the established projection; dedicated RPCs apply HR masks to new metadata.
REVOKE SELECT ON public.workspace_invites FROM anon,authenticated;
GRANT SELECT(id,workspace_id,email,role,token,invited_by,expires_at,accepted_at,created_at,permission_set_id,hiring_engagement_id)
 ON public.workspace_invites TO anon,authenticated;

CREATE FUNCTION public.member_person_policy_required(w uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT coalesce((SELECT required FROM member_person_private.policies WHERE workspace_id=w),false)
$$;

CREATE FUNCTION member_person_private.access(w uuid,p_manage boolean DEFAULT false) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT coalesce(auth.uid() IS NOT NULL AND public.is_workspace_member(w,auth.uid())
  AND w IN(SELECT public.current_user_workspaces())
  AND public.user_has_permission(auth.uid(),w,'techpeople.member_links.view.workspace')
  AND (NOT p_manage OR(NOT public.is_read_only_view()
   AND public.user_has_permission(auth.uid(),w,'techpeople.member_links.manage.workspace')
   AND public.user_has_permission(auth.uid(),w,'system.members.manage.workspace')
   AND public.is_workspace_admin_v2(w,auth.uid()))),false)
$$;

-- Use the existing non-login RLS subject, selecting only already granted columns.
DO $$BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='techerp_api_subject'
 AND NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls) THEN RAISE EXCEPTION 'Unsafe member/person RLS subject';END IF;END $$;
GRANT USAGE,CREATE ON SCHEMA member_person_private TO techerp_api_subject;
CREATE FUNCTION member_person_private.visible_people(w uuid,p_search text DEFAULT '') RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT coalesce(jsonb_agg(x.row ORDER BY x.label,x.id),'[]') FROM(
  SELECT p.id,coalesce(masked->>'full_name','Pessoa indisponível') label,
   jsonb_build_object('id',p.id,'label',masked->>'full_name','status',p.status::text,'archived',p.archived) row
  FROM public.people p CROSS JOIN LATERAL(SELECT public.shared_field_mask_row('people',
   jsonb_build_object('full_name',p.full_name)))m(masked)
  WHERE p.workspace_id=w AND public.hr_record_access('people','view',p.id)
   AND public.hr_record_access('people','update',p.id)
   AND nullif(btrim(masked->>'full_name'),'') IS NOT NULL
   AND (btrim(coalesce(p_search,''))='' OR strpos(lower(masked->>'full_name'),lower(btrim(p_search)))>0)
  ORDER BY label,p.id LIMIT 50
 )x
$$;
CREATE FUNCTION member_person_private.visible_person(w uuid,p_person uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT jsonb_build_object('id',p.id,'label',masked->>'full_name','status',p.status::text,'archived',p.archived)
 FROM public.people p CROSS JOIN LATERAL(SELECT public.shared_field_mask_row('people',
  jsonb_build_object('full_name',p.full_name)))m(masked)
 WHERE p.workspace_id=w AND p.id=p_person AND public.hr_record_access('people','view',p.id)
  AND nullif(btrim(masked->>'full_name'),'') IS NOT NULL
$$;
ALTER FUNCTION member_person_private.visible_people(uuid,text) OWNER TO techerp_api_subject;
ALTER FUNCTION member_person_private.visible_person(uuid,uuid) OWNER TO techerp_api_subject;
REVOKE CREATE ON SCHEMA member_person_private FROM techerp_api_subject;

CREATE FUNCTION member_person_private.record(w uuid,p_member uuid,p_old uuid,p_new uuid,p_kind text,p_reason text,p_actor uuid,p_origin text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE rev integer;BEGIN
 SELECT revision INTO rev FROM member_person_private.heads WHERE workspace_id=w AND member_id=p_member FOR UPDATE;
 rev:=coalesce(rev,0)+1;
 INSERT INTO member_person_private.events(workspace_id,member_id,revision,previous_person_id,person_id,identity_kind,reason,actor_id,origin)
 VALUES(w,p_member,rev,p_old,p_new,p_kind,btrim(p_reason),p_actor,p_origin);
 INSERT INTO member_person_private.heads(workspace_id,member_id,revision,identity_kind,reason,actor_id)
 VALUES(w,p_member,rev,p_kind,btrim(p_reason),p_actor) ON CONFLICT(workspace_id,member_id)
 DO UPDATE SET revision=excluded.revision,identity_kind=excluded.identity_kind,reason=excluded.reason,
 actor_id=excluded.actor_id,updated_at=clock_timestamp();
END $$;

CREATE FUNCTION member_person_private.set_identity(w uuid,p_member uuid,p_person uuid,p_kind text,p_reason text,p_actor uuid,p_origin text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE member_status text;old_person uuid;person_count integer;old_profile uuid;BEGIN
 IF p_kind IS NULL OR p_kind NOT IN('collaborator','external','technical') OR p_actor IS NULL
 OR(p_kind<>'collaborator' AND p_person IS NOT NULL)
 OR length(btrim(coalesce(p_reason,''))) NOT BETWEEN 10 AND 2000 THEN
  RAISE EXCEPTION 'Informe a classificação e uma justificativa de 10 a 2000 caracteres.' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('member-person-workspace:'||w::text,0));
 SELECT status INTO member_status FROM public.workspace_members WHERE workspace_id=w AND user_id=p_member FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Membro indisponível neste workspace.' USING ERRCODE='42501';END IF;
 SELECT count(*),(array_agg(id ORDER BY id))[1] INTO person_count,old_person FROM public.people WHERE workspace_id=w AND profile_id=p_member;
 IF person_count>1 THEN RAISE EXCEPTION 'Há vínculos ambíguos. Regularize os registros antes de continuar.' USING ERRCODE='23514';END IF;
 IF p_person IS NULL AND member_status='active' AND p_kind='collaborator'
  AND(old_person IS NOT NULL OR EXISTS(SELECT 1 FROM member_person_private.heads h
   WHERE h.workspace_id=w AND h.member_id=p_member AND h.identity_kind IN('external','technical'))) THEN
  RAISE EXCEPTION 'Colaborador ativo exige pessoa vinculada. Substitua o vínculo, inative o membro ou registre uma exceção explícita.' USING ERRCODE='23514';END IF;
 IF p_person IS NOT NULL THEN
  SELECT profile_id INTO old_profile FROM public.people WHERE id=p_person AND workspace_id=w FOR UPDATE;
  IF NOT FOUND OR(old_profile IS NOT NULL AND old_profile<>p_member) THEN
   RAISE EXCEPTION 'Pessoa indisponível ou vinculada a outro membro.' USING ERRCODE='23514';END IF;
  IF member_status='active' AND p_kind='collaborator' AND EXISTS(SELECT 1 FROM public.people
   WHERE id=p_person AND(archived OR status::text IN('terminated','offboarding'))) THEN
   RAISE EXCEPTION 'Escolha uma pessoa disponível para o colaborador ativo.' USING ERRCODE='23514';END IF;
 END IF;
 IF old_person IS DISTINCT FROM p_person AND EXISTS(SELECT 1 FROM public.hiring_engagements e
  WHERE e.workspace_id=w AND e.person_id IN(old_person,p_person) AND(e.status::text='active'
   OR EXISTS(SELECT 1 FROM public.hiring_access_grants g WHERE g.engagement_id=e.id AND g.revoked_at IS NULL))) THEN
  RAISE EXCEPTION 'Vínculo com contratação governada: utilize o fluxo de admissão ou desligamento.' USING ERRCODE='23514';END IF;
 IF old_person IS DISTINCT FROM p_person AND old_person IS NOT NULL THEN
  INSERT INTO member_person_private.operations VALUES(txid_current(),pg_backend_pid(),old_person,p_member,NULL);
  UPDATE public.people SET profile_id=NULL WHERE id=old_person AND workspace_id=w;
  DELETE FROM member_person_private.operations WHERE transaction_id=txid_current() AND backend_id=pg_backend_pid() AND person_id=old_person;
 END IF;
 IF p_person IS NOT NULL AND old_profile IS NULL THEN
  INSERT INTO member_person_private.operations VALUES(txid_current(),pg_backend_pid(),p_person,NULL,p_member);
  UPDATE public.people SET profile_id=p_member WHERE id=p_person AND workspace_id=w;
  DELETE FROM member_person_private.operations WHERE transaction_id=txid_current() AND backend_id=pg_backend_pid() AND person_id=p_person;
 END IF;
 PERFORM member_person_private.record(w,p_member,old_person,p_person,p_kind,p_reason,p_actor,p_origin);
END $$;

-- Called only by the separately guarded, service-only transactional invitation finalizer.
CREATE FUNCTION member_person_private.bind_invited_member(w uuid,p_member uuid,p_person uuid,p_kind text,p_reason text,p_actor uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF public.member_person_policy_required(w) AND p_kind='collaborator' AND p_person IS NULL THEN
  RAISE EXCEPTION 'Vincule uma pessoa ao convite do colaborador.' USING ERRCODE='23514';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('member-person-workspace:'||w::text,0));
 IF EXISTS(SELECT 1 FROM public.people p WHERE p.workspace_id=w AND p.profile_id=p_member AND p.id IS DISTINCT FROM p_person) THEN
  RAISE EXCEPTION 'O membro já possui outra Pessoa. Revise o vínculo na administração de membros antes de renovar o convite.' USING ERRCODE='23514';END IF;
 PERFORM member_person_private.set_identity(w,p_member,p_person,p_kind,p_reason,p_actor,'invite');
END $$;

CREATE FUNCTION public.member_person_context(w uuid,p_member uuid DEFAULT NULL,p_person uuid DEFAULT NULL,p_search text DEFAULT '')
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE m record;h member_person_private.heads;person uuid;person_count integer;visible jsonb;links jsonb:='[]';
 manage boolean;can_members boolean;member_options jsonb:='[]';hist jsonb:='[]';person_options jsonb:='[]';BEGIN
 IF NOT member_person_private.access(w,false) OR length(coalesce(p_search,''))>160 THEN
  RAISE EXCEPTION 'Vínculo indisponível ou sem permissão.' USING ERRCODE='42501';END IF;
 manage:=member_person_private.access(w,true);
 can_members:=public.user_has_permission(auth.uid(),w,'system.members.view.workspace');
 IF p_person IS NOT NULL AND member_person_private.visible_person(w,p_person) IS NULL THEN
  RAISE EXCEPTION 'Pessoa indisponível neste acesso.' USING ERRCODE='42501';END IF;
 IF p_member IS NOT NULL AND NOT can_members AND NOT EXISTS(SELECT 1 FROM public.people p
  WHERE p.id=p_person AND p.workspace_id=w AND p.profile_id=p_member) THEN
  RAISE EXCEPTION 'Membro indisponível neste acesso.' USING ERRCODE='42501';END IF;
 IF p_member IS NULL AND p_person IS NULL AND NOT can_members THEN
  RAISE EXCEPTION 'Sem permissão para consultar os membros.' USING ERRCODE='42501';END IF;
 FOR m IN SELECT wm.user_id,wm.status,f.full_name FROM public.workspace_members wm
  JOIN public.profiles f ON f.id=wm.user_id WHERE wm.workspace_id=w
  AND(p_member IS NULL OR wm.user_id=p_member)
  AND(p_member IS NOT NULL OR p_person IS NULL OR wm.user_id=(SELECT profile_id FROM public.people WHERE id=p_person AND workspace_id=w))
  ORDER BY f.full_name,wm.user_id LOOP
  SELECT * INTO h FROM member_person_private.heads WHERE workspace_id=w AND member_id=m.user_id;
  SELECT count(*),(array_agg(id ORDER BY id))[1] INTO person_count,person FROM public.people WHERE workspace_id=w AND profile_id=m.user_id;
  visible:=CASE WHEN person_count=1 THEN member_person_private.visible_person(w,person) END;
  links:=links||jsonb_build_array(jsonb_build_object('memberId',m.user_id,'memberName',m.full_name,
   'memberStatus',m.status,'identityKind',coalesce(h.identity_kind,'collaborator'),
   'exceptionReason',CASE WHEN manage THEN h.reason END,'revision',coalesce(h.revision,0),
   'person',visible,'linkStatus',CASE WHEN person_count>1 THEN 'ambiguous' WHEN person IS NOT NULL AND visible IS NULL
    THEN 'unavailable' WHEN person IS NOT NULL THEN 'linked' ELSE 'pending' END));
 END LOOP;
 IF p_person IS NOT NULL THEN manage:=manage AND public.hr_record_access('people','update',p_person);END IF;
 IF p_member IS NOT NULL AND(person_count>1 OR(person IS NOT NULL AND(visible IS NULL
  OR NOT public.hr_record_access('people','update',person)))) THEN manage:=false;END IF;
 IF manage AND can_members THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.user_id,'label',x.full_name,'status',x.status) ORDER BY x.full_name,x.user_id),'[]') INTO member_options
  FROM(SELECT wm.user_id,wm.status,f.full_name FROM public.workspace_members wm JOIN public.profiles f ON f.id=wm.user_id
   WHERE wm.workspace_id=w AND(btrim(coalesce(p_search,''))='' OR strpos(lower(coalesce(f.full_name,'')),lower(btrim(p_search)))>0)
   ORDER BY f.full_name,wm.user_id LIMIT 50)x;
  person_options:=member_person_private.visible_people(w,p_search);
 END IF;
 IF p_member IS NOT NULL AND manage THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('revision',x.revision,'kind',x.identity_kind,'reason',x.reason,
   'personId',CASE WHEN member_person_private.visible_person(w,x.person_id) IS NOT NULL THEN x.person_id END,
   'actorName',(SELECT f.full_name FROM public.profiles f WHERE f.id=x.actor_id AND EXISTS(SELECT 1 FROM public.workspace_members wm WHERE wm.workspace_id=w AND wm.user_id=f.id)),
   'createdAt',x.created_at) ORDER BY x.revision DESC),'[]') INTO hist
  FROM(SELECT * FROM member_person_private.events WHERE workspace_id=w AND member_id=p_member ORDER BY revision DESC LIMIT 20)x;
 END IF;
 RETURN jsonb_build_object('canManage',manage,'links',links,'people',person_options,'members',member_options,'history',hist,
  'policyRequired',public.member_person_policy_required(w),'policyRevision',coalesce((SELECT revision FROM member_person_private.policies WHERE workspace_id=w),0));
END $$;

CREATE FUNCTION public.member_person_policy_set(w uuid,p_required boolean,p_expected_revision integer,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE rev integer;BEGIN
 IF NOT member_person_private.access(w,true) THEN RAISE EXCEPTION 'Sem permissão para configurar o vínculo obrigatório.' USING ERRCODE='42501';END IF;
 IF p_required IS NULL OR p_expected_revision IS NULL OR p_expected_revision<0
  OR length(btrim(coalesce(p_reason,''))) NOT BETWEEN 10 AND 2000 THEN
  RAISE EXCEPTION 'Informe a revisão e uma justificativa de 10 a 2000 caracteres.' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('member-person-workspace:'||w::text,0));
 SELECT revision INTO rev FROM member_person_private.policies WHERE workspace_id=w FOR UPDATE;
 IF coalesce(rev,0)<>p_expected_revision THEN RAISE EXCEPTION 'A regra mudou. Reabra e confira antes de salvar.' USING ERRCODE='40001';END IF;
 rev:=coalesce(rev,0)+1;
 INSERT INTO member_person_private.policy_events VALUES(w,rev,p_required,btrim(p_reason),auth.uid(),clock_timestamp());
 INSERT INTO member_person_private.policies VALUES(w,p_required,rev,btrim(p_reason),auth.uid(),clock_timestamp())
 ON CONFLICT(workspace_id) DO UPDATE SET required=excluded.required,revision=excluded.revision,
  reason=excluded.reason,actor_id=excluded.actor_id,updated_at=excluded.updated_at;
 RETURN public.member_person_context(w,NULL,NULL,'');
END $$;

-- Creation is performed through the current user's actual HR/RLS context.
CREATE FUNCTION public.member_person_invite_validate(w uuid,p_person uuid,p_kind text,p_reason text,p_email text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF auth.uid() IS NULL OR NOT public.is_workspace_member(w,auth.uid()) OR w NOT IN(SELECT public.current_user_workspaces())
  OR NOT public.is_workspace_admin_v2(w,auth.uid()) OR public.is_read_only_view()
  OR NOT public.user_has_permission(auth.uid(),w,'system.members.manage.workspace') THEN
  RAISE EXCEPTION 'Somente administrador ativo pode preparar convites.' USING ERRCODE='42501';END IF;
 IF NOT public.member_person_policy_required(w) AND p_person IS NULL
  AND coalesce(p_kind,'collaborator')='collaborator' AND nullif(btrim(p_reason),'') IS NULL THEN RETURN true;END IF;
 IF NOT member_person_private.access(w,true) THEN RAISE EXCEPTION 'Sem permissão para preparar o vínculo do convite.' USING ERRCODE='42501';END IF;
 IF p_kind IS NULL OR p_kind NOT IN('collaborator','external','technical') OR(p_kind<>'collaborator' AND p_person IS NOT NULL)
  OR length(btrim(coalesce(p_reason,''))) NOT BETWEEN 10 AND 2000
  OR(public.member_person_policy_required(w) AND p_kind='collaborator' AND p_person IS NULL) THEN
  RAISE EXCEPTION 'Escolha a pessoa do colaborador ou informe uma exceção justificada.' USING ERRCODE='22023';END IF;
 IF EXISTS(SELECT 1 FROM auth.users u JOIN public.people p ON p.profile_id=u.id AND p.workspace_id=w
  WHERE nullif(lower(btrim(p_email)),'')=lower(btrim(u.email)) AND p.id IS DISTINCT FROM p_person) THEN
  RAISE EXCEPTION 'O destinatário já possui outra Pessoa. Revise o vínculo antes de renovar o convite.' USING ERRCODE='42501';END IF;
 IF p_person IS NOT NULL AND(member_person_private.visible_person(w,p_person) IS NULL
  OR NOT public.hr_record_access('people','update',p_person)
  OR EXISTS(SELECT 1 FROM public.people p WHERE p.id=p_person AND p.workspace_id=w AND(p.archived OR p.status::text IN('terminated','offboarding')
   OR(p.profile_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM auth.users u
    WHERE u.id=p.profile_id AND nullif(lower(btrim(p_email)),'')=lower(btrim(u.email))))))) THEN
  RAISE EXCEPTION 'Pessoa indisponível, encerrada ou já vinculada.' USING ERRCODE='42501';END IF;
 RETURN true;
END $$;

-- The service callback cannot inherit a human JWT. Its deliberately narrower
-- workspace-admin case relies on the reviewed HR workspace-policy implication.
-- Freeze that implication, not people's grants: any policy/resolver/field-mask
-- DDL change fails closed until a reviewed migration re-establishes the proof.
CREATE FUNCTION member_person_private.security_fingerprint() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT encode(extensions.digest(convert_to(jsonb_build_object(
  'policies',(SELECT jsonb_agg(jsonb_build_object('name',p.polname,'command',p.polcmd,'permissive',p.polpermissive,
   'roles',p.polroles,'qual',pg_get_expr(p.polqual,p.polrelid),'check',pg_get_expr(p.polwithcheck,p.polrelid)) ORDER BY p.polname)
   FROM pg_policy p WHERE p.polrelid='public.people'::regclass AND p.polcmd IN('r','w','*')),
  'functions',(SELECT jsonb_agg(jsonb_build_object('name',s.signature,'definition',pg_get_functiondef(p.oid),
   'owner',p.proowner,'acl',p.proacl) ORDER BY s.signature) FROM unnest(ARRAY[
   'public.hr_people_full_workspaces(text)','public.hr_people_access(uuid,text,uuid,uuid,uuid)',
   'public.hr_scope_permission(uuid,text,text,boolean,boolean)','public.shared_field_context()',
   'public.shared_field_mask_row(text,jsonb)','public.shared_field_mode_for(jsonb,text,text)',
   'public.is_read_only_view()','techerp_api.effective_permissions_unchecked(uuid,uuid)'])s(signature)
   JOIN pg_proc p ON p.oid=to_regprocedure(s.signature)))::text,'UTF8'),'sha256'),'hex')
$$;
INSERT INTO member_person_private.security_snapshot VALUES(true,member_person_private.security_fingerprint());

-- Recipient-only service callback rechecks the inviter's current workspace-wide
-- authority. No JWT/session impersonation, token read, role grant or name match.
CREATE FUNCTION member_person_private.assert_invite_identity(i public.workspace_invites) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE keys text[];BEGIN
 IF NOT public.is_workspace_member(i.workspace_id,i.invited_by)
  OR NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=i.invited_by AND p.active_workspace_id=i.workspace_id)
  OR NOT public.is_workspace_admin_v2(i.workspace_id,i.invited_by) THEN
  RAISE EXCEPTION 'Responsável pelo convite sem administração ativa.' USING ERRCODE='42501';END IF;
 SELECT coalesce(array_agg(k),'{}') INTO keys FROM techerp_api.effective_permissions_unchecked(i.invited_by,i.workspace_id)k;
 IF NOT('system.members.manage.workspace'=ANY(keys)) THEN RAISE EXCEPTION 'Responsável sem permissão atual de membros.' USING ERRCODE='42501';END IF;
 IF NOT public.member_person_policy_required(i.workspace_id) AND i.person_id IS NULL
  AND i.member_identity_kind='collaborator' AND nullif(btrim(i.member_identity_reason),'') IS NULL THEN RETURN;END IF;
 IF NOT('techpeople.member_links.view.workspace'=ANY(keys) AND 'techpeople.member_links.manage.workspace'=ANY(keys))
  OR(i.member_identity_kind<>'collaborator' AND i.person_id IS NOT NULL)
  OR length(btrim(coalesce(i.member_identity_reason,''))) NOT BETWEEN 10 AND 2000
  OR(public.member_person_policy_required(i.workspace_id) AND i.member_identity_kind='collaborator' AND i.person_id IS NULL) THEN
  RAISE EXCEPTION 'O vínculo do convite precisa ser revisto pelo administrador.' USING ERRCODE='42501';END IF;
 IF EXISTS(SELECT 1 FROM auth.users u JOIN public.people p ON p.profile_id=u.id AND p.workspace_id=i.workspace_id
  WHERE nullif(lower(btrim(i.email)),'')=lower(btrim(u.email)) AND p.id IS DISTINCT FROM i.person_id) THEN
  RAISE EXCEPTION 'O destinatário já possui outra Pessoa. Revise o vínculo antes de renovar o convite.' USING ERRCODE='42501';END IF;
 IF i.person_id IS NOT NULL AND member_person_private.security_fingerprint() IS DISTINCT FROM
  (SELECT fingerprint FROM member_person_private.security_snapshot WHERE id) THEN
  RAISE EXCEPTION 'A política de pessoas mudou. A validação do convite exige revisão técnica.' USING ERRCODE='42501';END IF;
 IF i.person_id IS NOT NULL AND(NOT('techpeople.people.view.workspace'=ANY(keys) AND 'techpeople.people.update.workspace'=ANY(keys))
  OR NOT EXISTS(SELECT 1 FROM public.people p WHERE p.id=i.person_id AND p.workspace_id=i.workspace_id
   AND NOT p.archived AND p.status::text NOT IN('terminated','offboarding')
   AND(p.profile_id IS NULL OR EXISTS(SELECT 1 FROM auth.users u
    WHERE u.id=p.profile_id AND lower(btrim(u.email))=lower(btrim(i.email)))))) THEN
  RAISE EXCEPTION 'Pessoa do convite indisponível ou sem autoridade atual do responsável.' USING ERRCODE='42501';END IF;
END $$;

CREATE FUNCTION public.member_person_link_set(w uuid,p_member uuid,p_person uuid,p_kind text,p_reason text,p_expected_person uuid,p_revision integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE current_person uuid;current_count integer;rev integer;BEGIN
 IF NOT member_person_private.access(w,true) THEN RAISE EXCEPTION 'Sem permissão para alterar o vínculo.' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('member-person-workspace:'||w::text,0));
 SELECT count(*),(array_agg(id ORDER BY id))[1] INTO current_count,current_person FROM public.people WHERE workspace_id=w AND profile_id=p_member;
 SELECT revision INTO rev FROM member_person_private.heads WHERE workspace_id=w AND member_id=p_member FOR UPDATE;
 IF p_revision IS NULL OR p_revision<0 OR coalesce(rev,0)<>p_revision OR current_count>1
  OR current_person IS DISTINCT FROM p_expected_person THEN RAISE EXCEPTION 'O vínculo mudou. Reabra e confira antes de salvar.' USING ERRCODE='40001';END IF;
 IF current_person IS NOT NULL AND(member_person_private.visible_person(w,current_person) IS NULL
  OR NOT public.hr_record_access('people','update',current_person)) THEN
  RAISE EXCEPTION 'Sem permissão para alterar a pessoa vinculada.' USING ERRCODE='42501';END IF;
 IF p_person IS NOT NULL AND(member_person_private.visible_person(w,p_person) IS NULL
  OR NOT public.hr_record_access('people','update',p_person)) THEN
  RAISE EXCEPTION 'Sem permissão para vincular esta pessoa.' USING ERRCODE='42501';END IF;
 PERFORM member_person_private.set_identity(w,p_member,p_person,p_kind,p_reason,auth.uid(),'manual');
 RETURN public.member_person_context(w,p_member,NULL,'');
END $$;

-- Legacy table policies allow administrators to write invitations directly.
-- They cannot delegate the new identity check to another inviter or forge an
-- acceptance. Trusted server/RPC transports repeat their own actor checks.
CREATE FUNCTION member_person_private.invite_identity_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
BEGIN
 IF current_user IN('postgres','supabase_admin','service_role') THEN RETURN NEW;END IF;
 IF auth.uid() IS NULL OR NEW.invited_by IS DISTINCT FROM auth.uid() THEN
  RAISE EXCEPTION 'O convite deve ser criado pelo administrador autenticado.' USING ERRCODE='42501';END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.hiring_engagement_id IS NOT NULL OR NEW.accepted_at IS NOT NULL
   OR nullif(to_jsonb(NEW)->>'accepted_by','') IS NOT NULL THEN
   RAISE EXCEPTION 'Use os fluxos próprios de convite e aceite.' USING ERRCODE='42501';END IF;
 ELSE
  IF NEW.invited_by IS DISTINCT FROM OLD.invited_by OR NEW.workspace_id IS DISTINCT FROM OLD.workspace_id
   OR NEW.email IS DISTINCT FROM OLD.email OR NEW.token IS DISTINCT FROM OLD.token
   OR OLD.hiring_engagement_id IS NOT NULL OR NEW.hiring_engagement_id IS DISTINCT FROM OLD.hiring_engagement_id
   OR NEW.accepted_at IS DISTINCT FROM OLD.accepted_at
   OR(to_jsonb(NEW)->'accepted_by') IS DISTINCT FROM(to_jsonb(OLD)->'accepted_by') THEN
   RAISE EXCEPTION 'A origem e o aceite do convite não podem ser alterados diretamente.' USING ERRCODE='42501';END IF;
 END IF;
 PERFORM public.member_person_invite_validate(NEW.workspace_id,NEW.person_id,NEW.member_identity_kind,NEW.member_identity_reason,NEW.email);
 RETURN NEW;
END $$;
CREATE TRIGGER zzzzzz_member_person_invite_identity BEFORE INSERT OR UPDATE ON public.workspace_invites
 FOR EACH ROW EXECUTE FUNCTION member_person_private.invite_identity_guard();

CREATE FUNCTION member_person_private.people_identity_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE old_profile uuid;BEGIN
 IF TG_OP='UPDATE' THEN old_profile:=OLD.profile_id;END IF;
 IF TG_OP='UPDATE' AND NEW.workspace_id IS DISTINCT FROM OLD.workspace_id AND(NEW.profile_id IS NOT NULL OR OLD.profile_id IS NOT NULL) THEN
  RAISE EXCEPTION 'O vínculo não pode ser movido para outro workspace.' USING ERRCODE='42501';END IF;
 IF NEW.profile_id IS NOT DISTINCT FROM old_profile THEN RETURN NEW;END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('member-person-workspace:'||NEW.workspace_id::text,0));
 IF NEW.profile_id IS NOT NULL THEN
  IF NOT EXISTS(SELECT 1 FROM public.workspace_members wm WHERE wm.workspace_id=NEW.workspace_id AND wm.user_id=NEW.profile_id)
   OR EXISTS(SELECT 1 FROM public.people p WHERE p.workspace_id=NEW.workspace_id AND p.profile_id=NEW.profile_id AND p.id<>NEW.id) THEN
   RAISE EXCEPTION 'O membro é de outro workspace ou já possui pessoa vinculada.' USING ERRCODE='23514';END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM member_person_private.operations o WHERE o.transaction_id=txid_current() AND o.backend_id=pg_backend_pid()
  AND o.person_id=NEW.id AND o.previous_member IS NOT DISTINCT FROM old_profile AND o.next_member IS NOT DISTINCT FROM NEW.profile_id) THEN RETURN NEW;END IF;
 RAISE EXCEPTION 'Altere o usuário da pessoa somente pelo vínculo explícito de membros ou pela admissão.' USING ERRCODE='42501';
END $$;
CREATE TRIGGER zzzzzz_member_person_identity BEFORE INSERT OR UPDATE ON public.people
 FOR EACH ROW EXECUTE FUNCTION member_person_private.people_identity_guard();

-- Canonical admission keeps every existing check and access-model grant. Only
-- its identity write receives an exact private transaction capability; a forged
-- app.hiring_accept setting cannot create an account/person association.
CREATE OR REPLACE FUNCTION public.hiring_accept_invite(p_token text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE i workspace_invites;e hiring_engagements;pe people;v hiring_access_model_versions;g hiring_access_grants;s uuid;assignment uuid;email_value text;limits integer;members integer;BEGIN
 IF auth.uid() IS NULL OR public.is_read_only_view() THEN RAISE EXCEPTION 'Entre na conta do destinatário para aceitar.' USING ERRCODE='42501';END IF;
 SELECT * INTO i FROM workspace_invites WHERE token=p_token AND hiring_engagement_id IS NOT NULL FOR UPDATE;
 SELECT email INTO email_value FROM auth.users WHERE id=auth.uid();
 IF i.id IS NULL OR i.expires_at<=now() OR lower(i.email) IS DISTINCT FROM lower(email_value) THEN RAISE EXCEPTION 'Convite inválido, expirado ou de outro destinatário.' USING ERRCODE='42501';END IF;
 IF NOT public.is_workspace_member(i.workspace_id,i.invited_by) OR NOT public.is_workspace_admin_v2(i.workspace_id,i.invited_by)
 OR NOT EXISTS(SELECT 1 FROM techerp_api.effective_permissions_unchecked(i.invited_by,i.workspace_id) k WHERE k='system.roles.manage.workspace')
 OR NOT EXISTS(SELECT 1 FROM techerp_api.effective_permissions_unchecked(i.invited_by,i.workspace_id) k WHERE k='techpeople.employment.manage.workspace') THEN RAISE EXCEPTION 'Responsável do convite sem autorização atual.' USING ERRCODE='42501';END IF;
 SELECT * INTO e FROM hiring_engagements WHERE id=i.hiring_engagement_id AND workspace_id=i.workspace_id FOR UPDATE;
 IF e.id IS NULL OR e.status<>'active' OR(e.ends_at IS NOT NULL AND e.ends_at<current_date) THEN RAISE EXCEPTION 'Vínculo encerrado ou expirado.';END IF;
 IF e.purpose='client' AND e.commercial_contract_id IS DISTINCT FROM(SELECT hiring_contract_id FROM ats_jobs WHERE id=e.job_id AND workspace_id=e.workspace_id) THEN RAISE EXCEPTION 'A origem comercial mudou; revise o vínculo.';END IF;
 IF public.hiring_recruitment_reason(e.workspace_id,e.job_id) IS NOT NULL THEN RAISE EXCEPTION 'Autorização da contratação precisa ser revista.';END IF;
 SELECT * INTO pe FROM people WHERE id=e.person_id AND workspace_id=e.workspace_id FOR UPDATE;
 IF pe.archived OR pe.status::text<>'active' OR(pe.profile_id IS NOT NULL AND pe.profile_id<>auth.uid()) OR lower(pe.email) IS DISTINCT FROM lower(email_value) THEN RAISE EXCEPTION 'Pessoa ou destinatário incompatível.';END IF;
 SELECT * INTO g FROM hiring_access_grants WHERE engagement_id=e.id AND revoked_at IS NULL;
 IF i.accepted_at IS NOT NULL THEN IF g.user_id=auth.uid() AND g.revoked_at IS NULL THEN RETURN e.id;ELSE RAISE EXCEPTION 'Convite já utilizado.';END IF;END IF;
 IF EXISTS(SELECT 1 FROM workspace_members WHERE workspace_id=e.workspace_id AND user_id=auth.uid() AND status<>'active') THEN RAISE EXCEPTION 'Membership inativo: administrador deve reativar explicitamente.';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('hiring-seats:'||e.workspace_id::text,0));
 IF NOT EXISTS(SELECT 1 FROM workspace_members WHERE workspace_id=e.workspace_id AND user_id=auth.uid()) THEN
  limits:=public.get_entitlement_limit(e.workspace_id,'users.max');SELECT count(*) INTO members FROM workspace_members WHERE workspace_id=e.workspace_id AND NOT is_test_user;
  IF limits IS NOT NULL AND members>=limits THEN RAISE EXCEPTION 'Limite de usuários atingido.';END IF;
  INSERT INTO workspace_members(workspace_id,user_id,role,status,invited_by) VALUES(e.workspace_id,auth.uid(),'member','active',i.invited_by);
 END IF;
 SELECT * INTO v FROM hiring_access_model_versions WHERE id=e.model_version_id AND workspace_id=e.workspace_id;IF v.id IS NULL OR cardinality(v.permission_keys)=0 THEN RAISE EXCEPTION 'Modelo de acesso sem versão válida.';END IF;
 PERFORM set_config('app.hiring_accept',e.id::text,true);
 IF pe.profile_id IS NULL THEN
  INSERT INTO member_person_private.operations VALUES(txid_current(),pg_backend_pid(),pe.id,NULL,auth.uid());
  UPDATE people SET profile_id=auth.uid() WHERE id=pe.id AND profile_id IS NULL;
  DELETE FROM member_person_private.operations WHERE transaction_id=txid_current() AND backend_id=pg_backend_pid() AND person_id=pe.id;
  PERFORM member_person_private.record(e.workspace_id,auth.uid(),NULL,pe.id,'collaborator',
   'Vínculo confirmado no aceite autenticado do convite de admissão.',auth.uid(),'hiring');
 END IF;
 PERFORM set_config('app.hiring_accept','',true);
 PERFORM set_config('app.hiring_grant','on',true);
 INSERT INTO permission_sets(owner_id,workspace_id,module,name,description,is_system) VALUES(e.workspace_id,e.workspace_id,'__hiring__','Vínculo '||e.id::text||' · '||gen_random_uuid()::text,v.name||' · revisão '||v.revision,false) RETURNING id INTO s;
 INSERT INTO permission_set_items(set_id,permission_key) SELECT s,k FROM unnest(v.permission_keys)k;
 INSERT INTO user_permission_sets(user_id,owner_id,workspace_id,set_id) VALUES(auth.uid(),e.workspace_id,e.workspace_id,s) RETURNING id INTO assignment;
 INSERT INTO hiring_access_grants(workspace_id,engagement_id,user_id,set_id,assignment_id) VALUES(e.workspace_id,e.id,auth.uid(),s,assignment);
 PERFORM set_config('app.hiring_grant','off',true);PERFORM set_config('app.hiring_invite','on',true);
 UPDATE workspace_invites SET accepted_at=now() WHERE id=i.id;PERFORM set_config('app.hiring_invite','off',true);
 INSERT INTO hiring_employment_events(workspace_id,engagement_id,actor_id,kind,detail) VALUES(e.workspace_id,e.id,auth.uid(),'access_accepted',jsonb_build_object('model_version',v.id,'assignment',assignment));
 -- Sem user_job_roles: cargo comercial genérico não é concedido.
 RETURN e.id;
END $$;

CREATE FUNCTION member_person_private.activation_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE current_status text;kind text;BEGIN
 IF NOT public.member_person_policy_required(NEW.workspace_id) OR NEW.status<>'active'
  OR(TG_OP='UPDATE' AND OLD.status='active' AND OLD.workspace_id=NEW.workspace_id AND OLD.user_id=NEW.user_id) THEN RETURN NULL;END IF;
 SELECT status INTO current_status FROM public.workspace_members WHERE workspace_id=NEW.workspace_id AND user_id=NEW.user_id;
 IF current_status IS DISTINCT FROM 'active' THEN RETURN NULL;END IF;
 SELECT identity_kind INTO kind FROM member_person_private.heads WHERE workspace_id=NEW.workspace_id AND member_id=NEW.user_id;
 IF kind IN('external','technical') THEN RETURN NULL;END IF;
 IF(SELECT count(*)=1 AND bool_and(NOT p.archived AND p.status::text NOT IN('terminated','offboarding')) FROM public.people p
  WHERE p.workspace_id=NEW.workspace_id AND p.profile_id=NEW.user_id) THEN RETURN NULL;END IF;
 RAISE EXCEPTION 'Colaborador exige uma Pessoa vinculada antes da ativação. Regularize o vínculo ou registre exceção explícita.' USING ERRCODE='23514';
END $$;
CREATE CONSTRAINT TRIGGER member_person_activation AFTER INSERT OR UPDATE ON public.workspace_members
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION member_person_private.activation_guard();

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA member_person_private FROM PUBLIC,anon,authenticated,service_role,techerp_api_subject;
GRANT EXECUTE ON FUNCTION member_person_private.visible_people(uuid,text),member_person_private.visible_person(uuid,uuid) TO techerp_api_subject;
REVOKE ALL ON FUNCTION public.member_person_context(uuid,uuid,uuid,text),public.member_person_link_set(uuid,uuid,uuid,text,text,uuid,integer),
 public.member_person_policy_set(uuid,boolean,integer,text),public.member_person_invite_validate(uuid,uuid,text,text,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.member_person_context(uuid,uuid,uuid,text),public.member_person_link_set(uuid,uuid,uuid,text,text,uuid,integer),
 public.member_person_policy_set(uuid,boolean,integer,text),public.member_person_invite_validate(uuid,uuid,text,text,text) TO authenticated;
REVOKE ALL ON FUNCTION public.member_person_policy_required(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.member_person_policy_required(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.hiring_accept_invite(text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.hiring_accept_invite(text) TO authenticated;
NOTIFY pgrst,'reload schema';
