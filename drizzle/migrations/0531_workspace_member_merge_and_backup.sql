-- Tabela privada de backup e rotinas service_role-only para mesclagem reversível
-- de contas duplicadas de membros no mesmo workspace (04/12/2026).

CREATE TABLE IF NOT EXISTS public.workspace_member_merge_backup (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL,
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  canonical_user_id uuid NOT NULL,
  secondary_user_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  reason text NOT NULL,
  member_row_before jsonb NOT NULL,
  person_action text NOT NULL CHECK (person_action IN ('none', 'transfer', 'unlink_only')),
  person_id uuid,
  reassigned_counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  restored_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workspace_member_merge_backup_distinct_users CHECK (canonical_user_id <> secondary_user_id)
);

CREATE INDEX IF NOT EXISTS workspace_member_merge_backup_batch_idx
  ON public.workspace_member_merge_backup (batch_id, restored_at, created_at);

CREATE INDEX IF NOT EXISTS workspace_member_merge_backup_ws_users_idx
  ON public.workspace_member_merge_backup (workspace_id, canonical_user_id, secondary_user_id);

REVOKE ALL ON public.workspace_member_merge_backup FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.workspace_member_merge_backup TO service_role;

ALTER TABLE public.workspace_member_merge_backup ENABLE ROW LEVEL SECURITY;

-- Auxiliar estrito: verdadeiro apenas dentro de workspace_member_merge_apply/undo (nunca para authenticated/anon)
-- e somente quando a única coluna de negócio alterada é a permitida (ex.: user_id), no mesmo workspace.
CREATE OR REPLACE FUNCTION public.workspace_member_merge_row_only(
  old_row jsonb,
  new_row jsonb,
  p_fields text[]
)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path TO 'pg_catalog'
AS $function$
  SELECT current_user NOT IN ('authenticated', 'anon')
     AND coalesce(current_setting('app.workspace_member_merge', true), '') = 'on'
     AND old_row->>'workspace_id' = new_row->>'workspace_id'
     AND (old_row - (p_fields || ARRAY['updated_at'])) = (new_row - (p_fields || ARRAY['updated_at']))
$function$;

REVOKE ALL ON FUNCTION public.workspace_member_merge_row_only(jsonb, jsonb, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.workspace_member_merge_row_only(jsonb, jsonb, text[]) TO authenticated, service_role;

-- Preserva todas as regras de project_time_entries_validate; apenas reconhece a reatribuição
-- estrita de user_id durante mesclagem autorizada de contas sem alterar duração, revisão ou updated_at.
CREATE OR REPLACE FUNCTION public.project_time_entries_validate()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_overlap record;
  v_forced boolean := NEW.source = 'import' AND current_setting('app.clockify_force_import', true) = 'on';
  v_import boolean := coalesce(current_setting('app.clockify_import', true), '') = 'on';
  v_flow boolean := coalesce(current_setting('app.project_time_workflow', true), '') = 'on';
  v_free boolean;
  v_content boolean := false;
  v_workflow boolean := false;
  v_times boolean := false;
  v_policy jsonb;
  v_secs bigint;
  v_day bigint;
  v_flags text[] := '{}';
BEGIN
  -- Vínculo auditado (person_id/allocation_id): não recalcula duração nem mexe em updated_at.
  IF TG_OP = 'UPDATE' AND public.project_is_link_backfill(to_jsonb(OLD), to_jsonb(NEW), ARRAY['person_id','allocation_id']) THEN
    NEW.updated_at := OLD.updated_at;
    RETURN NEW;
  END IF;

  -- Mesclagem auditada de contas duplicadas (somente user_id): preserva duração, revisão e updated_at.
  IF TG_OP = 'UPDATE' AND public.workspace_member_merge_row_only(to_jsonb(OLD), to_jsonb(NEW), ARRAY['user_id']) THEN
    NEW.updated_at := OLD.updated_at;
    RETURN NEW;
  END IF;

  IF NEW.project_id IS NULL THEN RAISE EXCEPTION 'Apontamento exige um projeto.'; END IF;
  IF NEW.user_id IS NULL THEN RAISE EXCEPTION 'Apontamento exige um profissional.'; END IF;

  -- Caminhos privilegiados: importadores (flag de importação), RPCs do fluxo (flag de fluxo) e
  -- processos de servidor sem usuário. Sessões de usuário comum passam por todas as guardas.
  v_free := v_import OR v_flow OR auth.uid() IS NULL;

  IF TG_OP = 'UPDATE' THEN
    v_content := (NEW.project_id, NEW.task_id, NEW.user_id, NEW.entry_date, NEW.start_time, NEW.end_time,
                  NEW.duration_minutes, NEW.duration_seconds, NEW.hours, NEW.started_at, NEW.stopped_at,
                  NEW.billable, NEW.description, NEW.entry_kind, NEW.timezone, NEW.hourly_rate,
                  NEW.workspace_id, NEW.source, NEW.external_id, NEW.person_id, NEW.allocation_id)
      IS DISTINCT FROM (OLD.project_id, OLD.task_id, OLD.user_id, OLD.entry_date, OLD.start_time, OLD.end_time,
                  OLD.duration_minutes, OLD.duration_seconds, OLD.hours, OLD.started_at, OLD.stopped_at,
                  OLD.billable, OLD.description, OLD.entry_kind, OLD.timezone, OLD.hourly_rate,
                  OLD.workspace_id, OLD.source, OLD.external_id, OLD.person_id, OLD.allocation_id);
    v_workflow := (NEW.status, NEW.submitted_at, NEW.approved_at, NEW.approved_by, NEW.rejected_at, NEW.rejected_by,
                   NEW.reject_reason, NEW.locked_at, NEW.submission_id, NEW.period_closing_id, NEW.client_acceptance_id,
                   NEW.revision, NEW.timer_session_id, NEW.review_flags)
      IS DISTINCT FROM (OLD.status, OLD.submitted_at, OLD.approved_at, OLD.approved_by, OLD.rejected_at, OLD.rejected_by,
                   OLD.reject_reason, OLD.locked_at, OLD.submission_id, OLD.period_closing_id, OLD.client_acceptance_id,
                   OLD.revision, OLD.timer_session_id, OLD.review_flags);
    v_times := (NEW.entry_date, NEW.start_time, NEW.end_time, NEW.user_id) IS DISTINCT FROM (OLD.entry_date, OLD.start_time, OLD.end_time, OLD.user_id);
    IF NOT v_free THEN
      IF OLD.period_closing_id IS NOT NULL AND (v_content OR v_workflow) THEN
        RAISE EXCEPTION 'Apontamento em competência fechada; reabra a competência antes de alterar.' USING ERRCODE = '42501';
      END IF;
      IF v_workflow THEN
        RAISE EXCEPTION 'A situação de aprovação só muda pelo fluxo de envio e aprovação.' USING ERRCODE = '42501';
      END IF;
      IF v_content AND OLD.status IN ('approved','locked') THEN
        RAISE EXCEPTION 'Apontamento aprovado ou travado; reabra a aprovação antes de editar.' USING ERRCODE = '42501';
      END IF;
      IF v_content AND OLD.status IN ('submitted','rejected') THEN
        NEW.status := 'draft'; NEW.submitted_at := NULL; NEW.submission_id := NULL;
      END IF;
    END IF;
    IF v_content THEN NEW.revision := OLD.revision + 1; END IF;
  ELSE
    v_times := true;
    IF NOT v_free THEN
      IF NEW.status IS DISTINCT FROM 'draft' OR NEW.approved_at IS NOT NULL OR NEW.submitted_at IS NOT NULL
         OR NEW.locked_at IS NOT NULL OR NEW.submission_id IS NOT NULL OR NEW.period_closing_id IS NOT NULL
         OR NEW.client_acceptance_id IS NOT NULL OR NEW.timer_session_id IS NOT NULL OR NEW.review_flags IS NOT NULL THEN
        RAISE EXCEPTION 'Novo apontamento começa como rascunho.' USING ERRCODE = '42501';
      END IF;
      NEW.revision := 0;
    END IF;
  END IF;

  IF NOT v_free AND (TG_OP = 'INSERT' OR NEW.project_id IS DISTINCT FROM OLD.project_id
                     OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.entry_date IS DISTINCT FROM OLD.entry_date) THEN
    v_policy := public.project_time_policy_resolve(NEW.workspace_id);
    IF coalesce((v_policy->>'track_requires_link')::boolean, true)
       AND NOT public.project_time_can_track(NEW.user_id, NEW.project_id, NEW.entry_date) THEN
      RAISE EXCEPTION 'Profissional sem vínculo para apontar neste projeto (membro liberado ou alocação vigente).' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NOT public.project_time_tz_valid(NEW.timezone) THEN RAISE EXCEPTION 'Fuso horário inválido.'; END IF;

  IF NOT v_import AND (TG_OP = 'INSERT' OR v_content) THEN
    IF NEW.entry_kind IS NULL THEN
      NEW.entry_kind := CASE WHEN NEW.start_time IS NOT NULL AND NEW.end_time IS NOT NULL THEN 'interval'
                             WHEN NEW.source = 'timer' THEN 'timer' ELSE 'duration' END;
    END IF;
    IF NEW.entry_kind = 'duration' THEN
      IF NEW.start_time IS NOT NULL OR NEW.end_time IS NOT NULL THEN
        RAISE EXCEPTION 'Lançamento por duração não tem horário de início/fim.';
      END IF;
      IF TG_OP = 'UPDATE' AND NEW.duration_seconds IS NOT DISTINCT FROM OLD.duration_seconds THEN
        IF NEW.duration_minutes IS DISTINCT FROM OLD.duration_minutes AND NEW.duration_minutes IS NOT NULL THEN
          NEW.duration_seconds := NEW.duration_minutes * 60;
        ELSIF NEW.hours IS DISTINCT FROM OLD.hours AND NEW.hours IS NOT NULL THEN
          NEW.duration_seconds := round(NEW.hours * 3600);
        END IF;
      ELSIF NEW.duration_seconds IS NULL THEN
        NEW.duration_seconds := CASE WHEN NEW.duration_minutes IS NOT NULL THEN NEW.duration_minutes * 60
                                     WHEN NEW.hours IS NOT NULL THEN round(NEW.hours * 3600) END;
      END IF;
      IF coalesce(NEW.duration_seconds, 0) <= 0 AND NOT v_free THEN RAISE EXCEPTION 'Informe a duração.'; END IF;
      NEW.duration_minutes := round(NEW.duration_seconds / 60.0)::int;
      NEW.hours := NULL;
      v_flags := v_flags || 'unpositioned'::text;
    ELSIF NEW.entry_kind = 'interval' THEN
      IF NEW.start_time IS NULL OR NEW.end_time IS NULL THEN RAISE EXCEPTION 'Informe início e fim.'; END IF;
      NEW.duration_seconds := EXTRACT(EPOCH FROM (NEW.end_time - NEW.start_time))::int;
    ELSIF NEW.entry_kind = 'timer' AND NEW.started_at IS NOT NULL AND NEW.stopped_at IS NOT NULL THEN
      NEW.duration_seconds := floor(EXTRACT(EPOCH FROM (NEW.stopped_at - NEW.started_at)))::int;
    END IF;
  END IF;

  IF NEW.start_time IS NOT NULL AND NEW.end_time IS NOT NULL THEN
    IF NEW.end_time < NEW.start_time OR (NEW.end_time = NEW.start_time AND NOT v_forced) THEN
      RAISE EXCEPTION 'O horário final deve ser maior que o horário inicial.';
    END IF;
    IF NEW.entry_kind = 'timer' AND NEW.duration_seconds IS NOT NULL THEN
      NEW.duration_minutes := round(NEW.duration_seconds / 60.0)::int;
    ELSE
      NEW.duration_minutes := ROUND(EXTRACT(EPOCH FROM (NEW.end_time - NEW.start_time)) / 60)::int;
    END IF;
  ELSIF NEW.duration_minutes IS NULL AND NEW.duration_seconds IS NOT NULL THEN
    NEW.duration_minutes := round(NEW.duration_seconds / 60.0)::int;
  ELSIF NEW.duration_minutes IS NULL AND NEW.hours IS NOT NULL THEN
    NEW.duration_minutes := GREATEST(0, ROUND(NEW.hours * 60))::int;
  END IF;

  IF NEW.duration_minutes IS NOT NULL THEN
    IF NEW.duration_minutes < 0 THEN RAISE EXCEPTION 'A duração do apontamento não pode ser negativa.'; END IF;
    NEW.hours := ROUND((coalesce(NEW.duration_seconds::numeric / 60, NEW.duration_minutes::numeric) / 60), 2);
    IF NEW.duration_seconds IS NULL THEN NEW.hours := ROUND((NEW.duration_minutes::numeric / 60), 2); END IF;
  END IF;

  IF v_times AND NEW.start_time IS NOT NULL AND NEW.end_time IS NOT NULL AND NOT v_forced THEN
    SELECT t.start_time, t.end_time INTO v_overlap
      FROM public.project_time_entries t
     WHERE t.user_id = NEW.user_id AND t.entry_date = NEW.entry_date
       AND t.id IS DISTINCT FROM NEW.id
       AND t.start_time IS NOT NULL AND t.end_time IS NOT NULL
       AND t.start_time < NEW.end_time AND t.end_time > NEW.start_time
     LIMIT 1;
    IF v_overlap IS NOT NULL THEN
      IF NEW.entry_kind = 'timer' THEN
        v_flags := v_flags || 'overlap'::text;
      ELSE
        RAISE EXCEPTION 'Já existe um apontamento entre % e % neste dia.',
          to_char(v_overlap.start_time, 'HH24:MI'), to_char(v_overlap.end_time, 'HH24:MI');
      END IF;
    END IF;
  END IF;

  IF NOT v_import AND (TG_OP = 'INSERT' OR v_content) THEN
    v_policy := coalesce(v_policy, public.project_time_policy_resolve(NEW.workspace_id));
    v_secs := coalesce(NEW.duration_seconds, NEW.duration_minutes * 60, 0);
    SELECT coalesce(sum(coalesce(t.duration_seconds, t.duration_minutes * 60, 0)), 0) INTO v_day
      FROM public.project_time_entries t
     WHERE t.user_id = NEW.user_id AND t.entry_date = NEW.entry_date AND t.id IS DISTINCT FROM NEW.id;
    IF v_day + v_secs > coalesce((v_policy->>'max_daily_seconds')::bigint, 57600) THEN
      v_flags := v_flags || 'daily_excess'::text;
    END IF;
    IF NEW.review_flags IS NOT NULL AND 'dst_ambiguous' = ANY (NEW.review_flags) THEN v_flags := v_flags || 'dst_ambiguous'::text; END IF;
    NEW.review_flags := CASE WHEN cardinality(v_flags) = 0 THEN NULL ELSE (SELECT array_agg(DISTINCT f ORDER BY f) FROM unnest(v_flags) f) END;
  END IF;

  IF NEW.created_by IS NULL THEN NEW.created_by := COALESCE(auth.uid(), NEW.user_id); END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.project_time_entries_audit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_ws uuid := COALESCE(NEW.workspace_id, OLD.workspace_id);
BEGIN
  -- Vínculo auditado já é registrado, com antes/depois, em project_link_changes.
  IF TG_OP = 'UPDATE' AND public.project_is_link_backfill(to_jsonb(OLD), to_jsonb(NEW), ARRAY['person_id','allocation_id']) THEN
    RETURN NEW;
  END IF;
  -- Mesclagem auditada de contas duplicadas já registra o snapshot completo em workspace_member_merge_backup.
  IF TG_OP = 'UPDATE' AND public.workspace_member_merge_row_only(to_jsonb(OLD), to_jsonb(NEW), ARRAY['user_id']) THEN
    RETURN NEW;
  END IF;
  INSERT INTO public.audit_logs (workspace_owner_id, actor_user_id, entity, entity_id,
                                 action, before, after, module_id)
  VALUES (
    v_ws,
    auth.uid(),
    'project_time_entries',
    COALESCE(NEW.id, OLD.id),
    lower(TG_OP),
    CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END,
    CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END,
    'projects'
  );
  RETURN COALESCE(NEW, OLD);
END;
$function$;

-- Rotina única (somente service_role): mescla uma conta duplicada inativa (p_secondary)
-- em uma conta canônica (p_canonical) no mesmo workspace, com backup completo para reversão.
CREATE OR REPLACE FUNCTION public.workspace_member_merge_apply(
  p_workspace uuid,
  p_canonical uuid,
  p_secondary uuid,
  p_actor uuid,
  p_batch_id uuid,
  p_reason text,
  p_unlink_terminated_person boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_can public.workspace_members%ROWTYPE;
  v_sec public.workspace_members%ROWTYPE;
  v_can_person uuid;
  v_sec_person uuid;
  v_sec_person_status text;
  v_sec_person_archived boolean;
  v_person_action text := 'none';
  v_person_id uuid := NULL;
  v_pte_ids uuid[] := '{}';
  v_task_aid_ids uuid[] := '{}';
  v_task_aids_before jsonb := '[]'::jsonb;
  v_issue_ids uuid[] := '{}';
  v_pm_upd_ids uuid[] := '{}';
  v_pm_del_rows jsonb := '[]'::jsonb;
  v_ppgm_upd_groups uuid[] := '{}';
  v_ppgm_del_rows jsonb := '[]'::jsonb;
  v_pls_upd_ids uuid[] := '{}';
  v_pls_del_rows jsonb := '[]'::jsonb;
  v_clk_ids uuid[] := '{}';
  v_tim_ids uuid[] := '{}';
  v_cu_ids text[] := '{}';
  v_counts jsonb;
  v_snapshot jsonb;
  v_backup_id uuid;
BEGIN
  IF p_workspace IS NULL OR p_canonical IS NULL OR p_secondary IS NULL OR p_actor IS NULL OR p_batch_id IS NULL THEN
    RAISE EXCEPTION 'Parâmetros obrigatórios ausentes na mesclagem de contas.';
  END IF;
  IF p_canonical = p_secondary THEN
    RAISE EXCEPTION 'Conta canônica e secundária devem ser distintas.';
  END IF;
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 10 AND 2000 THEN
    RAISE EXCEPTION 'Informe justificativa entre 10 e 2000 caracteres.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('workspace-member-merge:' || p_workspace::text, 0));

  IF NOT EXISTS (
    SELECT 1 FROM public.workspace_members
    WHERE workspace_id = p_workspace AND user_id = p_actor AND status = 'active' AND role = 'admin'
  ) THEN
    RAISE EXCEPTION 'Ator precisa ser administrador ativo do workspace.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_can FROM public.workspace_members
   WHERE workspace_id = p_workspace AND user_id = p_canonical FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Conta canônica não encontrada no workspace.';
  END IF;

  SELECT * INTO v_sec FROM public.workspace_members
   WHERE workspace_id = p_workspace AND user_id = p_secondary FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Conta secundária não encontrada no workspace.';
  END IF;
  IF v_sec.status <> 'inactive' THEN
    RAISE EXCEPTION 'Apenas contas secundárias inativas podem ser mescladas e removidas.' USING ERRCODE = '23514';
  END IF;

  -- Trava de contratação governada, medição ou lastro financeiro na secundária
  IF EXISTS (
    SELECT 1 FROM public.people p
    JOIN public.hiring_engagements e ON e.person_id = p.id AND e.workspace_id = p_workspace
    WHERE p.workspace_id = p_workspace AND p.profile_id = p_secondary
      AND (e.status::text = 'active'
           OR EXISTS (SELECT 1 FROM public.hiring_access_grants g WHERE g.engagement_id = e.id AND g.revoked_at IS NULL))
  ) THEN
    RAISE EXCEPTION 'Conta secundária ligada a contratação governada ativa.' USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.project_time_entries te
    JOIN public.project_measurement_lines l ON l.source_type = 'time_entry' AND l.source_id = te.id AND l.active
    JOIN public.project_measurements m ON m.id = l.measurement_id AND m.status <> 'draft'
    WHERE te.workspace_id = p_workspace AND te.user_id = p_secondary
  ) OR EXISTS (
    SELECT 1 FROM public.project_time_entries te
    JOIN public.hiring_payable_source_claims c ON c.time_entry_id = te.id
    WHERE te.workspace_id = p_workspace AND te.user_id = p_secondary
  ) THEN
    RAISE EXCEPTION 'Conta secundária possui apontamento em medição ou conta a pagar.' USING ERRCODE = '23514';
  END IF;

  -- Tratar vínculo de Pessoa (TechPeople) pela rotina canônica
  SELECT id INTO v_can_person FROM public.people WHERE workspace_id = p_workspace AND profile_id = p_canonical;
  SELECT id, status::text, archived INTO v_sec_person, v_sec_person_status, v_sec_person_archived
    FROM public.people WHERE workspace_id = p_workspace AND profile_id = p_secondary;

  IF v_sec_person IS NOT NULL THEN
    IF v_can_person IS NOT NULL AND v_can_person <> v_sec_person THEN
      RAISE EXCEPTION 'Ambas as contas possuem pessoas distintas vinculadas no TechPeople.' USING ERRCODE = '23514';
    END IF;
    v_person_id := v_sec_person;
    IF v_can.status = 'active' AND (v_sec_person_archived OR v_sec_person_status IN ('terminated', 'offboarding')) THEN
      IF NOT p_unlink_terminated_person THEN
        RAISE EXCEPTION 'Conta canônica ativa não pode receber pessoa desligada/arquivada sem autorização explícita.' USING ERRCODE = '23514';
      END IF;
      v_person_action := 'unlink_only';
      PERFORM member_person_private.set_identity(p_workspace, p_secondary, NULL, 'collaborator', p_reason, p_actor, 'member_merge');
    ELSE
      v_person_action := 'transfer';
      PERFORM member_person_private.set_identity(p_workspace, p_secondary, NULL, 'collaborator', p_reason, p_actor, 'member_merge');
      PERFORM member_person_private.set_identity(p_workspace, p_canonical, v_sec_person, 'collaborator', p_reason, p_actor, 'member_merge');
    END IF;
  END IF;

  PERFORM set_config('app.workspace_member_merge', 'on', true);

  BEGIN
    -- 1. Apontamentos de horas (preserva updated_at, duração, status e revisão)
    WITH upd AS (
      UPDATE public.project_time_entries
         SET user_id = p_canonical
       WHERE workspace_id = p_workspace AND user_id = p_secondary
       RETURNING id
    )
    SELECT coalesce(array_agg(id), '{}') INTO v_pte_ids FROM upd;

    -- 2. Tarefas: assignee_id
    WITH upd AS (
      UPDATE public.project_tasks
         SET assignee_id = p_canonical
       WHERE workspace_id = p_workspace AND assignee_id = p_secondary
       RETURNING id
    )
    SELECT coalesce(array_agg(id), '{}') INTO v_task_aid_ids FROM upd;

    -- 3. Tarefas: array assignee_ids (sem duplicar a canônica)
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'assignee_ids', assignee_ids)), '[]'::jsonb)
      INTO v_task_aids_before
      FROM public.project_tasks
     WHERE workspace_id = p_workspace AND p_secondary = ANY(assignee_ids);

    IF jsonb_array_length(v_task_aids_before) > 0 THEN
      UPDATE public.project_tasks t
         SET assignee_ids = (
           SELECT array_agg(DISTINCT CASE WHEN x = p_secondary THEN p_canonical ELSE x END)
             FROM unnest(t.assignee_ids) x
         )
       WHERE t.workspace_id = p_workspace AND p_secondary = ANY(t.assignee_ids);
    END IF;

    -- 4. Alertas de conciliação
    WITH upd AS (
      UPDATE public.project_reconciliation_issues
         SET user_id = p_canonical
       WHERE workspace_id = p_workspace AND user_id = p_secondary
       RETURNING id
    )
    SELECT coalesce(array_agg(id), '{}') INTO v_issue_ids FROM upd;

    -- 5. Membros de projeto (resolve colisão em (project_id, user_id))
    SELECT coalesce(jsonb_agg(to_jsonb(pm)), '[]'::jsonb)
      INTO v_pm_del_rows
      FROM public.project_members pm
     WHERE pm.workspace_id = p_workspace AND pm.user_id = p_secondary
       AND EXISTS (
         SELECT 1 FROM public.project_members pm2
          WHERE pm2.workspace_id = p_workspace AND pm2.project_id = pm.project_id AND pm2.user_id = p_canonical
       );

    DELETE FROM public.project_members pm
     WHERE pm.workspace_id = p_workspace AND pm.user_id = p_secondary
       AND EXISTS (
         SELECT 1 FROM public.project_members pm2
          WHERE pm2.workspace_id = p_workspace AND pm2.project_id = pm.project_id AND pm2.user_id = p_canonical
       );

    WITH upd AS (
      UPDATE public.project_members
         SET user_id = p_canonical
       WHERE workspace_id = p_workspace AND user_id = p_secondary
       RETURNING id
    )
    SELECT coalesce(array_agg(id), '{}') INTO v_pm_upd_ids FROM upd;

    -- 6. Grupos informativos de projetos (resolve colisão em (group_id, user_id))
    SELECT coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb)
      INTO v_ppgm_del_rows
      FROM public.project_people_group_members g
     WHERE g.workspace_id = p_workspace AND g.user_id = p_secondary
       AND EXISTS (
         SELECT 1 FROM public.project_people_group_members g2
          WHERE g2.group_id = g.group_id AND g2.user_id = p_canonical
       );

    DELETE FROM public.project_people_group_members g
     WHERE g.workspace_id = p_workspace AND g.user_id = p_secondary
       AND EXISTS (
         SELECT 1 FROM public.project_people_group_members g2
          WHERE g2.group_id = g.group_id AND g2.user_id = p_canonical
       );

    WITH upd AS (
      UPDATE public.project_people_group_members
         SET user_id = p_canonical
       WHERE workspace_id = p_workspace AND user_id = p_secondary
       RETURNING group_id
    )
    SELECT coalesce(array_agg(group_id), '{}') INTO v_ppgm_upd_groups FROM upd;

    -- 7. Sugestões de vínculo (resolve colisão em (workspace_id, kind, subject_id, candidate_id))
    SELECT coalesce(jsonb_agg(to_jsonb(s)), '[]'::jsonb)
      INTO v_pls_del_rows
      FROM public.project_link_suggestions s
     WHERE s.workspace_id = p_workspace AND s.subject_id = p_secondary
       AND EXISTS (
         SELECT 1 FROM public.project_link_suggestions s2
          WHERE s2.workspace_id = p_workspace AND s2.kind = s.kind
            AND s2.subject_id = p_canonical AND s2.candidate_id = s.candidate_id
       );

    DELETE FROM public.project_link_suggestions s
     WHERE s.workspace_id = p_workspace AND s.subject_id = p_secondary
       AND EXISTS (
         SELECT 1 FROM public.project_link_suggestions s2
          WHERE s2.workspace_id = p_workspace AND s2.kind = s.kind
            AND s2.subject_id = p_canonical AND s2.candidate_id = s.candidate_id
       );

    WITH upd AS (
      UPDATE public.project_link_suggestions
         SET subject_id = p_canonical
       WHERE workspace_id = p_workspace AND subject_id = p_secondary
       RETURNING id
    )
    SELECT coalesce(array_agg(id), '{}') INTO v_pls_upd_ids FROM upd;

    -- 8. Mapeamentos de importadores (Clockify, Jibble, ClickUp)
    WITH upd AS (
      UPDATE public.clockify_mappings
         SET target_id = p_canonical
       WHERE workspace_id = p_workspace AND entity_type = 'user' AND target_id = p_secondary
       RETURNING id
    )
    SELECT coalesce(array_agg(id), '{}') INTO v_clk_ids FROM upd;

    WITH upd AS (
      UPDATE public.time_import_mappings
         SET target_id = p_canonical
       WHERE workspace_id = p_workspace AND entity_type = 'person' AND target_id = p_secondary
       RETURNING id
    )
    SELECT coalesce(array_agg(id), '{}') INTO v_tim_ids FROM upd;

    WITH upd AS (
      UPDATE public.clickup_import_people
         SET user_id = p_canonical
       WHERE workspace_id = p_workspace AND user_id = p_secondary
       RETURNING clickup_user_id
    )
    SELECT coalesce(array_agg(clickup_user_id), '{}') INTO v_cu_ids FROM upd;

    -- 9. Remover membership duplicada deste workspace (sem apagar auth.users/profiles)
    DELETE FROM public.workspace_members
     WHERE workspace_id = p_workspace AND user_id = p_secondary;

    PERFORM set_config('app.workspace_member_merge', 'off', true);
  EXCEPTION WHEN OTHERS THEN
    PERFORM set_config('app.workspace_member_merge', 'off', true);
    RAISE;
  END;

  v_counts := jsonb_build_object(
    'project_time_entries', coalesce(array_length(v_pte_ids, 1), 0),
    'project_tasks_assignee_id', coalesce(array_length(v_task_aid_ids, 1), 0),
    'project_tasks_assignee_ids', jsonb_array_length(v_task_aids_before),
    'project_reconciliation_issues', coalesce(array_length(v_issue_ids, 1), 0),
    'project_members_updated', coalesce(array_length(v_pm_upd_ids, 1), 0),
    'project_members_deduped', jsonb_array_length(v_pm_del_rows),
    'project_people_group_members_updated', coalesce(array_length(v_ppgm_upd_groups, 1), 0),
    'project_people_group_members_deduped', jsonb_array_length(v_ppgm_del_rows),
    'project_link_suggestions_updated', coalesce(array_length(v_pls_upd_ids, 1), 0),
    'project_link_suggestions_deduped', jsonb_array_length(v_pls_del_rows),
    'clockify_mappings', coalesce(array_length(v_clk_ids, 1), 0),
    'time_import_mappings', coalesce(array_length(v_tim_ids, 1), 0),
    'clickup_import_people', coalesce(array_length(v_cu_ids, 1), 0)
  );

  v_snapshot := jsonb_build_object(
    'project_time_entries_ids', to_jsonb(v_pte_ids),
    'project_tasks_assignee_id_ids', to_jsonb(v_task_aid_ids),
    'project_tasks_assignee_ids_before', v_task_aids_before,
    'project_reconciliation_issues_ids', to_jsonb(v_issue_ids),
    'project_members_updated_ids', to_jsonb(v_pm_upd_ids),
    'project_members_deleted_rows', v_pm_del_rows,
    'project_people_group_members_updated_groups', to_jsonb(v_ppgm_upd_groups),
    'project_people_group_members_deleted_rows', v_ppgm_del_rows,
    'project_link_suggestions_updated_ids', to_jsonb(v_pls_upd_ids),
    'project_link_suggestions_deleted_rows', v_pls_del_rows,
    'clockify_mappings_ids', to_jsonb(v_clk_ids),
    'time_import_mappings_ids', to_jsonb(v_tim_ids),
    'clickup_import_people_ids', to_jsonb(v_cu_ids)
  );

  INSERT INTO public.workspace_member_merge_backup (
    batch_id, workspace_id, canonical_user_id, secondary_user_id, actor_id, reason,
    member_row_before, person_action, person_id, reassigned_counts, snapshot
  ) VALUES (
    p_batch_id, p_workspace, p_canonical, p_secondary, p_actor, btrim(p_reason),
    to_jsonb(v_sec), v_person_action, v_person_id, v_counts, v_snapshot
  )
  RETURNING id INTO v_backup_id;

  INSERT INTO public.audit_logs (
    workspace_owner_id, actor_user_id, entity, entity_id, action, before, after, metadata, module_id
  ) VALUES (
    p_workspace, p_actor, 'workspace_members', p_secondary, 'member_merge',
    to_jsonb(v_sec),
    jsonb_build_object('merged_into_user_id', p_canonical, 'person_action', v_person_action, 'person_id', v_person_id),
    jsonb_build_object('batch_id', p_batch_id, 'backup_id', v_backup_id, 'reason', btrim(p_reason), 'counts', v_counts),
    'core'
  );

  RETURN jsonb_build_object(
    'backup_id', v_backup_id,
    'canonical_user_id', p_canonical,
    'secondary_user_id', p_secondary,
    'person_action', v_person_action,
    'person_id', v_person_id,
    'counts', v_counts
  );
END;
$function$;

-- Reversão por lote (somente service_role)
CREATE OR REPLACE FUNCTION public.workspace_member_merge_undo(
  p_batch_id uuid,
  p_actor uuid,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  rec public.workspace_member_merge_backup%ROWTYPE;
  v_item jsonb;
  v_restored int := 0;
BEGIN
  IF p_batch_id IS NULL OR p_actor IS NULL OR length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 10 AND 2000 THEN
    RAISE EXCEPTION 'Informe lote, ator e justificativa de 10 a 2000 caracteres.';
  END IF;

  PERFORM set_config('app.workspace_member_merge', 'on', true);

  BEGIN
    FOR rec IN
      SELECT * FROM public.workspace_member_merge_backup
       WHERE batch_id = p_batch_id AND restored_at IS NULL
       ORDER BY created_at DESC
       FOR UPDATE
    LOOP
      PERFORM pg_advisory_xact_lock(hashtextextended('workspace-member-merge:' || rec.workspace_id::text, 0));

      IF NOT EXISTS (
        SELECT 1 FROM public.workspace_members
        WHERE workspace_id = rec.workspace_id AND user_id = p_actor AND status = 'active' AND role = 'admin'
      ) THEN
        RAISE EXCEPTION 'Ator precisa ser administrador ativo do workspace.' USING ERRCODE = '42501';
      END IF;

      -- 1. Recriar membership original se ausente
      INSERT INTO public.workspace_members
      SELECT * FROM jsonb_populate_record(NULL::public.workspace_members, rec.member_row_before)
      ON CONFLICT (workspace_id, user_id) DO NOTHING;

      -- 2. Restaurar apontamentos
      UPDATE public.project_time_entries
         SET user_id = rec.secondary_user_id
       WHERE workspace_id = rec.workspace_id
         AND user_id = rec.canonical_user_id
         AND id = ANY(ARRAY(SELECT jsonb_array_elements_text(rec.snapshot->'project_time_entries_ids')::uuid));

      -- 3. Restaurar tarefas (assignee_id e assignee_ids)
      UPDATE public.project_tasks
         SET assignee_id = rec.secondary_user_id
       WHERE workspace_id = rec.workspace_id
         AND assignee_id = rec.canonical_user_id
         AND id = ANY(ARRAY(SELECT jsonb_array_elements_text(rec.snapshot->'project_tasks_assignee_id_ids')::uuid));

      FOR v_item IN SELECT * FROM jsonb_array_elements(coalesce(rec.snapshot->'project_tasks_assignee_ids_before', '[]'::jsonb)) LOOP
        UPDATE public.project_tasks
           SET assignee_ids = ARRAY(SELECT jsonb_array_elements_text(v_item->'assignee_ids')::uuid)
         WHERE workspace_id = rec.workspace_id AND id = (v_item->>'id')::uuid;
      END LOOP;

      -- 4. Restaurar alertas de conciliação
      UPDATE public.project_reconciliation_issues
         SET user_id = rec.secondary_user_id
       WHERE workspace_id = rec.workspace_id
         AND user_id = rec.canonical_user_id
         AND id = ANY(ARRAY(SELECT jsonb_array_elements_text(rec.snapshot->'project_reconciliation_issues_ids')::uuid));

      -- 5. Restaurar project_members
      UPDATE public.project_members
         SET user_id = rec.secondary_user_id
       WHERE workspace_id = rec.workspace_id
         AND user_id = rec.canonical_user_id
         AND id = ANY(ARRAY(SELECT jsonb_array_elements_text(rec.snapshot->'project_members_updated_ids')::uuid));

      FOR v_item IN SELECT * FROM jsonb_array_elements(coalesce(rec.snapshot->'project_members_deleted_rows', '[]'::jsonb)) LOOP
        INSERT INTO public.project_members
        SELECT * FROM jsonb_populate_record(NULL::public.project_members, v_item)
        ON CONFLICT (project_id, user_id) DO NOTHING;
      END LOOP;

      -- 6. Restaurar project_people_group_members
      UPDATE public.project_people_group_members
         SET user_id = rec.secondary_user_id
       WHERE workspace_id = rec.workspace_id
         AND user_id = rec.canonical_user_id
         AND group_id = ANY(ARRAY(SELECT jsonb_array_elements_text(rec.snapshot->'project_people_group_members_updated_groups')::uuid));

      FOR v_item IN SELECT * FROM jsonb_array_elements(coalesce(rec.snapshot->'project_people_group_members_deleted_rows', '[]'::jsonb)) LOOP
        INSERT INTO public.project_people_group_members
        SELECT * FROM jsonb_populate_record(NULL::public.project_people_group_members, v_item)
        ON CONFLICT (group_id, user_id) DO NOTHING;
      END LOOP;

      -- 7. Restaurar project_link_suggestions
      UPDATE public.project_link_suggestions
         SET subject_id = rec.secondary_user_id
       WHERE workspace_id = rec.workspace_id
         AND subject_id = rec.canonical_user_id
         AND id = ANY(ARRAY(SELECT jsonb_array_elements_text(rec.snapshot->'project_link_suggestions_updated_ids')::uuid));

      FOR v_item IN SELECT * FROM jsonb_array_elements(coalesce(rec.snapshot->'project_link_suggestions_deleted_rows', '[]'::jsonb)) LOOP
        INSERT INTO public.project_link_suggestions
        SELECT * FROM jsonb_populate_record(NULL::public.project_link_suggestions, v_item)
        ON CONFLICT (workspace_id, kind, subject_id, candidate_id) DO NOTHING;
      END LOOP;

      -- 8. Restaurar mapeamentos de importadores
      UPDATE public.clockify_mappings
         SET target_id = rec.secondary_user_id
       WHERE workspace_id = rec.workspace_id
         AND target_id = rec.canonical_user_id
         AND id = ANY(ARRAY(SELECT jsonb_array_elements_text(rec.snapshot->'clockify_mappings_ids')::uuid));

      UPDATE public.time_import_mappings
         SET target_id = rec.secondary_user_id
       WHERE workspace_id = rec.workspace_id
         AND target_id = rec.canonical_user_id
         AND id = ANY(ARRAY(SELECT jsonb_array_elements_text(rec.snapshot->'time_import_mappings_ids')::uuid));

      UPDATE public.clickup_import_people
         SET user_id = rec.secondary_user_id
       WHERE workspace_id = rec.workspace_id
         AND user_id = rec.canonical_user_id
         AND clickup_user_id = ANY(ARRAY(SELECT jsonb_array_elements_text(rec.snapshot->'clickup_import_people_ids')));

      -- 9. Reverter vínculo da Pessoa se ainda estiver no estado pós-merge
      IF rec.person_action = 'transfer' AND rec.person_id IS NOT NULL THEN
        IF EXISTS (SELECT 1 FROM public.people WHERE id = rec.person_id AND workspace_id = rec.workspace_id AND profile_id = rec.canonical_user_id) THEN
          PERFORM member_person_private.set_identity(rec.workspace_id, rec.canonical_user_id, NULL, 'collaborator', p_reason, p_actor, 'member_merge_undo');
          PERFORM member_person_private.set_identity(rec.workspace_id, rec.secondary_user_id, rec.person_id, 'collaborator', p_reason, p_actor, 'member_merge_undo');
        END IF;
      ELSIF rec.person_action = 'unlink_only' AND rec.person_id IS NOT NULL THEN
        IF EXISTS (SELECT 1 FROM public.people WHERE id = rec.person_id AND workspace_id = rec.workspace_id AND profile_id IS NULL) THEN
          PERFORM member_person_private.set_identity(rec.workspace_id, rec.secondary_user_id, rec.person_id, 'collaborator', p_reason, p_actor, 'member_merge_undo');
        END IF;
      END IF;

      UPDATE public.workspace_member_merge_backup SET restored_at = now() WHERE id = rec.id;
      v_restored := v_restored + 1;
    END LOOP;

    PERFORM set_config('app.workspace_member_merge', 'off', true);
  EXCEPTION WHEN OTHERS THEN
    PERFORM set_config('app.workspace_member_merge', 'off', true);
    RAISE;
  END;

  RETURN jsonb_build_object('batch_id', p_batch_id, 'restored', v_restored);
END;
$function$;

REVOKE ALL ON FUNCTION public.workspace_member_merge_apply(uuid, uuid, uuid, uuid, uuid, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.workspace_member_merge_apply(uuid, uuid, uuid, uuid, uuid, text, boolean) TO service_role;

REVOKE ALL ON FUNCTION public.workspace_member_merge_undo(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.workspace_member_merge_undo(uuid, uuid, text) TO service_role;
