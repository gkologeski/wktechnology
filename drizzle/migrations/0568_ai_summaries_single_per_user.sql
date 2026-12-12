DELETE FROM public.ai_summaries s
USING (
  SELECT id, row_number() OVER (PARTITION BY workspace_id, owner_id, entity, entity_id ORDER BY created_at DESC, id DESC) rn
  FROM public.ai_summaries
) d
WHERE s.id = d.id AND d.rn > 1;

CREATE UNIQUE INDEX ai_summaries_one_per_user_uidx
  ON public.ai_summaries (workspace_id, owner_id, entity, entity_id);

CREATE POLICY sales_replace_own ON public.ai_summaries
  FOR UPDATE TO authenticated
  USING (owner_id = (SELECT auth.uid()))
  WITH CHECK (owner_id = (SELECT auth.uid()) AND sales_summary_context_access((SELECT sales_access_context()), workspace_id, owner_id, entity, entity_id, source_refs, 'create'::text));