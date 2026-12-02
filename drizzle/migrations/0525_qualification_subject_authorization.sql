-- Narrow existing qualification CRUD policies to the real polymorphic subject.
-- Caller RLS remains authoritative for leads/contacts and questionnaires; this
-- predicate grants no row/column/function privileges and has no definer bypass.
CREATE FUNCTION public.qualification_subject_access(p_workspace uuid,p_entity text,p_entity_id uuid,p_questionnaire uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public,pg_temp AS $$
 SELECT coalesce(p_workspace::text=(public.work_access_context()->>'workspace')
  AND CASE p_entity
   WHEN 'lead' THEN public.sales_record_access('leads',p_entity_id,'view')
    AND EXISTS(SELECT 1 FROM public.leads s WHERE s.id=p_entity_id AND s.workspace_id=p_workspace)
   WHEN 'contact' THEN public.sales_record_access('contacts',p_entity_id,'view')
    AND EXISTS(SELECT 1 FROM public.contacts s WHERE s.id=p_entity_id AND s.workspace_id=p_workspace)
   ELSE false END
  AND public.sales_record_access('prospecting_questionnaires',p_questionnaire,'view')
  AND EXISTS(SELECT 1 FROM public.prospecting_questionnaires q WHERE q.id=p_questionnaire AND q.workspace_id=p_workspace),false)
$$;
REVOKE ALL ON FUNCTION public.qualification_subject_access(uuid,text,uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.qualification_subject_access(uuid,text,uuid,uuid) TO authenticated;

ALTER TABLE public.prospecting_qualifications ENABLE ROW LEVEL SECURITY;
CREATE POLICY qualification_subject_boundary ON public.prospecting_qualifications AS RESTRICTIVE FOR ALL TO authenticated
USING(public.qualification_subject_access(workspace_id,entity::text,entity_id,questionnaire_id))
WITH CHECK(public.qualification_subject_access(workspace_id,entity::text,entity_id,questionnaire_id));
NOTIFY pgrst,'reload schema';
