-- The canonical legacy calculation uses session-local temporary tables.
-- Keep the original body and access checks, allowing its POST transaction to
-- execute temporary scratch work. No persistent business rows or grants change.
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid='public.project_finance_profitability(uuid,date,date,text)'::regprocedure
  AND NOT prosecdef AND provolatile='s' AND md5(prosrc)='0314cc6aa1f8a8509a59776dcba7b2ad') THEN
  RAISE EXCEPTION 'Unexpected project finance boundary; review before changing volatility.';
 END IF;
END $$;

CREATE OR REPLACE FUNCTION public.project_finance_profitability(p_project uuid,p_from date,p_to date,p_currency text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE w uuid; BEGIN
 w:=work_area_authorize('techprojects.projects','view',p_project);
 IF NOT EXISTS(SELECT 1 FROM projects WHERE id=p_project AND workspace_id=w) THEN
  RAISE EXCEPTION 'Projeto indisponível.' USING ERRCODE='42501'; END IF;
 PERFORM project_finance_authorize(w);
 RETURN project_profitability(w,p_project,NULL,p_from,p_to,p_currency);
END $$;

NOTIFY pgrst, 'reload schema';
