-- Conciliação > Vínculos: suporte a contas duplicadas da mesma pessoa (alias explícito com justificativa),
-- lotes mistos sem derrubar sugestões válidas e consulta de contas já ligadas às sugestões pendentes.

CREATE OR REPLACE FUNCTION public.project_link_suggestion_aliases(p_ws uuid)
RETURNS TABLE (
  suggestion_id uuid,
  subject_unlinked_entries bigint,
  subject_other_person_id uuid,
  subject_other_person_name text,
  alias_user_id uuid,
  alias_user_name text,
  alias_member_status text,
  alias_entries bigint,
  alias_min_date date,
  alias_max_date date,
  alias_users_count integer
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET statement_timeout = '30s'
AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN
    PERFORM public.work_area_authorize('techprojects.reconciliation', 'view');
    IF p_ws IS DISTINCT FROM (public.work_access_context()->>'workspace')::uuid THEN
      RAISE EXCEPTION 'Workspace inválido.' USING ERRCODE = '42501';
    END IF;
  ELSIF coalesce(auth.role(), '') <> 'service_role'
    AND session_user NOT IN ('postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'Sessão obrigatória.' USING ERRCODE = '42501';
  END IF;
  PERFORM public.project_recon_assert_admin(p_ws, false);

  RETURN QUERY
  WITH pending AS (
    SELECT s.id, s.subject_id, s.candidate_id
      FROM public.project_link_suggestions s
     WHERE s.workspace_id = p_ws
       AND s.kind = 'person'
       AND s.status = 'suggested'
  ),
  by_person AS (
    SELECT p.id AS suggestion_id,
           x.user_id,
           count(*)::bigint AS cnt,
           min(x.entry_date) AS min_date,
           max(x.entry_date) AS max_date
      FROM pending p
      JOIN public.project_time_entries x
        ON x.workspace_id = p_ws
       AND x.person_id = p.candidate_id
       AND x.user_id <> p.subject_id
     GROUP BY p.id, x.user_id
  ),
  ranked_alias AS (
    SELECT bp.suggestion_id,
           bp.user_id,
           bp.cnt,
           bp.min_date,
           bp.max_date,
           count(*) OVER (PARTITION BY bp.suggestion_id)::integer AS alias_users_count,
           row_number() OVER (
             PARTITION BY bp.suggestion_id
             ORDER BY bp.cnt DESC, bp.max_date DESC, bp.user_id
           ) AS rn
      FROM by_person bp
  ),
  by_subject AS (
    SELECT p.id AS suggestion_id,
           count(*) FILTER (WHERE x.person_id IS NULL)::bigint AS unlinked_entries,
           (array_agg(DISTINCT x.person_id)
             FILTER (WHERE x.person_id IS NOT NULL AND x.person_id <> p.candidate_id))[1] AS other_person_id
      FROM pending p
      LEFT JOIN public.project_time_entries x
        ON x.workspace_id = p_ws
       AND x.user_id = p.subject_id
     GROUP BY p.id
  )
  SELECT p.id AS suggestion_id,
         coalesce(bs.unlinked_entries, 0)::bigint AS subject_unlinked_entries,
         bs.other_person_id AS subject_other_person_id,
         op.full_name AS subject_other_person_name,
         ra.user_id AS alias_user_id,
         pr.full_name AS alias_user_name,
         wm.status AS alias_member_status,
         ra.cnt AS alias_entries,
         ra.min_date AS alias_min_date,
         ra.max_date AS alias_max_date,
         coalesce(ra.alias_users_count, 0)::integer AS alias_users_count
    FROM pending p
    LEFT JOIN by_subject bs ON bs.suggestion_id = p.id
    LEFT JOIN public.people op ON op.id = bs.other_person_id AND op.workspace_id = p_ws
    LEFT JOIN ranked_alias ra ON ra.suggestion_id = p.id AND ra.rn = 1
    LEFT JOIN public.profiles pr ON pr.id = ra.user_id
    LEFT JOIN public.workspace_members wm ON wm.workspace_id = p_ws AND wm.user_id = ra.user_id;
END
$$;

REVOKE ALL ON FUNCTION public.project_link_suggestion_aliases(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_link_suggestion_aliases(uuid) TO authenticated, service_role;

DROP FUNCTION IF EXISTS public.project_link_suggestions_decide(uuid, uuid[], text, text);

CREATE OR REPLACE FUNCTION public.project_link_suggestions_decide(
  p_ws uuid,
  p_ids uuid[],
  p_action text,
  p_note text,
  p_allow_alias boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_batch uuid;
  v_applied integer := 0;
  v_confirmed integer := 0;
  v_n integer := 0;
  v_dup integer;
  v_allow_alias boolean := coalesce(p_allow_alias, false);
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_blocked jsonb := '[]'::jsonb;
  v_has_eligible boolean := false;
BEGIN
  IF auth.uid() IS NOT NULL THEN
    PERFORM public.work_area_authorize('techprojects.reconciliation', 'manage');
    IF p_ws IS DISTINCT FROM (public.work_access_context()->>'workspace')::uuid THEN
      RAISE EXCEPTION 'Workspace inválido.' USING ERRCODE = '42501';
    END IF;
  ELSIF coalesce(auth.role(), '') <> 'service_role'
    AND session_user NOT IN ('postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'Sessão obrigatória.' USING ERRCODE = '42501';
  END IF;
  PERFORM public.project_recon_assert_admin(p_ws, true);

  IF p_action NOT IN ('confirm', 'reject') THEN
    RAISE EXCEPTION 'Ação inválida.' USING ERRCODE = '22023';
  END IF;
  IF p_ids IS NULL OR cardinality(p_ids) = 0 OR cardinality(p_ids) > 1000 THEN
    RAISE EXCEPTION 'Selecione entre 1 e 1000 sugestões.' USING ERRCODE = '22023';
  END IF;
  IF p_action = 'confirm' AND v_allow_alias AND length(coalesce(v_note, '')) < 5 THEN
    RAISE EXCEPTION 'Informe uma justificativa com pelo menos 5 caracteres para confirmar outra conta da mesma pessoa.'
      USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('project_links:' || p_ws::text));
  PERFORM set_config('app.project_link_backfill', 'on', true);

  IF p_action = 'reject' THEN
    INSERT INTO public.project_link_batches (workspace_id, kind, actor)
      VALUES (p_ws, 'reject_suggestion', auth.uid())
      RETURNING id INTO v_batch;
    UPDATE public.project_link_suggestions
       SET status = 'rejected',
           note = v_note,
           decided_by = auth.uid(),
           decided_at = now(),
           updated_at = now()
     WHERE workspace_id = p_ws AND id = ANY (p_ids) AND status = 'suggested';
    GET DIAGNOSTICS v_n = ROW_COUNT;
    UPDATE public.project_link_batches
       SET counts = jsonb_build_object('rejected', v_n)
     WHERE id = v_batch;
    PERFORM set_config('app.project_link_backfill', 'off', true);
    RETURN jsonb_build_object('rejected', v_n, 'batch_id', v_batch);
  END IF;

  SELECT count(*) - count(DISTINCT (kind, subject_id)) INTO v_dup
    FROM public.project_link_suggestions
   WHERE workspace_id = p_ws AND id = ANY (p_ids) AND status = 'suggested';
  IF v_dup > 0 THEN
    RAISE EXCEPTION 'Escolha só um candidato por registro.' USING ERRCODE = '22023';
  END IF;

  IF NOT v_allow_alias AND (
    SELECT count(*) - count(DISTINCT candidate_id)
      FROM public.project_link_suggestions
     WHERE workspace_id = p_ws AND id = ANY (p_ids) AND status = 'suggested' AND kind = 'person'
  ) > 0 THEN
    RAISE EXCEPTION 'A mesma pessoa foi escolhida para mais de um usuário.' USING ERRCODE = '22023';
  END IF;

  -- Conflito real: conta já ligada a outra pessoa diferente da candidata (sempre proibido).
  IF EXISTS (
    SELECT 1
      FROM public.project_link_suggestions s
     WHERE s.workspace_id = p_ws
       AND s.id = ANY (p_ids)
       AND s.status = 'suggested'
       AND s.kind = 'person'
       AND EXISTS (
         SELECT 1
           FROM public.project_time_entries x
          WHERE x.workspace_id = p_ws
            AND x.user_id = s.subject_id
            AND x.person_id IS NOT NULL
            AND x.person_id <> s.candidate_id
       )
  ) THEN
    RAISE EXCEPTION 'Um dos usuários já está ligado a outra pessoa. Desvincule antes ou recuse a sugestão.'
      USING ERRCODE = '22023';
  END IF;

  -- Conflito real de empresa: projeto já tem outra empresa (sempre proibido).
  IF EXISTS (
    SELECT 1
      FROM public.project_link_suggestions s
      JOIN public.projects p ON p.id = s.subject_id AND p.workspace_id = p_ws
     WHERE s.workspace_id = p_ws
       AND s.id = ANY (p_ids)
       AND s.status = 'suggested'
       AND s.kind = 'company'
       AND p.company_id IS NOT NULL
       AND p.company_id <> s.candidate_id
  ) THEN
    RAISE EXCEPTION 'O projeto já tem outra empresa. Desvincule antes de confirmar.'
      USING ERRCODE = '22023';
  END IF;

  DROP TABLE IF EXISTS pg_temp._sugg_eval;
  CREATE TEMP TABLE _sugg_eval ON COMMIT DROP AS
  SELECT s.id,
         s.kind,
         s.provider,
         s.subject_id,
         s.candidate_id,
         (
           s.kind = 'person' AND (
             EXISTS (
               SELECT 1
                 FROM public.project_time_entries x
                WHERE x.workspace_id = p_ws
                  AND x.person_id = s.candidate_id
                  AND x.user_id <> s.subject_id
             )
             OR (
               SELECT count(*)
                 FROM public.project_link_suggestions s2
                WHERE s2.workspace_id = p_ws
                  AND s2.id = ANY (p_ids)
                  AND s2.status = 'suggested'
                  AND s2.kind = 'person'
                  AND s2.candidate_id = s.candidate_id
             ) > 1
           )
         ) AS is_alias
    FROM public.project_link_suggestions s
   WHERE s.workspace_id = p_ws
     AND s.id = ANY (p_ids)
     AND s.status = 'suggested';

  IF NOT v_allow_alias THEN
    SELECT coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', e.id,
          'reason', 'Pessoa já ligada a outra conta. Use "Confirmar como outra conta da mesma pessoa" com justificativa.'
        )
        ORDER BY e.id
      ),
      '[]'::jsonb
    )
      INTO v_blocked
      FROM _sugg_eval e
     WHERE e.is_alias;

    DELETE FROM _sugg_eval WHERE is_alias;
  END IF;

  SELECT EXISTS (SELECT 1 FROM _sugg_eval) INTO v_has_eligible;
  IF NOT v_has_eligible THEN
    PERFORM set_config('app.project_link_backfill', 'off', true);
    RETURN jsonb_build_object(
      'confirmed', 0,
      'applied', 0,
      'rows_linked', 0,
      'blocked', v_blocked,
      'batch_id', NULL
    );
  END IF;

  INSERT INTO public.project_link_batches (workspace_id, kind, actor)
    VALUES (p_ws, 'confirm_suggestion', auth.uid())
    RETURNING id INTO v_batch;

  -- Vínculos de empresa elegíveis (apenas projetos ainda sem company_id).
  WITH s AS (
    SELECT e.*
      FROM _sugg_eval e
      JOIN public.companies c
        ON c.id = e.candidate_id AND c.workspace_id = p_ws AND c.deleted_at IS NULL
     WHERE e.kind = 'company'
  ),
  upd AS (
    UPDATE public.projects p
       SET company_id = s.candidate_id
      FROM s
     WHERE p.id = s.subject_id
       AND p.workspace_id = p_ws
       AND p.company_id IS NULL
    RETURNING p.id, s.candidate_id, s.provider, s.id AS sid, p.xmin::text AS after_xmin
  ),
  rev AS (
    INSERT INTO public.project_link_review_rows (
      batch_id, workspace_id, target_id, kind, before_values, after_values, after_xmin, reverted_at
    )
    SELECT v_batch, p_ws, upd.id, 'company',
           jsonb_build_object('company_id', NULL),
           jsonb_build_object('company_id', upd.candidate_id),
           upd.after_xmin, NULL
      FROM upd
    ON CONFLICT (batch_id, target_id) DO NOTHING
  )
  INSERT INTO public.project_link_changes (
    workspace_id, batch_id, target_table, target_id, field, subject_id,
    old_value, new_value, criterion, provider, evidence, actor
  )
  SELECT p_ws, v_batch, 'projects', upd.id, 'company_id', upd.id,
         NULL, upd.candidate_id, 'confirmed_suggestion', upd.provider,
         jsonb_build_object('suggestion_id', upd.sid, 'note', v_note, 'after_xmin', upd.after_xmin),
         auth.uid()
    FROM upd;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_applied := v_applied + v_n;

  -- Vínculos de pessoa elegíveis (apenas apontamentos ainda sem person_id; nunca sobrescreve).
  WITH s AS (
    SELECT e.*
      FROM _sugg_eval e
      JOIN public.people pe
        ON pe.id = e.candidate_id AND pe.workspace_id = p_ws
     WHERE e.kind = 'person'
       AND (v_allow_alias OR NOT e.is_alias)
  ),
  upd AS (
    UPDATE public.project_time_entries e
       SET person_id = s.candidate_id
      FROM s
     WHERE e.workspace_id = p_ws
       AND e.user_id = s.subject_id
       AND e.person_id IS NULL
    RETURNING e.id, e.user_id, e.allocation_id, s.candidate_id, s.id AS sid,
              s.is_alias, e.xmin::text AS after_xmin
  ),
  rev AS (
    INSERT INTO public.project_link_review_rows (
      batch_id, workspace_id, target_id, kind, before_values, after_values, after_xmin, reverted_at
    )
    SELECT v_batch, p_ws, upd.id, 'time',
           jsonb_build_object('person_id', NULL, 'allocation_id', upd.allocation_id),
           jsonb_build_object('person_id', upd.candidate_id, 'allocation_id', upd.allocation_id),
           upd.after_xmin, NULL
      FROM upd
    ON CONFLICT (batch_id, target_id) DO NOTHING
  )
  INSERT INTO public.project_link_changes (
    workspace_id, batch_id, target_table, target_id, field, subject_id,
    old_value, new_value, criterion, provider, evidence, actor
  )
  SELECT p_ws, v_batch, 'project_time_entries', upd.id, 'person_id', upd.user_id,
         NULL, upd.candidate_id,
         CASE WHEN upd.is_alias THEN 'confirmed_same_person_alias' ELSE 'confirmed_suggestion' END,
         NULL,
         jsonb_build_object(
           'suggestion_id', upd.sid,
           'note', v_note,
           'alias_confirmed', upd.is_alias,
           'after_xmin', upd.after_xmin
         ),
         auth.uid()
    FROM upd;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_applied := v_applied + v_n;

  UPDATE public.project_link_suggestions s
     SET status = 'confirmed',
         note = v_note,
         decided_by = auth.uid(),
         decided_at = now(),
         updated_at = now()
    FROM _sugg_eval e
   WHERE s.id = e.id AND s.workspace_id = p_ws AND s.status = 'suggested';
  GET DIAGNOSTICS v_confirmed = ROW_COUNT;

  UPDATE public.project_link_batches
     SET counts = CASE
       WHEN v_applied > 0 THEN jsonb_build_object(
         'mode', 'reviewed',
         'changed', v_applied,
         'confirmed', v_confirmed,
         'rows_linked', v_applied,
         'blocked', jsonb_array_length(v_blocked)
       )
       ELSE jsonb_build_object(
         'confirmed', v_confirmed,
         'rows_linked', 0,
         'blocked', jsonb_array_length(v_blocked)
       )
     END
   WHERE id = v_batch;

  PERFORM set_config('app.project_link_backfill', 'off', true);

  RETURN jsonb_build_object(
    'confirmed', v_confirmed,
    'applied', v_confirmed,
    'rows_linked', v_applied,
    'blocked', v_blocked,
    'batch_id', v_batch
  );
END
$$;

REVOKE ALL ON FUNCTION public.project_link_suggestions_decide(uuid, uuid[], text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_link_suggestions_decide(uuid, uuid[], text, text, boolean) TO authenticated, service_role;