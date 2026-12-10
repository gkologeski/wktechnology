-- Additional intersection only. Existing financial field/row rules and explicit denies remain.
CREATE FUNCTION public.project_finance_authorize(p_ws uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c jsonb:=work_access_context(); BEGIN
 IF auth.uid() IS NULL OR (c->>'workspace')::uuid IS DISTINCT FROM p_ws
  OR NOT is_workspace_member(p_ws,auth.uid()) THEN
  RAISE EXCEPTION 'Workspace indisponível.' USING ERRCODE='42501'; END IF;
 IF is_workspace_admin_v2(p_ws,auth.uid()) THEN RETURN; END IF;
 IF NOT EXISTS(SELECT 1 FROM jsonb_object_keys(c->'keys') k WHERE k LIKE 'techfinance.%')
  OR (EXISTS(SELECT 1 FROM workspace_modules WHERE workspace_id=p_ws)
   AND NOT EXISTS(SELECT 1 FROM workspace_modules WHERE workspace_id=p_ws AND module_id='finance' AND enabled)) THEN
  RAISE EXCEPTION 'Sem acesso ao TechFinance.' USING ERRCODE='42501'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.project_finance_authorize(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.project_finance_authorize(uuid) TO authenticated;

-- New project-only entry points. Original contract/deal RPCs and their ACLs stay unchanged.
CREATE FUNCTION public.project_finance_profitability(p_project uuid,p_from date,p_to date,p_currency text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE w uuid; BEGIN
 w:=work_area_authorize('techprojects.projects','view',p_project);
 IF NOT EXISTS(SELECT 1 FROM projects WHERE id=p_project AND workspace_id=w) THEN
  RAISE EXCEPTION 'Projeto indisponível.' USING ERRCODE='42501'; END IF;
 PERFORM project_finance_authorize(w);
 RETURN project_profitability(w,p_project,NULL,p_from,p_to,p_currency);
END $$;
REVOKE ALL ON FUNCTION public.project_finance_profitability(uuid,date,date,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.project_finance_profitability(uuid,date,date,text) TO authenticated;

CREATE FUNCTION public.project_finance_measurements(p_project uuid,p_limit integer,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE w uuid; BEGIN
 w:=work_area_authorize('techprojects.projects','view',p_project);
 IF NOT EXISTS(SELECT 1 FROM projects WHERE id=p_project AND workspace_id=w) THEN
  RAISE EXCEPTION 'Projeto indisponível.' USING ERRCODE='42501'; END IF;
 PERFORM project_finance_authorize(w);
 RETURN project_measurements_list(w,p_project,NULL,p_limit,p_offset);
END $$;
REVOKE ALL ON FUNCTION public.project_finance_measurements(uuid,integer,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.project_finance_measurements(uuid,integer,integer) TO authenticated;

CREATE FUNCTION public.project_finance_purchase_profitability(p_project uuid,p_from date,p_to date,p_currency text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE w uuid; BEGIN
 w:=work_area_authorize('techprojects.projects','view',p_project);
 IF NOT EXISTS(SELECT 1 FROM projects WHERE id=p_project AND workspace_id=w) THEN
  RAISE EXCEPTION 'Projeto indisponível.' USING ERRCODE='42501'; END IF;
 PERFORM project_finance_authorize(w);
 RETURN purchase_profitability(p_project,NULL,p_from,p_to,p_currency);
END $$;
REVOKE ALL ON FUNCTION public.project_finance_purchase_profitability(uuid,date,date,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.project_finance_purchase_profitability(uuid,date,date,text) TO authenticated;
