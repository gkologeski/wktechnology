DO $$
DECLARE
  def_undo text;
BEGIN
  SELECT pg_get_functiondef('public.workspace_member_merge_undo(uuid,uuid,text)'::regprocedure)
    INTO def_undo;

  def_undo := replace(
    def_undo,
    'AND clickup_user_id = ANY(ARRAY(SELECT jsonb_array_elements_text(rec.snapshot->''clickup_import_people_ids'')))',
    'AND clickup_user_id = ANY(ARRAY(SELECT jsonb_array_elements_text(rec.snapshot->''clickup_import_people_ids'')::bigint))'
  );

  EXECUTE def_undo;
END $$;

REVOKE ALL ON FUNCTION public.workspace_member_merge_undo(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.workspace_member_merge_undo(uuid, uuid, text) TO service_role;
