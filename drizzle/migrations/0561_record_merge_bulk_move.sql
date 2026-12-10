CREATE OR REPLACE FUNCTION merge_private.record_merge_apply(p_entity text, p_primary uuid, p_secondary uuid, p_fields text[])
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid := auth.uid(); v_ws uuid; v_ws2 uuid; v_before jsonb; v_sec jsonb;
  r record; row_rec record; moved jsonb := '[]'::jsonb; f text; v_id uuid; v_where text; pkv jsonb;
  v_test_p boolean; v_test_s boolean; v_stage_p text; v_stage_s text; v_keys jsonb; v_pkcols text; v_done boolean; v_total bigint := 0;
BEGIN
  IF p_entity NOT IN ('contacts','companies','leads','deals') THEN RAISE EXCEPTION 'Cadastro inválido.' USING ERRCODE='22023'; END IF;
  IF p_primary = p_secondary THEN RAISE EXCEPTION 'Escolha dois registros diferentes.' USING ERRCODE='22023'; END IF;
  EXECUTE format('SELECT workspace_id, to_jsonb(t) FROM public.%I t WHERE id=$1 AND deleted_at IS NULL FOR UPDATE', p_entity) INTO v_ws, v_before USING p_primary;
  EXECUTE format('SELECT workspace_id, to_jsonb(t) FROM public.%I t WHERE id=$1 AND deleted_at IS NULL FOR UPDATE', p_entity) INTO v_ws2, v_sec USING p_secondary;
  IF v_ws IS NULL OR v_ws2 IS NULL THEN RAISE EXCEPTION 'Registro não encontrado ou já mesclado.' USING ERRCODE='P0002'; END IF;
  IF v_ws <> v_ws2 THEN RAISE EXCEPTION 'Os registros pertencem a workspaces diferentes.' USING ERRCODE='42501'; END IF;
  IF NOT public.record_merge_authorize(p_entity, v_ws) THEN RAISE EXCEPTION 'Sem permissão para mesclar.' USING ERRCODE='42501'; END IF;
  v_test_p := EXISTS (SELECT 1 FROM public.view_as_test_records WHERE table_name=p_entity AND record_id=p_primary);
  v_test_s := EXISTS (SELECT 1 FROM public.view_as_test_records WHERE table_name=p_entity AND record_id=p_secondary);
  IF v_test_p <> v_test_s THEN RAISE EXCEPTION 'Registro de teste não pode ser mesclado com registro real.' USING ERRCODE='42501'; END IF;
  IF p_entity = 'deals' THEN
    v_stage_p := v_before->>'stage'; v_stage_s := v_sec->>'stage';
    IF (v_stage_p='won' AND v_stage_s='lost') OR (v_stage_p='lost' AND v_stage_s='won') THEN
      RAISE EXCEPTION 'Não é possível mesclar negócio ganho com negócio perdido.' USING ERRCODE='22023'; END IF;
    IF EXISTS (SELECT 1 FROM public.contracts WHERE deal_id IN (p_primary, p_secondary)
                AND status IN ('awaiting_signature','active','renewing','ended','terminated')) THEN
      RAISE EXCEPTION 'Negócio com contrato em assinatura ou assinado não pode ser mesclado.' USING ERRCODE='22023'; END IF;
  END IF;

  EXECUTE format('UPDATE public.%I SET deleted_at=now(), merged_into_id=$2 WHERE id=$1', p_entity) USING p_secondary, p_primary;

  FOREACH f IN ARRAY coalesce(p_fields, '{}') LOOP
    IF f IN ('id','workspace_id','created_at','updated_at','deleted_at','merged_into_id','created_by','owner_id')
       OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=p_entity AND column_name=f) THEN
      RAISE EXCEPTION 'Campo não pode ser mesclado: %', f USING ERRCODE='22023'; END IF;
    BEGIN
      EXECUTE format('UPDATE public.%1$I SET %2$I = (SELECT %2$I FROM public.%1$I WHERE id=$2) WHERE id=$1', p_entity, f) USING p_primary, p_secondary;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'Já existe outro registro ativo com o mesmo valor no campo "%". Mantenha o valor do principal ou ajuste o outro registro.', f USING ERRCODE='23505';
    END;
  END LOOP;

  FOR r IN SELECT * FROM public.record_merge_refs(p_entity) LOOP
    v_done := false;
    -- Caminho em lote: uma instrução por tabela, guardando só as chaves para o Desfazer.
    IF r.pk IS NOT NULL AND NOT (r.col = ANY(r.pk)) THEN
      v_pkcols := (SELECT string_agg(format('%I', k), ',') FROM unnest(r.pk) k);
      BEGIN
        EXECUTE format('WITH u AS (UPDATE %s t SET %I=$2 WHERE %I=$1 RETURNING %s) SELECT jsonb_agg(to_jsonb(u)) FROM u',
                       r.rel, r.col, r.col, (SELECT string_agg(format('t.%I', k), ',') FROM unnest(r.pk) k))
          INTO v_keys USING p_secondary, p_primary;
        IF v_keys IS NOT NULL THEN
          moved := moved || jsonb_build_object('op','bulk_update','table',r.rel::text,'column',r.col,'keys',v_keys);
          v_total := v_total + jsonb_array_length(v_keys);
        END IF;
        v_done := true;
      EXCEPTION WHEN unique_violation THEN
        v_done := false; -- conflito em tabela-ponte: trata linha a linha abaixo
      END;
    END IF;
    IF NOT v_done THEN
      FOR row_rec IN EXECUTE format('SELECT to_jsonb(t) AS j FROM %s t WHERE %I=$1', r.rel, r.col) USING p_secondary LOOP
        IF r.pk IS NULL THEN
          v_where := (SELECT string_agg(format('%I IS NOT DISTINCT FROM ($1->>%L)::%s', k, k,
                       format_type(a.atttypid, a.atttypmod)), ' AND ')
                      FROM jsonb_object_keys(row_rec.j) k JOIN pg_attribute a ON a.attrelid=r.rel AND a.attname=k
                      WHERE k <> 'updated_at');
        ELSE
          v_where := (SELECT string_agg(format('%I = ($1->>%L)::%s', k, k, format_type(a.atttypid, a.atttypmod)), ' AND ')
                      FROM unnest(r.pk) k JOIN pg_attribute a ON a.attrelid=r.rel AND a.attname=k);
        END IF;
        pkv := row_rec.j;
        BEGIN
          EXECUTE format('UPDATE %s SET %I=$2 WHERE %s', r.rel, r.col, v_where) USING pkv, p_primary;
          moved := moved || jsonb_build_object('op','update','table',r.rel::text,'column',r.col,'row',pkv);
        EXCEPTION WHEN unique_violation THEN
          EXECUTE format('DELETE FROM %s WHERE %s', r.rel, v_where) USING pkv;
          moved := moved || jsonb_build_object('op','delete','table',r.rel::text,'column',r.col,'row',pkv);
        END;
        v_total := v_total + 1;
      END LOOP;
    END IF;
  END LOOP;

  INSERT INTO public.record_merges(workspace_id, entity, primary_id, secondary_id, field_choices, primary_before, moved_refs, merged_by)
  VALUES (v_ws, p_entity, p_primary, p_secondary, to_jsonb(coalesce(p_fields,'{}')), v_before, moved, v_user)
  RETURNING id INTO v_id;

  INSERT INTO public.access_audit_log(workspace_id, actor_id, action, entity_type, entity_id, details)
  SELECT v_ws, v_user, 'record_merged', p_entity, p_primary,
         jsonb_build_object('merge_id', v_id, 'secondary_id', p_secondary, 'moved', v_total);
  RETURN v_id;
END $function$;

CREATE OR REPLACE FUNCTION merge_private.record_merge_undo(p_merge uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE m public.record_merges; e jsonb; v_where text; v_user uuid := auth.uid(); f text; pk text[];
BEGIN
  SELECT * INTO m FROM public.record_merges WHERE id=p_merge FOR UPDATE;
  IF m.id IS NULL OR m.undone_at IS NOT NULL THEN RAISE EXCEPTION 'Mesclagem não encontrada ou já desfeita.' USING ERRCODE='P0002'; END IF;
  IF m.merged_at < now() - interval '30 days' THEN RAISE EXCEPTION 'O prazo de 30 dias para desfazer terminou.' USING ERRCODE='22023'; END IF;
  IF NOT public.record_merge_authorize(m.entity, m.workspace_id)
     OR NOT (m.merged_by = v_user OR public.is_workspace_admin(m.workspace_id, v_user)) THEN
    RAISE EXCEPTION 'Somente quem mesclou ou um administrador pode desfazer.' USING ERRCODE='42501'; END IF;

  FOR e IN SELECT * FROM jsonb_array_elements(m.moved_refs) LOOP
    SELECT array_agg(pa.attname::text ORDER BY pa.attnum) INTO pk FROM pg_index i
      JOIN pg_attribute pa ON pa.attrelid=i.indrelid AND pa.attnum = ANY(i.indkey)
     WHERE i.indrelid=(e->>'table')::regclass AND i.indisprimary;
    IF e->>'op' = 'bulk_update' THEN
      v_where := (SELECT string_agg(format('t.%1$I = k.%1$I', x), ' AND ') FROM unnest(pk) x);
      EXECUTE format('UPDATE %s t SET %I=$2 FROM jsonb_populate_recordset(NULL::%s, $1) k WHERE %s AND t.%I=$3',
                     e->>'table', e->>'column', e->>'table', v_where, e->>'column')
        USING e->'keys', m.secondary_id, m.primary_id;
    ELSIF e->>'op' = 'delete' THEN
      EXECUTE format('INSERT INTO %s SELECT * FROM jsonb_populate_record(NULL::%s, $1) ON CONFLICT DO NOTHING', e->>'table', e->>'table') USING e->'row';
    ELSE
      IF pk IS NULL THEN
        v_where := (SELECT string_agg(format('%I IS NOT DISTINCT FROM ($1->>%L)::%s', k, k, format_type(a.atttypid, a.atttypmod)), ' AND ')
                    FROM jsonb_object_keys(e->'row') k JOIN pg_attribute a ON a.attrelid=(e->>'table')::regclass AND a.attname=k
                    WHERE k NOT IN ('updated_at', e->>'column'));
      ELSE
        v_where := (SELECT string_agg(format('%I = ($1->>%L)::%s', k, k, format_type(a.atttypid, a.atttypmod)), ' AND ')
                    FROM unnest(pk) k JOIN pg_attribute a ON a.attrelid=(e->>'table')::regclass AND a.attname=k);
      END IF;
      EXECUTE format('UPDATE %s SET %I=$2 WHERE %s', e->>'table', e->>'column', v_where) USING e->'row', m.secondary_id;
    END IF;
  END LOOP;

  FOR f IN SELECT jsonb_array_elements_text(m.field_choices) LOOP
    EXECUTE format('UPDATE public.%1$I t SET %2$I = (jsonb_populate_record(NULL::public.%1$I, $2)).%2$I WHERE id=$1', m.entity, f)
      USING m.primary_id, m.primary_before;
  END LOOP;
  EXECUTE format('UPDATE public.%I SET deleted_at=NULL, merged_into_id=NULL WHERE id=$1', m.entity) USING m.secondary_id;
  UPDATE public.record_merges SET undone_at=now(), undone_by=v_user WHERE id=m.id;
  INSERT INTO public.access_audit_log(workspace_id, actor_id, action, entity_type, entity_id, details)
  VALUES (m.workspace_id, v_user, 'record_merge_undone', m.entity, m.primary_id, jsonb_build_object('merge_id', m.id, 'secondary_id', m.secondary_id));
END $function$;

CREATE INDEX IF NOT EXISTS email_threads_company_id_idx ON public.email_threads(company_id);
CREATE INDEX IF NOT EXISTS sdr_enrollments_company_id_idx ON public.sdr_enrollments(company_id);
CREATE INDEX IF NOT EXISTS contaazul_person_links_local_company_id_idx ON public.contaazul_person_links(local_company_id);
CREATE INDEX IF NOT EXISTS deals_company_id_idx ON public.deals(company_id);
CREATE INDEX IF NOT EXISTS quotes_company_id_idx ON public.quotes(company_id);
CREATE INDEX IF NOT EXISTS finance_sales_company_id_idx ON public.finance_sales(company_id);
CREATE INDEX IF NOT EXISTS projects_company_id_idx ON public.projects(company_id);
CREATE INDEX IF NOT EXISTS proposals_company_id_idx ON public.proposals(company_id);