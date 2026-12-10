-- Operational totals are independent of profitability. SECURITY INVOKER preserves ALL
-- existing permissive/restrictive policies (own/team, private projects and hiring scope).
-- No historical entry, status, grant or amount is modified.
CREATE FUNCTION public.project_operational_hours(p_project uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE w uuid; c jsonb; result jsonb; BEGIN
 w:=work_area_authorize('techprojects.projects','view',p_project);
 c:=work_time_context();
 IF (c->>'workspace')::uuid IS DISTINCT FROM w OR NOT coalesce(c->'time_grants' ?| ARRAY['view.own','view.team','view.workspace'],false) THEN
  RAISE EXCEPTION 'Sem permissão para consultar apontamentos.' USING ERRCODE='42501';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM projects WHERE id=p_project AND workspace_id=w) THEN
  RAISE EXCEPTION 'Projeto indisponível.' USING ERRCODE='42501';
 END IF;
 SELECT jsonb_build_object('hours',coalesce(sum(coalesce(duration_seconds::numeric,project_entry_seconds(started_at,stopped_at,duration_minutes,hours))),0)/3600,'entries',count(*),
  'scope',CASE WHEN c->'time_grants'?'view.workspace' THEN 'workspace' WHEN c->'time_grants'?'view.team' THEN 'team' ELSE 'own' END,
  'from',min(entry_date),'to',max(entry_date),'missingHours',count(*) FILTER(WHERE hours IS NULL AND duration_seconds IS NULL AND duration_minutes IS NULL AND (started_at IS NULL OR stopped_at IS NULL)))
 INTO result FROM project_time_entries WHERE workspace_id=w AND project_id=p_project;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.project_operational_hours(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.project_operational_hours(uuid) TO authenticated;

-- Paged operational DTO; whitelist-only ordering and bound values. No rate/cost fields.
-- Aggregating the page into JSON avoids the REST row ceiling without loading all rows.
CREATE FUNCTION public.project_hours_grid_read(p_project uuid,p_from date,p_to date,p_user uuid,p_search text,p_status text,p_sort text,p_dir text,p_limit integer,p_offset integer,p_ids uuid[],p_mode text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE w uuid; c jsonb; result jsonb; action text; BEGIN
 w:=work_area_authorize('techprojects.projects','view',p_project);
 c:=work_time_context(); action:=CASE WHEN p_mode='export' THEN 'export' ELSE 'view' END;
 IF (c->>'workspace')::uuid IS DISTINCT FROM w OR NOT coalesce(c->'time_grants' ?| ARRAY[action||'.own',action||'.team',action||'.workspace'],false)
  OR(action='export' AND coalesce((c->>'read_only')::boolean,false)) THEN
  RAISE EXCEPTION 'Sem permissão para consultar ou exportar apontamentos.' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM projects WHERE id=p_project AND workspace_id=w) THEN
  RAISE EXCEPTION 'Projeto indisponível.' USING ERRCODE='42501'; END IF;
 IF p_sort IS NULL OR p_sort NOT IN('entry_date','description','hours','user_id','source','status') OR p_dir IS NULL OR p_dir NOT IN('asc','desc')
  OR p_mode IS NULL OR p_mode NOT IN('page','ids','export') OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 501 OR p_offset IS NULL OR p_offset<0
  OR (p_from IS NOT NULL AND p_to IS NOT NULL AND p_from>p_to) OR coalesce(cardinality(p_ids),0)>500 OR length(coalesce(p_search,''))>120 THEN
  RAISE EXCEPTION 'Filtros ou paginação inválidos.' USING ERRCODE='22023'; END IF;
 EXECUTE format($query$
  WITH visible AS (
   SELECT e.id,e.user_id,e.entry_date,e.description,
    CASE WHEN e.duration_seconds IS NULL AND e.duration_minutes IS NULL AND e.hours IS NULL AND (e.started_at IS NULL OR e.stopped_at IS NULL) THEN NULL
     ELSE coalesce(e.duration_seconds::numeric,project_entry_seconds(e.started_at,e.stopped_at,e.duration_minutes,e.hours))/3600 END AS hours,
    e.hours AS legacy_hours,e.billable,e.task_id,e.source,e.status,e.start_time,e.end_time,e.started_at,e.stopped_at,e.locked_at,e.period_closing_id
   FROM project_time_entries e WHERE e.workspace_id=$1 AND e.project_id=$2
    AND($3::date IS NULL OR e.entry_date >= $3) AND($4::date IS NULL OR e.entry_date <= $4)
    AND($5::uuid IS NULL OR e.user_id=$5) AND($6::text IS NULL OR e.status::text=$6)
    AND(coalesce($7::text,'')='' OR position(lower($7) IN lower(coalesce(e.description,'')))>0)
    AND($8::uuid[] IS NULL OR e.id=ANY($8))
    AND($12::text<>'export' OR work_time_context_access($11::jsonb,e.workspace_id,e.project_id,e.user_id,'export'))
  ), page AS (
   SELECT *,row_number() OVER(ORDER BY %I %s NULLS LAST,id ASC) AS ordinal
   FROM visible ORDER BY %I %s NULLS LAST,id ASC LIMIT $9 OFFSET $10
  ) SELECT coalesce(jsonb_agg(to_jsonb(page)-'ordinal' ORDER BY ordinal),'[]') FROM page
 $query$,p_sort,p_dir,p_sort,p_dir) INTO result USING w,p_project,p_from,p_to,p_user,p_status,p_search,p_ids,p_limit,p_offset,c,p_mode;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.project_hours_grid_read(uuid,date,date,uuid,text,text,text,text,integer,integer,uuid[],text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.project_hours_grid_read(uuid,date,date,uuid,text,text,text,text,integer,integer,uuid[],text) TO authenticated;
