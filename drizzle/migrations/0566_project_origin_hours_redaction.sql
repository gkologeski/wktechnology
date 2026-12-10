-- Redact the privileged legacy total. No business rows, ACLs or RLS policies change.
-- Hours are supplied separately by project_operational_hours as the caller.
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid='public.project_delivery_origin(uuid)'::regprocedure
  AND prosecdef AND provolatile='s' AND md5(prosrc)='f0e0f3b1a5ed48b32648ceb573489172') THEN
  RAISE EXCEPTION 'Unexpected project origin definition; review before redacting legacy total.';
 END IF;
END $$;

CREATE OR REPLACE FUNCTION public.project_delivery_origin(p_project uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE p record; v_deals jsonb; v_reviews jsonb; v_line jsonb; v_primary_visible boolean; v_deal_company uuid; v_seconds numeric;
BEGIN
  IF NOT public.project_visible_to_current_user(p_project) THEN
    RAISE EXCEPTION 'Projeto não encontrado ou sem acesso.' USING ERRCODE = '42501';
  END IF;
  SELECT x.* INTO p FROM public.projects x WHERE x.id = p_project;
  v_primary_visible := p.deal_id IS NOT NULL AND public.deal_visible_to_current_user(p.deal_id);
  SELECT coalesce(jsonb_agg(CASE WHEN s.visible THEN jsonb_build_object('visible', true, 'id', dl.id, 'name', dl.name, 'link', s.link,
             'group_key', s.group_key, 'stage_type', public.deal_stage_type(dl.pipeline_id, dl.stage_id, dl.stage::text), 'closed_at', dl.closed_at)
           ELSE jsonb_build_object('visible', false, 'link', s.link) END ORDER BY s.link DESC), '[]')
    INTO v_deals
    FROM (SELECT p.deal_id AS deal_id, 'primary'::text AS link, p.delivery_group_key AS group_key, v_primary_visible AS visible WHERE p.deal_id IS NOT NULL
          UNION ALL
          SELECT l.deal_id, 'consolidated', l.delivery_group_key, public.deal_visible_to_current_user(l.deal_id)
            FROM public.project_deal_links l WHERE l.project_id = p_project) s
    JOIN public.deals dl ON dl.id = s.deal_id;
  IF v_primary_visible AND p.source_line_item_id IS NOT NULL THEN
    SELECT jsonb_build_object('id', li.id, 'name', li.name, 'quantity', li.quantity, 'unit', li.unit) INTO v_line
      FROM public.deal_line_items li WHERE li.id = p.source_line_item_id;
  END IF;
  IF v_primary_visible THEN SELECT company_id INTO v_deal_company FROM public.deals WHERE id = p.deal_id; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'created_at', e.created_at) ORDER BY e.created_at DESC), '[]')
    INTO v_reviews FROM public.deal_delivery_events e
   WHERE e.needs_review AND e.resolved_at IS NULL AND (e.project_id = p_project OR (v_primary_visible AND e.deal_id = p.deal_id AND e.project_id IS NULL));
  v_seconds := NULL; -- Hours require the separate SECURITY INVOKER operational query.
  RETURN jsonb_build_object(
    'id', p.id, 'origin', p.origin,
    'imported_from', to_jsonb(array_remove(ARRAY[CASE WHEN p.metadata ? 'clockify' THEN 'clockify' END,
                                                CASE WHEN p.metadata ? 'jibble' THEN 'jibble' END], NULL)),
    'company', (SELECT jsonb_build_object('id', c.id, 'name', c.name) FROM public.companies c WHERE c.id = p.company_id),
    'contact', (SELECT jsonb_build_object('id', c.id, 'name', btrim(coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, '')))
                  FROM public.contacts c WHERE c.id = p.client_contact_id),
    'assigned', (SELECT jsonb_build_object('id', pr.id, 'name', pr.full_name) FROM public.profiles pr WHERE pr.id = p.assigned_to),
    'contract_id', p.contract_id, 'service_id', p.service_id, 'group_key', p.delivery_group_key,
    'source_line_item', v_line, 'deals', v_deals, 'reviews', v_reviews, 'logged_seconds', v_seconds,
    'pending', to_jsonb(array_remove(ARRAY[
      CASE WHEN p.assigned_to IS NULL THEN 'no_operational_owner' END,
      CASE WHEN p.company_id IS NULL THEN 'project_without_company' END,
      CASE WHEN v_deal_company IS NOT NULL AND p.company_id IS NOT NULL AND v_deal_company <> p.company_id THEN 'company_mismatch' END,
      CASE WHEN p.deal_id IS NOT NULL AND p.contract_id IS NULL THEN 'no_contract' END,
      CASE WHEN p.deal_id IS NOT NULL AND p.planned_hours IS NULL THEN 'planned_hours_missing' END], NULL)),
    'can', jsonb_build_object('edit', NOT public.is_read_only_view() AND public.project_editable_by_current_user(p_project)));
END $$;

NOTIFY pgrst, 'reload schema';
