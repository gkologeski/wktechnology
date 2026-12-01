-- The public token handler proves control of an existing account before calling
-- this service-only boundary. Never expose it to recipient/user JWTs.
ALTER TABLE public.workspace_invites ADD COLUMN accepted_by uuid REFERENCES auth.users(id);

CREATE FUNCTION public.workspace_invite_identity_preflight(p_token text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE i public.workspace_invites;BEGIN
 IF length(coalesce(p_token,'')) NOT BETWEEN 20 AND 256 THEN
  RAISE EXCEPTION 'Convite inválido.' USING ERRCODE='42501';END IF;
 SELECT * INTO i FROM public.workspace_invites WHERE token=p_token;
 IF i.id IS NULL OR i.accepted_at IS NOT NULL OR i.expires_at<=now() OR i.hiring_engagement_id IS NOT NULL THEN
  RAISE EXCEPTION 'Convite inválido, expirado ou já utilizado.' USING ERRCODE='42501';END IF;
 PERFORM member_person_private.assert_invite_identity(i);
 IF i.permission_set_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.permission_sets s
  WHERE s.id=i.permission_set_id AND(s.workspace_id=i.workspace_id OR(s.is_system AND s.workspace_id IS NULL))) THEN
  RAISE EXCEPTION 'Conjunto de permissões indisponível neste workspace. Revise o convite.' USING ERRCODE='42501';END IF;
 RETURN true;
END $$;

CREATE FUNCTION public.workspace_invite_identity_complete(p_token text,p_user uuid,p_default_role uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE i public.workspace_invites;recipient_email text;confirmed timestamptz;limits integer;members integer;role_name text;
 needs_identity boolean;BEGIN
 IF p_user IS NULL OR length(coalesce(p_token,'')) NOT BETWEEN 20 AND 256 THEN
  RAISE EXCEPTION 'Convite inválido.' USING ERRCODE='42501';END IF;
 SELECT * INTO i FROM public.workspace_invites WHERE token=p_token FOR UPDATE;
 SELECT email,email_confirmed_at INTO recipient_email,confirmed FROM auth.users WHERE id=p_user;
 IF i.id IS NULL OR i.hiring_engagement_id IS NOT NULL OR confirmed IS NULL
  OR nullif(lower(btrim(i.email)),'') IS DISTINCT FROM nullif(lower(btrim(recipient_email)),'') THEN
  RAISE EXCEPTION 'Convite inválido ou de outro destinatário.' USING ERRCODE='42501';END IF;
 IF i.accepted_at IS NOT NULL THEN
  IF i.accepted_by=p_user THEN RETURN p_user;END IF;
  RAISE EXCEPTION 'Convite já utilizado.' USING ERRCODE='42501';END IF;
 -- Recheck authority and identity after the account operation, under the same
 -- transaction that activates membership, binds the person and consumes token.
 PERFORM public.workspace_invite_identity_preflight(p_token);
 role_name:=CASE i.role WHEN 'admin' THEN 'Workspace Admin' WHEN 'manager' THEN 'Gerente Comercial' WHEN 'member' THEN 'Vendedor' END;
 IF role_name IS NULL OR NOT EXISTS(SELECT 1 FROM public.job_roles r
  WHERE r.id=p_default_role AND r.name=role_name AND r.is_system AND r.workspace_id IS NULL) THEN
  RAISE EXCEPTION 'Cargo padrão indisponível. Revise o convite.' USING ERRCODE='42501';END IF;
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=p_user) THEN
  RAISE EXCEPTION 'Perfil do destinatário indisponível.' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('hiring-seats:'||i.workspace_id::text,0));
 IF NOT EXISTS(SELECT 1 FROM public.workspace_members WHERE workspace_id=i.workspace_id AND user_id=p_user) THEN
  limits:=public.get_entitlement_limit(i.workspace_id,'users.max');
  SELECT count(*) INTO members FROM public.workspace_members WHERE workspace_id=i.workspace_id AND NOT is_test_user;
  IF limits IS NOT NULL AND members>=limits THEN RAISE EXCEPTION 'Limite de usuários atingido.' USING ERRCODE='23514';END IF;
  INSERT INTO public.workspace_members(workspace_id,user_id,role,status,invited_by)
   VALUES(i.workspace_id,p_user,i.role,'active',i.invited_by);
 ELSE
  -- Reinvitation reactivates the same member; it never replaces their role.
  UPDATE public.workspace_members SET status='active' WHERE workspace_id=i.workspace_id AND user_id=p_user;
 END IF;
 needs_identity:=public.member_person_policy_required(i.workspace_id) OR i.person_id IS NOT NULL
  OR i.member_identity_kind<>'collaborator' OR nullif(btrim(i.member_identity_reason),'') IS NOT NULL;
 IF needs_identity THEN
  PERFORM member_person_private.bind_invited_member(i.workspace_id,p_user,i.person_id,
   i.member_identity_kind,i.member_identity_reason,i.invited_by);
 END IF;
 INSERT INTO public.user_job_roles(user_id,role_id,owner_id,workspace_id,is_primary)
  VALUES(p_user,p_default_role,i.workspace_id,i.workspace_id,true) ON CONFLICT DO NOTHING;
 INSERT INTO public.user_permission_sets(user_id,owner_id,workspace_id,set_id)
  VALUES(p_user,i.workspace_id,i.workspace_id,i.permission_set_id) ON CONFLICT DO NOTHING;
 UPDATE public.workspace_invites SET accepted_at=now(),accepted_by=p_user WHERE id=i.id;
 RETURN p_user;
END $$;

REVOKE ALL ON FUNCTION public.workspace_invite_identity_preflight(text),public.workspace_invite_identity_complete(text,uuid,uuid)
 FROM PUBLIC,anon,authenticated,techerp_api_subject;
GRANT EXECUTE ON FUNCTION public.workspace_invite_identity_preflight(text),public.workspace_invite_identity_complete(text,uuid,uuid) TO service_role;
COMMENT ON FUNCTION public.workspace_invite_identity_complete(text,uuid,uuid) IS
 'Service-only invitation completion: caller proves recipient account control; SQL rechecks current inviter authority, exact tenant, person selection, entitlement and selected access before atomic activation.';
NOTIFY pgrst,'reload schema';
