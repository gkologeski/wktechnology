-- Fraud flags retain caller RLS and the canonical active-member/deny/team context.
-- This pure predicate never reads privileged data or accepts a delegated actor.
CREATE FUNCTION public.ats_fraud_scope_access(c jsonb,p_workspace uuid,p_action text,p_owner uuid)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=public,pg_temp AS $$
 SELECT coalesce(c->>'workspace'=p_workspace::text AND c->>'actor' IS NOT NULL
  AND p_action IN('view','create','update','delete')
  AND(p_action='view' OR NOT coalesce((c->>'read_only')::boolean,true))
  AND(c->'keys'?( 'techhire.fraud_flags.'||p_action||'.workspace')
   OR(c->'keys'?('techhire.fraud_flags.'||p_action||'.own') AND c->>'actor'=p_owner::text)
   OR(c->'keys'?('techhire.fraud_flags.'||p_action||'.team') AND(c->>'actor'=p_owner::text OR c->'team'?p_owner::text))),false)
$$;
REVOKE ALL ON FUNCTION public.ats_fraud_scope_access(jsonb,uuid,text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.ats_fraud_scope_access(jsonb,uuid,text,uuid) TO authenticated;

ALTER TABLE public.ats_candidate_flags ENABLE ROW LEVEL SECURITY;
-- Permissive policies combine by OR; remove the legacy owner/workspace bypasses.
-- Existing restrictive policies (workspace/View As) are deliberately retained.
DO $$DECLARE p record;BEGIN
 FOR p IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename='ats_candidate_flags'
 AND permissive='PERMISSIVE' AND('authenticated'=ANY(roles) OR 'public'=ANY(roles)) LOOP
  EXECUTE format('DROP POLICY %I ON public.ats_candidate_flags',p.policyname);
 END LOOP;
END $$;
CREATE POLICY fraud_view ON public.ats_candidate_flags FOR SELECT TO authenticated USING(
 public.ats_fraud_scope_access((SELECT public.work_access_context()),workspace_id,'view',owner_id)
 AND public.hr_record_access('candidates','view',candidate_id)
 AND EXISTS(SELECT 1 FROM public.ats_candidates c WHERE c.id=candidate_id AND c.workspace_id=ats_candidate_flags.workspace_id)
);
CREATE POLICY fraud_create ON public.ats_candidate_flags FOR INSERT TO authenticated WITH CHECK(
 owner_id=(SELECT auth.uid())
 AND public.ats_fraud_scope_access((SELECT public.work_access_context()),workspace_id,'view',owner_id)
 AND public.ats_fraud_scope_access((SELECT public.work_access_context()),workspace_id,'create',owner_id)
 AND public.hr_record_access('candidates','view',candidate_id)
 AND EXISTS(SELECT 1 FROM public.ats_candidates c WHERE c.id=candidate_id AND c.workspace_id=ats_candidate_flags.workspace_id)
);
CREATE POLICY fraud_update ON public.ats_candidate_flags FOR UPDATE TO authenticated USING(
 public.ats_fraud_scope_access((SELECT public.work_access_context()),workspace_id,'view',owner_id)
 AND public.ats_fraud_scope_access((SELECT public.work_access_context()),workspace_id,'update',owner_id)
 AND public.hr_record_access('candidates','view',candidate_id)
 AND EXISTS(SELECT 1 FROM public.ats_candidates c WHERE c.id=candidate_id AND c.workspace_id=ats_candidate_flags.workspace_id)
) WITH CHECK(
 public.ats_fraud_scope_access((SELECT public.work_access_context()),workspace_id,'view',owner_id)
 AND public.ats_fraud_scope_access((SELECT public.work_access_context()),workspace_id,'update',owner_id)
 AND public.hr_record_access('candidates','view',candidate_id)
 AND EXISTS(SELECT 1 FROM public.ats_candidates c WHERE c.id=candidate_id AND c.workspace_id=ats_candidate_flags.workspace_id)
);
CREATE POLICY fraud_delete ON public.ats_candidate_flags FOR DELETE TO authenticated USING(
 public.ats_fraud_scope_access((SELECT public.work_access_context()),workspace_id,'view',owner_id)
 AND public.ats_fraud_scope_access((SELECT public.work_access_context()),workspace_id,'delete',owner_id)
 AND public.hr_record_access('candidates','view',candidate_id)
 AND EXISTS(SELECT 1 FROM public.ats_candidates c WHERE c.id=candidate_id AND c.workspace_id=ats_candidate_flags.workspace_id)
);
NOTIFY pgrst,'reload schema';
