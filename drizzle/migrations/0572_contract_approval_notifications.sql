ALTER TABLE public.contract_handoff_settings ADD COLUMN purchasing_user_id uuid;
ALTER TABLE public.contract_handoffs DROP CONSTRAINT contract_handoffs_step_check;
ALTER TABLE public.contract_handoffs ADD CONSTRAINT contract_handoffs_step_check CHECK(step IN('legal','finance','signature','approval_legal','approval_finance','approval_purchasing'));

CREATE OR REPLACE FUNCTION public.contract_handoff_user_ready(p_ws uuid,p_user uuid,p_step text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE k text;BEGIN
 IF NOT contract_handoff_member(p_ws,p_user) THEN RETURN false;END IF;
 IF p_step='operator' THEN
  FOREACH k IN ARRAY ARRAY['techsales.tasks.create.workspace','techsales.tasks.assign.workspace','techsales.tasks.view.workspace','techsales.tasks.update.workspace','techsales.deals.view.workspace','techsales.proposals.view.workspace','techcontracts.contract_drafts.create.workspace','techcontracts.contract_drafts.view.workspace'] LOOP IF NOT user_has_permission(p_user,p_ws,k) THEN RETURN false;END IF;END LOOP;
  RETURN EXISTS(SELECT 1 FROM workspace_members WHERE workspace_id=p_ws AND user_id=p_user AND status='active' AND role::text IN('owner','admin')) AND user_has_permission(p_user,p_ws,'techcontracts.handoffs.manage.workspace');END IF;
 IF NOT (user_has_permission(p_user,p_ws,'techsales.tasks.view.own') OR user_has_permission(p_user,p_ws,'techsales.tasks.view.workspace')) THEN RETURN false;END IF;
 IF p_step='legal' THEN RETURN contract_draft_is_approver(p_ws,p_user) AND user_has_permission(p_user,p_ws,'techcontracts.contract_drafts.view.workspace') AND user_has_permission(p_user,p_ws,'techcontracts.approvals.approve.workspace');END IF;
 IF p_step IN('approval_legal','approval_finance','approval_purchasing') THEN RETURN user_has_permission(p_user,p_ws,'techcontracts.approvals.approve.workspace') AND user_has_permission(p_user,p_ws,'techcontracts.contracts.view.workspace');END IF;
 IF p_step='finance' THEN RETURN user_has_permission(p_user,p_ws,'techcontracts.contracts.view.workspace') AND (user_has_permission(p_user,p_ws,'techcontracts.contracts.create.workspace') OR user_has_permission(p_user,p_ws,'techcontracts.contracts.create.own')) AND user_has_permission(p_user,p_ws,'techcontracts.contract_drafts.view.workspace') AND user_has_permission(p_user,p_ws,'techcontracts.approvals.manage.workspace') AND user_has_permission(p_user,p_ws,'techcontracts.approvals.approve.workspace');END IF;
 IF p_step='signature' THEN
  FOREACH k IN ARRAY ARRAY['techcontracts.contracts.view.workspace','techcontracts.signature_evidence.view.workspace','techcontracts.signature_evidence.manage.workspace','techcontracts.esign.view.workspace','techcontracts.esign.manage.workspace','techcontracts.esign_send.manage.workspace'] LOOP IF NOT user_has_permission(p_user,p_ws,k) THEN RETURN false;END IF;END LOOP;
  RETURN user_has_permission(p_user,p_ws,'techcontracts.esign.create.workspace') OR user_has_permission(p_user,p_ws,'techcontracts.esign.create.own');
 END IF;RETURN false;
END $$;

CREATE OR REPLACE FUNCTION public.contract_handoff_settings_save(p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE w uuid:=(work_access_context()->>'workspace')::uuid;c public.contract_handoff_settings;u uuid;BEGIN
 IF w IS NULL OR NOT contract_handoff_member(w,auth.uid()) OR is_read_only_view() OR NOT user_has_permission(auth.uid(),w,'techcontracts.handoffs.manage.workspace') THEN RAISE EXCEPTION 'Sem permissão para configurar encaminhamentos.' USING ERRCODE='42501';END IF;
 IF jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR octet_length(p_data::text)>4096 OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_data) k WHERE k NOT IN('enabled','legal_user_id','finance_user_id','purchasing_user_id','signature_user_id','escalation_user_id','operator_user_id','legal_days','finance_days','signature_days','timezone')) THEN RAISE EXCEPTION 'Configuração inválida.';END IF;
 c.workspace_id:=w;c.enabled:=coalesce((p_data->>'enabled')::boolean,false);c.legal_user_id:=(p_data->>'legal_user_id')::uuid;c.finance_user_id:=(p_data->>'finance_user_id')::uuid;c.purchasing_user_id:=(p_data->>'purchasing_user_id')::uuid;c.signature_user_id:=(p_data->>'signature_user_id')::uuid;c.escalation_user_id:=(p_data->>'escalation_user_id')::uuid;c.operator_user_id:=(p_data->>'operator_user_id')::uuid;
 c.legal_days:=coalesce((p_data->>'legal_days')::int,1);c.finance_days:=coalesce((p_data->>'finance_days')::int,1);c.signature_days:=coalesce((p_data->>'signature_days')::int,1);c.timezone:=coalesce(nullif(p_data->>'timezone',''),'America/Sao_Paulo');
 PERFORM contract_handoff_due(now(),c.legal_days,c.timezone);PERFORM contract_handoff_due(now(),c.finance_days,c.timezone);PERFORM contract_handoff_due(now(),c.signature_days,c.timezone);
 FOREACH u IN ARRAY ARRAY[c.legal_user_id,c.finance_user_id,c.purchasing_user_id,c.signature_user_id,c.escalation_user_id,c.operator_user_id] LOOP IF u IS NOT NULL AND NOT EXISTS(SELECT 1 FROM workspace_members WHERE workspace_id=w AND user_id=u) THEN RAISE EXCEPTION 'Responsável pertence a outro workspace.' USING ERRCODE='42501';END IF;END LOOP;
 IF c.enabled THEN
  IF NOT contract_handoff_user_ready(w,c.operator_user_id,'operator') OR NOT contract_handoff_user_ready(w,c.escalation_user_id,'operator') THEN RAISE EXCEPTION 'Operador e escalonamento precisam ser administradores ativos autorizados.';END IF;
  IF NOT contract_handoff_user_ready(w,c.legal_user_id,'legal') OR NOT contract_handoff_user_ready(w,c.finance_user_id,'finance') OR NOT contract_handoff_user_ready(w,c.signature_user_id,'signature') THEN RAISE EXCEPTION 'Há responsável inativo, fora do workspace ou sem as permissões da etapa. Corrija os acessos antes de ativar.';END IF;
  IF c.purchasing_user_id IS NOT NULL AND NOT contract_handoff_user_ready(w,c.purchasing_user_id,'approval_purchasing') THEN RAISE EXCEPTION 'Responsável de Compras inativo ou sem as permissões necessárias.';END IF;
 END IF;
 INSERT INTO contract_handoff_settings(workspace_id,enabled,legal_user_id,finance_user_id,purchasing_user_id,signature_user_id,escalation_user_id,operator_user_id,legal_days,finance_days,signature_days,timezone,updated_by)
 VALUES(w,c.enabled,c.legal_user_id,c.finance_user_id,c.purchasing_user_id,c.signature_user_id,c.escalation_user_id,c.operator_user_id,c.legal_days,c.finance_days,c.signature_days,c.timezone,auth.uid())
 ON CONFLICT(workspace_id) DO UPDATE SET enabled=excluded.enabled,legal_user_id=excluded.legal_user_id,finance_user_id=excluded.finance_user_id,purchasing_user_id=excluded.purchasing_user_id,signature_user_id=excluded.signature_user_id,escalation_user_id=excluded.escalation_user_id,operator_user_id=excluded.operator_user_id,legal_days=excluded.legal_days,finance_days=excluded.finance_days,signature_days=excluded.signature_days,timezone=excluded.timezone,updated_by=auth.uid(),updated_at=now();
 INSERT INTO contract_handoff_events(workspace_id,actor_id,kind,detail) VALUES(w,auth.uid(),'settings_changed',p_data);
 RETURN to_jsonb(c);
END $$;

CREATE OR REPLACE FUNCTION public.contract_handoff_settings_get()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE w uuid:=(work_access_context()->>'workspace')::uuid;BEGIN
 IF NOT contract_handoff_member(w,auth.uid()) OR NOT user_has_permission(auth.uid(),w,'techcontracts.handoffs.manage.workspace') THEN RAISE EXCEPTION 'Sem permissão para configurar encaminhamentos.' USING ERRCODE='42501';END IF;
 RETURN jsonb_build_object('settings',(SELECT to_jsonb(s) FROM contract_handoff_settings s WHERE s.workspace_id=w),'members',coalesce((SELECT jsonb_agg(jsonb_build_object('id',m.user_id,'name',p.full_name,'legal',contract_handoff_user_ready(w,m.user_id,'legal'),'finance',contract_handoff_user_ready(w,m.user_id,'finance'),'purchasing',contract_handoff_user_ready(w,m.user_id,'approval_purchasing'),'signature',contract_handoff_user_ready(w,m.user_id,'signature'),'operator',contract_handoff_user_ready(w,m.user_id,'operator')) ORDER BY p.full_name) FROM workspace_members m JOIN profiles p ON p.id=m.user_id WHERE m.workspace_id=w AND m.status='active'),'[]'));
END $$;

CREATE OR REPLACE FUNCTION public.contract_handoff_approval_owner()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE s contract_handoff_settings;u uuid;BEGIN
 SELECT x.* INTO s FROM contract_handoff_settings x JOIN contracts c ON c.workspace_id=x.workspace_id WHERE c.id=NEW.contract_id AND c.workspace_id=NEW.workspace_id AND x.enabled;
 IF s.workspace_id IS NOT NULL AND NEW.approver_id IS NULL THEN
  u:=CASE NEW.stage::text WHEN 'legal' THEN s.legal_user_id WHEN 'finance' THEN s.finance_user_id WHEN 'purchasing' THEN s.purchasing_user_id END;
  IF contract_handoff_member(NEW.workspace_id,u) AND user_has_permission(u,NEW.workspace_id,'techcontracts.approvals.approve.workspace') THEN NEW.approver_id:=u;IF NEW.assigned_to IS NULL THEN NEW.assigned_to:=u;END IF;END IF;
 END IF;RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.contract_handoff_enqueue(p_step text,p_source uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE w uuid;deal uuid;proposal uuid;draft uuid;co uuid;cycle_key text;title text;at_time timestamptz;h uuid;s contract_handoff_settings;p proposals;d contract_drafts;c contracts;a contract_approvals;BEGIN
 IF p_step='legal' THEN
  SELECT * INTO d FROM contract_drafts WHERE id=p_source AND proposal_id IS NULL AND hiring_request_origin IS NULL;
  IF d.id IS NOT NULL AND EXISTS(SELECT 1 FROM sales_private.document_standalone_entries e WHERE e.kind='draft' AND e.document_id=d.id AND e.workspace_id=d.workspace_id) THEN
   IF d.status NOT IN('pending_legal','changes_requested','approved','sent','accepted') THEN RETURN NULL;END IF;
   IF EXISTS(SELECT 1 FROM contracts WHERE workspace_id=d.workspace_id AND metadata#>>'{accepted_contract_draft,id}'=d.id::text) THEN RETURN NULL;END IF;
   w:=d.workspace_id;deal:=d.deal_id;draft:=d.id;cycle_key:=d.revision::text;title:=CASE WHEN d.status='changes_requested' THEN 'Revisar ajustes solicitados pelo cliente na minuta' ELSE 'Revisar e encaminhar minuta ao cliente' END;at_time:=coalesce(d.client_decided_at,d.created_at);
  ELSE
   SELECT * INTO p FROM proposals WHERE id=p_source;
   IF p.id IS NULL OR p.status::text<>'accepted' OR NOT coalesce(p.locked,false) OR p.decided_at IS NULL THEN RETURN NULL;END IF;
   IF EXISTS(SELECT 1 FROM contracts WHERE workspace_id=p.workspace_id AND proposal_id=p.id AND role::text='provider' AND document_kind='main') THEN RETURN NULL;END IF;
   w:=p.workspace_id;deal:=p.deal_id;proposal:=p.id;cycle_key:=p.version::text;title:='Revisar e encaminhar minuta ao cliente';at_time:=p.decided_at;
   SELECT * INTO d FROM contract_drafts WHERE workspace_id=w AND proposal_id=p.id AND status='changes_requested' ORDER BY updated_at DESC LIMIT 1;IF d.id IS NOT NULL THEN cycle_key:=cycle_key||':changes:'||d.revision;title:='Revisar ajustes solicitados pelo cliente na minuta';at_time:=coalesce(d.client_decided_at,now());END IF;
  END IF;
 ELSIF p_step='finance' THEN
  SELECT * INTO d FROM contract_drafts WHERE id=p_source;
  IF d.id IS NULL OR d.status<>'accepted' OR d.client_decided_at IS NULL THEN RETURN NULL;END IF;
  SELECT * INTO p FROM proposals WHERE id=d.proposal_id AND workspace_id=d.workspace_id;
  IF d.proposal_id IS NOT NULL THEN
   IF p.id IS NULL OR p.status::text<>'accepted' OR NOT coalesce(p.locked,false) THEN RETURN NULL;END IF;
  ELSIF d.hiring_request_origin IS NOT NULL OR NOT EXISTS(SELECT 1 FROM sales_private.document_standalone_entries e WHERE e.kind='draft' AND e.document_id=d.id AND e.workspace_id=d.workspace_id) OR d.decided_at IS NULL OR d.decided_by IS NULL THEN RETURN NULL;END IF;
  w:=d.workspace_id;deal:=d.deal_id;proposal:=p.id;draft:=d.id;cycle_key:=d.revision::text;title:='Preparar contrato e conduzir aprovações';at_time:=d.client_decided_at;
 ELSIF p_step IN('approval_legal','approval_finance','approval_purchasing') THEN
  SELECT * INTO a FROM contract_approvals WHERE id=p_source;
  IF a.id IS NULL OR a.superseded_at IS NOT NULL OR a.status::text<>'pending' OR ('approval_'||a.stage::text)<>p_step THEN RETURN NULL;END IF;
  SELECT * INTO c FROM contracts WHERE id=a.contract_id AND workspace_id=a.workspace_id AND status::text='in_review';
  IF c.id IS NULL OR EXISTS(SELECT 1 FROM contract_approvals WHERE contract_id=c.id AND superseded_at IS NULL AND sort_order<a.sort_order AND status::text<>'approved') THEN RETURN NULL;END IF;
  w:=c.workspace_id;deal:=c.deal_id;proposal:=c.proposal_id;co:=c.id;
  IF deal IS NULL AND c.role::text='client' THEN
   SELECT parent.deal_id INTO deal FROM contracts parent WHERE parent.id=c.parent_contract_id AND parent.workspace_id=w;
   IF deal IS NULL THEN SELECT sale.deal_id INTO deal FROM contract_purchase_sales link JOIN contracts sale ON sale.id=link.sale_contract_id AND sale.workspace_id=link.workspace_id WHERE link.purchase_contract_id=c.id AND link.workspace_id=w ORDER BY link.created_at LIMIT 1;END IF;
  END IF;
  cycle_key:=coalesce(a.generation::text,a.id::text);title:=CASE p_step WHEN 'approval_legal' THEN 'Aprovar contrato — Jurídico' WHEN 'approval_finance' THEN 'Aprovar contrato — Financeiro' ELSE 'Aprovar contrato — Compras' END;at_time:=now();
 ELSIF p_step='signature' THEN
  SELECT * INTO c FROM contracts WHERE id=p_source;
  IF c.id IS NULL OR c.role::text<>'provider' OR c.status::text<>'awaiting_signature' THEN RETURN NULL;END IF;
  IF NOT EXISTS(SELECT 1 FROM contract_approvals WHERE contract_id=c.id AND workspace_id=c.workspace_id AND superseded_at IS NULL AND stage::text='legal' AND status::text='approved') OR NOT EXISTS(SELECT 1 FROM contract_approvals WHERE contract_id=c.id AND workspace_id=c.workspace_id AND superseded_at IS NULL AND stage::text='finance' AND status::text='approved') OR EXISTS(SELECT 1 FROM contract_approvals WHERE contract_id=c.id AND workspace_id=c.workspace_id AND superseded_at IS NULL AND status::text<>'approved') THEN RETURN NULL;END IF;
  w:=c.workspace_id;deal:=c.deal_id;proposal:=c.proposal_id;co:=c.id;SELECT coalesce(max(generation::text),'legacy')||':'||coalesce(max(decided_at)::text,'') INTO cycle_key FROM contract_approvals WHERE contract_id=c.id AND workspace_id=c.workspace_id AND superseded_at IS NULL;title:='Conferir signatários e enviar contrato para assinatura';SELECT max(decided_at) INTO at_time FROM contract_approvals WHERE contract_id=c.id AND workspace_id=c.workspace_id AND superseded_at IS NULL;
 ELSE RAISE EXCEPTION 'Etapa inválida.';END IF;
 SELECT * INTO s FROM contract_handoff_settings WHERE workspace_id=w AND enabled;
 IF s.workspace_id IS NULL OR deal IS NULL OR NOT EXISTS(SELECT 1 FROM deals WHERE id=deal AND workspace_id=w AND deleted_at IS NULL) THEN RETURN NULL;END IF;
 INSERT INTO contract_handoffs(workspace_id,deal_id,proposal_id,draft_id,contract_id,step,source_id,cycle,subject,href,due_at,requested_user_id,assignee_name)
 VALUES(w,deal,proposal,draft,co,p_step,p_source,cycle_key,title,CASE WHEN p_step IN('legal','finance') THEN '/deals/'||deal ELSE '/contracts/'||co END,contract_handoff_due(coalesce(at_time,now()),CASE p_step WHEN 'legal' THEN s.legal_days WHEN 'approval_legal' THEN s.legal_days WHEN 'approval_purchasing' THEN s.finance_days WHEN 'signature' THEN s.signature_days ELSE s.finance_days END,s.timezone),CASE WHEN p_step='legal' THEN s.legal_user_id WHEN p_step='finance' THEN s.finance_user_id WHEN p_step='signature' THEN s.signature_user_id ELSE coalesce(a.approver_id,CASE p_step WHEN 'approval_legal' THEN s.legal_user_id WHEN 'approval_purchasing' THEN s.purchasing_user_id ELSE s.finance_user_id END) END,(SELECT full_name FROM profiles WHERE id=CASE WHEN p_step='legal' THEN s.legal_user_id WHEN p_step='finance' THEN s.finance_user_id WHEN p_step='signature' THEN s.signature_user_id ELSE coalesce(a.approver_id,CASE p_step WHEN 'approval_legal' THEN s.legal_user_id WHEN 'approval_purchasing' THEN s.purchasing_user_id ELSE s.finance_user_id END) END))
 ON CONFLICT(workspace_id,step,source_id,cycle) DO UPDATE SET status='queued',due_at=excluded.due_at,closed_at=NULL,blocked_reason=NULL,escalated_at=NULL,next_check_at=now(),updated_at=now() WHERE contract_handoffs.status='canceled' RETURNING id INTO h;
 RETURN h;
END $$;

CREATE OR REPLACE FUNCTION public.contract_handoff_source_event()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE x record;BEGIN
 IF auth.uid() IS NOT NULL AND is_read_only_view() THEN RETURN NEW;END IF;
 IF TG_TABLE_NAME='proposals' THEN PERFORM contract_handoff_enqueue('legal',NEW.id);
 ELSIF TG_TABLE_NAME='contract_approvals' THEN
  FOR x IN SELECT id,stage FROM contract_approvals WHERE contract_id=NEW.contract_id AND workspace_id=NEW.workspace_id AND superseded_at IS NULL AND status::text='pending' LOOP IF x.stage::text IN('legal','finance','purchasing') THEN PERFORM contract_handoff_enqueue('approval_'||x.stage::text,x.id);END IF;END LOOP;
 ELSIF TG_TABLE_NAME='contract_drafts' THEN IF NEW.status='changes_requested' OR (NEW.proposal_id IS NULL AND NEW.status='pending_legal') THEN PERFORM contract_handoff_enqueue('legal',coalesce(NEW.proposal_id,NEW.id));ELSE PERFORM contract_handoff_enqueue('finance',NEW.id);END IF;
 ELSE
  UPDATE contract_handoffs SET contract_id=NEW.id WHERE workspace_id=NEW.workspace_id AND ((NEW.proposal_id IS NOT NULL AND proposal_id=NEW.proposal_id) OR draft_id::text=NEW.metadata#>>'{accepted_contract_draft,id}') AND step='finance' AND status IN('queued','pending','blocked');
  PERFORM contract_handoff_enqueue('signature',NEW.id);
  IF NEW.status::text='in_review' THEN FOR x IN SELECT id,stage FROM contract_approvals WHERE contract_id=NEW.id AND workspace_id=NEW.workspace_id AND superseded_at IS NULL AND status::text='pending' LOOP IF x.stage::text IN('legal','finance','purchasing') THEN PERFORM contract_handoff_enqueue('approval_'||x.stage::text,x.id);END IF;END LOOP;END IF;
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.contract_handoff_state(p_h public.contract_handoffs)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE c contracts;d contract_drafts;a contract_approvals;BEGIN
 IF NOT EXISTS(SELECT 1 FROM deals WHERE id=p_h.deal_id AND workspace_id=p_h.workspace_id AND deleted_at IS NULL) THEN RETURN 'canceled';END IF;
 IF NOT EXISTS(SELECT 1 FROM proposals WHERE id=p_h.proposal_id AND workspace_id=p_h.workspace_id AND status::text='accepted' AND locked) AND p_h.proposal_id IS NOT NULL THEN RETURN 'canceled';END IF;
 IF p_h.step='legal' THEN
  SELECT * INTO d FROM contract_drafts WHERE workspace_id=p_h.workspace_id AND ((p_h.proposal_id IS NOT NULL AND proposal_id=p_h.proposal_id) OR (p_h.proposal_id IS NULL AND id=p_h.draft_id AND EXISTS(SELECT 1 FROM sales_private.document_standalone_entries e WHERE e.kind='draft' AND e.document_id=contract_drafts.id AND e.workspace_id=p_h.workspace_id))) AND status NOT IN('rejected','canceled') ORDER BY created_at DESC LIMIT 1;
  IF d.id IS NULL AND p_h.proposal_id IS NULL THEN RETURN 'canceled';END IF;
  IF d.status IN('sent','accepted') THEN RETURN 'done';END IF;RETURN 'pending';
 ELSIF p_h.step IN('approval_legal','approval_finance','approval_purchasing') THEN
  SELECT * INTO a FROM contract_approvals WHERE id=p_h.source_id AND workspace_id=p_h.workspace_id;
  IF a.id IS NULL OR a.superseded_at IS NOT NULL OR coalesce(a.generation::text,a.id::text)<>p_h.cycle OR a.status::text='rejected' THEN RETURN 'canceled';END IF;
  IF a.status::text='approved' THEN RETURN 'done';END IF;
  IF NOT EXISTS(SELECT 1 FROM contracts WHERE id=a.contract_id AND workspace_id=p_h.workspace_id AND status::text='in_review') THEN RETURN 'canceled';END IF;
  RETURN 'pending';
 ELSIF p_h.step='finance' THEN
  SELECT * INTO d FROM contract_drafts WHERE id=p_h.source_id AND workspace_id=p_h.workspace_id;
  IF d.id IS NULL OR d.status<>'accepted' OR d.revision::text<>p_h.cycle THEN RETURN 'canceled';END IF;
  SELECT * INTO c FROM contracts WHERE workspace_id=p_h.workspace_id AND ((p_h.proposal_id IS NOT NULL AND proposal_id=p_h.proposal_id) OR metadata#>>'{accepted_contract_draft,id}'=d.id::text) AND role::text='provider' AND document_kind='main' ORDER BY created_at DESC LIMIT 1;
  IF c.id IS NOT NULL AND c.status::text IN('awaiting_signature','active','renewing') AND EXISTS(SELECT 1 FROM contract_approvals WHERE contract_id=c.id AND workspace_id=c.workspace_id AND superseded_at IS NULL AND stage::text='legal' AND status::text='approved') AND EXISTS(SELECT 1 FROM contract_approvals WHERE contract_id=c.id AND workspace_id=c.workspace_id AND superseded_at IS NULL AND stage::text='finance' AND status::text='approved') AND NOT EXISTS(SELECT 1 FROM contract_approvals WHERE contract_id=c.id AND workspace_id=c.workspace_id AND superseded_at IS NULL AND status::text<>'approved') THEN RETURN 'done';END IF;RETURN 'pending';
 ELSE
  SELECT * INTO c FROM contracts WHERE id=p_h.contract_id AND workspace_id=p_h.workspace_id;
  IF c.id IS NULL OR c.status::text IN('draft','in_review','in_negotiation','terminated','ended','canceled') OR EXISTS(SELECT 1 FROM contract_approvals WHERE contract_id=c.id AND workspace_id=c.workspace_id AND superseded_at IS NULL AND status::text<>'approved') THEN RETURN 'canceled';END IF;
  IF EXISTS(SELECT 1 FROM contract_forsign_operations o WHERE o.workspace_id=p_h.workspace_id AND o.contract_id=c.id AND o.contract_hash=hiring_contract_fingerprint(c.id) AND o.operation_id IS NOT NULL AND o.status IN('sent','partially_signed','completed','evidence_recorded')) THEN RETURN 'done';END IF;
  IF EXISTS(SELECT 1 FROM hiring_contract_evidence e JOIN esign_documents doc ON doc.id=e.document_id WHERE e.workspace_id=p_h.workspace_id AND e.contract_id=c.id AND e.kind='native' AND e.revoked_at IS NULL AND e.contract_hash=hiring_contract_fingerprint(c.id) AND doc.status::text IN('sent','partially_signed','completed') AND ((doc.status::text='completed' AND EXISTS(SELECT 1 FROM esign_signers z WHERE z.document_id=doc.id AND z.workspace_id=p_h.workspace_id AND z.status::text='signed') AND NOT EXISTS(SELECT 1 FROM esign_signers z WHERE z.document_id=doc.id AND z.workspace_id=p_h.workspace_id AND z.status::text<>'signed')) OR (NOT EXISTS(SELECT 1 FROM esign_signers z WHERE z.document_id=doc.id AND z.workspace_id=p_h.workspace_id AND z.status::text IN('pending','viewed') AND NOT EXISTS(SELECT 1 FROM contract_esign_deliveries x WHERE x.document_id=doc.id AND x.signer_id=z.id AND x.workspace_id=p_h.workspace_id AND x.status='accepted')) AND EXISTS(SELECT 1 FROM contract_esign_deliveries x WHERE x.document_id=doc.id AND x.signer_id=z.id AND x.workspace_id=p_h.workspace_id AND x.status='accepted')))) THEN RETURN 'done';END IF;
  RETURN 'pending';
 END IF;
END $$;

CREATE OR REPLACE FUNCTION public.contract_handoff_tick(p_limit int DEFAULT 30)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE h contract_handoffs;s contract_handoff_settings;target uuid;fallback uuid;state text;why text;r jsonb;processed int:=0;finished int:=0;blocked int:=0;notices jsonb:='[]'::jsonb;notification_id uuid;BEGIN
 FOR h IN SELECT * FROM contract_handoffs WHERE status IN('queued','pending','blocked') AND next_check_at<=now() ORDER BY CASE status WHEN 'queued' THEN 0 ELSE 1 END,next_check_at,id LIMIT least(greatest(coalesce(p_limit,30),1),100) FOR UPDATE SKIP LOCKED LOOP
  processed:=processed+1;
  BEGIN
   SELECT * INTO s FROM contract_handoff_settings WHERE workspace_id=h.workspace_id;
   state:=contract_handoff_state(h);
   IF NOT coalesce(s.enabled,false) THEN state:='canceled';END IF;
   IF state IN('done','canceled') THEN
    UPDATE contract_handoffs SET status=state,closed_at=now(),updated_at=now() WHERE id=h.id;
    UPDATE activities SET completed=true,task_status='COMPLETED',body=coalesce(body,'')||CASE state WHEN 'canceled' THEN E'\nEncaminhamento cancelado: a origem deixou de atender às condições.' ELSE E'\nConcluído pela ação confirmada na origem.' END WHERE id=h.activity_id AND workspace_id=h.workspace_id;
    INSERT INTO contract_handoff_events(workspace_id,handoff_id,kind,detail) VALUES(h.workspace_id,h.id,state,'{}');finished:=finished+1;CONTINUE;
   END IF;
   IF h.status='blocked' THEN UPDATE contract_handoffs SET next_check_at=now()+interval '2 minutes' WHERE id=h.id;CONTINUE;END IF;
   IF h.status='queued' THEN
    target:=CASE h.step WHEN 'legal' THEN s.legal_user_id WHEN 'finance' THEN s.finance_user_id WHEN 'signature' THEN s.signature_user_id ELSE coalesce((SELECT approver_id FROM contract_approvals WHERE id=h.source_id AND workspace_id=h.workspace_id),CASE h.step WHEN 'approval_legal' THEN s.legal_user_id WHEN 'approval_purchasing' THEN s.purchasing_user_id ELSE s.finance_user_id END) END;
    why:=NULL;
    IF NOT contract_handoff_user_ready(h.workspace_id,s.operator_user_id,'operator') THEN why:='Operador da automação inativo ou sem autorização.';
    ELSIF NOT contract_handoff_user_ready(h.workspace_id,target,h.step) THEN why:='Responsável da etapa inativo ou sem as permissões necessárias.';END IF;
    IF why IS NULL AND h.step='legal' THEN
     IF h.proposal_id IS NULL THEN
      IF NOT EXISTS(SELECT 1 FROM contract_drafts d JOIN sales_private.document_standalone_entries e ON e.kind='draft' AND e.document_id=d.id AND e.workspace_id=d.workspace_id WHERE d.id=h.draft_id AND d.workspace_id=h.workspace_id AND d.status NOT IN('rejected','canceled')) THEN RAISE EXCEPTION 'Minuta avulsa indisponível.' USING ERRCODE='42501';END IF;
      r:=jsonb_build_object('draft_id',h.draft_id,'created',false);
     ELSE r:=contract_draft_open(h.workspace_id,h.proposal_id,s.operator_user_id);END IF;
     UPDATE contract_handoffs SET draft_id=(r->>'draft_id')::uuid,href='/contracts/drafts/'||(r->>'draft_id') WHERE id=h.id;
    END IF;
    IF why IS NULL AND h.step IN('approval_legal','approval_finance','approval_purchasing') THEN UPDATE contract_approvals SET approver_id=target,assigned_to=target WHERE id=h.source_id AND workspace_id=h.workspace_id AND approver_id IS NULL;END IF;
    fallback:=contract_handoff_escalation(h.workspace_id,s.escalation_user_id);
    UPDATE contract_handoffs SET actor_id=CASE WHEN contract_handoff_user_ready(h.workspace_id,s.operator_user_id,'operator') THEN s.operator_user_id WHEN contract_handoff_user_ready(h.workspace_id,fallback,'operator') THEN fallback END,requested_user_id=target,assignee_id=CASE WHEN why IS NULL THEN target ELSE fallback END,assignee_name=(SELECT full_name FROM profiles WHERE id=CASE WHEN why IS NULL THEN target ELSE fallback END),status=CASE WHEN why IS NULL THEN 'pending' ELSE 'blocked' END,blocked_reason=why,attempt=attempt+1,body=CASE WHEN why IS NULL THEN subject ELSE 'Resolver impedimento: '||why END||E'\nOrigem: '||href||E'\nPrazo: '||to_char(due_at AT TIME ZONE s.timezone,'DD/MM/YYYY HH24:MI')||' ('||s.timezone||').',updated_at=now(),next_check_at=now()+interval '2 minutes' WHERE id=h.id RETURNING * INTO h;
    IF h.assignee_id IS NOT NULL AND contract_handoff_member(h.workspace_id,h.assignee_id) AND contract_handoff_member(h.workspace_id,h.actor_id) THEN
     INSERT INTO activities(id,workspace_id,owner_id,assigned_to,created_by,type,subject,body,due_date,completed,task_status,task_priority,related_deal_id,remind_before_minutes,wa_reminders_disabled,external_ids) VALUES(h.activity_id,h.workspace_id,h.actor_id,h.assignee_id,h.actor_id,'task',CASE WHEN why IS NULL THEN h.subject ELSE 'Resolver impedimento contratual' END,h.body,h.due_at,false,'NOT_STARTED','HIGH',h.deal_id,60,true,jsonb_build_object('contract_handoff_id',h.id)) ON CONFLICT(id) DO UPDATE SET owner_id=excluded.owner_id,assigned_to=excluded.assigned_to,subject=excluded.subject,body=excluded.body,due_date=excluded.due_date,completed=false,task_status='NOT_STARTED',reminder_sent_at=NULL;
    END IF;
    notification_id:=NULL;
    IF h.assignee_id IS NOT NULL AND contract_handoff_member(h.workspace_id,h.assignee_id) THEN
     INSERT INTO notifications(owner_id,user_id,workspace_id,type,title,body,link,entity,entity_id,dedupe_key) VALUES(h.assignee_id,h.assignee_id,h.workspace_id,'task',CASE WHEN why IS NULL THEN h.subject ELSE 'Encaminhamento contratual bloqueado' END,h.body,h.href,'deal',h.deal_id,'contract_handoff:'||h.id||':ready:'||h.attempt) ON CONFLICT DO NOTHING RETURNING id INTO notification_id;
    END IF;
    IF notification_id IS NOT NULL AND why IS NULL AND h.step IN('approval_legal','approval_finance','approval_purchasing') AND h.contract_id IS NOT NULL THEN
     notices:=notices||jsonb_build_array(jsonb_build_object('handoffId',h.id,'workspaceId',h.workspace_id,'contractId',h.contract_id,'approvalId',h.source_id,'recipientId',h.assignee_id,'attempt',h.attempt,'step',h.step,'subject',h.subject,'href',h.href));
    END IF;
    INSERT INTO contract_handoff_events(workspace_id,handoff_id,actor_id,kind,detail) VALUES(h.workspace_id,h.id,h.actor_id,h.status,jsonb_build_object('assignee_id',h.assignee_id,'requested_user_id',target,'reason',why));
    IF why IS NOT NULL THEN blocked:=blocked+1;CONTINUE;END IF;
   END IF;
   IF NOT contract_handoff_user_ready(h.workspace_id,h.actor_id,'operator') OR NOT contract_handoff_user_ready(h.workspace_id,h.assignee_id,h.step) THEN PERFORM contract_handoff_block(h.id,'O operador ou responsável perdeu acesso ou foi desativado.');blocked:=blocked+1;CONTINUE;END IF;
   IF h.due_at<=now() AND h.escalated_at IS NULL THEN
    FOR target IN SELECT DISTINCT x FROM unnest(ARRAY[h.assignee_id,s.escalation_user_id]) x WHERE contract_handoff_member(h.workspace_id,x) LOOP
     INSERT INTO notifications(owner_id,user_id,workspace_id,type,title,body,link,entity,entity_id,dedupe_key) VALUES(target,target,h.workspace_id,'task','Prazo vencido: '||h.subject,'O encaminhamento continua pendente. Responsável: '||coalesce(h.assignee_name,'não definido')||'. Abra a origem para concluir ou tratar o impedimento.',h.href,'deal',h.deal_id,'contract_handoff:'||h.id||':overdue:'||target) ON CONFLICT DO NOTHING;
    END LOOP;
    UPDATE contract_handoffs SET escalated_at=now() WHERE id=h.id;
   END IF;
   UPDATE contract_handoffs SET next_check_at=now()+interval '2 minutes',updated_at=now() WHERE id=h.id;
  EXCEPTION WHEN OTHERS THEN
   PERFORM contract_handoff_block(h.id,'Falha no processamento ('||SQLSTATE||'). Confira a origem e as permissões antes de reprocessar.');blocked:=blocked+1;
  END;
 END LOOP;
 RETURN jsonb_build_object('processed',processed,'finished',finished,'blocked',blocked,'notices',notices);
END $$;

CREATE OR REPLACE FUNCTION public.contract_handoff_reconcile(p_deal uuid)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE w uuid:=(work_access_context()->>'workspace')::uuid;x record;n int:=0;r uuid;BEGIN
 IF NOT contract_handoff_member(w,auth.uid()) OR is_read_only_view() OR NOT user_has_permission(auth.uid(),w,'techcontracts.handoffs.manage.workspace') OR NOT sales_record_access('deals',p_deal,'view') THEN RAISE EXCEPTION 'Sem acesso para conferir os encaminhamentos deste negócio.' USING ERRCODE='42501';END IF;
 FOR x IN SELECT id FROM proposals p WHERE workspace_id=w AND deal_id=p_deal AND status::text='accepted' AND NOT EXISTS(SELECT 1 FROM contracts c WHERE c.workspace_id=w AND c.proposal_id=p.id AND c.role::text='provider' AND c.document_kind='main') ORDER BY created_at DESC LIMIT 20 LOOP r:=contract_handoff_enqueue('legal',x.id);IF r IS NOT NULL THEN n:=n+1;END IF;END LOOP;
 FOR x IN SELECT id FROM contract_drafts WHERE workspace_id=w AND deal_id=p_deal AND status='accepted' ORDER BY created_at DESC LIMIT 20 LOOP r:=contract_handoff_enqueue('finance',x.id);IF r IS NOT NULL THEN n:=n+1;END IF;END LOOP;
 FOR x IN SELECT id FROM contracts WHERE workspace_id=w AND deal_id=p_deal AND role::text='provider' AND status::text='awaiting_signature' ORDER BY created_at DESC LIMIT 20 LOOP r:=contract_handoff_enqueue('signature',x.id);IF r IS NOT NULL THEN n:=n+1;END IF;END LOOP;
 FOR x IN SELECT a.id,a.stage FROM contract_approvals a JOIN contracts c ON c.id=a.contract_id AND c.workspace_id=a.workspace_id LEFT JOIN contracts parent ON parent.id=c.parent_contract_id AND parent.workspace_id=c.workspace_id LEFT JOIN contract_purchase_sales link ON link.purchase_contract_id=c.id AND link.workspace_id=c.workspace_id LEFT JOIN contracts sale ON sale.id=link.sale_contract_id AND sale.workspace_id=link.workspace_id WHERE c.workspace_id=w AND coalesce(c.deal_id,parent.deal_id,sale.deal_id)=p_deal AND c.status::text='in_review' AND a.superseded_at IS NULL AND a.status::text='pending' AND a.stage::text IN('legal','finance','purchasing') ORDER BY a.sort_order LIMIT 40 LOOP r:=contract_handoff_enqueue('approval_'||x.stage::text,x.id);IF r IS NOT NULL THEN n:=n+1;END IF;END LOOP;
 RETURN n;
END $$;

REVOKE ALL ON FUNCTION public.contract_handoff_user_ready(uuid,uuid,text),public.contract_handoff_approval_owner(),public.contract_handoff_enqueue(text,uuid),public.contract_handoff_source_event(),public.contract_handoff_state(public.contract_handoffs),public.contract_handoff_tick(int) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.contract_handoff_settings_save(jsonb),public.contract_handoff_settings_get(),public.contract_handoff_reconcile(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.contract_handoff_settings_save(jsonb),public.contract_handoff_settings_get(),public.contract_handoff_reconcile(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.contract_handoff_tick(int) TO service_role;
NOTIFY pgrst, 'reload schema';
