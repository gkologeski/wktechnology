-- Fail closed instead of replacing an unexpected customized policy.
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='public.project_time_entries'::regclass
  AND polname='work_time_view' AND polcmd='r' AND polpermissive
  AND polroles=ARRAY[(SELECT oid FROM pg_roles WHERE rolname='authenticated')]::oid[]
  AND polwithcheck IS NULL
  AND md5(pg_get_expr(polqual,polrelid))='230c3a8e1f3c8f7c04d5c8dd0b9f619c') THEN
  RAISE EXCEPTION 'Unexpected time visibility policy; review before applying performance migration.';
 END IF;
END $$;

-- Equivalent SELECT scope, with workspace/own context evaluated once per query.
-- The previous team predicate, every other restrictive policy, all mutation
-- policies and all column grants remain authoritative and unchanged.
ALTER POLICY work_time_view ON public.project_time_entries USING (
 CASE
 WHEN (SELECT coalesce(work_time_context()->'time_grants'?'view.workspace',false)) THEN
   workspace_id::text=(SELECT work_time_context()->>'workspace')
   AND (SELECT work_time_context()->>'actor') IS NOT NULL
 WHEN (SELECT coalesce(work_time_context()->'time_grants'?'view.own',false)
           AND NOT coalesce(work_time_context()->'time_grants'?'view.team',false)) THEN
   workspace_id::text=(SELECT work_time_context()->>'workspace')
   AND user_id::text=(SELECT work_time_context()->>'actor')
 ELSE work_time_context_access((SELECT work_time_context()),workspace_id,project_id,user_id,'view')
 END
);

-- Bounded default-page scan. UUID and date predicates use the existing caller RLS.
CREATE INDEX IF NOT EXISTS project_time_entries_workspace_project_date_idx
 ON public.project_time_entries(workspace_id,project_id,entry_date DESC NULLS LAST,id);

-- Apply LIMIT before JSON ordering instead of assigning a window ordinal to
-- every authorized historical row. The same whitelist and bound filters remain.
CREATE OR REPLACE FUNCTION public.project_hours_grid_read(p_project uuid,p_from date,p_to date,p_user uuid,p_search text,p_status text,p_sort text,p_dir text,p_limit integer,p_offset integer,p_ids uuid[],p_mode text)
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
   SELECT * FROM visible ORDER BY %I %s NULLS LAST,id ASC LIMIT $9 OFFSET $10
  ) SELECT coalesce(jsonb_agg(to_jsonb(page) ORDER BY %I %s NULLS LAST,id ASC),'[]') FROM page
 $query$,p_sort,p_dir,p_sort,p_dir) INTO result USING w,p_project,p_from,p_to,p_user,p_status,p_search,p_ids,p_limit,p_offset,c,p_mode;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.project_hours_grid_read(uuid,date,date,uuid,text,text,text,text,integer,integer,uuid[],text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.project_hours_grid_read(uuid,date,date,uuid,text,text,text,text,integer,integer,uuid[],text) TO authenticated;

NOTIFY pgrst,'reload schema';
