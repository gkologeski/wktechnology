ALTER TABLE public.contacts  ADD COLUMN IF NOT EXISTS merged_into_id uuid;
ALTER TABLE public.companies ADD COLUMN IF NOT EXISTS merged_into_id uuid;
ALTER TABLE public.leads     ADD COLUMN IF NOT EXISTS merged_into_id uuid;
ALTER TABLE public.deals     ADD COLUMN IF NOT EXISTS merged_into_id uuid;

INSERT INTO public.permissions(key, module, resource, action, scope, label_pt, description, is_system)
SELECT 'techsales.'||r||'.merge.workspace','techsales',r,'merge','workspace','Mesclar '||l,
       'Mesclar registros semelhantes; move vínculos para o principal e permite desfazer por 30 dias.', true
FROM (VALUES ('contacts','Contatos'),('companies','Empresas'),('leads','Leads'),('deals','Negócios')) v(r,l)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE public.record_merges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  entity text NOT NULL CHECK (entity IN ('contacts','companies','leads','deals')),
  primary_id uuid NOT NULL,
  secondary_id uuid NOT NULL,
  field_choices jsonb NOT NULL DEFAULT '{}'::jsonb,
  primary_before jsonb NOT NULL,
  moved_refs jsonb NOT NULL DEFAULT '[]'::jsonb,
  merged_by uuid NOT NULL,
  merged_at timestamptz NOT NULL DEFAULT now(),
  undone_at timestamptz,
  undone_by uuid
);
GRANT SELECT ON public.record_merges TO authenticated;
ALTER TABLE public.record_merges ENABLE ROW LEVEL SECURITY;
CREATE INDEX record_merges_ws_entity_idx ON public.record_merges(workspace_id, entity, merged_at DESC);
CREATE INDEX record_merges_primary_idx ON public.record_merges(primary_id);
CREATE POLICY record_merges_select ON public.record_merges FOR SELECT TO authenticated
  USING (workspace_id IN (SELECT wm.workspace_id FROM public.workspace_members wm
                           WHERE wm.user_id = (SELECT auth.uid()) AND wm.status = 'active'));

CREATE OR REPLACE FUNCTION public.record_merge_authorize(p_entity text, p_ws uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_user uuid := auth.uid();
BEGIN
  IF v_user IS NULL OR p_entity NOT IN ('contacts','companies','leads','deals') THEN RETURN false; END IF;
  IF public.is_read_only_view() THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.workspace_members WHERE workspace_id=p_ws AND user_id=v_user AND status='active') THEN RETURN false; END IF;
  IF public.is_workspace_admin(p_ws, v_user) THEN RETURN true; END IF;
  RETURN EXISTS (SELECT 1 FROM public.user_effective_permissions(v_user, p_ws) k
                  WHERE k = 'techsales.'||p_entity||'.merge.workspace');
END $$;
REVOKE ALL ON FUNCTION public.record_merge_authorize(text, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.record_merge_authorize(text, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.record_merge_can(p_entity text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT public.record_merge_authorize(p_entity,
    (SELECT active_workspace_id FROM public.profiles WHERE id = auth.uid()))
$$;
REVOKE ALL ON FUNCTION public.record_merge_can(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.record_merge_can(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.record_merge_refs(p_entity text)
RETURNS TABLE(rel regclass, col text, pk text[]) LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT c.conrelid::regclass, a.attname::text,
         (SELECT array_agg(pa.attname::text ORDER BY pa.attnum) FROM pg_index i
            JOIN pg_attribute pa ON pa.attrelid=i.indrelid AND pa.attnum = ANY(i.indkey)
           WHERE i.indrelid=c.conrelid AND i.indisprimary)
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1]
   WHERE c.contype='f' AND c.confrelid=('public.'||p_entity)::regclass AND array_length(c.conkey,1)=1
     AND c.conrelid <> 'public.record_merges'::regclass
$$;
REVOKE ALL ON FUNCTION public.record_merge_refs(text) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.record_merge_preview(p_entity text, p_primary uuid, p_secondary uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_ws uuid; v_ws2 uuid; r record; n bigint; out jsonb := '[]'::jsonb;
BEGIN
  IF p_entity NOT IN ('contacts','companies','leads','deals') THEN RAISE EXCEPTION 'Cadastro inválido.' USING ERRCODE='22023'; END IF;
  EXECUTE format('SELECT workspace_id FROM public.%I WHERE id=$1', p_entity) INTO v_ws USING p_primary;
  EXECUTE format('SELECT workspace_id FROM public.%I WHERE id=$1', p_entity) INTO v_ws2 USING p_secondary;
  IF v_ws IS NULL OR v_ws IS DISTINCT FROM v_ws2 OR NOT public.record_merge_authorize(p_entity, v_ws) THEN
    RAISE EXCEPTION 'Sem permissão para mesclar estes registros.' USING ERRCODE='42501'; END IF;
  FOR r IN SELECT * FROM public.record_merge_refs(p_entity) LOOP
    EXECUTE format('SELECT count(*) FROM %s WHERE %I=$1', r.rel, r.col) INTO n USING p_secondary;
    IF n > 0 THEN out := out || jsonb_build_object('table', r.rel::text, 'column', r.col, 'count', n); END IF;
  END LOOP;
  RETURN out;
END $$;
REVOKE ALL ON FUNCTION public.record_merge_preview(text, uuid, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.record_merge_preview(text, uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.record_merge_apply(p_entity text, p_primary uuid, p_secondary uuid, p_fields text[])
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_user uuid := auth.uid(); v_ws uuid; v_ws2 uuid; v_before jsonb; v_sec jsonb;
  r record; row_rec record; moved jsonb := '[]'::jsonb; f text; v_id uuid; v_where text; pkv jsonb;
  v_test_p boolean; v_test_s boolean; v_stage_p text; v_stage_s text;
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

  FOREACH f IN ARRAY coalesce(p_fields, '{}') LOOP
    IF f IN ('id','workspace_id','created_at','updated_at','deleted_at','merged_into_id','created_by','owner_id')
       OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=p_entity AND column_name=f) THEN
      RAISE EXCEPTION 'Campo não pode ser mesclado: %', f USING ERRCODE='22023'; END IF;
    EXECUTE format('UPDATE public.%1$I SET %2$I = (SELECT %2$I FROM public.%1$I WHERE id=$2) WHERE id=$1', p_entity, f) USING p_primary, p_secondary;
  END LOOP;

  FOR r IN SELECT * FROM public.record_merge_refs(p_entity) LOOP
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
    END LOOP;
  END LOOP;

  EXECUTE format('UPDATE public.%I SET deleted_at=now(), merged_into_id=$2 WHERE id=$1', p_entity) USING p_secondary, p_primary;

  INSERT INTO public.record_merges(workspace_id, entity, primary_id, secondary_id, field_choices, primary_before, moved_refs, merged_by)
  VALUES (v_ws, p_entity, p_primary, p_secondary, to_jsonb(coalesce(p_fields,'{}')), v_before, moved, v_user)
  RETURNING id INTO v_id;

  INSERT INTO public.access_audit_log(workspace_id, actor_id, action, entity_type, entity_id, details)
  SELECT v_ws, v_user, 'record_merged', p_entity, p_primary,
         jsonb_build_object('merge_id', v_id, 'secondary_id', p_secondary, 'moved', jsonb_array_length(moved));
  RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public.record_merge_apply(text, uuid, uuid, text[]) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.record_merge_apply(text, uuid, uuid, text[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.record_merge_undo(p_merge uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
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
    IF e->>'op' = 'delete' THEN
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
END $$;
REVOKE ALL ON FUNCTION public.record_merge_undo(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.record_merge_undo(uuid) TO authenticated;