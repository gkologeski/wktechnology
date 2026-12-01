-- Same active-workspace HR/RLS and field permissions, evaluated once when the
-- canonical workspace grant already covers every row. No role, link or policy changes.
-- The canonical full_name mask only retains the value or replaces it with NULL.
-- Its definition is pinned: a future value-transforming mask must be reviewed,
-- rather than accidentally exposing an untransformed name through this projection.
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
END $$;

-- CREATE OR REPLACE preserves the existing non-login owner and private ACL.
CREATE OR REPLACE FUNCTION member_person_private.visible_people(w uuid,p_search text DEFAULT '') RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 WITH field_access AS MATERIALIZED(
  SELECT CASE WHEN encode(sha256(convert_to(pg_get_functiondef(to_regprocedure('public.shared_field_mask_row(text,jsonb)')),'UTF8')),'hex')
   ='c9c2521678d1ade147b6d1a52d5ab0486f9d3c039d1724ea6465ef3e88664a30'
  THEN coalesce(public.shared_field_mask_row('people',jsonb_build_object('full_name','member-person-name-canary'))->>'full_name'
   ='member-person-name-canary',false) ELSE false END AS name_visible
 ), projected AS MATERIALIZED(
  SELECT p.id,p.status::text AS status,p.archived,
   CASE WHEN(SELECT name_visible FROM field_access) THEN p.full_name END AS label
  FROM public.people p
  WHERE p.workspace_id=w AND(SELECT name_visible FROM field_access)
   AND(w IN(SELECT public.hr_people_full_workspaces('view')) OR public.hr_record_access('people','view',p.id))
   AND(w IN(SELECT public.hr_people_full_workspaces('update')) OR public.hr_record_access('people','update',p.id))
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'label',x.label,'status',x.status,'archived',x.archived)
  ORDER BY x.label,x.id),'[]')
 FROM(SELECT id,label,status,archived FROM projected
  WHERE nullif(btrim(label),'') IS NOT NULL
   AND(btrim(coalesce(p_search,''))='' OR strpos(lower(label),lower(btrim(p_search)))>0)
  ORDER BY label,id LIMIT 50)x
$$;

CREATE OR REPLACE FUNCTION member_person_private.visible_person(w uuid,p_person uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 WITH field_access AS MATERIALIZED(
  SELECT CASE WHEN encode(sha256(convert_to(pg_get_functiondef(to_regprocedure('public.shared_field_mask_row(text,jsonb)')),'UTF8')),'hex')
   ='c9c2521678d1ade147b6d1a52d5ab0486f9d3c039d1724ea6465ef3e88664a30'
  THEN coalesce(public.shared_field_mask_row('people',jsonb_build_object('full_name','member-person-name-canary'))->>'full_name'
   ='member-person-name-canary',false) ELSE false END AS name_visible
 ), projected AS MATERIALIZED(
  SELECT p.id,p.status::text AS status,p.archived,
   CASE WHEN(SELECT name_visible FROM field_access) THEN p.full_name END AS label
  FROM public.people p
  WHERE p.workspace_id=w AND p.id=p_person AND(SELECT name_visible FROM field_access)
   AND(w IN(SELECT public.hr_people_full_workspaces('view')) OR public.hr_record_access('people','view',p.id))
 )
 SELECT jsonb_build_object('id',id,'label',label,'status',status,'archived',archived)
 FROM projected WHERE nullif(btrim(label),'') IS NOT NULL
$$;

NOTIFY pgrst,'reload schema';
