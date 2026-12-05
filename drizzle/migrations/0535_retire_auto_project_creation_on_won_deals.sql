-- Retira a criação automática de projetos quando um negócio é marcado como Ganho.
-- Outsourcing (vários negócios por empresa), Fábrica/Consultoria (complemento em projeto existente)
-- e Hunting (entrega no TechHire) não devem gerar projetos automaticamente.
-- Vínculo manual (deal_delivery_link_core) e eventos de revisão permanecem intactos.

-- 1. Desligar política de criação automática onde estiver ativa e auditar a mudança.
WITH prev AS (
  SELECT workspace_id, enabled, activated_at, allow_groups, origins,
         project_creator_id, default_operational_owner_id
    FROM public.deal_delivery_policies
   WHERE enabled = true
),
upd AS (
  UPDATE public.deal_delivery_policies p
     SET enabled = false,
         updated_at = now()
    FROM prev
   WHERE p.workspace_id = prev.workspace_id
  RETURNING p.workspace_id, p.activated_at, p.allow_groups, p.origins,
            p.project_creator_id, p.default_operational_owner_id
)
INSERT INTO public.deal_delivery_events (workspace_id, kind, actor, before, after, note)
SELECT prev.workspace_id,
       'policy_changed',
       NULL,
       jsonb_build_object(
         'enabled', prev.enabled,
         'activated_at', prev.activated_at,
         'allow_groups', prev.allow_groups,
         'origins', prev.origins,
         'project_creator_id', prev.project_creator_id,
         'default_operational_owner_id', prev.default_operational_owner_id
       ),
       jsonb_build_object(
         'enabled', false,
         'activated_at', upd.activated_at,
         'allow_groups', upd.allow_groups,
         'origins', upd.origins,
         'project_creator_id', upd.project_creator_id,
         'default_operational_owner_id', upd.default_operational_owner_id
       ),
       'Criação automática de projetos em negócios ganhos desativada.'
  FROM prev
  JOIN upd ON upd.workspace_id = prev.workspace_id;

-- 2. Cancelar qualquer job pendente ou com falha na fila de entrega automática.
UPDATE public.deal_delivery_jobs
   SET status = 'cancelled',
       skip_reason = 'auto_creation_retired',
       lease_until = NULL,
       lease_token = NULL,
       finished_at = now(),
       updated_at = now()
 WHERE status IN ('pending', 'failed');

-- 3. Gatilho de mudança de negócio: não enfileira mais projetos ao entrar em ganho;
--    preserva revisões quando negócio vinculado sai de ganho ou muda de empresa.
CREATE OR REPLACE FUNCTION public.deal_delivery_on_deal_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_new text; v_old text; v_links boolean;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.stage IS NOT DISTINCT FROM OLD.stage AND NEW.stage_id IS NOT DISTINCT FROM OLD.stage_id
       AND NEW.pipeline_id IS NOT DISTINCT FROM OLD.pipeline_id AND NEW.deleted_at IS NOT DISTINCT FROM OLD.deleted_at
       AND NEW.company_id IS NOT DISTINCT FROM OLD.company_id THEN
      RETURN NULL;
    END IF;
  END IF;
  -- Registros do papel de teste (Ver como) nunca geram entrega nem revisão.
  IF public.is_test_record(NEW.id) THEN RETURN NULL; END IF;
  v_new := CASE WHEN NEW.deleted_at IS NULL THEN public.deal_stage_type(NEW.pipeline_id, NEW.stage_id, NEW.stage::text) ELSE 'deleted' END;
  IF TG_OP = 'UPDATE' THEN
    v_old := CASE WHEN OLD.deleted_at IS NULL THEN public.deal_stage_type(OLD.pipeline_id, OLD.stage_id, OLD.stage::text) ELSE 'deleted' END;
  END IF;

  -- Criação automática ao ganhar negócio foi desativada (05/12/2026):
  -- nenhum job é enfileirado em deal_delivery_jobs quando v_new = 'won'.

  IF TG_OP = 'UPDATE' THEN
    v_links := EXISTS (SELECT 1 FROM public.projects p WHERE p.deal_id = NEW.id)
            OR EXISTS (SELECT 1 FROM public.project_deal_links l WHERE l.deal_id = NEW.id);
    IF v_old = 'won' AND v_new <> 'won' THEN
      UPDATE public.deal_delivery_jobs SET status = 'cancelled', skip_reason = 'deal_left_won', finished_at = now(), updated_at = now()
       WHERE deal_id = NEW.id AND status IN ('pending','failed');
      IF v_links AND NOT EXISTS (SELECT 1 FROM public.deal_delivery_events e WHERE e.deal_id = NEW.id
                                    AND e.kind = 'review_deal_left_won' AND e.resolved_at IS NULL) THEN
        INSERT INTO public.deal_delivery_events (workspace_id, deal_id, kind, actor, before, after, needs_review)
        VALUES (NEW.workspace_id, NEW.id, 'review_deal_left_won', auth.uid(), jsonb_build_object('stage_type', v_old),
                jsonb_build_object('stage_type', v_new, 'stage', NEW.stage, 'stage_id', NEW.stage_id), true);
      END IF;
    END IF;
    IF NEW.company_id IS DISTINCT FROM OLD.company_id AND v_links THEN
      INSERT INTO public.deal_delivery_events (workspace_id, deal_id, kind, actor, before, after, needs_review)
      VALUES (NEW.workspace_id, NEW.id, 'review_company_changed', auth.uid(),
              jsonb_build_object('company_id', OLD.company_id), jsonb_build_object('company_id', NEW.company_id), true);
    END IF;
  END IF;
  RETURN NULL;
END $function$;

-- 4. Fila de jobs: defesa em profundidade retorna skipped sem criar projeto.
CREATE OR REPLACE FUNCTION public.deal_delivery_process_job(p_job uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE j record; d record;
BEGIN
  SELECT * INTO j FROM public.deal_delivery_jobs WHERE id = p_job;
  IF NOT FOUND THEN RAISE EXCEPTION 'Evento não encontrado.'; END IF;
  SELECT x.id, x.workspace_id, x.deleted_at INTO d FROM public.deals x WHERE x.id = j.deal_id;
  IF NOT FOUND OR d.workspace_id <> j.workspace_id THEN
    RAISE EXCEPTION 'O negócio do evento não pertence ao workspace do evento.';
  END IF;
  IF d.deleted_at IS NOT NULL THEN
    RETURN jsonb_build_object('job_status', 'skipped', 'reason', 'deal_deleted');
  END IF;
  RETURN jsonb_build_object('job_status', 'skipped', 'reason', 'auto_creation_retired');
END $function$;

-- 5. Ação de workflow ensure_deal_delivery: preserva checagens de sessão/workspace e retorna skipped.
CREATE OR REPLACE FUNCTION public.deal_delivery_workflow_ensure(p_deal uuid, p_workspace uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE d record;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Sem permissão.' USING ERRCODE = '42501'; END IF;
  SELECT x.id, x.workspace_id, x.deleted_at INTO d FROM public.deals x WHERE x.id = p_deal;
  IF NOT FOUND OR d.workspace_id IS DISTINCT FROM p_workspace OR d.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'O negócio não pertence ao workspace do fluxo.' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object('job_status', 'skipped', 'reason', 'auto_creation_retired', 'results', '[]'::jsonb);
END $function$;

-- 6. Núcleo de provisionamento: bloqueia origens automáticas; mantém criação manual/histórico explícita.
CREATE OR REPLACE FUNCTION public.deal_delivery_ensure_internal(p_deal uuid, p_origin text, p_creator uuid, p_audit_actor uuid, p_job uuid, p_operational_owner uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  d record; pol record; g record;
  v_creator uuid; v_owner uuid; v_explicit boolean; v_company uuid; v_contact uuid;
  v_contracts uuid[]; v_contract uuid; v_role public.contract_role := 'provider';
  v_services uuid[]; v_service uuid; v_line uuid; v_hours numeric; v_recurring boolean; v_lines jsonb;
  v_proj uuid; v_name text; v_results jsonb := '[]'::jsonb;
BEGIN
  IF coalesce(p_origin, '') NOT IN ('manual', 'history') THEN
    RETURN jsonb_build_object(
      'deal_id', p_deal,
      'job_status', 'skipped',
      'reason', 'auto_creation_retired',
      'results', '[]'::jsonb
    );
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('deal_delivery'), hashtext(p_deal::text));
  SELECT x.id, x.workspace_id, x.name, x.description, x.company_id, x.primary_contact_id, x.deleted_at
    INTO d FROM public.deals x WHERE x.id = p_deal;
  IF NOT FOUND OR d.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Negócio não encontrado ou excluído.' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO pol FROM public.deal_delivery_policies WHERE workspace_id = d.workspace_id;
  v_creator := coalesce(p_creator, pol.project_creator_id);
  IF NOT public.deal_delivery_is_active_member(d.workspace_id, v_creator) THEN
    RAISE EXCEPTION 'O criador dos projetos não é membro ativo do workspace. Revise a política de entrega.' USING ERRCODE = '22023';
  END IF;
  v_owner := coalesce(p_operational_owner, pol.default_operational_owner_id);
  IF v_owner IS NOT NULL AND NOT public.deal_delivery_is_active_member(d.workspace_id, v_owner) THEN v_owner := NULL; END IF;

  IF NOT work_project_delivery_delegate(d.workspace_id,v_creator,v_owner,p_deal) THEN RAISE EXCEPTION 'O criador configurado não possui permissão para o negócio, criação ou atribuição do projeto.' USING ERRCODE='42501';END IF;
  v_explicit := coalesce(pol.allow_groups, true) AND EXISTS (
    SELECT 1 FROM public.deal_delivery_items i JOIN public.deal_line_items li ON li.id = i.line_item_id AND li.deal_id = p_deal
     WHERE i.deal_id = p_deal AND i.group_key <> 'none');
  SELECT c.id INTO v_company FROM public.companies c
   WHERE c.id = d.company_id AND c.workspace_id = d.workspace_id AND c.deleted_at IS NULL;
  SELECT c.id INTO v_contact FROM public.contacts c
   WHERE c.id = d.primary_contact_id AND c.workspace_id = d.workspace_id AND c.deleted_at IS NULL;
  -- Contrato só quando há exatamente um contrato principal coerente (mesmo workspace e mesma empresa); nunca "o primeiro".
  SELECT array_agg(c.id ORDER BY c.id) INTO v_contracts FROM public.contracts c
   WHERE c.deal_id = p_deal AND c.workspace_id = d.workspace_id AND c.document_kind <> 'amendment'
     AND (c.counterparty_company_id IS NULL OR v_company IS NULL OR c.counterparty_company_id = v_company)
     AND (c.role::text='provider' OR NOT EXISTS(SELECT 1 FROM public.hiring_workspace_settings WHERE workspace_id=d.workspace_id AND signature_gate_enabled));
  IF coalesce(cardinality(v_contracts), 0) = 1 THEN
    v_contract := v_contracts[1];
    SELECT c.role INTO v_role FROM public.contracts c WHERE c.id = v_contract;
  END IF;

  IF EXISTS(SELECT 1 FROM public.hiring_workspace_settings WHERE workspace_id=d.workspace_id AND signature_gate_enabled) THEN
    SELECT c.id INTO v_proj FROM public.hiring_commercial_contracts x JOIN public.contracts c ON c.id=x.contract_id AND c.workspace_id=x.workspace_id WHERE x.deal_id=p_deal AND x.workspace_id=d.workspace_id AND c.deal_id=p_deal AND c.role::text='provider' AND c.counterparty_company_id=v_company;
    IF v_proj IS NOT NULL THEN v_contract:=v_proj;v_role:='provider';END IF;
  END IF;

  FOR g IN
    SELECT s.key, s.label, s.items FROM (
      SELECT i.group_key AS key, max(i.group_label) AS label,
             array_agg(li.id ORDER BY li.position, li.created_at) AS items
        FROM public.deal_delivery_items i JOIN public.deal_line_items li ON li.id = i.line_item_id AND li.deal_id = p_deal
       WHERE v_explicit AND i.deal_id = p_deal AND i.group_key <> 'none'
       GROUP BY i.group_key
      UNION ALL
      SELECT 'default', NULL::text,
             coalesce((SELECT array_agg(li.id ORDER BY li.position, li.created_at) FROM public.deal_line_items li
                        WHERE li.deal_id = p_deal
                          AND NOT EXISTS (SELECT 1 FROM public.deal_delivery_items i
                                           WHERE i.line_item_id = li.id AND i.group_key = 'none')), '{}'::uuid[])
       WHERE NOT v_explicit) s
    ORDER BY s.key
  LOOP
    IF coalesce(cardinality(g.items),0)>0 AND EXISTS(SELECT 1 FROM public.hiring_workspace_settings WHERE workspace_id=d.workspace_id AND signature_gate_enabled) THEN
      g.items:=ARRAY(SELECT li.id FROM public.deal_line_items li LEFT JOIN public.service_catalog sc ON sc.id=li.service_catalog_id AND sc.workspace_id=li.workspace_id WHERE li.id=ANY(g.items) AND li.workspace_id=d.workspace_id AND NOT coalesce(sc.staffing_kind='hunting' OR (sc.staffing_kind IS NULL AND lower(sc.name) LIKE '%hunting%'),false));
      IF cardinality(g.items)=0 THEN
        v_results:=v_results||jsonb_build_array(jsonb_build_object('group',g.key,'action','skipped','reason','Hunting não provisiona projeto de horas automaticamente'));CONTINUE;
      END IF;
    END IF;

    v_proj := NULL;
    SELECT p.id INTO v_proj FROM public.projects p WHERE p.deal_id = p_deal AND p.delivery_group_key = g.key;
    IF v_proj IS NULL THEN
      SELECT l.project_id INTO v_proj FROM public.project_deal_links l WHERE l.deal_id = p_deal AND l.delivery_group_key = g.key;
    END IF;
    IF v_proj IS NOT NULL THEN
      v_results := v_results || jsonb_build_array(jsonb_build_object('group', g.key, 'project_id', v_proj, 'action', 'existing'));
      CONTINUE;
    END IF;
    v_services := ARRAY(SELECT s.id FROM public.services s
                         WHERE v_contract IS NOT NULL AND s.contract_id = v_contract AND s.workspace_id = d.workspace_id
                           AND s.source_deal_line_item_id = ANY (g.items));
    v_service := CASE WHEN cardinality(v_services) = 1 THEN v_services[1] END;
    v_line := CASE WHEN cardinality(g.items) = 1 THEN g.items[1] END;
    SELECT sum(li.quantity) FILTER (WHERE li.unit = 'hour' AND li.cadence IS NULL),
           coalesce(bool_or(li.unit = 'hour' AND li.cadence IS NOT NULL), false),
           coalesce(jsonb_agg(jsonb_build_object('id', li.id, 'name', li.name, 'quantity', li.quantity, 'unit', li.unit,
                    'cadence', li.cadence, 'service_catalog_id', li.service_catalog_id) ORDER BY li.position, li.created_at), '[]'::jsonb)
      INTO v_hours, v_recurring, v_lines
      FROM public.deal_line_items li WHERE li.id = ANY (g.items);
    IF v_recurring THEN v_hours := NULL; END IF;
    v_name := left(d.name || CASE WHEN g.key <> 'default' THEN ' · ' || coalesce(nullif(btrim(g.label), ''), g.key) ELSE '' END, 200);

    INSERT INTO public.projects (workspace_id, owner_id, name, description, status, role, company_id, client_contact_id,
      contract_id, service_id, deal_id, delivery_group_key, source_line_item_id, origin, planned_hours, assigned_to, metadata)
    VALUES (d.workspace_id, v_creator, v_name, d.description, 'planning', v_role, v_company, v_contact,
      v_contract, v_service, p_deal, g.key, v_line,
      CASE p_origin WHEN 'manual' THEN 'deal_manual' WHEN 'history' THEN 'deal_history' ELSE 'deal_auto' END,
      v_hours, coalesce(v_owner, v_creator),
      jsonb_build_object('delivery', jsonb_build_object(
        'deal_id', p_deal, 'group_key', g.key, 'group_label', g.label, 'origin', p_origin, 'job_id', p_job,
        'line_items', v_lines, 'contracts_found', coalesce(cardinality(v_contracts), 0),
        'operational_owner_defined', v_owner IS NOT NULL, 'created_at', now())))
    RETURNING id INTO v_proj;
    -- Responsável operacional indefinido fica vazio (pendência visível); nunca herda o vendedor.
    IF v_owner IS NULL THEN
      UPDATE public.projects SET assigned_to = NULL WHERE id = v_proj;
    END IF;
    INSERT INTO public.deal_delivery_events (workspace_id, deal_id, project_id, kind, origin, actor, job_id, after)
    VALUES (d.workspace_id, p_deal, v_proj, 'project_created', p_origin, p_audit_actor, p_job,
            jsonb_build_object('deal_id', p_deal, 'group_key', g.key, 'company_id', v_company, 'contract_id', v_contract,
                               'service_id', v_service, 'source_line_item_id', v_line));
    v_results := v_results || jsonb_build_array(jsonb_build_object('group', g.key, 'project_id', v_proj, 'action', 'created'));
  END LOOP;
  RETURN jsonb_build_object('deal_id', p_deal, 'results', v_results);
END $function$;

-- 7. Salvar política: recusa religar criação automática (enabled = true).
CREATE OR REPLACE FUNCTION public.deal_delivery_policy_save(p_ws uuid, p_enabled boolean, p_allow_groups boolean, p_origins jsonb, p_creator uuid, p_default_owner uuid, p_reset_activation boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_prev record; v_origins jsonb; v_activated timestamptz;
BEGIN
IF auth.uid() IS NOT NULL THEN PERFORM work_area_authorize('techprojects.delivery','manage');IF p_ws IS DISTINCT FROM (work_access_context()->>'workspace')::uuid THEN RAISE EXCEPTION 'Workspace inválido.' USING ERRCODE='42501';END IF;ELSIF coalesce(auth.role(),'')<>'service_role' AND session_user NOT IN('postgres','supabase_admin') THEN RAISE EXCEPTION 'Sessão obrigatória.' USING ERRCODE='42501';END IF;
  PERFORM public.project_recon_assert_admin(p_ws, true);
  IF coalesce(p_enabled, false) THEN
    RAISE EXCEPTION 'A criação automática de projetos em negócios ganhos foi desativada. Vincule projetos manualmente no negócio ou na conciliação.' USING ERRCODE = '22023';
  END IF;
  IF p_origins IS NULL OR jsonb_typeof(p_origins) <> 'object' THEN RAISE EXCEPTION 'Origens inválidas.' USING ERRCODE = '22023'; END IF;
  v_origins := jsonb_build_object(
    'user', coalesce((p_origins->>'user')::boolean, false), 'system', coalesce((p_origins->>'system')::boolean, false),
    'workflow', coalesce((p_origins->>'workflow')::boolean, false), 'import', coalesce((p_origins->>'import')::boolean, false));
  IF p_default_owner IS NOT NULL AND NOT public.deal_delivery_is_active_member(p_ws, p_default_owner) THEN
    RAISE EXCEPTION 'O responsável operacional padrão precisa ser membro ativo.' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_prev FROM public.deal_delivery_policies WHERE workspace_id = p_ws FOR UPDATE;
  v_activated := v_prev.activated_at;
  INSERT INTO public.deal_delivery_policies (workspace_id, enabled, activated_at, allow_groups, origins, project_creator_id,
    default_operational_owner_id, created_by, updated_by, updated_at)
  VALUES (p_ws, false, v_activated, coalesce(p_allow_groups, true), v_origins, p_creator, p_default_owner, auth.uid(), auth.uid(), now())
  ON CONFLICT (workspace_id) DO UPDATE SET enabled = false, activated_at = v_activated, allow_groups = EXCLUDED.allow_groups,
    origins = EXCLUDED.origins, project_creator_id = EXCLUDED.project_creator_id,
    default_operational_owner_id = EXCLUDED.default_operational_owner_id, updated_by = auth.uid(), updated_at = now();
  INSERT INTO public.deal_delivery_events (workspace_id, kind, actor, before, after)
  VALUES (p_ws, 'policy_changed', auth.uid(),
          CASE WHEN v_prev.workspace_id IS NULL THEN NULL ELSE jsonb_build_object('enabled', v_prev.enabled, 'activated_at', v_prev.activated_at,
            'allow_groups', v_prev.allow_groups, 'origins', v_prev.origins, 'project_creator_id', v_prev.project_creator_id,
            'default_operational_owner_id', v_prev.default_operational_owner_id) END,
          jsonb_build_object('enabled', false, 'activated_at', v_activated, 'allow_groups', coalesce(p_allow_groups, true),
            'origins', v_origins, 'project_creator_id', p_creator, 'default_operational_owner_id', p_default_owner));
  RETURN public.deal_delivery_policy_get(p_ws);
END $function$;