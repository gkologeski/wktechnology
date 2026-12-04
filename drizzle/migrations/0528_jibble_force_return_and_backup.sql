-- Tabela privada de backup para importação/devolução em lote do Jibble para correção no TechProjects (04/12/2026).
CREATE TABLE IF NOT EXISTS public.jibble_force_return_backup (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL,
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  run_id uuid REFERENCES public.time_import_runs(id) ON DELETE SET NULL,
  staging_id uuid NOT NULL,
  entity_type text NOT NULL CHECK (entity_type IN ('interval', 'hour_entry', 'time_entry')),
  external_id text NOT NULL,
  segment int NOT NULL DEFAULT 0,
  action text NOT NULL CHECK (action IN ('insert', 'return_existing', 'skip')),
  reason_code text,
  skip_reason text,
  staging_status_before text NOT NULL,
  staging_reason_detail_before text,
  link_id uuid,
  time_entry_id uuid,
  entry_revision_after int,
  entry_before jsonb,
  link_before jsonb,
  issues_before jsonb NOT NULL DEFAULT '[]'::jsonb,
  item_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  undo_status text CHECK (undo_status IS NULL OR undo_status IN ('undone', 'skipped_edited', 'skipped_missing')),
  undo_note text,
  restored_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS jibble_force_return_backup_batch_idx
  ON public.jibble_force_return_backup (batch_id, restored_at, action);

CREATE INDEX IF NOT EXISTS jibble_force_return_backup_batch_staging_idx
  ON public.jibble_force_return_backup (batch_id, staging_id);

CREATE INDEX IF NOT EXISTS jibble_force_return_backup_ws_entry_idx
  ON public.jibble_force_return_backup (workspace_id, time_entry_id)
  WHERE time_entry_id IS NOT NULL;

REVOKE ALL ON public.jibble_force_return_backup FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.jibble_force_return_backup TO service_role;

ALTER TABLE public.jibble_force_return_backup ENABLE ROW LEVEL SECURITY;

-- Rotina única (somente service_role): materializa itens retidos do Jibble e alertas confirmados
-- na conciliação como apontamentos editáveis em situação Devolvido (rejected), sem duplicar
-- apontamentos já vinculados, sem inventar projeto nem horário de saída, respeitando competência
-- fechada/faturamento/medição e salvando backup integral para reversão por lote.
CREATE OR REPLACE FUNCTION public.jibble_force_return_apply(
  p_workspace uuid,
  p_batch_id uuid DEFAULT gen_random_uuid(),
  p_confirmed_since timestamptz DEFAULT NULL,
  p_actor uuid DEFAULT NULL,
  p_limit int DEFAULT 200
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  rec record;
  v_run_id uuid;
  v_org text;
  v_owner uuid;
  v_actor uuid;
  v_now timestamptz := now();
  v_user uuid;
  v_project uuid;
  v_task uuid;
  v_orig_reason text;
  v_reject_reason text;
  v_desc text;
  v_date date;
  v_secs int;
  v_mins int;
  v_start_ts timestamptz;
  v_end_ts timestamptz;
  v_start_label text;
  v_st time;
  v_et time;
  v_dst boolean;
  v_seg jsonb;
  v_seg_idx int;
  v_link public.time_import_links%ROWTYPE;
  v_te public.project_time_entries%ROWTYPE;
  v_te_after public.project_time_entries%ROWTYPE;
  v_link_id uuid;
  v_snap jsonb;
  v_meta jsonb;
  v_issues_before jsonb;
  v_first_te_id uuid;
  v_has_links boolean;
  v_blocked_reason text;
  v_seg_blocked boolean;
  v_returned_any boolean;
  v_attached_issues boolean;
  v_reason_key text;
  v_note_suffix text;
  n_proc int := 0;
  n_ins int := 0;
  n_ret int := 0;
  n_skip int := 0;
  n_issues int := 0;
  n_remaining int := 0;
  by_reason jsonb := '{}'::jsonb;
  skipped_by_reason jsonb := '{}'::jsonb;
BEGIN
  SELECT r.id, r.source_org_id, r.requested_by
    INTO v_run_id, v_org, v_owner
    FROM public.time_import_runs r
   WHERE r.workspace_id = p_workspace
     AND r.provider = 'jibble'
     AND r.status = 'completed'
   ORDER BY r.created_at DESC
   LIMIT 1;

  IF v_run_id IS NULL OR v_org IS NULL THEN
    RAISE EXCEPTION 'Nenhuma execução concluída do Jibble encontrada neste workspace.';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM public.time_import_runs r
     WHERE r.workspace_id = p_workspace
       AND r.provider = 'jibble'
       AND r.status IN ('queued', 'running')
  ) THEN
    RAISE EXCEPTION 'Há uma importação ou prévia do Jibble em andamento neste workspace.';
  END IF;

  v_actor := COALESCE(p_actor, v_owner);

  PERFORM pg_advisory_xact_lock(hashtext('jibble_force_return:' || p_workspace::text));
  PERFORM set_config('app.project_time_workflow', 'on', true);
  PERFORM set_config('app.clockify_import', 'on', true);
  PERFORM set_config('app.clockify_force_import', 'on', true);

  FOR rec IN
    WITH raw_candidates AS (
      SELECT s.id AS staging_id, 1 AS prio, NULL::text AS confirmed_issue_type
        FROM public.time_import_staging s
       WHERE s.workspace_id = p_workspace
         AND s.provider = 'jibble'
         AND s.source_org_id = v_org
         AND s.entity_type = 'interval'
         AND (s.status = 'pending_review' OR s.reason_code = 'open_interval')
      UNION ALL
      SELECT i.staging_id, 2 AS prio, i.issue_type AS confirmed_issue_type
        FROM public.project_reconciliation_issues i
       WHERE p_confirmed_since IS NOT NULL
         AND i.workspace_id = p_workspace
         AND i.provider = 'jibble'
         AND i.status = 'confirmed'
         AND i.resolved_at >= p_confirmed_since
         AND i.staging_table = 'time_import_staging'
         AND i.staging_id IS NOT NULL
    ),
    dedup AS (
      SELECT c.staging_id,
             min(c.prio) AS prio,
             (array_agg(c.confirmed_issue_type ORDER BY c.prio) FILTER (WHERE c.confirmed_issue_type IS NOT NULL))[1] AS confirmed_issue_type
        FROM raw_candidates c
       WHERE NOT EXISTS (
         SELECT 1
           FROM public.jibble_force_return_backup b
          WHERE b.batch_id = p_batch_id
            AND b.staging_id = c.staging_id
            AND b.restored_at IS NULL
       )
       GROUP BY c.staging_id
    )
    SELECT s.*, d.confirmed_issue_type, d.prio
      FROM dedup d
      JOIN public.time_import_staging s ON s.id = d.staging_id
     ORDER BY d.prio, s.entity_type, s.id
     LIMIT GREATEST(1, p_limit)
  LOOP
    v_user := NULL;
    v_project := NULL;
    v_task := NULL;
    v_first_te_id := NULL;
    v_attached_issues := false;
    v_reason_key := COALESCE(rec.reason_code, rec.confirmed_issue_type, rec.entity_type);

    -- Resolve usuário mapeado (único, auto ou confirmado)
    SELECT (array_agg(DISTINCT m.target_id))[1]
      INTO v_user
      FROM public.time_import_mappings m
     WHERE m.workspace_id = p_workspace
       AND m.provider = 'jibble'
       AND m.source_org_id = v_org
       AND m.entity_type = 'person'
       AND m.external_id = COALESCE(rec.payload->>'personId', rec.person_external_id)
       AND m.decision IN ('auto', 'confirmed')
       AND m.target_id IS NOT NULL
    HAVING count(DISTINCT m.target_id) = 1;

    -- Resolve projeto mapeado/vinculado (nunca inventa projeto)
    IF COALESCE(rec.payload->>'projectId', '') <> '' THEN
      SELECT (array_agg(DISTINCT x.target_id))[1]
        INTO v_project
        FROM (
          SELECT m.target_id
            FROM public.time_import_mappings m
           WHERE m.workspace_id = p_workspace
             AND m.provider = 'jibble'
             AND m.source_org_id = v_org
             AND m.entity_type = 'project'
             AND m.external_id = rec.payload->>'projectId'
             AND m.decision IN ('auto', 'confirmed')
             AND m.target_id IS NOT NULL
          UNION ALL
          SELECT l.target_id
            FROM public.time_import_links l
           WHERE l.workspace_id = p_workspace
             AND l.provider = 'jibble'
             AND l.source_org_id = v_org
             AND l.entity_type = 'project'
             AND l.external_id = rec.payload->>'projectId'
             AND l.target_table = 'projects'
        ) x
      HAVING count(DISTINCT x.target_id) = 1;

      IF COALESCE(rec.payload->>'activityId', '') <> '' THEN
        SELECT l.target_id
          INTO v_task
          FROM public.time_import_links l
         WHERE l.workspace_id = p_workspace
           AND l.provider = 'jibble'
           AND l.source_org_id = v_org
           AND l.entity_type = 'task'
           AND l.external_id = (rec.payload->>'projectId') || ':' || (rec.payload->>'activityId')
           AND l.target_table = 'project_tasks'
         LIMIT 1;
      END IF;
    END IF;

    -- Captura snapshot dos alertas de conciliação ligados a este staging_id
    SELECT COALESCE(jsonb_agg(to_jsonb(i) ORDER BY i.id), '[]'::jsonb)
      INTO v_issues_before
      FROM public.project_reconciliation_issues i
     WHERE i.workspace_id = p_workspace
       AND i.provider = 'jibble'
       AND i.staging_table = 'time_import_staging'
       AND i.staging_id = rec.id;

    -- Motivo legível em PT-BR
    v_orig_reason := CASE
      WHEN rec.reason_code = 'long_interval' THEN 'Intervalo longo (>16h)'
      WHEN rec.reason_code = 'open_interval' THEN 'Intervalo aberto sem saída'
      WHEN rec.reason_code = 'source_changed' THEN 'Origem alterada no Jibble'
      WHEN rec.reason_code = 'no_project' THEN 'Sem projeto na origem'
      WHEN rec.entity_type = 'hour_entry' THEN
        'Ajuste manual confirmado na conciliação' ||
        CASE WHEN COALESCE(rec.payload->>'status', 'Active') IN ('Archived', 'Deleted', 'Removed')
             THEN ' (arquivado na origem)' ELSE '' END
      WHEN rec.confirmed_issue_type = 'long_interval' THEN 'Intervalo longo confirmado na conciliação'
      WHEN rec.confirmed_issue_type = 'no_project' THEN 'Item sem projeto confirmado na conciliação'
      WHEN rec.confirmed_issue_type = 'unknown_event' OR rec.reason_code = 'unknown_event'
        THEN 'Evento não reconhecido (' || COALESCE(rec.payload->>'type', 'desconhecido') || ')'
      ELSE COALESCE(rec.reason_code, rec.confirmed_issue_type, rec.entity_type)
    END;

    -- Caso 1: eventos brutos (ex.: StartBreak / unknown_event) não são apontamentos de duração
    IF rec.entity_type = 'time_entry' THEN
      INSERT INTO public.jibble_force_return_backup (
        batch_id, workspace_id, run_id, staging_id, entity_type, external_id, segment,
        action, reason_code, skip_reason, staging_status_before, staging_reason_detail_before,
        issues_before, item_summary
      )
      VALUES (
        p_batch_id, p_workspace, v_run_id, rec.id, rec.entity_type, rec.external_id, 0,
        'skip', v_reason_key, 'non_entry_event', rec.status, rec.reason_detail,
        v_issues_before,
        jsonb_build_object(
          'event_type', rec.payload->>'type',
          'event_time', rec.payload->>'time',
          'period', rec.period,
          'person_external_id', rec.person_external_id,
          'user_id', v_user
        )
      );
      n_skip := n_skip + 1;
      skipped_by_reason := jsonb_set(skipped_by_reason, ARRAY['non_entry_event'], to_jsonb(COALESCE((skipped_by_reason->>'non_entry_event')::int, 0) + 1));
      n_proc := n_proc + 1;
      CONTINUE;
    END IF;

    -- Caso 2: interval já vinculado a apontamento existente (source_changed ou imported confirmado hoje)
    IF rec.entity_type = 'interval' THEN
      SELECT EXISTS (
        SELECT 1
          FROM public.time_import_links l
         WHERE l.workspace_id = p_workspace
           AND l.provider = 'jibble'
           AND l.source_org_id = v_org
           AND l.entity_type = 'interval'
           AND l.external_id = rec.external_id
           AND l.target_table = 'project_time_entries'
      ) INTO v_has_links;

      IF v_has_links THEN
        v_reject_reason := 'Importado do Jibble para correção — ' || v_orig_reason;
        v_returned_any := false;
        v_seg_blocked := false;

        FOR v_link IN
          SELECT *
            FROM public.time_import_links l
           WHERE l.workspace_id = p_workspace
             AND l.provider = 'jibble'
             AND l.source_org_id = v_org
             AND l.entity_type = 'interval'
             AND l.external_id = rec.external_id
             AND l.target_table = 'project_time_entries'
           ORDER BY l.segment
        LOOP
          SELECT * INTO v_te
            FROM public.project_time_entries
           WHERE id = v_link.target_id
             AND workspace_id = p_workspace;

          IF v_te.id IS NULL THEN
            v_seg_blocked := true;
            INSERT INTO public.jibble_force_return_backup (
              batch_id, workspace_id, run_id, staging_id, entity_type, external_id, segment,
              action, reason_code, skip_reason, staging_status_before, staging_reason_detail_before,
              link_id, item_summary
            )
            VALUES (
              p_batch_id, p_workspace, v_run_id, rec.id, rec.entity_type, rec.external_id, v_link.segment,
              'skip', v_reason_key, 'linked_entry_missing', rec.status, rec.reason_detail,
              v_link.id, jsonb_build_object('target_id', v_link.target_id, 'period', rec.period)
            );
            n_skip := n_skip + 1;
            skipped_by_reason := jsonb_set(skipped_by_reason, ARRAY['linked_entry_missing'], to_jsonb(COALESCE((skipped_by_reason->>'linked_entry_missing')::int, 0) + 1));
            CONTINUE;
          END IF;

          v_blocked_reason := NULL;
          IF v_te.period_closing_id IS NOT NULL
             OR public.project_time_closed_period_for(p_workspace, v_te.project_id, v_te.user_id, v_te.entry_date) IS NOT NULL THEN
            v_blocked_reason := 'closed_period';
          ELSIF v_te.client_acceptance_id IS NOT NULL THEN
            v_blocked_reason := 'client_accepted';
          ELSIF v_te.invoice_id IS NOT NULL OR v_te.invoiced_at IS NOT NULL OR v_te.financial_entry_id IS NOT NULL THEN
            v_blocked_reason := 'billed';
          ELSIF EXISTS (
            SELECT 1 FROM public.project_measurement_lines ml
            JOIN public.project_measurements m ON m.id = ml.measurement_id
            WHERE ml.source_type = 'time_entry' AND ml.source_id = v_te.id AND ml.active AND m.status <> 'draft'
          ) THEN
            v_blocked_reason := 'measured';
          ELSIF EXISTS (
            SELECT 1 FROM public.hiring_payable_source_claims c WHERE c.time_entry_id = v_te.id
          ) THEN
            v_blocked_reason := 'payable_claim';
          END IF;

          IF v_blocked_reason IS NOT NULL THEN
            v_seg_blocked := true;
            INSERT INTO public.jibble_force_return_backup (
              batch_id, workspace_id, run_id, staging_id, entity_type, external_id, segment,
              action, reason_code, skip_reason, staging_status_before, staging_reason_detail_before,
              link_id, time_entry_id, item_summary
            )
            VALUES (
              p_batch_id, p_workspace, v_run_id, rec.id, rec.entity_type, rec.external_id, v_link.segment,
              'skip', v_reason_key, v_blocked_reason, rec.status, rec.reason_detail,
              v_link.id, v_te.id,
              jsonb_build_object('entry_date', v_te.entry_date, 'user_id', v_te.user_id, 'project_id', v_te.project_id, 'status', v_te.status)
            );
            n_skip := n_skip + 1;
            skipped_by_reason := jsonb_set(skipped_by_reason, ARRAY[v_blocked_reason], to_jsonb(COALESCE((skipped_by_reason->>v_blocked_reason)::int, 0) + 1));
            CONTINUE;
          END IF;

          UPDATE public.project_time_entries
             SET status = 'rejected',
                 rejected_at = v_now,
                 rejected_by = v_actor,
                 reject_reason = v_reject_reason,
                 locked_at = NULL,
                 approved_at = NULL,
                 approved_by = NULL,
                 submitted_at = NULL,
                 submission_id = NULL
           WHERE id = v_te.id
             AND workspace_id = p_workspace
          RETURNING * INTO v_te_after;

          UPDATE public.time_import_links
             SET source_hash = rec.payload_hash,
                 meta = COALESCE(meta, '{}'::jsonb) || jsonb_build_object(
                   'forced_return_batch_id', p_batch_id,
                   'forced_reason', v_reason_key,
                   'forced_at', v_now
                 ),
                 last_run_id = v_run_id,
                 updated_at = v_now
           WHERE id = v_link.id;

          INSERT INTO public.jibble_force_return_backup (
            batch_id, workspace_id, run_id, staging_id, entity_type, external_id, segment,
            action, reason_code, staging_status_before, staging_reason_detail_before,
            link_id, time_entry_id, entry_revision_after, entry_before, link_before,
            issues_before, item_summary
          )
          VALUES (
            p_batch_id, p_workspace, v_run_id, rec.id, rec.entity_type, rec.external_id, v_link.segment,
            'return_existing', v_reason_key, rec.status, rec.reason_detail,
            v_link.id, v_te.id, v_te_after.revision, to_jsonb(v_te), to_jsonb(v_link),
            CASE WHEN NOT v_attached_issues THEN v_issues_before ELSE '[]'::jsonb END,
            jsonb_build_object('entry_date', v_te.entry_date, 'user_id', v_te.user_id, 'project_id', v_te.project_id)
          );

          IF v_first_te_id IS NULL THEN v_first_te_id := v_te.id; END IF;
          v_attached_issues := true;
          v_returned_any := true;
          n_ret := n_ret + 1;
        END LOOP;

        IF v_returned_any AND NOT v_seg_blocked THEN
          UPDATE public.time_import_staging
             SET status = 'imported',
                 reason_code = NULL,
                 reason_detail = 'Apontamento existente devolvido para correção (lote ' || p_batch_id || ')'
           WHERE id = rec.id;

          IF jsonb_array_length(v_issues_before) > 0 THEN
            v_note_suffix := 'Apontamento devolvido para correção (' || v_first_te_id::text || ', lote ' || p_batch_id::text || ')';
            UPDATE public.project_reconciliation_issues i
               SET time_entry_id = COALESCE(i.time_entry_id, v_first_te_id),
                   present = false,
                   resolution_note = CASE
                     WHEN NULLIF(btrim(COALESCE(i.resolution_note, '')), '') IS NULL THEN v_note_suffix
                     ELSE btrim(i.resolution_note) || ' | ' || v_note_suffix
                   END,
                   updated_at = v_now
             WHERE i.workspace_id = p_workspace
               AND i.provider = 'jibble'
               AND i.staging_table = 'time_import_staging'
               AND i.staging_id = rec.id;

            INSERT INTO public.project_reconciliation_issue_events
              (workspace_id, issue_id, action, from_status, to_status, note, actor)
            SELECT p_workspace, (elem->>'id')::uuid, 'force_returned', elem->>'status', elem->>'status', v_note_suffix, v_actor
              FROM jsonb_array_elements(v_issues_before) elem;
            n_issues := n_issues + jsonb_array_length(v_issues_before);
          END IF;

          by_reason := jsonb_set(by_reason, ARRAY[v_reason_key], to_jsonb(COALESCE((by_reason->>v_reason_key)::int, 0) + 1));
        END IF;

        n_proc := n_proc + 1;
        CONTINUE;
      END IF;

      -- Caso 3: interval retido SEM vínculo existente (long_interval, no_project, open_interval)
      IF v_user IS NULL THEN
        INSERT INTO public.jibble_force_return_backup (
          batch_id, workspace_id, run_id, staging_id, entity_type, external_id, segment,
          action, reason_code, skip_reason, staging_status_before, staging_reason_detail_before,
          issues_before, item_summary
        )
        VALUES (
          p_batch_id, p_workspace, v_run_id, rec.id, rec.entity_type, rec.external_id, 0,
          'skip', v_reason_key, 'no_user', rec.status, rec.reason_detail,
          v_issues_before, jsonb_build_object('period', rec.period, 'person_external_id', rec.person_external_id)
        );
        n_skip := n_skip + 1;
        skipped_by_reason := jsonb_set(skipped_by_reason, ARRAY['no_user'], to_jsonb(COALESCE((skipped_by_reason->>'no_user')::int, 0) + 1));
        n_proc := n_proc + 1;
        CONTINUE;
      END IF;

      IF v_project IS NULL THEN
        INSERT INTO public.jibble_force_return_backup (
          batch_id, workspace_id, run_id, staging_id, entity_type, external_id, segment,
          action, reason_code, skip_reason, staging_status_before, staging_reason_detail_before,
          issues_before, item_summary
        )
        VALUES (
          p_batch_id, p_workspace, v_run_id, rec.id, rec.entity_type, rec.external_id, 0,
          'skip', v_reason_key, 'no_project', rec.status, rec.reason_detail,
          v_issues_before,
          jsonb_build_object(
            'period', rec.period,
            'person_external_id', rec.person_external_id,
            'user_id', v_user,
            'seconds', rec.payload->>'seconds',
            'note', rec.payload->>'note',
            'reason_code', rec.reason_code
          )
        );
        n_skip := n_skip + 1;
        skipped_by_reason := jsonb_set(skipped_by_reason, ARRAY['no_project'], to_jsonb(COALESCE((skipped_by_reason->>'no_project')::int, 0) + 1));
        n_proc := n_proc + 1;
        CONTINUE;
      END IF;

      -- 3a) Intervalo aberto: duração zero, sem inventar saída
      IF rec.reason_code = 'open_interval' THEN
        v_date := COALESCE(public.try_iso_date(rec.payload->>'belongsToDate'), rec.period);
        IF v_date IS NULL THEN
          INSERT INTO public.jibble_force_return_backup (
            batch_id, workspace_id, run_id, staging_id, entity_type, external_id, segment,
            action, reason_code, skip_reason, staging_status_before, staging_reason_detail_before,
            issues_before, item_summary
          )
          VALUES (
            p_batch_id, p_workspace, v_run_id, rec.id, rec.entity_type, rec.external_id, 0,
            'skip', v_reason_key, 'invalid_date', rec.status, rec.reason_detail,
            v_issues_before, jsonb_build_object('user_id', v_user, 'project_id', v_project)
          );
          n_skip := n_skip + 1;
          skipped_by_reason := jsonb_set(skipped_by_reason, ARRAY['invalid_date'], to_jsonb(COALESCE((skipped_by_reason->>'invalid_date')::int, 0) + 1));
          n_proc := n_proc + 1;
          CONTINUE;
        END IF;

        IF public.project_time_closed_period_for(p_workspace, v_project, v_user, v_date) IS NOT NULL THEN
          INSERT INTO public.jibble_force_return_backup (
            batch_id, workspace_id, run_id, staging_id, entity_type, external_id, segment,
            action, reason_code, skip_reason, staging_status_before, staging_reason_detail_before,
            issues_before, item_summary
          )
          VALUES (
            p_batch_id, p_workspace, v_run_id, rec.id, rec.entity_type, rec.external_id, 0,
            'skip', v_reason_key, 'closed_period', rec.status, rec.reason_detail,
            v_issues_before, jsonb_build_object('entry_date', v_date, 'user_id', v_user, 'project_id', v_project)
          );
          n_skip := n_skip + 1;
          skipped_by_reason := jsonb_set(skipped_by_reason, ARRAY['closed_period'], to_jsonb(COALESCE((skipped_by_reason->>'closed_period')::int, 0) + 1));
          n_proc := n_proc + 1;
          CONTINUE;
        END IF;

        v_start_ts := CASE
          WHEN COALESCE(rec.payload->>'startUtc', '') ~ '^\d+(\.\d+)?$'
            THEN to_timestamp((rec.payload->>'startUtc')::double precision)
          ELSE NULL
        END;
        v_start_label := CASE
          WHEN v_start_ts IS NOT NULL
            THEN to_char(v_start_ts AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') || ' (BRT)'
          ELSE v_date::text
        END;
        v_reject_reason := 'Importado do Jibble para correção — Intervalo aberto sem saída (entrada em ' || v_start_label || '; preencher saída e duração)';
        v_desc := NULLIF(btrim(rec.payload->>'note'), '');

        INSERT INTO public.project_time_entries (
          workspace_id, project_id, task_id, user_id,
          entry_date, start_time, end_time, duration_minutes, duration_seconds, hours,
          description, billable, source, external_id,
          status, rejected_at, rejected_by, reject_reason, locked_at,
          created_by, entry_kind, started_at, stopped_at, review_flags
        )
        VALUES (
          p_workspace, v_project, v_task, v_user,
          v_date, NULL, NULL, 0, 0, 0,
          v_desc, true, 'import', 'jibble:' || rec.external_id || ':0',
          'rejected', v_now, v_actor, v_reject_reason, NULL,
          v_actor, 'duration', NULL, NULL, ARRAY['unpositioned']
        )
        RETURNING * INTO v_te_after;

        v_snap := jsonb_build_object(
          'project_id', v_te_after.project_id,
          'task_id', v_te_after.task_id,
          'user_id', v_te_after.user_id,
          'entry_date', v_te_after.entry_date::text,
          'duration_minutes', v_te_after.duration_minutes,
          'duration_seconds', v_te_after.duration_seconds,
          'description', v_te_after.description,
          'billable', v_te_after.billable,
          'status', v_te_after.status
        );
        v_meta := jsonb_build_object(
          'forced_return_batch_id', p_batch_id,
          'forced_reason', 'open_interval',
          'forced_at', v_now,
          'semantics', 'open_interval_zero_duration'
        );

        INSERT INTO public.time_import_links (
          workspace_id, provider, source_org_id, entity_type, external_id, segment,
          target_table, target_id, link_kind, source_hash, imported_snapshot,
          source_seconds, source_start_utc, source_end_utc, source_offset, local_date,
          meta, created_run_id, last_run_id
        )
        VALUES (
          p_workspace, 'jibble', v_org, 'interval', rec.external_id, 0,
          'project_time_entries', v_te_after.id, 'created', rec.payload_hash, v_snap,
          0, v_start_ts, NULL, rec.payload->>'startOffset', v_date,
          v_meta, v_run_id, v_run_id
        )
        RETURNING id INTO v_link_id;

        INSERT INTO public.jibble_force_return_backup (
          batch_id, workspace_id, run_id, staging_id, entity_type, external_id, segment,
          action, reason_code, staging_status_before, staging_reason_detail_before,
          link_id, time_entry_id, entry_revision_after, entry_before, link_before,
          issues_before, item_summary
        )
        VALUES (
          p_batch_id, p_workspace, v_run_id, rec.id, rec.entity_type, rec.external_id, 0,
          'insert', v_reason_key, rec.status, rec.reason_detail,
          v_link_id, v_te_after.id, v_te_after.revision, NULL, NULL,
          v_issues_before, jsonb_build_object('entry_date', v_date, 'user_id', v_user, 'project_id', v_project)
        );

        UPDATE public.time_import_staging
           SET status = 'imported',
               reason_code = NULL,
               reason_detail = 'Importado como Devolvido para correção (lote ' || p_batch_id || ')'
         WHERE id = rec.id;

        IF jsonb_array_length(v_issues_before) > 0 THEN
          v_note_suffix := 'Apontamento criado como Devolvido (' || v_te_after.id::text || ', lote ' || p_batch_id::text || ')';
          UPDATE public.project_reconciliation_issues i
             SET time_entry_id = COALESCE(i.time_entry_id, v_te_after.id),
                 present = false,
                 resolution_note = CASE
                   WHEN NULLIF(btrim(COALESCE(i.resolution_note, '')), '') IS NULL THEN v_note_suffix
                   ELSE btrim(i.resolution_note) || ' | ' || v_note_suffix
                 END,
                 updated_at = v_now
           WHERE i.workspace_id = p_workspace
             AND i.provider = 'jibble'
             AND i.staging_table = 'time_import_staging'
             AND i.staging_id = rec.id;

          INSERT INTO public.project_reconciliation_issue_events
            (workspace_id, issue_id, action, from_status, to_status, note, actor)
          SELECT p_workspace, (elem->>'id')::uuid, 'force_returned', elem->>'status', elem->>'status', v_note_suffix, v_actor
            FROM jsonb_array_elements(v_issues_before) elem;
          n_issues := n_issues + jsonb_array_length(v_issues_before);
        END IF;

        n_ins := n_ins + 1;
        by_reason := jsonb_set(by_reason, ARRAY[v_reason_key], to_jsonb(COALESCE((by_reason->>v_reason_key)::int, 0) + 1));
        n_proc := n_proc + 1;
        CONTINUE;
      END IF;

      -- 3b) Intervalo fechado com segments (ex.: long_interval)
      IF jsonb_typeof(rec.payload->'segments') <> 'array' OR jsonb_array_length(rec.payload->'segments') = 0 THEN
        INSERT INTO public.jibble_force_return_backup (
          batch_id, workspace_id, run_id, staging_id, entity_type, external_id, segment,
          action, reason_code, skip_reason, staging_status_before, staging_reason_detail_before,
          issues_before, item_summary
        )
        VALUES (
          p_batch_id, p_workspace, v_run_id, rec.id, rec.entity_type, rec.external_id, 0,
          'skip', v_reason_key, 'no_segments', rec.status, rec.reason_detail,
          v_issues_before, jsonb_build_object('period', rec.period, 'user_id', v_user, 'project_id', v_project)
        );
        n_skip := n_skip + 1;
        skipped_by_reason := jsonb_set(skipped_by_reason, ARRAY['no_segments'], to_jsonb(COALESCE((skipped_by_reason->>'no_segments')::int, 0) + 1));
        n_proc := n_proc + 1;
        CONTINUE;
      END IF;

      -- Verifica competência fechada em todos os segmentos antes de inserir qualquer um
      v_seg_blocked := false;
      FOR v_seg IN SELECT elem FROM jsonb_array_elements(rec.payload->'segments') elem LOOP
        v_date := public.try_iso_date(v_seg->>'localDate');
        IF v_date IS NULL OR public.project_time_closed_period_for(p_workspace, v_project, v_user, v_date) IS NOT NULL THEN
          v_seg_blocked := true;
          EXIT;
        END IF;
      END LOOP;

      IF v_seg_blocked THEN
        INSERT INTO public.jibble_force_return_backup (
          batch_id, workspace_id, run_id, staging_id, entity_type, external_id, segment,
          action, reason_code, skip_reason, staging_status_before, staging_reason_detail_before,
          issues_before, item_summary
        )
        VALUES (
          p_batch_id, p_workspace, v_run_id, rec.id, rec.entity_type, rec.external_id, 0,
          'skip', v_reason_key, 'closed_period', rec.status, rec.reason_detail,
          v_issues_before, jsonb_build_object('period', rec.period, 'user_id', v_user, 'project_id', v_project)
        );
        n_skip := n_skip + 1;
        skipped_by_reason := jsonb_set(skipped_by_reason, ARRAY['closed_period'], to_jsonb(COALESCE((skipped_by_reason->>'closed_period')::int, 0) + 1));
        n_proc := n_proc + 1;
        CONTINUE;
      END IF;

      v_reject_reason := 'Importado do Jibble para correção — ' || v_orig_reason;
      v_desc := NULLIF(btrim(COALESCE(NULLIF(btrim(rec.payload->>'note'), ''), rec.payload->>'endNote')), '');

      FOR v_seg IN
        SELECT elem
          FROM jsonb_array_elements(rec.payload->'segments') elem
         ORDER BY COALESCE((elem->>'index')::int, 0)
      LOOP
        v_seg_idx := COALESCE((v_seg->>'index')::int, 0);
        v_date := (v_seg->>'localDate')::date;
        v_dst := COALESCE((v_seg->>'dstMismatch')::boolean, false);
        v_st := CASE WHEN v_dst THEN NULL ELSE NULLIF(v_seg->>'startTime', '')::time END;
        v_et := CASE WHEN v_dst THEN NULL ELSE NULLIF(v_seg->>'endTime', '')::time END;
        v_secs := COALESCE((v_seg->>'seconds')::int, 0);
        v_mins := ROUND(v_secs::numeric / 60.0)::int;
        v_start_ts := CASE WHEN COALESCE(v_seg->>'startUtc', '') ~ '^\d+(\.\d+)?$' THEN to_timestamp((v_seg->>'startUtc')::double precision) ELSE NULL END;
        v_end_ts := CASE WHEN COALESCE(v_seg->>'endUtc', '') ~ '^\d+(\.\d+)?$' THEN to_timestamp((v_seg->>'endUtc')::double precision) ELSE NULL END;

        INSERT INTO public.project_time_entries (
          workspace_id, project_id, task_id, user_id,
          entry_date, start_time, end_time, duration_minutes, duration_seconds, hours,
          description, billable, source, external_id,
          status, rejected_at, rejected_by, reject_reason, locked_at,
          created_by, entry_kind, started_at, stopped_at, review_flags
        )
        VALUES (
          p_workspace, v_project, v_task, v_user,
          v_date, v_st, v_et, v_mins, v_secs, ROUND(v_secs::numeric / 3600.0, 2),
          v_desc, true, 'import', 'jibble:' || rec.external_id || ':' || v_seg_idx,
          'rejected', v_now, v_actor, v_reject_reason, NULL,
          v_actor, CASE WHEN v_st IS NOT NULL AND v_et IS NOT NULL THEN 'interval' ELSE 'duration' END,
          v_start_ts, v_end_ts,
          CASE WHEN v_dst THEN ARRAY['dst_ambiguous'] ELSE NULL END
        )
        RETURNING * INTO v_te_after;

        v_snap := jsonb_build_object(
          'project_id', v_te_after.project_id,
          'task_id', v_te_after.task_id,
          'user_id', v_te_after.user_id,
          'entry_date', v_te_after.entry_date::text,
          'start_time', v_te_after.start_time::text,
          'end_time', v_te_after.end_time::text,
          'duration_minutes', v_te_after.duration_minutes,
          'duration_seconds', v_te_after.duration_seconds,
          'description', v_te_after.description,
          'billable', v_te_after.billable,
          'status', v_te_after.status
        );
        v_meta := jsonb_build_object(
          'forced_return_batch_id', p_batch_id,
          'forced_reason', v_reason_key,
          'forced_at', v_now
        );

        INSERT INTO public.time_import_links (
          workspace_id, provider, source_org_id, entity_type, external_id, segment,
          target_table, target_id, link_kind, source_hash, imported_snapshot,
          source_seconds, source_start_utc, source_end_utc, source_offset, local_date,
          meta, created_run_id, last_run_id
        )
        VALUES (
          p_workspace, 'jibble', v_org, 'interval', rec.external_id, v_seg_idx,
          'project_time_entries', v_te_after.id, 'created', rec.payload_hash, v_snap,
          v_secs, v_start_ts, v_end_ts, rec.payload->>'startOffset', v_date,
          v_meta, v_run_id, v_run_id
        )
        RETURNING id INTO v_link_id;

        INSERT INTO public.jibble_force_return_backup (
          batch_id, workspace_id, run_id, staging_id, entity_type, external_id, segment,
          action, reason_code, staging_status_before, staging_reason_detail_before,
          link_id, time_entry_id, entry_revision_after, entry_before, link_before,
          issues_before, item_summary
        )
        VALUES (
          p_batch_id, p_workspace, v_run_id, rec.id, rec.entity_type, rec.external_id, v_seg_idx,
          'insert', v_reason_key, rec.status, rec.reason_detail,
          v_link_id, v_te_after.id, v_te_after.revision, NULL, NULL,
          CASE WHEN NOT v_attached_issues THEN v_issues_before ELSE '[]'::jsonb END,
          jsonb_build_object('entry_date', v_date, 'user_id', v_user, 'project_id', v_project, 'seconds', v_secs)
        );

        IF v_first_te_id IS NULL THEN v_first_te_id := v_te_after.id; END IF;
        v_attached_issues := true;
        n_ins := n_ins + 1;
      END LOOP;

      UPDATE public.time_import_staging
         SET status = 'imported',
             reason_code = NULL,
             reason_detail = 'Importado como Devolvido para correção (lote ' || p_batch_id || ')'
       WHERE id = rec.id;

      IF jsonb_array_length(v_issues_before) > 0 AND v_first_te_id IS NOT NULL THEN
        v_note_suffix := 'Apontamento criado como Devolvido (' || v_first_te_id::text || ', lote ' || p_batch_id::text || ')';
        UPDATE public.project_reconciliation_issues i
           SET time_entry_id = COALESCE(i.time_entry_id, v_first_te_id),
               present = false,
               resolution_note = CASE
                 WHEN NULLIF(btrim(COALESCE(i.resolution_note, '')), '') IS NULL THEN v_note_suffix
                 ELSE btrim(i.resolution_note) || ' | ' || v_note_suffix
               END,
               updated_at = v_now
         WHERE i.workspace_id = p_workspace
           AND i.provider = 'jibble'
           AND i.staging_table = 'time_import_staging'
           AND i.staging_id = rec.id;

        INSERT INTO public.project_reconciliation_issue_events
          (workspace_id, issue_id, action, from_status, to_status, note, actor)
        SELECT p_workspace, (elem->>'id')::uuid, 'force_returned', elem->>'status', elem->>'status', v_note_suffix, v_actor
          FROM jsonb_array_elements(v_issues_before) elem;
        n_issues := n_issues + jsonb_array_length(v_issues_before);
      END IF;

      by_reason := jsonb_set(by_reason, ARRAY[v_reason_key], to_jsonb(COALESCE((by_reason->>v_reason_key)::int, 0) + 1));
      n_proc := n_proc + 1;
      CONTINUE;
    END IF;

    -- Caso 4: hour_entry (ajustes manuais confirmados na conciliação: só data e duração, sem horário inventado)
    IF rec.entity_type = 'hour_entry' THEN
      v_date := public.try_iso_date(rec.payload->>'date');
      v_secs := COALESCE(ROUND(public.iso8601_duration_seconds(rec.payload->>'duration')), 0)::int;

      IF EXISTS (
        SELECT 1
          FROM public.project_time_entries t
         WHERE t.workspace_id = p_workspace
           AND t.source = 'import'
           AND t.external_id = 'jibble:hour_entry:' || rec.external_id
      ) THEN
        INSERT INTO public.jibble_force_return_backup (
          batch_id, workspace_id, run_id, staging_id, entity_type, external_id, segment,
          action, reason_code, skip_reason, staging_status_before, staging_reason_detail_before,
          issues_before, item_summary
        )
        VALUES (
          p_batch_id, p_workspace, v_run_id, rec.id, rec.entity_type, rec.external_id, 0,
          'skip', v_reason_key, 'already_exists', rec.status, rec.reason_detail,
          v_issues_before, jsonb_build_object('entry_date', v_date, 'user_id', v_user, 'project_id', v_project)
        );
        n_skip := n_skip + 1;
        skipped_by_reason := jsonb_set(skipped_by_reason, ARRAY['already_exists'], to_jsonb(COALESCE((skipped_by_reason->>'already_exists')::int, 0) + 1));
        n_proc := n_proc + 1;
        CONTINUE;
      END IF;

      IF v_user IS NULL THEN
        INSERT INTO public.jibble_force_return_backup (
          batch_id, workspace_id, run_id, staging_id, entity_type, external_id, segment,
          action, reason_code, skip_reason, staging_status_before, staging_reason_detail_before,
          issues_before, item_summary
        )
        VALUES (
          p_batch_id, p_workspace, v_run_id, rec.id, rec.entity_type, rec.external_id, 0,
          'skip', v_reason_key, 'no_user', rec.status, rec.reason_detail,
          v_issues_before, jsonb_build_object('entry_date', v_date, 'person_external_id', rec.person_external_id)
        );
        n_skip := n_skip + 1;
        skipped_by_reason := jsonb_set(skipped_by_reason, ARRAY['no_user'], to_jsonb(COALESCE((skipped_by_reason->>'no_user')::int, 0) + 1));
        n_proc := n_proc + 1;
        CONTINUE;
      END IF;

      IF v_project IS NULL THEN
        INSERT INTO public.jibble_force_return_backup (
          batch_id, workspace_id, run_id, staging_id, entity_type, external_id, segment,
          action, reason_code, skip_reason, staging_status_before, staging_reason_detail_before,
          issues_before, item_summary
        )
        VALUES (
          p_batch_id, p_workspace, v_run_id, rec.id, rec.entity_type, rec.external_id, 0,
          'skip', v_reason_key, 'no_project', rec.status, rec.reason_detail,
          v_issues_before,
          jsonb_build_object(
            'entry_date', v_date,
            'person_external_id', rec.person_external_id,
            'user_id', v_user,
            'duration', rec.payload->>'duration',
            'seconds', v_secs,
            'note', rec.payload->>'note'
          )
        );
        n_skip := n_skip + 1;
        skipped_by_reason := jsonb_set(skipped_by_reason, ARRAY['no_project'], to_jsonb(COALESCE((skipped_by_reason->>'no_project')::int, 0) + 1));
        n_proc := n_proc + 1;
        CONTINUE;
      END IF;

      IF v_date IS NULL OR v_secs <= 0 THEN
        INSERT INTO public.jibble_force_return_backup (
          batch_id, workspace_id, run_id, staging_id, entity_type, external_id, segment,
          action, reason_code, skip_reason, staging_status_before, staging_reason_detail_before,
          issues_before, item_summary
        )
        VALUES (
          p_batch_id, p_workspace, v_run_id, rec.id, rec.entity_type, rec.external_id, 0,
          'skip', v_reason_key, 'invalid_duration_or_date', rec.status, rec.reason_detail,
          v_issues_before, jsonb_build_object('entry_date', v_date, 'duration', rec.payload->>'duration', 'seconds', v_secs)
        );
        n_skip := n_skip + 1;
        skipped_by_reason := jsonb_set(skipped_by_reason, ARRAY['invalid_duration_or_date'], to_jsonb(COALESCE((skipped_by_reason->>'invalid_duration_or_date')::int, 0) + 1));
        n_proc := n_proc + 1;
        CONTINUE;
      END IF;

      IF public.project_time_closed_period_for(p_workspace, v_project, v_user, v_date) IS NOT NULL THEN
        INSERT INTO public.jibble_force_return_backup (
          batch_id, workspace_id, run_id, staging_id, entity_type, external_id, segment,
          action, reason_code, skip_reason, staging_status_before, staging_reason_detail_before,
          issues_before, item_summary
        )
        VALUES (
          p_batch_id, p_workspace, v_run_id, rec.id, rec.entity_type, rec.external_id, 0,
          'skip', v_reason_key, 'closed_period', rec.status, rec.reason_detail,
          v_issues_before, jsonb_build_object('entry_date', v_date, 'user_id', v_user, 'project_id', v_project, 'seconds', v_secs)
        );
        n_skip := n_skip + 1;
        skipped_by_reason := jsonb_set(skipped_by_reason, ARRAY['closed_period'], to_jsonb(COALESCE((skipped_by_reason->>'closed_period')::int, 0) + 1));
        n_proc := n_proc + 1;
        CONTINUE;
      END IF;

      v_mins := ROUND(v_secs::numeric / 60.0)::int;
      v_desc := NULLIF(btrim(rec.payload->>'note'), '');
      v_reject_reason := 'Importado do Jibble para correção — ' || v_orig_reason;

      INSERT INTO public.project_time_entries (
        workspace_id, project_id, task_id, user_id,
        entry_date, start_time, end_time, duration_minutes, duration_seconds, hours,
        description, billable, source, external_id,
        status, rejected_at, rejected_by, reject_reason, locked_at,
        created_by, entry_kind, started_at, stopped_at, review_flags
      )
      VALUES (
        p_workspace, v_project, v_task, v_user,
        v_date, NULL, NULL, v_mins, v_secs, ROUND(v_secs::numeric / 3600.0, 2),
        v_desc, true, 'import', 'jibble:hour_entry:' || rec.external_id,
        'rejected', v_now, v_actor, v_reject_reason, NULL,
        v_actor, 'duration', NULL, NULL, ARRAY['unpositioned']
      )
      RETURNING * INTO v_te_after;

      v_snap := jsonb_build_object(
        'project_id', v_te_after.project_id,
        'task_id', v_te_after.task_id,
        'user_id', v_te_after.user_id,
        'entry_date', v_te_after.entry_date::text,
        'duration_minutes', v_te_after.duration_minutes,
        'duration_seconds', v_te_after.duration_seconds,
        'description', v_te_after.description,
        'billable', v_te_after.billable,
        'status', v_te_after.status
      );
      v_meta := jsonb_build_object(
        'forced_return_batch_id', p_batch_id,
        'forced_reason', 'hour_entry_unmatched',
        'forced_at', v_now,
        'semantics', 'duration_without_position'
      );

      INSERT INTO public.time_import_links (
        workspace_id, provider, source_org_id, entity_type, external_id, segment,
        target_table, target_id, link_kind, source_hash, imported_snapshot,
        source_seconds, local_date, meta, created_run_id, last_run_id
      )
      VALUES (
        p_workspace, 'jibble', v_org, 'hour_entry', rec.external_id, 0,
        'project_time_entries', v_te_after.id, 'created', rec.payload_hash, v_snap,
        v_secs, v_date, v_meta, v_run_id, v_run_id
      )
      RETURNING id INTO v_link_id;

      INSERT INTO public.jibble_force_return_backup (
        batch_id, workspace_id, run_id, staging_id, entity_type, external_id, segment,
        action, reason_code, staging_status_before, staging_reason_detail_before,
        link_id, time_entry_id, entry_revision_after, entry_before, link_before,
        issues_before, item_summary
      )
      VALUES (
        p_batch_id, p_workspace, v_run_id, rec.id, rec.entity_type, rec.external_id, 0,
        'insert', v_reason_key, rec.status, rec.reason_detail,
        v_link_id, v_te_after.id, v_te_after.revision, NULL, NULL,
        v_issues_before, jsonb_build_object('entry_date', v_date, 'user_id', v_user, 'project_id', v_project, 'seconds', v_secs)
      );

      UPDATE public.time_import_staging
         SET status = 'imported',
             reason_detail = 'Importado como Devolvido para correção (lote ' || p_batch_id || ')'
       WHERE id = rec.id;

      IF jsonb_array_length(v_issues_before) > 0 THEN
        v_note_suffix := 'Apontamento criado como Devolvido (' || v_te_after.id::text || ', lote ' || p_batch_id::text || ')';
        UPDATE public.project_reconciliation_issues i
           SET time_entry_id = COALESCE(i.time_entry_id, v_te_after.id),
               present = false,
               resolution_note = CASE
                 WHEN NULLIF(btrim(COALESCE(i.resolution_note, '')), '') IS NULL THEN v_note_suffix
                 ELSE btrim(i.resolution_note) || ' | ' || v_note_suffix
               END,
               updated_at = v_now
         WHERE i.workspace_id = p_workspace
           AND i.provider = 'jibble'
           AND i.staging_table = 'time_import_staging'
           AND i.staging_id = rec.id;

        INSERT INTO public.project_reconciliation_issue_events
          (workspace_id, issue_id, action, from_status, to_status, note, actor)
        SELECT p_workspace, (elem->>'id')::uuid, 'force_returned', elem->>'status', elem->>'status', v_note_suffix, v_actor
          FROM jsonb_array_elements(v_issues_before) elem;
        n_issues := n_issues + jsonb_array_length(v_issues_before);
      END IF;

      n_ins := n_ins + 1;
      by_reason := jsonb_set(by_reason, ARRAY[v_reason_key], to_jsonb(COALESCE((by_reason->>v_reason_key)::int, 0) + 1));
      n_proc := n_proc + 1;
      CONTINUE;
    END IF;
  END LOOP;

  WITH raw_remaining AS (
    SELECT s.id AS staging_id
      FROM public.time_import_staging s
     WHERE s.workspace_id = p_workspace
       AND s.provider = 'jibble'
       AND s.source_org_id = v_org
       AND s.entity_type = 'interval'
       AND (s.status = 'pending_review' OR s.reason_code = 'open_interval')
    UNION
    SELECT i.staging_id
      FROM public.project_reconciliation_issues i
     WHERE p_confirmed_since IS NOT NULL
       AND i.workspace_id = p_workspace
       AND i.provider = 'jibble'
       AND i.status = 'confirmed'
       AND i.resolved_at >= p_confirmed_since
       AND i.staging_table = 'time_import_staging'
       AND i.staging_id IS NOT NULL
  )
  SELECT count(*)
    INTO n_remaining
    FROM raw_remaining r
   WHERE NOT EXISTS (
     SELECT 1
       FROM public.jibble_force_return_backup b
      WHERE b.batch_id = p_batch_id
        AND b.staging_id = r.staging_id
        AND b.restored_at IS NULL
   );

  INSERT INTO public.project_time_workflow_events
    (workspace_id, entity_type, entity_id, action, actor, reason, detail)
  VALUES (
    p_workspace,
    'jibble_force_return',
    p_batch_id,
    'applied',
    v_actor,
    'Importação Jibble como Devolvido para correção',
    jsonb_build_object(
      'processed', n_proc,
      'inserted', n_ins,
      'returned_existing', n_ret,
      'skipped', n_skip,
      'issues_updated', n_issues,
      'remaining', n_remaining,
      'by_reason', by_reason,
      'skipped_by_reason', skipped_by_reason
    )
  );

  PERFORM set_config('app.clockify_force_import', 'off', true);
  PERFORM set_config('app.clockify_import', 'off', true);
  PERFORM set_config('app.project_time_workflow', 'off', true);

  RETURN jsonb_build_object(
    'batch_id', p_batch_id,
    'run_id', v_run_id,
    'processed', n_proc,
    'inserted', n_ins,
    'returned_existing', n_ret,
    'skipped', n_skip,
    'issues_updated', n_issues,
    'remaining', n_remaining,
    'by_reason', by_reason,
    'skipped_by_reason', skipped_by_reason
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.jibble_force_return_apply(uuid, uuid, timestamptz, uuid, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.jibble_force_return_apply(uuid, uuid, timestamptz, uuid, int) TO service_role;

-- Rotina de desfazer (somente service_role): apaga apenas apontamentos criados que NÃO foram editados
-- nem avançados, e restaura a situação anterior dos apontamentos existentes igualmente intocados.
CREATE OR REPLACE FUNCTION public.jibble_force_return_undo(
  p_batch_id uuid,
  p_actor uuid DEFAULT NULL,
  p_limit int DEFAULT 1000
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  b public.jibble_force_return_backup%ROWTYPE;
  v_te public.project_time_entries%ROWTYPE;
  v_ws uuid;
  v_eb jsonb;
  v_lb jsonb;
  v_iss jsonb;
  v_now timestamptz := now();
  n_del int := 0;
  n_rest int := 0;
  n_kept int := 0;
  n_missing int := 0;
  n_skips int := 0;
  n_remaining int := 0;
BEGIN
  SELECT workspace_id INTO v_ws
    FROM public.jibble_force_return_backup
   WHERE batch_id = p_batch_id
   LIMIT 1;

  IF v_ws IS NULL THEN
    RAISE EXCEPTION 'Lote de backup Jibble não encontrado.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('jibble_force_return:' || v_ws::text));
  PERFORM set_config('app.project_time_workflow', 'on', true);
  PERFORM set_config('app.clockify_import', 'on', true);
  PERFORM set_config('app.clockify_force_import', 'on', true);

  FOR b IN
    SELECT *
      FROM public.jibble_force_return_backup
     WHERE batch_id = p_batch_id
       AND restored_at IS NULL
       AND undo_status IS NULL
     ORDER BY created_at DESC, id DESC
     LIMIT GREATEST(1, p_limit)
  LOOP
    IF b.action = 'skip' THEN
      UPDATE public.jibble_force_return_backup
         SET undo_status = 'undone',
             restored_at = v_now
       WHERE id = b.id;
      n_skips := n_skips + 1;
      CONTINUE;
    END IF;

    SELECT * INTO v_te
      FROM public.project_time_entries
     WHERE id = b.time_entry_id
       AND workspace_id = b.workspace_id;

    IF v_te.id IS NULL THEN
      UPDATE public.jibble_force_return_backup
         SET undo_status = 'skipped_missing',
             undo_note = 'Apontamento não encontrado no momento do desfazer.',
             restored_at = v_now
       WHERE id = b.id;
      n_missing := n_missing + 1;
      CONTINUE;
    END IF;

    IF v_te.revision IS DISTINCT FROM b.entry_revision_after
       OR v_te.status <> 'rejected'
       OR v_te.period_closing_id IS NOT NULL
       OR v_te.submission_id IS NOT NULL
       OR v_te.client_acceptance_id IS NOT NULL
       OR v_te.invoice_id IS NOT NULL
       OR v_te.invoiced_at IS NOT NULL
       OR v_te.financial_entry_id IS NOT NULL
       OR EXISTS (
         SELECT 1 FROM public.project_measurement_lines ml
         JOIN public.project_measurements m ON m.id = ml.measurement_id
         WHERE ml.source_type = 'time_entry' AND ml.source_id = v_te.id AND ml.active AND m.status <> 'draft'
       )
       OR EXISTS (
         SELECT 1 FROM public.hiring_payable_source_claims c WHERE c.time_entry_id = v_te.id
       ) THEN
      UPDATE public.jibble_force_return_backup
         SET undo_status = 'skipped_edited',
             undo_note = 'Apontamento editado, enviado, fechado ou vinculado após o lote; preservado.'
       WHERE id = b.id;
      n_kept := n_kept + 1;
      CONTINUE;
    END IF;

    IF b.action = 'insert' THEN
      IF b.link_before IS NULL THEN
        IF b.link_id IS NOT NULL THEN
          DELETE FROM public.time_import_links
           WHERE id = b.link_id AND workspace_id = b.workspace_id;
        END IF;
      ELSE
        v_lb := b.link_before;
        UPDATE public.time_import_links
           SET target_id = (v_lb->>'target_id')::uuid,
               source_hash = v_lb->>'source_hash',
               imported_snapshot = v_lb->'imported_snapshot',
               source_seconds = (v_lb->>'source_seconds')::bigint,
               source_start_utc = (v_lb->>'source_start_utc')::timestamptz,
               source_end_utc = (v_lb->>'source_end_utc')::timestamptz,
               source_offset = v_lb->>'source_offset',
               local_date = (v_lb->>'local_date')::date,
               meta = v_lb->'meta',
               last_run_id = (v_lb->>'last_run_id')::uuid,
               updated_at = v_now
         WHERE id = b.link_id AND workspace_id = b.workspace_id;
      END IF;

      DELETE FROM public.project_time_entries
       WHERE id = b.time_entry_id AND workspace_id = b.workspace_id;

      n_del := n_del + 1;
    ELSE
      v_eb := b.entry_before;
      v_lb := b.link_before;

      IF v_eb IS NOT NULL THEN
        UPDATE public.project_time_entries
           SET status = v_eb->>'status',
               locked_at = (v_eb->>'locked_at')::timestamptz,
               approved_at = (v_eb->>'approved_at')::timestamptz,
               approved_by = (v_eb->>'approved_by')::uuid,
               submitted_at = (v_eb->>'submitted_at')::timestamptz,
               submission_id = (v_eb->>'submission_id')::uuid,
               rejected_at = (v_eb->>'rejected_at')::timestamptz,
               rejected_by = (v_eb->>'rejected_by')::uuid,
               reject_reason = v_eb->>'reject_reason',
               revision = COALESCE((v_eb->>'revision')::int, revision)
         WHERE id = b.time_entry_id AND workspace_id = b.workspace_id;
      END IF;

      IF v_lb IS NOT NULL AND b.link_id IS NOT NULL THEN
        UPDATE public.time_import_links
           SET source_hash = v_lb->>'source_hash',
               meta = v_lb->'meta',
               last_run_id = (v_lb->>'last_run_id')::uuid,
               updated_at = v_now
         WHERE id = b.link_id AND workspace_id = b.workspace_id;
      END IF;

      n_rest := n_rest + 1;
    END IF;

    UPDATE public.time_import_staging
       SET status = b.staging_status_before,
           reason_code = CASE
             WHEN b.staging_status_before IN ('pending_review', 'staged') AND b.entity_type = 'interval'
               THEN b.reason_code
             ELSE NULL
           END,
           reason_detail = b.staging_reason_detail_before
     WHERE id = b.staging_id
       AND workspace_id = b.workspace_id;

    IF jsonb_typeof(b.issues_before) = 'array' AND jsonb_array_length(b.issues_before) > 0 THEN
      FOR v_iss IN SELECT elem FROM jsonb_array_elements(b.issues_before) elem LOOP
        UPDATE public.project_reconciliation_issues
           SET status = v_iss->>'status',
               present = COALESCE((v_iss->>'present')::boolean, true),
               time_entry_id = (v_iss->>'time_entry_id')::uuid,
               resolution_note = v_iss->>'resolution_note',
               resolved_by = (v_iss->>'resolved_by')::uuid,
               resolved_at = (v_iss->>'resolved_at')::timestamptz,
               updated_at = v_now
         WHERE id = (v_iss->>'id')::uuid
           AND workspace_id = b.workspace_id;

        INSERT INTO public.project_reconciliation_issue_events
          (workspace_id, issue_id, action, from_status, to_status, note, actor)
        VALUES (
          b.workspace_id,
          (v_iss->>'id')::uuid,
          'force_return_undone',
          v_iss->>'status',
          v_iss->>'status',
          'Desfeito lote ' || p_batch_id::text,
          p_actor
        );
      END LOOP;
    END IF;

    UPDATE public.jibble_force_return_backup
       SET undo_status = 'undone',
           restored_at = v_now
     WHERE id = b.id;
  END LOOP;

  SELECT count(*)
    INTO n_remaining
    FROM public.jibble_force_return_backup
   WHERE batch_id = p_batch_id
     AND restored_at IS NULL
     AND undo_status IS NULL;

  INSERT INTO public.project_time_workflow_events
    (workspace_id, entity_type, entity_id, action, actor, reason, detail)
  VALUES (
    v_ws,
    'jibble_force_return',
    p_batch_id,
    'undone',
    p_actor,
    'Reversão do lote Jibble Devolvido',
    jsonb_build_object(
      'deleted_inserts', n_del,
      'restored_existing', n_rest,
      'skipped_edited', n_kept,
      'skipped_missing', n_missing,
      'cleared_skips', n_skips,
      'remaining', n_remaining
    )
  );

  PERFORM set_config('app.clockify_force_import', 'off', true);
  PERFORM set_config('app.clockify_import', 'off', true);
  PERFORM set_config('app.project_time_workflow', 'off', true);

  RETURN jsonb_build_object(
    'batch_id', p_batch_id,
    'deleted_inserts', n_del,
    'restored_existing', n_rest,
    'skipped_edited', n_kept,
    'skipped_missing', n_missing,
    'cleared_skips', n_skips,
    'remaining', n_remaining
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.jibble_force_return_undo(uuid, uuid, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.jibble_force_return_undo(uuid, uuid, int) TO service_role;