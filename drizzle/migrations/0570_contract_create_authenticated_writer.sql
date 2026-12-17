CREATE ROLE techerp_contract_writer NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS INHERIT;
GRANT authenticated TO techerp_contract_writer;
GRANT USAGE ON SCHEMA public, auth TO techerp_contract_writer;
GRANT SELECT, INSERT ON public.contracts, public.services TO techerp_contract_writer;
CREATE OR REPLACE FUNCTION public.contract_create_authenticated(p_contract jsonb, p_services jsonb DEFAULT '[]'::jsonb, p_skip_existing boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET row_security = on AS $$
BEGIN
  IF auth.uid() IS NULL OR coalesce(auth.role(), '') <> 'authenticated' THEN
    RAISE EXCEPTION 'Sessão de usuário obrigatória.' USING ERRCODE = '42501';
  END IF;
  PERFORM public.work_area_authorize('techcontracts.contracts', 'create');
  RETURN public.contract_create_batch(p_contract, p_services, p_skip_existing);
END $$;
REVOKE ALL ON FUNCTION public.contract_create_authenticated(jsonb,jsonb,boolean) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.contract_create_authenticated(jsonb,jsonb,boolean) TO authenticated;
GRANT CREATE ON SCHEMA public TO techerp_contract_writer;
GRANT techerp_contract_writer TO CURRENT_USER;
ALTER FUNCTION public.contract_create_authenticated(jsonb,jsonb,boolean) OWNER TO techerp_contract_writer;
REVOKE techerp_contract_writer FROM CURRENT_USER;
REVOKE CREATE ON SCHEMA public FROM techerp_contract_writer;