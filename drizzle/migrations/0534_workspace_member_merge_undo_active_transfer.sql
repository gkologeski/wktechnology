DO $$
DECLARE
  def_undo text;
  old_block text;
  new_block text;
BEGIN
  SELECT pg_get_functiondef('public.workspace_member_merge_undo(uuid,uuid,text)'::regprocedure)
    INTO def_undo;

  old_block := $blk$      IF rec.person_action = 'transfer' AND rec.person_id IS NOT NULL THEN
        IF EXISTS (SELECT 1 FROM public.people WHERE id = rec.person_id AND workspace_id = rec.workspace_id AND profile_id = rec.canonical_user_id) THEN
          PERFORM member_person_private.set_identity(rec.workspace_id, rec.canonical_user_id, NULL, 'collaborator', p_reason, p_actor, 'manual');
          PERFORM member_person_private.set_identity(rec.workspace_id, rec.secondary_user_id, rec.person_id, 'collaborator', p_reason, p_actor, 'manual');
        END IF;$blk$;

  new_block := $blk$      IF rec.person_action = 'transfer' AND rec.person_id IS NOT NULL THEN
        IF EXISTS (SELECT 1 FROM public.people WHERE id = rec.person_id AND workspace_id = rec.workspace_id AND profile_id = rec.canonical_user_id) THEN
          PERFORM pg_advisory_xact_lock(hashtextextended('member-person-workspace:' || rec.workspace_id::text, 0));
          INSERT INTO member_person_private.operations VALUES (txid_current(), pg_backend_pid(), rec.person_id, rec.canonical_user_id, rec.secondary_user_id);
          UPDATE public.people SET profile_id = rec.secondary_user_id WHERE id = rec.person_id AND workspace_id = rec.workspace_id;
          DELETE FROM member_person_private.operations WHERE transaction_id = txid_current() AND backend_id = pg_backend_pid() AND person_id = rec.person_id;
          PERFORM member_person_private.record(rec.workspace_id, rec.canonical_user_id, rec.person_id, NULL, 'collaborator', p_reason, p_actor, 'manual');
          PERFORM member_person_private.record(rec.workspace_id, rec.secondary_user_id, NULL, rec.person_id, 'collaborator', p_reason, p_actor, 'manual');
        END IF;$blk$;

  IF position(old_block IN def_undo) = 0 THEN
    RAISE EXCEPTION 'Bloco esperado em workspace_member_merge_undo não encontrado.';
  END IF;

  def_undo := replace(def_undo, old_block, new_block);
  EXECUTE def_undo;
END $$;

REVOKE ALL ON FUNCTION public.workspace_member_merge_undo(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.workspace_member_merge_undo(uuid, uuid, text) TO service_role;
