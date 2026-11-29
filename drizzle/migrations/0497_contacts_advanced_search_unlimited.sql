CREATE OR REPLACE FUNCTION public.contacts_advanced_search(
  p_workspace uuid,
  p_groups jsonb,
  p_groups_logic text DEFAULT 'or'
)
RETURNS SETOF public.contacts
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $function$
DECLARE
  ctx jsonb := public.work_access_context();
  rules jsonb;
  g jsonb;
  f jsonb;
  ent text;
  col text;
  ckey text;
  op text;
  a text;
  expr text;
  pred text;
  val text;
  cond text;
  f_sql text;
  g_sql text;
  all_sql text;
  terms text[];
  checked_ents text[] := ARRAY['contacts'];
  glogic text;
  flogic text;
  masked boolean;
  empty_term boolean;
BEGIN
  IF p_workspace IS NULL
     OR (ctx->>'workspace') IS NULL
     OR (ctx->>'actor') IS NULL
     OR (ctx->>'workspace')::uuid <> p_workspace THEN
    RAISE EXCEPTION 'Membro ativo e workspace selecionado são obrigatórios.' USING ERRCODE = '42501';
  END IF;

  PERFORM public.sales_area_authorize('techsales.contacts', 'view');

  IF p_groups_logic IS NULL OR p_groups_logic NOT IN ('and', 'or') THEN
    RAISE EXCEPTION 'Lógica de grupos inválida.' USING ERRCODE = '22023';
  END IF;
  glogic := CASE WHEN p_groups_logic = 'and' THEN ' AND ' ELSE ' OR ' END;

  IF jsonb_typeof(p_groups) IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_groups) NOT BETWEEN 1 AND 10 THEN
    RAISE EXCEPTION 'Grupos inválidos.' USING ERRCODE = '22023';
  END IF;

  rules := coalesce(public.shared_field_context() -> 'rules', '{}'::jsonb);

  FOR g IN SELECT value FROM jsonb_array_elements(p_groups) LOOP
    IF jsonb_typeof(g->'filters') IS DISTINCT FROM 'array'
       OR jsonb_array_length(g->'filters') NOT BETWEEN 1 AND 20 THEN
      RAISE EXCEPTION 'Filtros inválidos.' USING ERRCODE = '22023';
    END IF;
    flogic := CASE WHEN g->>'logic' = 'or' THEN ' OR ' ELSE ' AND ' END;
    g_sql := NULL;

    FOR f IN SELECT value FROM jsonb_array_elements(g->'filters') LOOP
      ent := coalesce(f->>'entity', 'contacts');
      IF ent NOT IN ('contacts', 'companies', 'leads', 'deals') THEN
        RAISE EXCEPTION 'Entidade não permitida.' USING ERRCODE = '22023';
      END IF;

      IF NOT (ent = ANY(checked_ents)) THEN
        PERFORM public.sales_area_authorize('techsales.' || ent, 'view');
        checked_ents := array_append(checked_ents, ent);
      END IF;

      op := f->>'op';
      IF op IS NULL OR op NOT IN ('eq', 'neq', 'ilike', 'not_ilike', 'gte', 'lte', 'is_null', 'is_not_null') THEN
        RAISE EXCEPTION 'Operador não permitido.' USING ERRCODE = '22023';
      END IF;

      ckey := f->>'custom_key';
      col := f->>'column';
      a := CASE WHEN ent = 'contacts' THEN 'b' ELSE 'r' END;

      IF ckey IS NOT NULL THEN
        IF ckey !~* '^[a-z0-9_]{1,60}$' THEN
          RAISE EXCEPTION 'Campo personalizado inválido.' USING ERRCODE = '22023';
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM public.custom_properties cp
          WHERE cp.workspace_id = p_workspace
            AND cp.entity = ent
            AND cp.key = ckey
            AND cp.enabled = true
        ) THEN
          RAISE EXCEPTION 'Campo personalizado não permitido.' USING ERRCODE = '22023';
        END IF;
        expr := format('%s.custom_fields->>%L', a, ckey);
      ELSE
        IF col IS NULL
           OR col ~ '^(id|owner_id|workspace_id|deleted_at|portal_token|hs_raw|external_ids|custom_fields|import_batch_id|sync_state_id)$'
           OR col ~ '_digits$'
           OR col ~* '(token|secret|password|hash)'
           OR col ~ '^(hs_|hubspot_)'
           OR NOT EXISTS (
             SELECT 1 FROM pg_attribute pa
             WHERE pa.attrelid = ('public.' || ent)::regclass
               AND pa.attname = col AND pa.attnum > 0 AND NOT pa.attisdropped
           ) THEN
          RAISE EXCEPTION 'Campo não permitido.' USING ERRCODE = '22023';
        END IF;

        masked := CASE
          WHEN ent = 'contacts' AND col = 'email' THEN
            coalesce((rules->'techsales.contacts'->>'email') IN ('hidden', 'masked'), false)
          WHEN ent = 'contacts' AND col = 'phone' THEN
            coalesce((rules->'techsales.contacts'->>'phone') IN ('hidden', 'masked'), false)
          WHEN ent = 'contacts' AND col = 'mobile_phone' THEN
            coalesce((rules->'techsales.contacts'->>'mobile_phone') IN ('hidden', 'masked'), false)
          WHEN ent = 'contacts' AND col = 'whatsapp_e164' THEN
            coalesce((rules->'techsales.contacts'->>'phone') IN ('hidden', 'masked'), false)
            OR coalesce((rules->'techsales.contacts'->>'mobile_phone') IN ('hidden', 'masked'), false)
          WHEN ent = 'leads' AND col = 'score' THEN
            coalesce((rules->'techsales.leads'->>'score') IN ('hidden', 'masked'), false)
          WHEN ent = 'deals' AND col = 'value' THEN
            coalesce((rules->'techsales.deals'->>'value') IN ('hidden', 'masked'), false)
          ELSE false
        END;

        IF masked THEN
          expr := CASE
            WHEN ent = 'leads' AND col = 'score' THEN 'NULL::integer'
            WHEN ent = 'deals' AND col = 'value' THEN 'NULL::numeric'
            ELSE 'NULL::text'
          END;
        ELSE
          expr := format('%s.%I', a, col);
        END IF;
      END IF;

      val := coalesce(f->>'value', '');
      IF length(val) > 200 THEN
        RAISE EXCEPTION 'Valor muito longo.' USING ERRCODE = '22023';
      END IF;
      IF op IN ('eq', 'neq', 'gte', 'lte') AND btrim(val) = '' THEN
        RAISE EXCEPTION 'Valor obrigatório para o filtro.' USING ERRCODE = '22023';
      END IF;

      terms := ARRAY(SELECT jsonb_array_elements_text(coalesce(f->'terms', '[]'::jsonb)));
      IF coalesce(array_length(terms, 1), 0) > 20 THEN
        RAISE EXCEPTION 'Termos demais.' USING ERRCODE = '22023';
      END IF;
      IF op IN ('ilike', 'not_ilike') THEN
        IF coalesce(array_length(terms, 1), 0) = 0 THEN
          RAISE EXCEPTION 'Filtro sem termos.' USING ERRCODE = '22023';
        END IF;
        SELECT EXISTS (SELECT 1 FROM unnest(terms) t WHERE btrim(coalesce(t, '')) = '' OR length(t) > 100)
          INTO empty_term;
        IF empty_term THEN
          RAISE EXCEPTION 'Termo de filtro inválido.' USING ERRCODE = '22023';
        END IF;
      END IF;

      pred := CASE op
        WHEN 'is_null' THEN format('%s IS NULL', expr)
        WHEN 'is_not_null' THEN format('%s IS NOT NULL', expr)
        WHEN 'eq' THEN format('%s = %L', expr, val)
        WHEN 'gte' THEN format('%s >= %L', expr, val)
        WHEN 'lte' THEN format('%s <= %L', expr, val)
        WHEN 'neq' THEN format('(%s IS NULL OR %s <> %L)', expr, expr, val)
        WHEN 'ilike' THEN '(' || (SELECT string_agg(format('%s::text ILIKE %L', expr, '%' || x || '%'), ' OR ') FROM unnest(terms) x) || ')'
        ELSE '(' || (SELECT string_agg(format('(%s IS NULL OR %s::text NOT ILIKE %L)', expr, expr, '%' || x || '%'), ' AND ') FROM unnest(terms) x) || ')'
      END;

      IF ent = 'contacts' THEN
        f_sql := pred;
      ELSE
        cond := CASE ent
          WHEN 'companies' THEN 'r.id = b.company_id'
          WHEN 'deals' THEN 'r.primary_contact_id = b.id'
          WHEN 'leads' THEN 'r.converted_contact_id = b.id'
        END;
        f_sql := format(
          'EXISTS (SELECT 1 FROM public.%I r WHERE r.workspace_id = $1 AND r.deleted_at IS NULL AND %s AND %s)',
          ent, cond, pred
        );
        IF ent = 'deals' THEN
          f_sql := format(
            '(%s OR EXISTS (SELECT 1 FROM public.deal_contacts dc JOIN public.deals r ON r.id = dc.deal_id WHERE dc.contact_id = b.id AND r.workspace_id = $1 AND r.deleted_at IS NULL AND %s))',
            f_sql, pred
          );
        END IF;
      END IF;

      g_sql := CASE WHEN g_sql IS NULL THEN f_sql ELSE g_sql || flogic || f_sql END;
    END LOOP;

    all_sql := CASE WHEN all_sql IS NULL THEN '(' || g_sql || ')' ELSE all_sql || glogic || '(' || g_sql || ')' END;
  END LOOP;

  RETURN QUERY EXECUTE format(
    'SELECT b.* FROM public.contacts b WHERE b.workspace_id = $1 AND b.deleted_at IS NULL AND (%s)',
    all_sql
  ) USING p_workspace;
END
$function$;

REVOKE ALL ON FUNCTION public.contacts_advanced_search(uuid, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.contacts_advanced_search(uuid, jsonb, text) TO authenticated;

CREATE INDEX IF NOT EXISTS contacts_ws_whatsapp_present_idx
  ON public.contacts (workspace_id, created_at DESC)
  WHERE deleted_at IS NULL AND audience = 'sales' AND whatsapp_e164 IS NOT NULL;

CREATE INDEX IF NOT EXISTS deal_contacts_contact_id_idx
  ON public.deal_contacts (contact_id, deal_id);

CREATE INDEX IF NOT EXISTS deals_ws_primary_contact_idx
  ON public.deals (workspace_id, primary_contact_id)
  WHERE deleted_at IS NULL AND primary_contact_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS leads_ws_converted_contact_idx
  ON public.leads (workspace_id, converted_contact_id)
  WHERE deleted_at IS NULL AND converted_contact_id IS NOT NULL;