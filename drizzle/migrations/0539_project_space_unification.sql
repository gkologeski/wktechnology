-- Fase 1: Unificação Projetos x Espaços (aditiva e reversível)

ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS space_id uuid REFERENCES public.project_spaces(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS folder_id uuid REFERENCES public.project_folders(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_projects_workspace_space
  ON public.projects (workspace_id, space_id);

CREATE INDEX IF NOT EXISTS idx_projects_workspace_folder
  ON public.projects (workspace_id, folder_id)
  WHERE folder_id IS NOT NULL;

-- projects usa GRANT SELECT por coluna para proteger planned_cost
GRANT SELECT (space_id, folder_id) ON public.projects TO authenticated;

-- Tabela de backup reversível das tarefas movidas na regularização
CREATE TABLE IF NOT EXISTS public.project_task_list_regularization_backup (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL,
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  task_id uuid NOT NULL REFERENCES public.project_tasks(id) ON DELETE CASCADE,
  previous_list_id uuid,
  assigned_list_id uuid NOT NULL REFERENCES public.project_lists(id) ON DELETE CASCADE,
  created_list boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_id, task_id)
);

CREATE INDEX IF NOT EXISTS idx_ptlr_backup_run_workspace
  ON public.project_task_list_regularization_backup (run_id, workspace_id);

GRANT SELECT ON public.project_task_list_regularization_backup TO authenticated;
GRANT ALL ON public.project_task_list_regularization_backup TO service_role;

ALTER TABLE public.project_task_list_regularization_backup ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ptlr_backup_admin_select ON public.project_task_list_regularization_backup;
CREATE POLICY ptlr_backup_admin_select
  ON public.project_task_list_regularization_backup
  FOR SELECT
  TO authenticated
  USING (public.is_workspace_admin(workspace_id, auth.uid()));

-- Backfill silencioso (sem enfileirar workflow_events e sem alterar updated_at)
ALTER TABLE public.projects DISABLE TRIGGER trg_wf_events_projects;
ALTER TABLE public.projects DISABLE TRIGGER projects_updated;
ALTER TABLE public.project_tasks DISABLE TRIGGER trg_wf_events_project_tasks;
ALTER TABLE public.project_tasks DISABLE TRIGGER project_tasks_updated;

DO $$
DECLARE
  v_run_id uuid := gen_random_uuid();
  w record;
  p record;
  v_default_space_id uuid;
  v_list_id uuid;
  v_created_list boolean;
BEGIN
  -- 1) Preencher projects.space_id (e folder_id) a partir da lista mais usada do projeto
  WITH ranked_lists AS (
    SELECT
      pl.project_id,
      pl.space_id,
      pl.folder_id,
      row_number() OVER (
        PARTITION BY pl.project_id
        ORDER BY
          (SELECT count(*) FROM public.project_tasks pt WHERE pt.list_id = pl.id) DESC,
          pl.sort_order ASC,
          pl.created_at ASC
      ) AS rn
    FROM public.project_lists pl
    WHERE pl.project_id IS NOT NULL
      AND pl.archived_at IS NULL
  )
  UPDATE public.projects pr
     SET space_id = rl.space_id,
         folder_id = rl.folder_id
    FROM ranked_lists rl
   WHERE pr.id = rl.project_id
     AND rl.rn = 1
     AND pr.space_id IS NULL;

  -- 2) Projetos ainda sem espaço vão para o espaço "Sem espaço" do respectivo workspace
  FOR w IN
    SELECT DISTINCT pr.workspace_id, ws.created_by
      FROM public.projects pr
      JOIN public.workspaces ws ON ws.id = pr.workspace_id
     WHERE pr.space_id IS NULL
  LOOP
    SELECT id INTO v_default_space_id
      FROM public.project_spaces
     WHERE workspace_id = w.workspace_id
       AND archived_at IS NULL
       AND lower(btrim(name)) = 'sem espaço'
     ORDER BY created_at ASC
     LIMIT 1;

    IF v_default_space_id IS NULL THEN
      INSERT INTO public.project_spaces (
        workspace_id, name, description, color, sort_order, created_by
      )
      VALUES (
        w.workspace_id,
        'Sem espaço',
        'Projetos aguardando organização em um espaço.',
        '#94a3b8',
        9999,
        w.created_by
      )
      RETURNING id INTO v_default_space_id;
    END IF;

    UPDATE public.projects
       SET space_id = v_default_space_id
     WHERE workspace_id = w.workspace_id
       AND space_id IS NULL;
  END LOOP;

  -- 3) Projetos com tarefas soltas (list_id IS NULL): criar/reusar lista "Geral" e mover com backup reversível
  FOR p IN
    SELECT pr.id, pr.workspace_id, pr.space_id, pr.folder_id, pr.owner_id
      FROM public.projects pr
     WHERE pr.space_id IS NOT NULL
       AND EXISTS (
         SELECT 1
           FROM public.project_tasks pt
          WHERE pt.project_id = pr.id
            AND pt.list_id IS NULL
       )
  LOOP
    v_created_list := false;
    SELECT id INTO v_list_id
      FROM public.project_lists
     WHERE workspace_id = p.workspace_id
       AND project_id = p.id
       AND archived_at IS NULL
       AND lower(btrim(name)) = 'geral'
     ORDER BY sort_order ASC, created_at ASC
     LIMIT 1;

    IF v_list_id IS NULL THEN
      INSERT INTO public.project_lists (
        workspace_id, space_id, folder_id, project_id, name, created_by
      )
      VALUES (
        p.workspace_id, p.space_id, p.folder_id, p.id, 'Geral', p.owner_id
      )
      RETURNING id INTO v_list_id;

      INSERT INTO public.project_task_statuses (
        workspace_id, list_id, name, color, category, sort_order, is_default
      )
      VALUES
        (p.workspace_id, v_list_id, 'A fazer', '#64748b', 'todo', 0, true),
        (p.workspace_id, v_list_id, 'Em execução', '#0ea5e9', 'doing', 1, false),
        (p.workspace_id, v_list_id, 'Em revisão', '#f59e0b', 'doing', 2, false),
        (p.workspace_id, v_list_id, 'Concluída', '#10b981', 'done', 3, false);

      v_created_list := true;
    END IF;

    INSERT INTO public.project_task_list_regularization_backup (
      run_id, workspace_id, project_id, task_id, previous_list_id, assigned_list_id, created_list
    )
    SELECT
      v_run_id,
      pt.workspace_id,
      pt.project_id,
      pt.id,
      pt.list_id,
      v_list_id,
      v_created_list
    FROM public.project_tasks pt
    WHERE pt.project_id = p.id
      AND pt.list_id IS NULL
    ON CONFLICT (run_id, task_id) DO NOTHING;

    UPDATE public.project_tasks
       SET list_id = v_list_id
     WHERE project_id = p.id
       AND list_id IS NULL;
  END LOOP;
END $$;

ALTER TABLE public.projects ENABLE TRIGGER trg_wf_events_projects;
ALTER TABLE public.projects ENABLE TRIGGER projects_updated;
ALTER TABLE public.project_tasks ENABLE TRIGGER trg_wf_events_project_tasks;
ALTER TABLE public.project_tasks ENABLE TRIGGER project_tasks_updated;

-- Função de reversão do lote de regularização (somente admin ativo do workspace ou service_role)
CREATE OR REPLACE FUNCTION public.project_task_list_regularization_undo(p_run_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_ws uuid;
  v_restored int := 0;
  v_lists_removed int := 0;
BEGIN
  SELECT workspace_id INTO v_ws
    FROM public.project_task_list_regularization_backup
   WHERE run_id = p_run_id
   LIMIT 1;
  IF v_ws IS NULL THEN
    RAISE EXCEPTION 'Lote de regularização não encontrado.';
  END IF;

  IF current_user NOT IN ('postgres', 'supabase_admin', 'service_role') THEN
    IF auth.uid() IS NULL OR public.is_read_only_view() OR NOT public.is_workspace_admin(v_ws, auth.uid()) THEN
      RAISE EXCEPTION 'Ação permitida apenas para administrador ativo do workspace.' USING ERRCODE = '42501';
    END IF;
  END IF;

  UPDATE public.project_tasks pt
     SET list_id = b.previous_list_id
    FROM public.project_task_list_regularization_backup b
   WHERE b.run_id = p_run_id
     AND pt.id = b.task_id
     AND pt.list_id IS NOT DISTINCT FROM b.assigned_list_id;
  GET DIAGNOSTICS v_restored = ROW_COUNT;

  DELETE FROM public.project_lists pl
   WHERE pl.id IN (
     SELECT DISTINCT b.assigned_list_id
       FROM public.project_task_list_regularization_backup b
      WHERE b.run_id = p_run_id
        AND b.created_list = true
   )
   AND NOT EXISTS (
     SELECT 1 FROM public.project_tasks pt WHERE pt.list_id = pl.id
   );
  GET DIAGNOSTICS v_lists_removed = ROW_COUNT;

  RETURN jsonb_build_object('restored_tasks', v_restored, 'removed_lists', v_lists_removed);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.project_task_list_regularization_undo(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.project_task_list_regularization_undo(uuid) TO authenticated, service_role;

-- Gatilho: novos projetos exigem espaço válido do mesmo workspace; pasta opcional pertence ao espaço
CREATE OR REPLACE FUNCTION public.projects_space_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_space_ws uuid;
  v_space_archived timestamptz;
  v_folder_ws uuid;
  v_folder_space uuid;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.space_id IS NULL THEN
    IF current_user NOT IN ('postgres', 'supabase_admin', 'service_role') AND auth.uid() IS NOT NULL THEN
      RAISE EXCEPTION 'Escolha um espaço para o projeto.' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.space_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.space_id IS DISTINCT FROM OLD.space_id) THEN
    SELECT workspace_id, archived_at INTO v_space_ws, v_space_archived
      FROM public.project_spaces
     WHERE id = NEW.space_id;
    IF v_space_ws IS NULL OR v_space_ws IS DISTINCT FROM NEW.workspace_id OR v_space_archived IS NOT NULL THEN
      RAISE EXCEPTION 'Espaço indisponível ou de outro workspace.' USING ERRCODE = '23514';
    END IF;
    IF current_user NOT IN ('postgres', 'supabase_admin', 'service_role') AND auth.uid() IS NOT NULL THEN
      IF NOT public.work_record_access('techprojects.spaces', NEW.space_id, 'view') THEN
        RAISE EXCEPTION 'Espaço indisponível.' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;

  IF NEW.folder_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.folder_id IS DISTINCT FROM OLD.folder_id OR NEW.space_id IS DISTINCT FROM OLD.space_id) THEN
    SELECT workspace_id, space_id INTO v_folder_ws, v_folder_space
      FROM public.project_folders
     WHERE id = NEW.folder_id
       AND archived_at IS NULL;
    IF v_folder_ws IS NULL OR v_folder_ws IS DISTINCT FROM NEW.workspace_id OR v_folder_space IS DISTINCT FROM NEW.space_id THEN
      RAISE EXCEPTION 'Pasta indisponível ou pertence a outro espaço.' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.space_id IS NULL THEN
    NEW.folder_id := NULL;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS projects_space_guard ON public.projects;
CREATE TRIGGER projects_space_guard
  BEFORE INSERT OR UPDATE OF space_id, folder_id ON public.projects
  FOR EACH ROW
  EXECUTE FUNCTION public.projects_space_guard();

-- Gatilho: ao mover um projeto para outro espaço, acompanhar suas listas
CREATE OR REPLACE FUNCTION public.projects_space_sync_lists()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF NEW.space_id IS NOT NULL AND NEW.space_id IS DISTINCT FROM OLD.space_id THEN
    UPDATE public.project_lists pl
       SET space_id = NEW.space_id,
           folder_id = CASE
             WHEN pl.folder_id IS NOT NULL AND EXISTS (
               SELECT 1 FROM public.project_folders pf
                WHERE pf.id = pl.folder_id AND pf.space_id = NEW.space_id
             ) THEN pl.folder_id
             ELSE NULL
           END
     WHERE pl.project_id = NEW.id
       AND pl.workspace_id = NEW.workspace_id
       AND pl.space_id IS DISTINCT FROM NEW.space_id;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS projects_space_sync_lists ON public.projects;
CREATE TRIGGER projects_space_sync_lists
  AFTER UPDATE OF space_id ON public.projects
  FOR EACH ROW
  EXECUTE FUNCTION public.projects_space_sync_lists();

-- Atualizar project_list_create_checked: nova lista exige projeto e alinha espaço ao projeto
CREATE OR REPLACE FUNCTION public.project_list_create_checked(p_data jsonb, p_template uuid DEFAULT NULL::uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  c jsonb := work_access_context();
  w uuid;
  u uuid := auth.uid();
  l project_lists;
  t project_list_templates;
  s jsonb;
  f jsonb;
  statuses jsonb;
  fields jsonb;
  position integer := 0;
  v_project_id uuid;
  v_project_space_id uuid;
  v_space_id uuid;
  v_folder_id uuid;
BEGIN
  w := work_area_authorize('techprojects.lists', 'create');
  IF NOT work_context_access(c, w, 'techprojects.lists', 'create', ARRAY[u])
     OR NOT work_context_access(c, w, 'techprojects.lists', 'view', ARRAY[u]) THEN
    RAISE EXCEPTION 'Criação não autorizada.' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_data) <> 'object'
     OR length(trim(coalesce(p_data->>'name', ''))) = 0
     OR length(p_data->>'name') > 500 THEN
    RAISE EXCEPTION 'Nome da lista inválido.';
  END IF;

  v_project_id := nullif(p_data->>'projectId', '')::uuid;
  IF v_project_id IS NULL THEN
    RAISE EXCEPTION 'Escolha o projeto da lista.' USING ERRCODE = '23514';
  END IF;
  IF NOT work_record_access('techprojects.projects', v_project_id, 'view') THEN
    RAISE EXCEPTION 'Projeto indisponível.' USING ERRCODE = '42501';
  END IF;

  SELECT space_id INTO v_project_space_id
    FROM public.projects
   WHERE id = v_project_id
     AND workspace_id = w;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Projeto indisponível.' USING ERRCODE = '42501';
  END IF;

  v_space_id := coalesce(v_project_space_id, nullif(p_data->>'spaceId', '')::uuid);
  IF v_space_id IS NULL THEN
    RAISE EXCEPTION 'Espaço indisponível.' USING ERRCODE = '23514';
  END IF;
  IF NOT work_record_access('techprojects.spaces', v_space_id, 'view') THEN
    RAISE EXCEPTION 'Espaço indisponível.' USING ERRCODE = '42501';
  END IF;

  v_folder_id := nullif(p_data->>'folderId', '')::uuid;
  IF v_folder_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.project_folders
     WHERE id = v_folder_id
       AND workspace_id = w
       AND space_id = v_space_id
       AND work_record_access('techprojects.folders', id, 'view')
  ) THEN
    RAISE EXCEPTION 'Pasta indisponível.' USING ERRCODE = '42501';
  END IF;

  IF p_template IS NOT NULL THEN
    PERFORM work_area_authorize('techprojects.list_templates', 'view', p_template);
    SELECT * INTO t FROM public.project_list_templates WHERE id = p_template AND workspace_id = w;
    statuses := t.statuses;
    fields := t.custom_fields;
  ELSE
    statuses := '[{"name":"A fazer","color":"#64748b","category":"todo","is_default":true},{"name":"Em execução","color":"#0ea5e9","category":"doing"},{"name":"Em revisão","color":"#f59e0b","category":"doing"},{"name":"Concluída","color":"#10b981","category":"done"}]'::jsonb;
    fields := '[]'::jsonb;
  END IF;

  IF jsonb_array_length(statuses) > 100 OR jsonb_array_length(fields) > 100 THEN
    RAISE EXCEPTION 'Modelo excede o limite de configuração.';
  END IF;

  INSERT INTO public.project_lists (workspace_id, space_id, folder_id, project_id, name, color, icon, created_by)
  VALUES (w, v_space_id, v_folder_id, v_project_id, p_data->>'name', p_data->>'color', p_data->>'icon', u)
  RETURNING * INTO l;

  FOR s IN SELECT value FROM jsonb_array_elements(statuses) LOOP
    INSERT INTO public.project_task_statuses (workspace_id, list_id, name, color, category, sort_order, is_default)
    VALUES (w, l.id, s->>'name', s->>'color', coalesce(s->>'category', 'todo'), coalesce((s->>'sort_order')::int, position), coalesce((s->>'is_default')::boolean, false));
    position := position + 1;
  END LOOP;

  position := 0;
  FOR f IN SELECT value FROM jsonb_array_elements(fields) LOOP
    INSERT INTO public.project_list_custom_fields (workspace_id, list_id, key, label, type, options, sort_order)
    VALUES (w, l.id, f->>'key', f->>'label', f->>'type', f->'options', coalesce((f->>'sort_order')::int, position));
    position := position + 1;
  END LOOP;

  RETURN to_jsonb(l);
END $function$;

-- Atualizar project_list_link_project: ao vincular lista legada a um projeto, alinhar space_id ao espaço do projeto
CREATE OR REPLACE FUNCTION public.project_list_link_project(p_list uuid, p_project uuid)
RETURNS uuid
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  l record;
  p record;
  w uuid;
  v_next_space uuid;
  v_next_folder uuid;
BEGIN
  w := work_area_authorize('techprojects.lists', 'update', p_list);
  IF is_read_only_view() THEN
    RAISE EXCEPTION 'Sessão somente leitura.' USING ERRCODE = '42501';
  END IF;
  SELECT id, workspace_id, project_id, space_id, folder_id INTO l
    FROM public.project_lists
   WHERE id = p_list
   FOR UPDATE;
  IF l.id IS NULL OR l.workspace_id IS DISTINCT FROM w THEN
    RAISE EXCEPTION 'Lista indisponível.' USING ERRCODE = '42501';
  END IF;
  PERFORM work_area_authorize('techprojects.projects', 'view', p_project);
  SELECT id, workspace_id, space_id INTO p
    FROM public.projects
   WHERE id = p_project;
  IF p.id IS NULL OR p.workspace_id IS DISTINCT FROM w THEN
    RAISE EXCEPTION 'Projeto indisponível.' USING ERRCODE = '42501';
  END IF;
  IF l.project_id = p_project THEN
    RETURN p_list;
  END IF;

  v_next_space := coalesce(p.space_id, l.space_id);
  v_next_folder := CASE
    WHEN l.folder_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.project_folders pf WHERE pf.id = l.folder_id AND pf.space_id = v_next_space
    ) THEN l.folder_id
    ELSE NULL
  END;

  UPDATE public.project_lists
     SET project_id = p_project,
         space_id = v_next_space,
         folder_id = v_next_folder
   WHERE id = p_list;
  RETURN p_list;
END $function$;

-- Atualizar clickup_import_apply_step: gravar space_id no projeto criado e manter lista vinculada ao projeto
CREATE OR REPLACE FUNCTION public.clickup_import_apply_step(p_run uuid, p_limit integer DEFAULT 300)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  r clickup_import_runs;
  gr record;
  t record;
  v_space uuid;
  v_proj uuid;
  v_list uuid;
  v_id uuid;
  v_parent uuid;
  v_ass uuid[];
  v_n int := 0;
  v_rem int;
  v_lim int := least(greatest(coalesce(p_limit, 300), 1), 1000);
  pl jsonb;
BEGIN
  SELECT * INTO r FROM clickup_import_runs WHERE id = p_run FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'Importação não encontrada.'; END IF;
  PERFORM clickup_import_require(r.workspace_id, 'manage');
  IF r.status NOT IN ('planned', 'applying') THEN RAISE EXCEPTION 'Esta importação não está pronta para aplicar.'; END IF;
  PERFORM set_config('app.clockify_import', 'on', true);
  IF r.status = 'planned' THEN
    UPDATE clickup_import_runs SET status = 'applying', confirmed_by = auth.uid(), confirmed_at = now(), updated_at = now() WHERE id = p_run;
  END IF;

  FOR gr IN SELECT * FROM clickup_import_groups WHERE run_id = p_run AND action = 'import' AND erp_list_id IS NULL
           ORDER BY team_name, space_name, folder_name NULLS FIRST, list_name LOOP
    v_space := gr.target_space_id;
    IF v_space IS NULL THEN
      SELECT id INTO v_space FROM project_spaces WHERE workspace_id = r.workspace_id AND archived_at IS NULL
        AND lower(btrim(name)) = lower(btrim(gr.new_space_name)) ORDER BY created_at LIMIT 1;
      IF v_space IS NULL THEN
        INSERT INTO project_spaces(workspace_id, name, created_by) VALUES (r.workspace_id, gr.new_space_name, auth.uid())
          RETURNING id INTO v_space;
        INSERT INTO clickup_import_created(run_id, workspace_id, target_table, target_id, label)
          VALUES (p_run, r.workspace_id, 'project_spaces', v_space, gr.new_space_name);
      END IF;
    END IF;
    v_list := NULL; v_proj := NULL;
    SELECT l.target_id, pl2.project_id INTO v_list, v_proj FROM clickup_import_links l
      JOIN project_lists pl2 ON pl2.id = l.target_id
     WHERE l.workspace_id = r.workspace_id AND l.entity_type = 'list' AND l.external_id = gr.list_ext_id;
    IF v_list IS NULL THEN
      v_proj := gr.target_project_id;
      IF v_proj IS NULL THEN
        SELECT c.target_id INTO v_proj FROM clickup_import_created c JOIN projects p ON p.id = c.target_id
         WHERE c.run_id = p_run AND c.target_table = 'projects' AND lower(btrim(p.name)) = lower(btrim(gr.new_project_name)) LIMIT 1;
      END IF;
      IF v_proj IS NULL THEN
        INSERT INTO projects(workspace_id, owner_id, space_id, name, status, metadata)
        VALUES (r.workspace_id, auth.uid(), v_space, gr.new_project_name, coalesce(gr.new_project_status, 'active'),
          jsonb_build_object('clickup', jsonb_build_object('run_id', p_run, 'team', gr.team_name, 'space', gr.space_name,
            'folder', gr.folder_name)))
        RETURNING id INTO v_proj;
        INSERT INTO clickup_import_created(run_id, workspace_id, target_table, target_id, label)
          VALUES (p_run, r.workspace_id, 'projects', v_proj, gr.new_project_name);
      ELSE
        UPDATE projects
           SET space_id = v_space
         WHERE id = v_proj
           AND workspace_id = r.workspace_id
           AND space_id IS NULL;
      END IF;
      INSERT INTO project_lists(workspace_id, space_id, project_id, name, created_by)
        VALUES (r.workspace_id, v_space, v_proj, gr.erp_list_name, auth.uid()) RETURNING id INTO v_list;
      INSERT INTO clickup_import_created(run_id, workspace_id, target_table, target_id, label)
        VALUES (p_run, r.workspace_id, 'project_lists', v_list, gr.erp_list_name);
      INSERT INTO clickup_import_links(workspace_id, entity_type, external_id, target_id, created_run_id, meta)
        VALUES (r.workspace_id, 'list', gr.list_ext_id, v_list, p_run,
          jsonb_build_object('team', gr.team_name, 'space', gr.space_name, 'folder', gr.folder_name, 'list', gr.list_name))
      ON CONFLICT (workspace_id, entity_type, external_id) DO UPDATE SET target_id = EXCLUDED.target_id,
        created_run_id = EXCLUDED.created_run_id, meta = EXCLUDED.meta;
    END IF;
    UPDATE clickup_import_groups SET erp_space_id = v_space, erp_project_id = v_proj, erp_list_id = v_list WHERE id = gr.id;
  END LOOP;

  FOR t IN
    SELECT ct.external_id, ct.parent_external_id, ct.payload, gg.erp_project_id, gg.erp_list_id
      FROM clickup_import_tasks ct
      JOIN clickup_import_groups gg ON gg.run_id = ct.run_id AND gg.list_ext_id = ct.list_ext_id
     WHERE ct.run_id = p_run AND gg.action = 'import' AND gg.erp_list_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM clickup_import_links l WHERE l.workspace_id = r.workspace_id
             AND l.entity_type = 'task' AND l.external_id = ct.external_id)
       AND (ct.parent_external_id IS NULL
         OR EXISTS (SELECT 1 FROM clickup_import_links l2 WHERE l2.workspace_id = r.workspace_id
             AND l2.entity_type = 'task' AND l2.external_id = ct.parent_external_id)
         OR NOT EXISTS (SELECT 1 FROM clickup_import_tasks pt JOIN clickup_import_groups pg
             ON pg.run_id = pt.run_id AND pg.list_ext_id = pt.list_ext_id AND pg.action = 'import'
             WHERE pt.run_id = p_run AND pt.external_id = ct.parent_external_id))
     ORDER BY (ct.parent_external_id IS NOT NULL), ct.external_id
     LIMIT v_lim
  LOOP
    pl := t.payload;
    v_parent := NULL;
    IF t.parent_external_id IS NOT NULL THEN
      SELECT pt.id INTO v_parent FROM clickup_import_links l JOIN project_tasks pt ON pt.id = l.target_id
       WHERE l.workspace_id = r.workspace_id AND l.entity_type = 'task' AND l.external_id = t.parent_external_id
         AND pt.project_id = t.erp_project_id;
    END IF;
    v_ass := clickup_import_assignees(r.workspace_id, pl);
    INSERT INTO project_tasks(workspace_id, project_id, list_id, parent_task_id, title, description, status, priority,
      due_at, start_at, tags, assignee_id, assignee_ids, created_at, sort_order)
    VALUES (r.workspace_id, t.erp_project_id, t.erp_list_id, v_parent, left(coalesce(nullif(btrim(pl->>'title'), ''), '(sem título)'), 500),
      nullif(pl->>'description', ''), coalesce(nullif(pl->>'status', '')::project_task_status, 'todo'),
      coalesce(nullif(pl->>'priority', '')::project_task_priority, 'normal'),
      nullif(pl->>'due_at', '')::date, nullif(pl->>'start_at', '')::date,
      coalesce(ARRAY(SELECT jsonb_array_elements_text(coalesce(pl->'tags', '[]'))), '{}'),
      v_ass[1], v_ass, coalesce(nullif(pl->>'created_at', '')::timestamptz, now()), coalesce((pl->>'order')::int, 0))
    RETURNING id INTO v_id;
    INSERT INTO clickup_import_links(workspace_id, entity_type, external_id, target_id, created_run_id, meta)
      VALUES (r.workspace_id, 'task', t.external_id, v_id, p_run,
        jsonb_build_object('url', pl->>'url', 'status_name', pl->>'status_name'));
    v_n := v_n + 1;
  END LOOP;

  SELECT count(*) INTO v_rem FROM clickup_import_tasks ct
    JOIN clickup_import_groups gg ON gg.run_id = ct.run_id AND gg.list_ext_id = ct.list_ext_id AND gg.action = 'import'
   WHERE ct.run_id = p_run AND NOT EXISTS (SELECT 1 FROM clickup_import_links l WHERE l.workspace_id = r.workspace_id
           AND l.entity_type = 'task' AND l.external_id = ct.external_id);
  IF v_n = 0 AND v_rem > 0 THEN
    RAISE EXCEPTION 'Restam % tarefas que não puderam ser importadas.', v_rem;
  END IF;
  IF v_rem = 0 THEN
    UPDATE clickup_import_runs SET status = 'applied', applied_at = now(), updated_at = now(),
      counts = counts || jsonb_build_object(
        'tasks_created', (SELECT count(*) FROM clickup_import_links WHERE created_run_id = p_run AND entity_type = 'task'),
        'lists_created', (SELECT count(*) FROM clickup_import_created WHERE run_id = p_run AND target_table = 'project_lists'),
        'projects_created', (SELECT count(*) FROM clickup_import_created WHERE run_id = p_run AND target_table = 'projects'),
        'spaces_created', (SELECT count(*) FROM clickup_import_created WHERE run_id = p_run AND target_table = 'project_spaces'))
    WHERE id = p_run;
  END IF;
  RETURN jsonb_build_object('created', v_n, 'remaining', v_rem, 'done', v_rem = 0);
END $function$;