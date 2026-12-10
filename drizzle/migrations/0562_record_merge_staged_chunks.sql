CREATE TABLE IF NOT EXISTS merge_private.record_merge_staging (
  id bigserial PRIMARY KEY,
  workspace_id uuid NOT NULL,
  entity text NOT NULL,
  primary_id uuid NOT NULL,
  secondary_id uuid NOT NULL,
  staged_by uuid NOT NULL,
  moved jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS record_merge_staging_pair_idx ON merge_private.record_merge_staging(primary_id, secondary_id, staged_by);
ALTER TABLE merge_private.record_merge_staging ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON merge_private.record_merge_staging FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE merge_private.record_merge_staging_id_seq FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION merge_private.record_merge_check_pair(p_entity text, p_primary uuid, p_secondary uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_ws uuid; v_ws2 uuid; v_p jsonb; v_s jsonb;
BEGIN
  IF p_entity NOT IN ('contacts','companies','leads','deals') THEN RAISE EXCEPTION 'Cadastro inválido.' USING ERRCODE='22023'; END IF;
  IF p_primary = p_secondary THEN RAISE EXCEPTION 'Escolha dois registros diferentes.' USING ERRCODE='22023'; END IF;
  EXECUTE format('SELECT workspace_id, to_jsonb(t) FROM public.%I t WHERE id=$1 AND deleted_at IS NULL', p_entity) INTO v_ws, v_p USING p_primary;
  EXECUTE format('SELECT workspace_id, to_jsonb(t) FROM public.%I t WHERE id=$1 AND deleted_at IS NULL', p_entity) INTO v_ws2, v_s USING p_secondary;
  IF v_ws IS NULL OR v_ws2 IS NULL THEN RAISE EXCEPTION 'Registro não encontrado ou já mesclado.' USING ERRCODE='P0002'; END IF;
  IF v_ws <> v_ws2 THEN RAISE EXCEPTION 'Os registros pertencem a workspaces diferentes.' USING ERRCODE='42501'; END IF;
  IF NOT public.record_merge_authorize(p_entity, v_ws) THEN RAISE EXCEPTION 'Sem permissão para mesclar.' USING ERRCODE='42501'; END IF;
  IF EXISTS (SELECT 1 FROM public.view_as_test_records WHERE table_name=p_entity AND record_id=p_primary)
     <> EXISTS (SELECT 1 FROM public.view_as_test_records WHERE table_name=p_entity AND record_id=p_secondary) THEN
    RAISE EXCEPTION 'Registro de teste não pode ser mesclado com registro real.' USING ERRCODE='42501'; END IF;
  IF p_entity = 'deals' THEN
    IF (v_p->>'stage'='won' AND v_s->>'stage'='lost') OR (v_p->>'stage'='lost' AND v_s->>'stage'='won') THEN
      RAISE EXCEPTION 'Não é possível mesclar negócio ganho com negócio perdido.' USING ERRCODE='22023'; END IF;
    IF EXISTS (SELECT 1 FROM public.contracts WHERE deal_id IN (p_primary, p_secondary)
                AND status IN ('awaiting_signature','active','renewing','ended','terminated')) THEN
      RAISE EXCEPTION 'Negócio com contrato em assinatura ou assinado não pode ser mesclado.' USING ERRCODE='22023'; END IF;
  END IF;
  RETURN v_ws;
END $function$;

CREATE OR REPLACE FUNCTION merge_private.record_merge_stage_chunk(p_entity text, p_primary uuid, p_secondary uuid, p_limit integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_user uuid := auth.uid(); v_ws uuid; r record; v_keys jsonb; v_pk text; v_tpk text; v_join text; v_lim integer := least(greatest(coalesce(p_limit,400),1),1000);
BEGIN
  v_ws := merge_private.record_merge_check_pair(p_entity, p_primary, p_secondary);
  FOR r IN SELECT * FROM public.record_merge_refs(p_entity) x
            WHERE x.pk IS NOT NULL AND NOT (x.col = ANY(x.pk))
              AND NOT EXISTS (SELECT 1 FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum = ANY(i.indkey)
                               WHERE i.indrelid=x.rel AND i.indisunique AND a.attname=x.col) LOOP
    v_pk := (SELECT string_agg(format('%I', k), ',') FROM unnest(r.pk) k);
    v_tpk := (SELECT string_agg(format('t.%I', k), ',') FROM unnest(r.pk) k);
    v_join := (SELECT string_agg(format('t.%1$I = s.%1$I', k), ' AND ') FROM unnest(r.pk) k);
    EXECUTE format('WITH s AS (SELECT %s FROM %s WHERE %I=$1 LIMIT %s FOR UPDATE), u AS (UPDATE %s t SET %I=$2 FROM s WHERE %s RETURNING %s) SELECT jsonb_agg(to_jsonb(u)) FROM u',
                   v_pk, r.rel, r.col, v_lim, r.rel, r.col, v_join, v_tpk)
      INTO v_keys USING p_secondary, p_primary;
    IF v_keys IS NOT NULL THEN
      INSERT INTO merge_private.record_merge_staging(workspace_id, entity, primary_id, secondary_id, staged_by, moved)
      VALUES (v_ws, p_entity, p_primary, p_secondary, v_user,
              jsonb_build_object('op','bulk_update','table',r.rel::text,'column',r.col,'keys',v_keys));
      RETURN jsonb_array_length(v_keys);
    END IF;
  END LOOP;
  RETURN 0;
END $function$;

CREATE OR REPLACE FUNCTION merge_private.record_merge_stage_revert(p_entity text, p_primary uuid, p_secondary uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_user uuid := auth.uid(); s record; pk text[]; v_where text; n integer := 0;
BEGIN
  IF p_entity NOT IN ('contacts','companies','leads','deals') THEN RAISE EXCEPTION 'Cadastro inválido.' USING ERRCODE='22023'; END IF;
  FOR s IN SELECT * FROM merge_private.record_merge_staging
            WHERE entity=p_entity AND primary_id=p_primary AND secondary_id=p_secondary AND staged_by=v_user ORDER BY id DESC LOOP
    IF NOT public.record_merge_authorize(p_entity, s.workspace_id) THEN RAISE EXCEPTION 'Sem permissão para mesclar.' USING ERRCODE='42501'; END IF;
    SELECT array_agg(pa.attname::text ORDER BY pa.attnum) INTO pk FROM pg_index i
      JOIN pg_attribute pa ON pa.attrelid=i.indrelid AND pa.attnum = ANY(i.indkey)
     WHERE i.indrelid=(s.moved->>'table')::regclass AND i.indisprimary;
    v_where := (SELECT string_agg(format('t.%1$I = k.%1$I', x), ' AND ') FROM unnest(pk) x);
    EXECUTE format('UPDATE %s t SET %I=$2 FROM jsonb_populate_recordset(NULL::%s, $1) k WHERE %s AND t.%I=$3',
                   s.moved->>'table', s.moved->>'column', s.moved->>'table', v_where, s.moved->>'column')
      USING s.moved->'keys', p_secondary, p_primary;
    DELETE FROM merge_private.record_merge_staging WHERE id=s.id;
    n := n + jsonb_array_length(s.moved->'keys');
  END LOOP;
  RETURN n;
END $function$;

CREATE OR REPLACE FUNCTION public.record_merge_stage_chunk(p_entity text, p_primary uuid, p_secondary uuid, p_limit integer)
 RETURNS integer LANGUAGE sql SET search_path TO 'public'
AS $function$ SELECT merge_private.record_merge_stage_chunk(p_entity, p_primary, p_secondary, p_limit) $function$;
CREATE OR REPLACE FUNCTION public.record_merge_stage_revert(p_entity text, p_primary uuid, p_secondary uuid)
 RETURNS integer LANGUAGE sql SET search_path TO 'public'
AS $function$ SELECT merge_private.record_merge_stage_revert(p_entity, p_primary, p_secondary) $function$;

REVOKE ALL ON FUNCTION merge_private.record_merge_check_pair(text,uuid,uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION merge_private.record_merge_stage_chunk(text,uuid,uuid,integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION merge_private.record_merge_stage_revert(text,uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION merge_private.record_merge_stage_chunk(text,uuid,uuid,integer) TO authenticated;
GRANT EXECUTE ON FUNCTION merge_private.record_merge_stage_revert(text,uuid,uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.record_merge_stage_chunk(text,uuid,uuid,integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.record_merge_stage_revert(text,uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_merge_stage_chunk(text,uuid,uuid,integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_merge_stage_revert(text,uuid,uuid) TO authenticated;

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

  SELECT coalesce(jsonb_agg(s.moved ORDER BY s.id), '[]'::jsonb) INTO moved FROM merge_private.record_merge_staging s
   WHERE s.primary_id=p_primary AND s.secondary_id=p_secondary AND s.staged_by=v_user;
  SELECT coalesce(sum(jsonb_array_length(s.moved->'keys')),0) INTO v_total FROM merge_private.record_merge_staging s
   WHERE s.primary_id=p_primary AND s.secondary_id=p_secondary AND s.staged_by=v_user;
  DELETE FROM merge_private.record_merge_staging WHERE primary_id=p_primary AND secondary_id=p_secondary AND staged_by=v_user;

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
        v_done := false;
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