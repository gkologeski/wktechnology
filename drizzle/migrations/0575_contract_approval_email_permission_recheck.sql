REVOKE ALL ON FUNCTION public.contract_handoff_user_ready(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.contract_handoff_user_ready(uuid,uuid,text) TO service_role;
NOTIFY pgrst, 'reload schema';