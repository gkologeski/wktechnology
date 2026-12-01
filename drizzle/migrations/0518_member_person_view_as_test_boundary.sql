-- The isolated View As account is an explicit technical exception, never a human identity.
-- This service transport accepts only a just-created test account and repeats the actor
-- and role checks. It does not grant a job role or expose the identity writer to clients.
CREATE FUNCTION public.member_person_prepare_test_member(w uuid,p_actor uuid,p_user uuid,p_role uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF p_actor IS NULL OR p_user IS NULL OR p_actor=p_user
  OR public.is_workspace_member(w,p_actor) IS DISTINCT FROM true
  OR public.is_workspace_admin_v2(w,p_actor) IS DISTINCT FROM true
  OR NOT EXISTS(SELECT 1 FROM public.job_roles r WHERE r.id=p_role AND r.workspace_id=w)
 THEN RAISE EXCEPTION 'Sem autorização para preparar o usuário isolado de teste.' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('member-person-test:'||p_user::text,0));
 IF EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.user_id=p_user)
  OR EXISTS(SELECT 1 FROM public.people p WHERE p.profile_id=p_user)
  OR NOT EXISTS(SELECT 1 FROM auth.users u JOIN public.profiles p ON p.id=u.id
    WHERE u.id=p_user AND u.raw_user_meta_data->>'is_test_user'='true'
    AND u.email ~ '^ver-como\+[0-9a-f]{24}@teste\.wktechnology\.invalid$'
    AND u.created_at>=statement_timestamp()-interval '5 minutes' AND u.created_at<=statement_timestamp()
    AND p.active_workspace_id=w)
 THEN RAISE EXCEPTION 'Conta de teste nova e isolada obrigatória.' USING ERRCODE='42501';END IF;
 INSERT INTO public.workspace_members(workspace_id,user_id,role,status,is_test_user,invited_by)
 VALUES(w,p_user,'member','active',true,p_actor);
 PERFORM member_person_private.set_identity(w,p_user,NULL,'technical',
  'Conta técnica isolada do Ver como; uso temporário para validar um papel, com limpeza pelo fluxo de teste.',p_actor,'test');
END $$;
REVOKE ALL ON FUNCTION public.member_person_prepare_test_member(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.member_person_prepare_test_member(uuid,uuid,uuid,uuid) TO service_role;
