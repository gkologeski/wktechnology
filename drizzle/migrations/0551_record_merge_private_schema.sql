CREATE SCHEMA IF NOT EXISTS merge_private;
REVOKE ALL ON SCHEMA merge_private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA merge_private TO authenticated, service_role;

ALTER FUNCTION public.record_merge_apply(text, uuid, uuid, text[]) SET SCHEMA merge_private;
ALTER FUNCTION public.record_merge_undo(uuid) SET SCHEMA merge_private;
ALTER FUNCTION public.record_merge_preview(text, uuid, uuid) SET SCHEMA merge_private;

REVOKE ALL ON FUNCTION merge_private.record_merge_apply(text, uuid, uuid, text[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION merge_private.record_merge_undo(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION merge_private.record_merge_preview(text, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION merge_private.record_merge_apply(text, uuid, uuid, text[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION merge_private.record_merge_undo(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION merge_private.record_merge_preview(text, uuid, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.record_merge_apply(p_entity text, p_primary uuid, p_secondary uuid, p_fields text[])
RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path = public
AS $$ SELECT merge_private.record_merge_apply(p_entity, p_primary, p_secondary, p_fields) $$;

CREATE OR REPLACE FUNCTION public.record_merge_undo(p_merge_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public
AS $$ BEGIN PERFORM merge_private.record_merge_undo(p_merge_id); END $$;

REVOKE ALL ON FUNCTION public.record_merge_apply(text, uuid, uuid, text[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.record_merge_undo(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_merge_apply(text, uuid, uuid, text[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_merge_undo(uuid) TO authenticated, service_role;

REVOKE INSERT, UPDATE, DELETE ON public.record_merges FROM anon, authenticated;