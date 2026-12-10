DROP FUNCTION public.record_merge_undo(uuid);
CREATE FUNCTION public.record_merge_undo(p_merge uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public
AS $$ BEGIN PERFORM merge_private.record_merge_undo(p_merge); END $$;
CREATE OR REPLACE FUNCTION public.record_merge_preview(p_entity text, p_primary uuid, p_secondary uuid)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = public
AS $$ SELECT merge_private.record_merge_preview(p_entity, p_primary, p_secondary) $$;
REVOKE ALL ON FUNCTION public.record_merge_undo(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.record_merge_preview(text, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_merge_undo(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_merge_preview(text, uuid, uuid) TO authenticated, service_role;