-- Tabela privada de backup para a exceção autorizada de importação forçada do Clockify (03/12/2026).
CREATE TABLE IF NOT EXISTS public.clockify_force_overwrite_backup (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL,
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  run_id uuid REFERENCES public.clockify_import_runs(id) ON DELETE SET NULL,
  staging_id uuid NOT NULL,
  external_id text NOT NULL,
  segment int NOT NULL,
  action text NOT NULL CHECK (action IN ('insert', 'update')),
  reason_code text,
  staging_status_before text NOT NULL,
  staging_reason_detail_before text,
  link_id uuid,
  time_entry_id uuid NOT NULL,
  entry_before jsonb,
  link_before jsonb,
  restored_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS clockify_force_overwrite_backup_batch_idx
  ON public.clockify_force_overwrite_backup (batch_id, restored_at, action);

CREATE INDEX IF NOT EXISTS clockify_force_overwrite_backup_ws_entry_idx
  ON public.clockify_force_overwrite_backup (workspace_id, time_entry_id);

REVOKE ALL ON public.clockify_force_overwrite_backup FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.clockify_force_overwrite_backup TO service_role;

ALTER TABLE public.clockify_force_overwrite_backup ENABLE ROW LEVEL SECURITY;

-- Rotina única (somente service_role): aplica todos os apontamentos do staging (pending_review e ready)
-- de forma rastreável, sem duplicar vínculos existentes, salvando backup prévio e mantendo reversibilidade.
CREATE OR REPLACE FUNCTION public.clockify_import_force_all_pending(
  p_run uuid,
  p_batch_id uuid DEFAULT gen_random_uuid(),
  p_limit int DEFAULT 500
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  rec record;
  v_ws uuid;
  v_src text;
  v_owner uuid;
  v_user uuid;
  v_project uuid;
  v_task uuid;
  tz text;
  s timestamptz;
  e timestamptz;
  d date;
  d_last date;
  seg int;
  ss timestamptz;
  se timestamptz;
  st time;
  et time;
  secs bigint;
  mins int;
  v_desc text;
  v_billable boolean;
  v_rate numeric;
  v_link public.clockify_import_links%ROWTYPE;
  v_te public.project_time_entries%ROWTYPE;
  v_te_after public.project_time_entries%ROWTYPE;
  v_link_id uuid;
  v_snap jsonb;
  v_meta jsonb;
  v_forced_at timestamptz := now();
  v_reason text;
  n_rec int := 0;
  n_ins int := 0;
  n_upd int := 0;
  n_skip int := 0;
  v_secs bigint := 0;
  n_remaining int := 0;
  by_reason jsonb := '{}'::jsonb;
BEGIN
  SELECT workspace_id, source_workspace_id, requested_by
    INTO v_ws, v_src, v_owner
    FROM public.clockify_import_runs
   WHERE id = p_run;

  IF v_ws IS NULL OR v_src IS NULL THEN
    RAISE EXCEPTION 'Execução Clockify não encontrada.';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM public.clockify_import_runs
     WHERE workspace_id = v_ws
       AND status IN ('queued', 'running')
  ) THEN
    RAISE EXCEPTION 'Há uma importação/prévia do Clockify em andamento neste workspace.';
  END IF;

  PERFORM set_config('app.clockify_import', 'on', true);
  PERFORM set_config('app.clockify_force_import', 'on', true);

  FOR rec IN
    SELECT *
      FROM public.clockify_staging_records
     WHERE workspace_id = v_ws
       AND source_workspace_id = v_src
       AND entity_type = 'time_entry'
       AND status IN ('pending_review', 'ready')
     ORDER BY id
     LIMIT GREATEST(1, p_limit)
  LOOP
    SELECT target_id INTO v_user
      FROM public.clockify_mappings
     WHERE workspace_id = v_ws
       AND source_workspace_id = v_src
       AND entity_type = 'user'
       AND external_id = rec.payload->>'userId'
       AND decision IN ('auto', 'confirmed')
       AND target_id IS NOT NULL
     LIMIT 1;

    SELECT target_id INTO v_project
      FROM public.clockify_import_links
     WHERE workspace_id = v_ws
       AND source_workspace_id = v_src
       AND entity_type = 'project'
       AND external_id = rec.payload->>'projectId'
     LIMIT 1;

    v_task := NULL;
    IF rec.payload->>'taskId' IS NOT NULL THEN
      SELECT target_id INTO v_task
        FROM public.clockify_import_links
       WHERE workspace_id = v_ws
         AND source_workspace_id = v_src
         AND entity_type = 'task'
         AND external_id = rec.payload->>'taskId'
       LIMIT 1;
    END IF;

    s := (rec.payload->'timeInterval'->>'start')::timestamptz;
    e := (rec.payload->'timeInterval'->>'end')::timestamptz;
    tz := COALESCE(rec.payload->'timeInterval'->>'timeZone', 'America/Sao_Paulo');

    IF v_user IS NULL OR v_project IS NULL OR s IS NULL OR e IS NULL OR e < s THEN
      n_skip := n_skip + 1;
      CONTINUE;
    END IF;

    v_desc := NULLIF(btrim(rec.payload->>'description'), '');
    v_billable := COALESCE((rec.payload->>'billable')::boolean, false);
    v_rate := CASE
      WHEN rec.payload->'hourlyRate'->>'amount' IS NOT NULL
           AND COALESCE(rec.payload->'hourlyRate'->>'currency', 'BRL') = 'BRL'
        THEN ((rec.payload->'hourlyRate'->>'amount')::numeric / 100)
      ELSE NULL
    END;
    v_reason := COALESCE(rec.reason_code, rec.status);

    d := (s AT TIME ZONE tz)::date;
    d_last := (e AT TIME ZONE tz)::date;
    IF e > s AND (e AT TIME ZONE tz)::time = '00:00' THEN
      d_last := d_last - 1;
    END IF;
    IF d_last < d THEN
      d_last := d;
    END IF;

    seg := 0;
    WHILE d <= d_last LOOP
      ss := GREATEST(s, (d::timestamp) AT TIME ZONE tz);
      se := LEAST(e, ((d + 1)::timestamp) AT TIME ZONE tz);
      st := (ss AT TIME ZONE tz)::time;
      et := CASE
        WHEN se = ((d + 1)::timestamp) AT TIME ZONE tz AND se > ss THEN '24:00'::time
        ELSE (se AT TIME ZONE tz)::time
      END;
      secs := EXTRACT(EPOCH FROM (se - ss))::bigint;
      mins := ROUND(secs::numeric / 60)::int;

      v_meta := jsonb_build_object(
        'forced_reason', v_reason,
        'forced_at', v_forced_at,
        'forced_batch_id', p_batch_id,
        'forced_note', 'Pedido explícito do usuário em 03/12/2026',
        'tag_ids', CASE
          WHEN jsonb_typeof(rec.payload->'tagIds') = 'array' THEN rec.payload->'tagIds'
          ELSE '[]'::jsonb
        END,
        'entry_seconds', EXTRACT(EPOCH FROM (e - s))::bigint,
        'segments_total', (d_last - (s AT TIME ZONE tz)::date + 1)
      );

      SELECT * INTO v_link
        FROM public.clockify_import_links
       WHERE workspace_id = v_ws
         AND source_workspace_id = v_src
         AND entity_type = 'time_entry'
         AND external_id = rec.external_id
         AND segment = seg
       LIMIT 1;

      IF v_link.id IS NOT NULL THEN
        SELECT * INTO v_te
          FROM public.project_time_entries
         WHERE id = v_link.target_id
           AND workspace_id = v_ws;

        IF v_te.id IS NOT NULL THEN
          INSERT INTO public.clockify_force_overwrite_backup (
            batch_id, workspace_id, run_id, staging_id, external_id, segment, action,
            reason_code, staging_status_before, staging_reason_detail_before,
            link_id, time_entry_id, entry_before, link_before
          )
          VALUES (
            p_batch_id, v_ws, p_run, rec.id, rec.external_id, seg, 'update',
            rec.reason_code, rec.status, rec.reason_detail,
            v_link.id, v_te.id, to_jsonb(v_te), to_jsonb(v_link)
          );

          UPDATE public.project_time_entries
             SET project_id = v_project,
                 task_id = v_task,
                 user_id = v_user,
                 entry_date = d,
                 start_time = st,
                 end_time = et,
                 duration_minutes = mins,
                 duration_seconds = secs::int,
                 description = v_desc,
                 billable = v_billable,
                 hourly_rate = v_rate,
                 started_at = ss,
                 stopped_at = se,
                 status = 'locked',
                 locked_at = COALESCE(locked_at, v_forced_at)
           WHERE id = v_te.id
             AND workspace_id = v_ws
          RETURNING * INTO v_te_after;

          v_snap := jsonb_build_object(
            'project_id', v_te_after.project_id,
            'task_id', v_te_after.task_id,
            'user_id', v_te_after.user_id,
            'entry_date', v_te_after.entry_date::text,
            'start_time', v_te_after.start_time::text,
            'end_time', v_te_after.end_time::text,
            'duration_minutes', v_te_after.duration_minutes,
            'description', v_te_after.description,
            'billable', v_te_after.billable,
            'hourly_rate', CASE WHEN v_te_after.hourly_rate IS NULL THEN NULL ELSE v_te_after.hourly_rate::double precision END,
            'status', v_te_after.status
          );

          UPDATE public.clockify_import_links
             SET source_hash = rec.payload_hash,
                 imported_snapshot = v_snap,
                 source_seconds = secs,
                 source_start_utc = ss,
                 source_end_utc = se,
                 source_timezone = tz,
                 local_date = d,
                 meta = COALESCE(meta, '{}'::jsonb) || v_meta,
                 last_run_id = p_run
           WHERE id = v_link.id;

          n_upd := n_upd + 1;
        ELSE
          INSERT INTO public.project_time_entries (
            workspace_id, project_id, task_id, user_id,
            entry_date, start_time, end_time, duration_minutes, duration_seconds,
            description, billable, hourly_rate, source, external_id,
            status, locked_at, created_by, started_at, stopped_at
          )
          VALUES (
            v_ws, v_project, v_task, v_user,
            d, st, et, mins, secs::int,
            v_desc, v_billable, v_rate, 'import',
            'clockify:' || rec.external_id || ':' || seg,
            'locked', v_forced_at, v_owner, ss, se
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
            'description', v_te_after.description,
            'billable', v_te_after.billable,
            'hourly_rate', CASE WHEN v_te_after.hourly_rate IS NULL THEN NULL ELSE v_te_after.hourly_rate::double precision END,
            'status', v_te_after.status
          );

          INSERT INTO public.clockify_force_overwrite_backup (
            batch_id, workspace_id, run_id, staging_id, external_id, segment, action,
            reason_code, staging_status_before, staging_reason_detail_before,
            link_id, time_entry_id, entry_before, link_before
          )
          VALUES (
            p_batch_id, v_ws, p_run, rec.id, rec.external_id, seg, 'insert',
            rec.reason_code, rec.status, rec.reason_detail,
            v_link.id, v_te_after.id, NULL, to_jsonb(v_link)
          );

          UPDATE public.clockify_import_links
             SET target_id = v_te_after.id,
                 source_hash = rec.payload_hash,
                 imported_snapshot = v_snap,
                 source_seconds = secs,
                 source_start_utc = ss,
                 source_end_utc = se,
                 source_timezone = tz,
                 local_date = d,
                 meta = COALESCE(meta, '{}'::jsonb) || v_meta,
                 last_run_id = p_run
           WHERE id = v_link.id;

          n_ins := n_ins + 1;
        END IF;
      ELSE
        INSERT INTO public.project_time_entries (
          workspace_id, project_id, task_id, user_id,
          entry_date, start_time, end_time, duration_minutes, duration_seconds,
          description, billable, hourly_rate, source, external_id,
          status, locked_at, created_by, started_at, stopped_at
        )
        VALUES (
          v_ws, v_project, v_task, v_user,
          d, st, et, mins, secs::int,
          v_desc, v_billable, v_rate, 'import',
          'clockify:' || rec.external_id || ':' || seg,
          'locked', v_forced_at, v_owner, ss, se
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
          'description', v_te_after.description,
          'billable', v_te_after.billable,
          'hourly_rate', CASE WHEN v_te_after.hourly_rate IS NULL THEN NULL ELSE v_te_after.hourly_rate::double precision END,
          'status', v_te_after.status
        );

        INSERT INTO public.clockify_import_links (
          workspace_id, source_workspace_id, entity_type, external_id,
          segment, target_table, target_id, source_hash, imported_snapshot, source_seconds,
          source_start_utc, source_end_utc, source_timezone, local_date, meta, last_run_id
        )
        VALUES (
          v_ws, v_src, 'time_entry', rec.external_id,
          seg, 'project_time_entries', v_te_after.id, rec.payload_hash, v_snap, secs,
          ss, se, tz, d, v_meta, p_run
        )
        RETURNING id INTO v_link_id;

        INSERT INTO public.clockify_force_overwrite_backup (
          batch_id, workspace_id, run_id, staging_id, external_id, segment, action,
          reason_code, staging_status_before, staging_reason_detail_before,
          link_id, time_entry_id, entry_before, link_before
        )
        VALUES (
          p_batch_id, v_ws, p_run, rec.id, rec.external_id, seg, 'insert',
          rec.reason_code, rec.status, rec.reason_detail,
          v_link_id, v_te_after.id, NULL, NULL
        );

        n_ins := n_ins + 1;
      END IF;

      v_secs := v_secs + secs;
      seg := seg + 1;
      d := d + 1;
    END LOOP;

    UPDATE public.clockify_staging_records
       SET status = 'imported',
           reason_code = NULL,
           reason_detail = 'Importado com exceção (03/12/2026): ' || v_reason,
           last_run_id = p_run
     WHERE id = rec.id;

    by_reason := jsonb_set(
      by_reason,
      ARRAY[v_reason],
      to_jsonb(COALESCE((by_reason->>v_reason)::int, 0) + 1)
    );
    n_rec := n_rec + 1;
  END LOOP;

  SELECT count(*) INTO n_remaining
    FROM public.clockify_staging_records
   WHERE workspace_id = v_ws
     AND source_workspace_id = v_src
     AND entity_type = 'time_entry'
     AND status IN ('pending_review', 'ready');

  PERFORM set_config('app.clockify_force_import', 'off', true);
  PERFORM set_config('app.clockify_import', 'off', true);

  RETURN jsonb_build_object(
    'batch_id', p_batch_id,
    'records', n_rec,
    'inserted', n_ins,
    'updated', n_upd,
    'skipped', n_skip,
    'seconds', v_secs,
    'remaining', n_remaining,
    'by_reason', by_reason
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.clockify_import_force_all_pending(uuid, uuid, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clockify_import_force_all_pending(uuid, uuid, int) TO service_role;

-- Rotina de desfazer (somente service_role): reverte inserções e sobrescritas de um batch_id.
CREATE OR REPLACE FUNCTION public.clockify_import_force_undo(
  p_batch_id uuid,
  p_limit int DEFAULT 1000
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  b public.clockify_force_overwrite_backup%ROWTYPE;
  v_eb jsonb;
  v_lb jsonb;
  n_del int := 0;
  n_rest int := 0;
  n_remaining int := 0;
BEGIN
  PERFORM set_config('app.clockify_import', 'on', true);
  PERFORM set_config('app.clockify_force_import', 'on', true);

  FOR b IN
    SELECT *
      FROM public.clockify_force_overwrite_backup
     WHERE batch_id = p_batch_id
       AND restored_at IS NULL
     ORDER BY created_at DESC, id DESC
     LIMIT GREATEST(1, p_limit)
  LOOP
    IF b.action = 'insert' THEN
      IF b.link_before IS NULL THEN
        IF b.link_id IS NOT NULL THEN
          DELETE FROM public.clockify_import_links
           WHERE id = b.link_id AND workspace_id = b.workspace_id;
        END IF;
      ELSE
        v_lb := b.link_before;
        UPDATE public.clockify_import_links
           SET target_id = (v_lb->>'target_id')::uuid,
               source_hash = v_lb->>'source_hash',
               imported_snapshot = v_lb->'imported_snapshot',
               source_seconds = (v_lb->>'source_seconds')::bigint,
               source_start_utc = (v_lb->>'source_start_utc')::timestamptz,
               source_end_utc = (v_lb->>'source_end_utc')::timestamptz,
               source_timezone = v_lb->>'source_timezone',
               local_date = (v_lb->>'local_date')::date,
               meta = v_lb->'meta',
               last_run_id = (v_lb->>'last_run_id')::uuid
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
           SET project_id = (v_eb->>'project_id')::uuid,
               task_id = (v_eb->>'task_id')::uuid,
               user_id = (v_eb->>'user_id')::uuid,
               entry_date = (v_eb->>'entry_date')::date,
               start_time = (v_eb->>'start_time')::time,
               end_time = (v_eb->>'end_time')::time,
               duration_minutes = (v_eb->>'duration_minutes')::int,
               duration_seconds = (v_eb->>'duration_seconds')::int,
               hours = (v_eb->>'hours')::numeric,
               description = v_eb->>'description',
               billable = (v_eb->>'billable')::boolean,
               hourly_rate = (v_eb->>'hourly_rate')::numeric,
               status = v_eb->>'status',
               locked_at = (v_eb->>'locked_at')::timestamptz,
               started_at = (v_eb->>'started_at')::timestamptz,
               stopped_at = (v_eb->>'stopped_at')::timestamptz
         WHERE id = b.time_entry_id AND workspace_id = b.workspace_id;
      END IF;

      IF v_lb IS NOT NULL AND b.link_id IS NOT NULL THEN
        UPDATE public.clockify_import_links
           SET source_hash = v_lb->>'source_hash',
               imported_snapshot = v_lb->'imported_snapshot',
               source_seconds = (v_lb->>'source_seconds')::bigint,
               source_start_utc = (v_lb->>'source_start_utc')::timestamptz,
               source_end_utc = (v_lb->>'source_end_utc')::timestamptz,
               source_timezone = v_lb->>'source_timezone',
               local_date = (v_lb->>'local_date')::date,
               meta = v_lb->'meta',
               last_run_id = (v_lb->>'last_run_id')::uuid
         WHERE id = b.link_id AND workspace_id = b.workspace_id;
      END IF;

      n_rest := n_rest + 1;
    END IF;

    UPDATE public.clockify_staging_records
       SET status = b.staging_status_before,
           reason_code = b.reason_code,
           reason_detail = b.staging_reason_detail_before
     WHERE id = b.staging_id AND workspace_id = b.workspace_id;

    UPDATE public.clockify_force_overwrite_backup
       SET restored_at = now()
     WHERE id = b.id;
  END LOOP;

  SELECT count(*) INTO n_remaining
    FROM public.clockify_force_overwrite_backup
   WHERE batch_id = p_batch_id
     AND restored_at IS NULL;

  PERFORM set_config('app.clockify_force_import', 'off', true);
  PERFORM set_config('app.clockify_import', 'off', true);

  RETURN jsonb_build_object(
    'batch_id', p_batch_id,
    'deleted_inserts', n_del,
    'restored_updates', n_rest,
    'remaining', n_remaining
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.clockify_import_force_undo(uuid, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clockify_import_force_undo(uuid, int) TO service_role;