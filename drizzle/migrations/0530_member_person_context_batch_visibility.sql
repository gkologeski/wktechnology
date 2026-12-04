-- Batch member/person visibility lookup under the same non-login RLS subject
-- (techerp_api_subject) and hash-pinned full_name mask so member_person_context
-- evaluates field masking and workspace-wide HR grants once per call instead of
-- once per linked member. No role, link, policy or ACL expansion.
DO $$BEGIN
 IF (SELECT count(*) FROM pg_proc p JOIN pg_roles r ON r.oid=p.proowner
  WHERE p.oid IN(to_regprocedure('member_person_private.visible_people(uuid,text)'),
   to_regprocedure('member_person_private.visible_person(uuid,uuid)'))
  AND r.rolname='techerp_api_subject' AND NOT r.rolcanlogin AND NOT r.rolsuper AND NOT r.rolbypassrls
  AND p.prosecdef)=2 THEN
  IF encode(sha256(convert_to(pg_get_functiondef(to_regprocedure('public.shared_field_mask_row(text,jsonb)')),'UTF8')),'hex')
   IS DISTINCT FROM 'c9c2521678d1ade147b6d1a52d5ab0486f9d3c039d1724ea6465ef3e88664a30' THEN
   RAISE EXCEPTION 'A máscara canônica de pessoas mudou; revise a projeção antes de aplicar.' USING ERRCODE='55000';
  END IF;
 ELSE RAISE EXCEPTION 'Os leitores RLS de pessoas precisam da versão e do proprietário esperados.' USING ERRCODE='55000';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_proc p
  WHERE p.oid=to_regprocedure('public.member_person_context(uuid,uuid,uuid,text)')
   AND p.prosecdef) THEN
  RAISE EXCEPTION 'A consulta canônica de vínculos precisa da versão SECURITY DEFINER esperada.' USING ERRCODE='55000';
 END IF;
END $$;

GRANT CREATE ON SCHEMA member_person_private TO techerp_api_subject;

CREATE OR REPLACE FUNCTION member_person_private.visible_people_by_ids(w uuid, p_ids uuid[])
RETURNS jsonb
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
 WITH ids AS MATERIALIZED(
  SELECT DISTINCT id
  FROM unnest(coalesce(p_ids, ARRAY[]::uuid[])) AS u(id)
  WHERE id IS NOT NULL
 ), field_access AS MATERIALIZED(
  SELECT CASE WHEN EXISTS(SELECT 1 FROM ids)
   AND encode(sha256(convert_to(pg_get_functiondef(to_regprocedure('public.shared_field_mask_row(text,jsonb)')),'UTF8')),'hex')
    ='c9c2521678d1ade147b6d1a52d5ab0486f9d3c039d1724ea6465ef3e88664a30'
  THEN coalesce(public.shared_field_mask_row('people',jsonb_build_object('full_name','member-person-name-canary'))->>'full_name'
   ='member-person-name-canary',false) ELSE false END AS name_visible
 ), full_view AS MATERIALIZED(
  SELECT CASE WHEN (SELECT name_visible FROM field_access)
   THEN w IN (SELECT public.hr_people_full_workspaces('view'))
   ELSE false END AS ok
 ), projected AS MATERIALIZED(
  SELECT p.id, p.status::text AS status, p.archived,
   CASE WHEN (SELECT name_visible FROM field_access) THEN p.full_name END AS label
  FROM public.people p
  JOIN ids ON ids.id = p.id
  WHERE p.workspace_id = w
   AND (SELECT name_visible FROM field_access)
   AND ((SELECT ok FROM full_view) OR public.hr_record_access('people','view',p.id))
 )
 SELECT coalesce(
  jsonb_object_agg(id::text, jsonb_build_object('id',id,'label',label,'status',status,'archived',archived)),
  '{}'::jsonb
 )
 FROM projected
 WHERE nullif(btrim(label),'') IS NOT NULL
$$;

ALTER FUNCTION member_person_private.visible_people_by_ids(uuid, uuid[]) OWNER TO techerp_api_subject;
REVOKE CREATE ON SCHEMA member_person_private FROM techerp_api_subject;
REVOKE ALL ON FUNCTION member_person_private.visible_people_by_ids(uuid, uuid[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION member_person_private.visible_people_by_ids(uuid, uuid[]) TO techerp_api_subject;

-- Preserve the existing owner and ACL of member_person_context while replacing
-- the per-member visible_person loop with a single batched RLS-scoped read.
CREATE OR REPLACE FUNCTION public.member_person_context(w uuid, p_member uuid DEFAULT NULL, p_person uuid DEFAULT NULL, p_search text DEFAULT '')
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
 person uuid;
 person_count integer;
 visible jsonb;
 links jsonb := '[]';
 manage boolean;
 can_members boolean;
 member_options jsonb := '[]';
 hist jsonb := '[]';
 person_options jsonb := '[]';
 target_member uuid;
 visible_map jsonb := '{}';
BEGIN
 IF NOT member_person_private.access(w, false) OR length(coalesce(p_search, '')) > 160 THEN
  RAISE EXCEPTION 'Vínculo indisponível ou sem permissão.' USING ERRCODE = '42501';
 END IF;
 manage := member_person_private.access(w, true);
 can_members := public.user_has_permission(auth.uid(), w, 'system.members.view.workspace');
 IF p_person IS NOT NULL AND member_person_private.visible_person(w, p_person) IS NULL THEN
  RAISE EXCEPTION 'Pessoa indisponível neste acesso.' USING ERRCODE = '42501';
 END IF;
 IF p_member IS NOT NULL AND NOT can_members AND NOT EXISTS(
  SELECT 1 FROM public.people p WHERE p.id = p_person AND p.workspace_id = w AND p.profile_id = p_member
 ) THEN
  RAISE EXCEPTION 'Membro indisponível neste acesso.' USING ERRCODE = '42501';
 END IF;
 IF p_member IS NULL AND p_person IS NULL AND NOT can_members THEN
  RAISE EXCEPTION 'Sem permissão para consultar os membros.' USING ERRCODE = '42501';
 END IF;

 IF p_member IS NULL AND p_person IS NOT NULL THEN
  SELECT profile_id INTO target_member FROM public.people WHERE id = p_person AND workspace_id = w;
 END IF;

 WITH scoped_members AS MATERIALIZED (
  SELECT wm.user_id, wm.status, f.full_name
  FROM public.workspace_members wm
  JOIN public.profiles f ON f.id = wm.user_id
  WHERE wm.workspace_id = w
   AND (p_member IS NULL OR wm.user_id = p_member)
   AND (p_member IS NOT NULL OR p_person IS NULL OR wm.user_id = target_member)
 ),
 member_people AS MATERIALIZED (
  SELECT p.profile_id, count(*)::integer AS person_count, (array_agg(p.id ORDER BY p.id))[1] AS person_id
  FROM public.people p
  JOIN scoped_members sm ON sm.user_id = p.profile_id
  WHERE p.workspace_id = w
  GROUP BY p.profile_id
 ),
 vis AS MATERIALIZED (
  SELECT member_person_private.visible_people_by_ids(
   w,
   coalesce(array_agg(mp.person_id) FILTER (WHERE mp.person_count = 1), ARRAY[]::uuid[])
  ) AS map
  FROM member_people mp
 )
 SELECT
  coalesce(jsonb_agg(
   jsonb_build_object(
    'memberId', sm.user_id,
    'memberName', sm.full_name,
    'memberStatus', sm.status,
    'identityKind', coalesce(h.identity_kind, 'collaborator'),
    'exceptionReason', CASE WHEN manage THEN h.reason END,
    'revision', coalesce(h.revision, 0),
    'person', CASE WHEN coalesce(mp.person_count, 0) = 1 THEN (SELECT map FROM vis)->(mp.person_id::text) END,
    'linkStatus', CASE
     WHEN coalesce(mp.person_count, 0) > 1 THEN 'ambiguous'
     WHEN mp.person_id IS NOT NULL AND ((SELECT map FROM vis)->(mp.person_id::text)) IS NULL THEN 'unavailable'
     WHEN mp.person_id IS NOT NULL THEN 'linked'
     ELSE 'pending'
    END
   )
   ORDER BY sm.full_name, sm.user_id
  ), '[]'::jsonb),
  (SELECT map FROM vis)
 INTO links, visible_map
 FROM scoped_members sm
 LEFT JOIN member_person_private.heads h ON h.workspace_id = w AND h.member_id = sm.user_id
 LEFT JOIN member_people mp ON mp.profile_id = sm.user_id;

 IF p_person IS NOT NULL THEN
  manage := manage AND public.hr_record_access('people', 'update', p_person);
 END IF;
 IF p_member IS NOT NULL AND jsonb_array_length(links) = 1 THEN
  SELECT count(*)::integer, (array_agg(id ORDER BY id))[1]
  INTO person_count, person
  FROM public.people
  WHERE workspace_id = w AND profile_id = p_member;
  visible := CASE WHEN person_count = 1 THEN visible_map->(person::text) END;
  IF person_count > 1 OR (person IS NOT NULL AND (visible IS NULL OR NOT public.hr_record_access('people', 'update', person))) THEN
   manage := false;
  END IF;
 END IF;

 IF manage AND can_members THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.user_id, 'label', x.full_name, 'status', x.status) ORDER BY x.full_name, x.user_id), '[]')
  INTO member_options
  FROM (
   SELECT wm.user_id, wm.status, f.full_name
   FROM public.workspace_members wm
   JOIN public.profiles f ON f.id = wm.user_id
   WHERE wm.workspace_id = w
    AND (btrim(coalesce(p_search, '')) = '' OR strpos(lower(coalesce(f.full_name, '')), lower(btrim(p_search))) > 0)
   ORDER BY f.full_name, wm.user_id
   LIMIT 200
  ) x;
  person_options := member_person_private.visible_people(w, p_search);
 END IF;

 IF p_member IS NOT NULL AND manage THEN
  WITH recent_events AS MATERIALIZED (
   SELECT *
   FROM member_person_private.events
   WHERE workspace_id = w AND member_id = p_member
   ORDER BY revision DESC
   LIMIT 20
  ),
  hist_vis AS MATERIALIZED (
   SELECT member_person_private.visible_people_by_ids(
    w,
    coalesce(array_agg(DISTINCT re.person_id) FILTER (WHERE re.person_id IS NOT NULL), ARRAY[]::uuid[])
   ) AS map
   FROM recent_events re
  )
  SELECT coalesce(jsonb_agg(
   jsonb_build_object(
    'revision', x.revision,
    'kind', x.identity_kind,
    'reason', x.reason,
    'personId', CASE WHEN x.person_id IS NOT NULL AND ((SELECT map FROM hist_vis)->(x.person_id::text)) IS NOT NULL THEN x.person_id END,
    'actorName', (SELECT f.full_name FROM public.profiles f WHERE f.id = x.actor_id AND EXISTS(SELECT 1 FROM public.workspace_members wm WHERE wm.workspace_id = w AND wm.user_id = f.id)),
    'createdAt', x.created_at
   )
   ORDER BY x.revision DESC
  ), '[]')
  INTO hist
  FROM recent_events x;
 END IF;

 RETURN jsonb_build_object(
  'canManage', manage,
  'links', links,
  'people', person_options,
  'members', member_options,
  'history', hist,
  'policyRequired', public.member_person_policy_required(w),
  'policyRevision', coalesce((SELECT revision FROM member_person_private.policies WHERE workspace_id = w), 0)
 );
END $$;

NOTIFY pgrst, 'reload schema';