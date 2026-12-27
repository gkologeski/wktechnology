SET LOCAL search_path = pg_catalog;
DO $pre$
DECLARE t regclass;
BEGIN
  FOREACH t IN ARRAY ARRAY['public.email_unsubscribes'::regclass,'public.email_broadcast_recipients'::regclass] LOOP
    IF NOT (has_table_privilege('service_role', t, 'SELECT') AND
            has_table_privilege('service_role', t, 'UPDATE')) THEN
      RAISE EXCEPTION 'missing existing table access';
    END IF;
    IF (SELECT relrowsecurity FROM pg_class WHERE oid=t)
       AND NOT (SELECT rolbypassrls FROM pg_roles WHERE rolname='service_role') THEN
      RAISE EXCEPTION 'cannot establish complete visibility under existing RLS';
    END IF;
  END LOOP;
  IF EXISTS (SELECT FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='p2_campaign_unsubscribe_v1') THEN
    RAISE EXCEPTION 'name conflict';
  END IF;
END $pre$;
CREATE FUNCTION public.p2_campaign_unsubscribe_v1(p_token text)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path = pg_catalog
AS $fn$
DECLARE u record;
BEGIN
  IF current_user <> 'service_role' THEN
    RAISE EXCEPTION 'server only' USING ERRCODE='42501';
  END IF;
  IF p_token IS NULL OR p_token='' THEN RETURN 'invalid'; END IF;
  BEGIN
    SELECT id,workspace_id,owner_id,email,reason INTO STRICT u
      FROM public.email_unsubscribes WHERE token=p_token FOR UPDATE;
  EXCEPTION WHEN no_data_found THEN RETURN 'invalid';
  END;
  IF u.id IS NULL OR u.workspace_id IS NULL OR u.owner_id IS NULL OR nullif(u.email,'') IS NULL THEN
    RAISE EXCEPTION 'missing scope';
  END IF;
  IF u.reason IS NULL OR u.reason IN ('','__token__') THEN
    UPDATE public.email_unsubscribes SET reason='user_requested'
      WHERE id=u.id AND token=p_token AND workspace_id=u.workspace_id AND owner_id=u.owner_id
        AND email=u.email AND reason IS NOT DISTINCT FROM u.reason;
    IF NOT FOUND THEN RAISE EXCEPTION 'missing suppression'; END IF;
    u.reason := 'user_requested';
  END IF;
  UPDATE public.email_broadcast_recipients SET status='unsubscribed'
    WHERE workspace_id=u.workspace_id AND owner_id=u.owner_id AND status='pending'
      AND lower(email) COLLATE "C" = lower(u.email) COLLATE "C";
  IF NOT EXISTS (SELECT FROM public.email_unsubscribes WHERE id=u.id AND token=p_token
      AND workspace_id=u.workspace_id AND owner_id=u.owner_id AND email=u.email AND reason=u.reason)
    OR EXISTS (SELECT FROM public.email_broadcast_recipients WHERE workspace_id=u.workspace_id
      AND owner_id=u.owner_id AND status='pending' AND lower(email) COLLATE "C" = lower(u.email) COLLATE "C") THEN
    RAISE EXCEPTION 'suppression not confirmed';
  END IF;
  RETURN 'confirmed';
END $fn$;
REVOKE ALL ON FUNCTION public.p2_campaign_unsubscribe_v1(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.p2_campaign_unsubscribe_v1(text) TO service_role;
DO $check$
BEGIN
 IF has_function_privilege('anon','public.p2_campaign_unsubscribe_v1(text)','EXECUTE')
 OR has_function_privilege('authenticated','public.p2_campaign_unsubscribe_v1(text)','EXECUTE') THEN
   RAISE EXCEPTION 'unexpected client access';
 END IF;
END $check$;