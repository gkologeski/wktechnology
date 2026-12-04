-- Atualiza a origem gravada em member_person_private.events para o valor canônico 'manual'.
DO $$
DECLARE
  def_apply text;
  def_undo text;
BEGIN
  SELECT pg_get_functiondef('public.workspace_member_merge_apply(uuid,uuid,uuid,uuid,uuid,text,boolean)'::regprocedure)
    INTO def_apply;
  SELECT pg_get_functiondef('public.workspace_member_merge_undo(uuid,uuid,text)'::regprocedure)
    INTO def_undo;

  def_apply := replace(def_apply, '''member_merge''', '''manual''');
  def_undo := replace(def_undo, '''member_merge_undo''', '''manual''');

  EXECUTE def_apply;
  EXECUTE def_undo;
END $$;

REVOKE ALL ON FUNCTION public.workspace_member_merge_apply(uuid, uuid, uuid, uuid, uuid, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.workspace_member_merge_apply(uuid, uuid, uuid, uuid, uuid, text, boolean) TO service_role;

REVOKE ALL ON FUNCTION public.workspace_member_merge_undo(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.workspace_member_merge_undo(uuid, uuid, text) TO service_role;
