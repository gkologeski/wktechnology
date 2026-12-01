-- Executed in an isolated transaction by member-person-links-postgres.test.ts.
-- No real accounts, e-mails, passwords or remote database are used.
CREATE FUNCTION pg_temp.invite_must_reject(statement text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE rejected boolean:=false;BEGIN
 BEGIN EXECUTE statement;EXCEPTION WHEN OTHERS THEN rejected:=true;END;
 IF NOT rejected THEN RAISE EXCEPTION 'Expected invitation rejection: %',statement;END IF;
END $$;
DO $$BEGIN
 IF has_function_privilege('anon','public.workspace_invite_identity_complete(text,uuid,uuid)','EXECUTE')
  OR has_function_privilege('authenticated','public.workspace_invite_identity_complete(text,uuid,uuid)','EXECUTE')
  OR has_function_privilege('authenticated','public.workspace_invite_identity_preflight(text)','EXECUTE')
  OR NOT has_function_privilege('service_role','public.workspace_invite_identity_complete(text,uuid,uuid)','EXECUTE') THEN
  RAISE EXCEPTION 'Invitation finalizer must be service-only';END IF;
END $$;

INSERT INTO member_person_private.policies(workspace_id,required,revision,reason,actor_id)
 VALUES('aaaaaaaa-0000-4000-8000-00000000000a',true,1,'Política explicitamente ativada no teste isolado.','10000000-0000-4000-8000-000000000001')
 ON CONFLICT(workspace_id) DO NOTHING;
INSERT INTO auth.users(id,email) VALUES
 ('60000000-0000-4000-8000-000000000001','invite-one@example.test'),
 ('60000000-0000-4000-8000-000000000002','invite-two@example.test'),
 ('60000000-0000-4000-8000-000000000003','invite-three@example.test');
INSERT INTO public.profiles(id,full_name) SELECT id,email FROM auth.users WHERE id::text LIKE '60000000-%';
INSERT INTO public.people(id,workspace_id,full_name) VALUES
 ('61000000-0000-4000-8000-000000000001','aaaaaaaa-0000-4000-8000-00000000000a','Explicit first person'),
 ('61000000-0000-4000-8000-000000000002','aaaaaaaa-0000-4000-8000-00000000000a','Explicit second person');
INSERT INTO public.permission_sets(id,owner_id,workspace_id,module,name,is_system) VALUES
 ('62000000-0000-4000-8000-000000000001','aaaaaaaa-0000-4000-8000-00000000000a','aaaaaaaa-0000-4000-8000-00000000000a','fixture','Invite selected set',false),
 ('62000000-0000-4000-8000-000000000002','aaaaaaaa-0000-4000-8000-00000000000a','bbbbbbbb-0000-4000-8000-00000000000b','fixture','Foreign selected set',false);
INSERT INTO public.workspace_invites(id,workspace_id,email,role,token,invited_by,permission_set_id,person_id,member_identity_kind,member_identity_reason,expires_at)
 SELECT ('63000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'aaaaaaaa-0000-4000-8000-00000000000a',
  CASE WHEN n IN(3,4,5,6,7,8,9) THEN 'invite-two@example.test' WHEN n=10 THEN 'invite-three@example.test' ELSE 'invite-one@example.test' END,
  'member','fixture-member-invite-token-'||n,'10000000-0000-4000-8000-000000000001',
  CASE WHEN n=4 THEN '62000000-0000-4000-8000-000000000002' ELSE '62000000-0000-4000-8000-000000000001' END::uuid,
  CASE WHEN n IN(1,10) THEN NULL WHEN n IN(2,11) THEN '61000000-0000-4000-8000-000000000001' ELSE '61000000-0000-4000-8000-000000000002' END::uuid,
  CASE WHEN n=10 THEN 'technical' ELSE 'collaborator' END,'Identidade selecionada e conferida explicitamente no teste.',
  CASE WHEN n=5 THEN now()-interval '1 hour' ELSE now()+interval '1 day' END
 FROM generate_series(1,11)n;

SET LOCAL ROLE service_role;
SELECT pg_temp.invite_must_reject($q$SELECT public.workspace_invite_identity_preflight('fixture-member-invite-token-1')$q$);
SELECT pg_temp.invite_must_reject($q$SELECT public.workspace_invite_identity_complete('fixture-member-invite-token-2','60000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000002')$q$);
SELECT pg_temp.invite_must_reject($q$SELECT public.workspace_invite_identity_complete('fixture-member-invite-token-4','60000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000002')$q$);
SELECT pg_temp.invite_must_reject($q$SELECT public.workspace_invite_identity_preflight('fixture-member-invite-token-5')$q$);
SELECT pg_temp.invite_must_reject($q$SELECT public.workspace_invite_identity_complete('fixture-member-invite-token-6','60000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000001')$q$);
SELECT public.workspace_invite_identity_complete('fixture-member-invite-token-2','60000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000002');
SELECT public.workspace_invite_identity_complete('fixture-member-invite-token-2','60000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000002');
SELECT public.workspace_invite_identity_complete('fixture-member-invite-token-10','60000000-0000-4000-8000-000000000003','30000000-0000-4000-8000-000000000002');
RESET ROLE;
SET CONSTRAINTS ALL IMMEDIATE;
DO $$BEGIN
 IF (SELECT profile_id FROM people WHERE id='61000000-0000-4000-8000-000000000001') IS DISTINCT FROM '60000000-0000-4000-8000-000000000001'::uuid
 OR (SELECT count(*) FROM member_person_private.events WHERE member_id='60000000-0000-4000-8000-000000000001')<>1
 OR (SELECT identity_kind FROM member_person_private.heads WHERE member_id='60000000-0000-4000-8000-000000000003')<>'technical'
 OR EXISTS(SELECT 1 FROM workspace_members WHERE user_id='60000000-0000-4000-8000-000000000002')
 OR EXISTS(SELECT 1 FROM user_job_roles WHERE user_id='60000000-0000-4000-8000-000000000002')
 OR EXISTS(SELECT 1 FROM user_permission_sets WHERE user_id='60000000-0000-4000-8000-000000000002')
 OR EXISTS(SELECT 1 FROM workspace_invites WHERE token IN('fixture-member-invite-token-1','fixture-member-invite-token-4','fixture-member-invite-token-5','fixture-member-invite-token-6') AND accepted_at IS NOT NULL) THEN
  RAISE EXCEPTION 'Identity, grant, idempotency or rollback invariant failed';END IF;
END $$;

-- Reactivation preserves the explicit identity and never infers it from e-mail.
SET CONSTRAINTS ALL DEFERRED;
UPDATE public.workspace_members SET status='inactive' WHERE workspace_id='aaaaaaaa-0000-4000-8000-00000000000a' AND user_id='60000000-0000-4000-8000-000000000001';
SET LOCAL ROLE service_role;
SELECT public.workspace_invite_identity_complete('fixture-member-invite-token-11','60000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000002');
RESET ROLE;
SET CONSTRAINTS ALL IMMEDIATE;

-- Effective deny and an inactive inviter revoke a pending invitation's authority.
INSERT INTO public.job_role_permission_overrides(workspace_id,role_id,permission_key,effect)
 VALUES('aaaaaaaa-0000-4000-8000-00000000000a','30000000-0000-4000-8000-000000000001','system.members.manage.workspace','deny');
SET LOCAL ROLE service_role;
SELECT pg_temp.invite_must_reject($q$SELECT public.workspace_invite_identity_complete('fixture-member-invite-token-7','60000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000002')$q$);
RESET ROLE;
DELETE FROM public.job_role_permission_overrides WHERE workspace_id='aaaaaaaa-0000-4000-8000-00000000000a' AND role_id='30000000-0000-4000-8000-000000000001' AND permission_key='system.members.manage.workspace';
SAVEPOINT inactive_inviter;
UPDATE public.workspace_members SET status='inactive' WHERE workspace_id='aaaaaaaa-0000-4000-8000-00000000000a' AND user_id='10000000-0000-4000-8000-000000000001';
SET LOCAL ROLE service_role;
SELECT pg_temp.invite_must_reject($q$SELECT public.workspace_invite_identity_preflight('fixture-member-invite-token-8')$q$);
RESET ROLE;
ROLLBACK TO SAVEPOINT inactive_inviter;

-- Policy off keeps existing general invitations compatible, without creating an
-- invented person link or exception classification.
DELETE FROM member_person_private.policies WHERE workspace_id='aaaaaaaa-0000-4000-8000-00000000000a';
UPDATE public.workspace_invites SET person_id=NULL,member_identity_reason=NULL WHERE token='fixture-member-invite-token-9';
SET LOCAL ROLE service_role;
SELECT public.workspace_invite_identity_complete('fixture-member-invite-token-9','60000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000002');
RESET ROLE;
SET CONSTRAINTS ALL IMMEDIATE;
DO $$BEGIN
 IF NOT EXISTS(SELECT 1 FROM workspace_members WHERE user_id='60000000-0000-4000-8000-000000000002' AND status='active')
  OR EXISTS(SELECT 1 FROM member_person_private.heads WHERE member_id='60000000-0000-4000-8000-000000000002')
  OR EXISTS(SELECT 1 FROM people WHERE profile_id='60000000-0000-4000-8000-000000000002') THEN
  RAISE EXCEPTION 'Policy-off compatibility must not invent identity';END IF;
END $$;
