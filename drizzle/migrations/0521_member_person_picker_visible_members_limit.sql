-- Preserve the existing owner and ACL while expanding only the bounded member projection.
DO $$BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_proc p
  WHERE p.oid=to_regprocedure('public.member_person_context(uuid,uuid,uuid,text)')
   AND p.prosecdef) THEN
  RAISE EXCEPTION 'A consulta canônica de vínculos precisa da versão SECURITY DEFINER esperada.' USING ERRCODE='55000';
 END IF;
END $$;

CREATE OR REPLACE FUNCTION public.member_person_context(w uuid,p_member uuid DEFAULT NULL,p_person uuid DEFAULT NULL,p_search text DEFAULT '')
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
   ORDER BY f.full_name,wm.user_id LIMIT 200)x;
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

NOTIFY pgrst,'reload schema';