GRANT techerp_contract_writer TO CURRENT_USER;
DROP FUNCTION public.contract_create_authenticated(jsonb,jsonb,boolean);
REVOKE SELECT, INSERT ON public.contracts, public.services FROM techerp_contract_writer;
REVOKE USAGE ON SCHEMA public, auth FROM techerp_contract_writer;
REVOKE authenticated FROM techerp_contract_writer;
REVOKE techerp_contract_writer FROM CURRENT_USER;
DROP ROLE techerp_contract_writer;