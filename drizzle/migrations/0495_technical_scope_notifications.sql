-- Package 7: proved technical occurrences join the existing Workflow and notification ledgers.
-- No historical replay, permission grants, policy enablement, consent or external send occurs here.
CREATE FUNCTION techerp_api.technical_scope_event(p_key text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
 SELECT p_key IN('crm.technical_scope.requested','crm.technical_scope.clarification_requested','crm.technical_scope.complemented','crm.technical_scope.ready','crm.technical_scope.deadline_changed','crm.technical_scope.cancelled','crm.technical_scope.first_response_overdue','crm.technical_scope.delivery_overdue')
$$;
REVOKE ALL ON FUNCTION techerp_api.technical_scope_event(text) FROM PUBLIC,anon,authenticated,service_role;
DO $constraints$ DECLARE t text;n text;d text;BEGIN
 FOREACH t IN ARRAY ARRAY['workflows','workflow_events','notification_business_event_proofs'] LOOP
  n:=CASE t WHEN 'notification_business_event_proofs' THEN t||'_source_table_check' ELSE t||'_entity_check' END;
  SELECT pg_get_constraintdef(oid) INTO d FROM pg_constraint WHERE conrelid=('public.'||t)::regclass AND conname=n;
  IF d IS NULL OR strpos(d,'''inbox_channel_occurrences''::text')=0 THEN RAISE EXCEPTION 'Unknown technical source constraint: %',n;END IF;
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I',t,n);
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s',t,n,replace(d,'''inbox_channel_occurrences''::text','''inbox_channel_occurrences''::text, ''deal_technical_scope_requests''::text'));
 END LOOP;
END $constraints$;

-- A non-owner projection uses the real request RLS, including Commercial deal visibility,
-- current Technical assignment/delegation, active membership and deny. Synthetic sessions
-- are scoped to this transaction and restored even on failure.
CREATE FUNCTION techerp_api.technical_scope_subject_visible(p_ws uuid,p_user uuid,p_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE allowed boolean;BEGIN
 IF p_ws IS NULL OR p_user IS NULL OR p_id IS NULL OR current_setting('app.api_subject',true)='on' OR NOT public.is_workspace_member(p_ws,p_user) THEN RETURN false;END IF;
 INSERT INTO techerp_api.subject_sessions(txid,user_id,workspace_id,api_key_id,prev_claims) VALUES(txid_current(),p_user,p_ws,p_id,current_setting('request.jwt.claims',true));
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',p_user,'role','authenticated','aud','authenticated')::text,true);
 PERFORM set_config('request.jwt.claim.sub',p_user::text,true);PERFORM set_config('request.jwt.claim.role','authenticated',true);PERFORM set_config('app.api_subject','on',true);
 BEGIN
  SELECT EXISTS(SELECT 1 FROM public.deal_technical_scope_requests WHERE id=p_id AND workspace_id=p_ws) INTO allowed;
 EXCEPTION WHEN OTHERS THEN PERFORM techerp_api.leave();RAISE;END;
 PERFORM techerp_api.leave();RETURN coalesce(allowed,false);
END $$;
CREATE FUNCTION techerp_api.technical_scope_center_visible(p_ws uuid,p_user uuid,p_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$ BEGIN
 IF p_user IS DISTINCT FROM auth.uid() OR auth.role() IS DISTINCT FROM 'authenticated' OR current_setting('app.api_subject',true)='on'
 OR public.work_access_context()->>'workspace' IS DISTINCT FROM p_ws::text OR NOT public.is_workspace_member(p_ws,p_user) THEN RETURN false;END IF;
 RETURN EXISTS(SELECT 1 FROM public.deal_technical_scope_requests WHERE id=p_id AND workspace_id=p_ws);
END $$;
-- Grant CREATE only to the existing private RLS role for ownership transfer, preserving prior ACL.
DO $owner$ DECLARE had boolean:=has_schema_privilege('techerp_api_subject','techerp_api','CREATE');BEGIN
 IF NOT had THEN GRANT CREATE ON SCHEMA techerp_api TO techerp_api_subject;END IF;
 ALTER FUNCTION techerp_api.technical_scope_subject_visible(uuid,uuid,uuid) OWNER TO techerp_api_subject;
 ALTER FUNCTION techerp_api.technical_scope_center_visible(uuid,uuid,uuid) OWNER TO techerp_api_subject;
 IF NOT had THEN REVOKE CREATE ON SCHEMA techerp_api FROM techerp_api_subject;END IF;
END $owner$;
REVOKE ALL ON FUNCTION techerp_api.technical_scope_subject_visible(uuid,uuid,uuid),techerp_api.technical_scope_center_visible(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
DO $installer$ BEGIN EXECUTE format('GRANT EXECUTE ON FUNCTION techerp_api.technical_scope_subject_visible(uuid,uuid,uuid),techerp_api.technical_scope_center_visible(uuid,uuid,uuid) TO %I',current_user);END $installer$;

CREATE FUNCTION techerp_api.technical_scope_actions_valid(p_actions jsonb,p_key text,p_urgent boolean DEFAULT false,p_depth integer DEFAULT 0) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=public,pg_temp AS $$ DECLARE a jsonb;r jsonb;urgent boolean;BEGIN
 IF p_depth>3 OR jsonb_typeof(p_actions) IS DISTINCT FROM 'array' OR jsonb_array_length(p_actions)>20 THEN RETURN false;END IF;
 FOR a IN SELECT value FROM jsonb_array_elements(p_actions) LOOP
  IF a->>'type'='send_notification' THEN
   IF a?'user_id' OR jsonb_typeof(a->'recipients') IS DISTINCT FROM 'array' OR jsonb_array_length(a->'recipients') NOT BETWEEN 1 AND 10
    OR jsonb_typeof(a->'delivery') IS DISTINCT FROM 'object' OR a->'delivery'?'followup'
    OR NOT techerp_api.notification_schedule_delivery_valid(a->'delivery',p_key) THEN RETURN false;END IF;
   FOR r IN SELECT value FROM jsonb_array_elements(a->'recipients') LOOP
    IF jsonb_typeof(r) IS DISTINCT FROM 'object' OR jsonb_typeof(r->'kind') IS DISTINCT FROM 'string' OR coalesce(r->>'kind','') NOT IN('source_responsible','source_creator','technical_substitute') OR r?'id' OR EXISTS(SELECT 1 FROM jsonb_object_keys(r) k WHERE k<>'kind') THEN RETURN false;END IF;
   END LOOP;
   IF a#>'{delivery,channels}'?'whatsapp' AND NOT(p_urgent OR p_key IN('crm.technical_scope.first_response_overdue','crm.technical_scope.delivery_overdue')) THEN RETURN false;END IF;
  ELSIF a->>'type'='branch_if' THEN
   urgent:=coalesce(a->'filters' @> '[{"field":"urgent","op":"eq","value":true}]'::jsonb,false);
   IF NOT techerp_api.technical_scope_actions_valid(coalesce(a->'then','[]'),p_key,p_urgent OR urgent,p_depth+1)
    OR NOT techerp_api.technical_scope_actions_valid(coalesce(a->'else','[]'),p_key,p_urgent,p_depth+1) THEN RETURN false;END IF;
  ELSE RETURN false;END IF;
 END LOOP;RETURN true;
END $$;
REVOKE ALL ON FUNCTION techerp_api.technical_scope_actions_valid(jsonb,text,boolean,integer) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION techerp_api.technical_scope_workflow_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE config jsonb;BEGIN
 IF NEW.entity<>'deal_technical_scope_requests' THEN RETURN NEW;END IF;
 config:=coalesce(NEW.draft_trigger,NEW.trigger)->'notification_event';
 IF techerp_api.technical_scope_event(config->>'key') IS NOT TRUE OR coalesce(NEW.draft_trigger,NEW.trigger)?'time_based'
 OR EXISTS(SELECT 1 FROM jsonb_object_keys(config) k WHERE k<>'key')
 OR NOT techerp_api.technical_scope_actions_valid(coalesce(NEW.draft_actions,NEW.actions),config->>'key') THEN RAISE EXCEPTION 'Pedido técnico exige ocorrência comprovada, destinatários atuais e canais protegidos.' USING ERRCODE='42501';END IF;
 IF NEW.status='published' AND (NEW.trigger?'time_based' OR techerp_api.technical_scope_event(NEW.trigger#>>'{notification_event,key}') IS NOT TRUE
 OR NOT techerp_api.technical_scope_actions_valid(NEW.actions,NEW.trigger#>>'{notification_event,key}')) THEN RAISE EXCEPTION 'Publicação técnica inválida.' USING ERRCODE='42501';END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION techerp_api.technical_scope_workflow_guard() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER technical_scope_workflow_guard BEFORE INSERT OR UPDATE ON public.workflows FOR EACH ROW EXECUTE FUNCTION techerp_api.technical_scope_workflow_guard();

CREATE FUNCTION techerp_api.technical_scope_proof_current(p public.notification_business_event_proofs) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$ DECLARE o public.deal_technical_scope_occurrences;s jsonb;BEGIN
 SELECT * INTO o FROM public.deal_technical_scope_occurrences WHERE id=p.producer_id AND workspace_id=p.workspace_id AND request_id=p.source_id;
 IF NOT FOUND THEN RETURN false;END IF;s:=public.deal_technical_scope_occurrence_snapshot(o.id);
 RETURN coalesce(p.source_table='deal_technical_scope_requests' AND p.producer_table='deal_technical_scope_occurrences' AND p.event_key=o.event_key AND p.reference_id=o.id
 AND p.occurrence_key='technical:'||o.id AND p.occurred_at=o.created_at AND p.source_revision=encode(sha256(convert_to(s::text,'UTF8')),'hex')
 AND public.deal_technical_scope_occurrence_current(o.id),false);
END $$;
CREATE FUNCTION techerp_api.technical_scope_event_check(p_event uuid,p_workflow uuid,p_version integer) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE e public.workflow_events;p public.notification_business_event_proofs;r public.notification_business_event_proofs;root public.workflow_events;f public.workflows;executor uuid;BEGIN
 PERFORM techerp_api.notification_service();SELECT * INTO e FROM public.workflow_events WHERE id=p_event;
 SELECT * INTO p FROM public.notification_business_event_proofs WHERE event_id=e.id;SELECT * INTO r FROM public.notification_business_event_proofs WHERE event_id=p.root_event_id;
 SELECT * INTO root FROM public.workflow_events WHERE id=r.event_id;
 SELECT * INTO f FROM public.workflows WHERE id=p_workflow AND workspace_id=e.workspace_id AND entity=e.entity AND enabled AND status='published' AND published_version=p_version;
 IF e.id IS NULL OR f.id IS NULL OR r.event_id IS NULL OR root.id IS NULL OR f.entity<>'deal_technical_scope_requests'
 OR e.notification_event_key IS DISTINCT FROM f.trigger#>>'{notification_event,key}' OR f.trigger?'time_based'
 OR EXISTS(SELECT 1 FROM jsonb_object_keys(f.trigger->'notification_event') k WHERE k<>'key')
 OR NOT techerp_api.technical_scope_actions_valid(f.actions,e.notification_event_key)
 OR p.payload_hash IS DISTINCT FROM techerp_api.notification_business_event_hash(e) OR r.payload_hash IS DISTINCT FROM techerp_api.notification_business_event_hash(root)
 OR r.event_id IS DISTINCT FROM r.root_event_id OR r.parent_event_id IS NOT NULL OR root.notification_parent_event_id IS NOT NULL
 OR ROW(p.workspace_id,p.event_key,p.source_table,p.source_id,p.producer_table,p.producer_id,p.reference_id,p.source_revision,p.occurrence_key)
 IS DISTINCT FROM ROW(r.workspace_id,r.event_key,r.source_table,r.source_id,r.producer_table,r.producer_id,r.reference_id,r.source_revision,r.occurrence_key)
 OR ROW(e.workspace_id,e.entity,e.entity_id,e.notification_event_key) IS DISTINCT FROM ROW(p.workspace_id,p.source_table,p.source_id,p.event_key)
 OR ROW(root.workspace_id,root.entity,root.entity_id,root.notification_event_key) IS DISTINCT FROM ROW(r.workspace_id,r.source_table,r.source_id,r.event_key)
 OR(p.workflow_id IS NOT NULL AND(p.workflow_id IS DISTINCT FROM f.id OR p.workflow_version IS DISTINCT FROM p_version))
 OR(e.workflow_version IS NOT NULL AND e.workflow_version IS DISTINCT FROM p_version) OR(e.resume_workflow_id IS NOT NULL AND e.resume_workflow_id IS DISTINCT FROM f.id)
 OR f.last_published_at IS NULL OR (r.occurred_at<f.last_published_at AND e.notification_event_key NOT IN('crm.technical_scope.first_response_overdue','crm.technical_scope.delivery_overdue')) OR NOT techerp_api.technical_scope_proof_current(r) THEN RETURN false;END IF;
 executor:=coalesce(f.execution_user_id,f.owner_id);
 RETURN techerp_api.technical_scope_subject_visible(f.workspace_id,executor,e.entity_id)
 AND public.sales_worker_authorize('workflows',f.id,jsonb_build_array(jsonb_build_object('workflow_version',p_version),jsonb_build_object('record_table',e.entity,'id',e.entity_id,'action','view')));
END $$;
REVOKE ALL ON FUNCTION techerp_api.technical_scope_proof_current(public.notification_business_event_proofs),techerp_api.technical_scope_event_check(uuid,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION techerp_api.technical_scope_emit(p_occurrence uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE o public.deal_technical_scope_occurrences;s jsonb;e public.workflow_events;existing uuid;BEGIN
 SELECT * INTO o FROM public.deal_technical_scope_occurrences WHERE id=p_occurrence;
 IF NOT FOUND THEN RETURN NULL;END IF;
 -- No historical opening replay: only occurrences produced after a current rule publication.
 IF public.is_read_only_view() OR NOT public.deal_technical_scope_occurrence_current(o.id) OR NOT EXISTS(SELECT 1 FROM public.workflows f
  WHERE f.workspace_id=o.workspace_id AND f.entity='deal_technical_scope_requests' AND f.enabled AND f.status='published'
  AND f.trigger#>>'{notification_event,key}'=o.event_key AND (f.last_published_at<=o.created_at OR o.deadline_kind IS NOT NULL)) THEN RETURN NULL;END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('technical-notification-occurrence:'||o.id,0));
 SELECT event_id INTO existing FROM public.notification_business_event_proofs WHERE workspace_id=o.workspace_id AND event_key=o.event_key AND occurrence_key='technical:'||o.id;
 IF existing IS NOT NULL THEN RETURN existing;END IF;
 s:=public.deal_technical_scope_occurrence_snapshot(o.id);e.id:=gen_random_uuid();e.workspace_id:=o.workspace_id;e.owner_id:=(s->>'created_by')::uuid;
 e.entity:='deal_technical_scope_requests';e.entity_id:=o.request_id;e.event_type:='updated';e.after:=s;e.notification_event_key:=o.event_key;
 INSERT INTO public.notification_business_event_proofs(event_id,root_event_id,workspace_id,event_key,source_table,source_id,producer_table,producer_id,reference_id,source_revision,occurrence_key,payload_hash,occurred_at)
 VALUES(e.id,e.id,e.workspace_id,e.notification_event_key,e.entity,e.entity_id,'deal_technical_scope_occurrences',o.id,o.id,encode(sha256(convert_to(s::text,'UTF8')),'hex'),'technical:'||o.id,techerp_api.notification_business_event_hash(e),o.created_at);
 INSERT INTO public.workflow_events(id,workspace_id,owner_id,entity,entity_id,event_type,after,notification_event_key) VALUES(e.id,e.workspace_id,e.owner_id,e.entity,e.entity_id,e.event_type,e.after,e.notification_event_key);
 RETURN e.id;
END $$;
REVOKE ALL ON FUNCTION techerp_api.technical_scope_emit(uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION techerp_api.technical_scope_capture() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$ BEGIN
 PERFORM techerp_api.technical_scope_emit(NEW.id);RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION techerp_api.technical_scope_capture() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER technical_scope_notification_capture AFTER INSERT ON public.deal_technical_scope_occurrences FOR EACH ROW EXECUTE FUNCTION techerp_api.technical_scope_capture();

-- Extend canonical functions in place. Assert every known seam, preserving function OIDs,
-- ownership, ACLs and all existing channel/source branches; never rename an installed helper.
DO $extend$ DECLARE sig text;d text;needle text;replacement text;BEGIN
 FOR sig,needle,replacement IN VALUES
 ('techerp_api.notification_source_visible(uuid,uuid,text,uuid)','BEGIN',E'BEGIN\n IF p_table=''deal_technical_scope_requests'' THEN RETURN techerp_api.technical_scope_subject_visible(p_ws,p_user,p_id);END IF;'),
 ('techerp_api.notification_center_source_visible(uuid,uuid,text,uuid)','BEGIN',E'BEGIN\n IF p_table=''deal_technical_scope_requests'' THEN RETURN techerp_api.technical_scope_center_visible(p_ws,p_user,p_id);END IF;'),
 ('techerp_api.notification_source_snapshot(text,uuid,uuid)','SELECT CASE p_entity',E'SELECT CASE p_entity\n WHEN ''deal_technical_scope_requests'' THEN (SELECT public.deal_technical_scope_notification_snapshot(p_record) WHERE EXISTS(SELECT 1 FROM public.deal_technical_scope_requests WHERE id=p_record AND workspace_id=p_workspace))'),
 ('techerp_api.notification_business_category(text)','SELECT CASE',E'SELECT CASE\n WHEN p_key IN(''crm.technical_scope.first_response_overdue'',''crm.technical_scope.delivery_overdue'') THEN ''sla''\n WHEN techerp_api.technical_scope_event(p_key) THEN ''task'''),
 ('techerp_api.notification_business_proof_current(public.notification_business_event_proofs)','BEGIN',E'BEGIN\n IF techerp_api.technical_scope_event(p.event_key) THEN RETURN techerp_api.technical_scope_proof_current(p);END IF;'),
 ('public.notification_business_event_check(uuid,uuid,integer)','PERFORM techerp_api.notification_service();',E'PERFORM techerp_api.notification_service();\n IF EXISTS(SELECT 1 FROM public.workflow_events WHERE id=p_event AND entity=''deal_technical_scope_requests'') THEN RETURN techerp_api.technical_scope_event_check(p_event,p_workflow,p_version);END IF;'),
 ('techerp_api.sales_worker_check(text,uuid,uuid,uuid,jsonb)','IF t=''inbox_channel_occurrences'' THEN',E'IF t=''deal_technical_scope_requests'' THEN\n IF EXISTS(SELECT 1 FROM jsonb_object_keys(ref) k WHERE k NOT IN(''record_table'',''table'',''id'',''action'')) OR coalesce(ref->>''action'',''view'')<>''view'' OR coalesce(ref->>''id'','''') !~* ''^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'' OR NOT techerp_api.technical_scope_subject_visible(p_ws,p_user,(ref->>''id'')::uuid) THEN RETURN false;END IF;\n ELSIF t=''inbox_channel_occurrences'' THEN'),
 ('techerp_api.notification_people_recipient(uuid,uuid)',E'IF p.event_key IS DISTINCT FROM ''people.approval.pending'' THEN RETURN true;END IF;',E'IF techerp_api.technical_scope_event(p.event_key) THEN\n SELECT * INTO root FROM public.notification_business_event_proofs WHERE event_id=p.root_event_id;\n RETURN techerp_api.technical_scope_proof_current(root) AND public.is_workspace_member(root.workspace_id,p_user) AND public.deal_technical_scope_occurrence_target(root.producer_id,p_user);END IF;\n IF p.event_key IS DISTINCT FROM ''people.approval.pending'' THEN RETURN true;END IF;'),
 ('techerp_api.notification_center_capture()','ELSIF t IN(''whatsapp_messages'',''leads''','ELSIF t IN(''deal_technical_scope_requests'',''whatsapp_messages'',''leads'''),
 ('techerp_api.notification_center_module(text)','WHEN p_table IN(''whatsapp_messages'',''leads''','WHEN p_table IN(''deal_technical_scope_requests'',''whatsapp_messages'',''leads''')
 LOOP
  d:=pg_get_functiondef(sig::regprocedure);
  IF (length(d)-length(replace(d,needle,'')))/length(needle)<>1 THEN RAISE EXCEPTION 'Unknown canonical technical seam: % / %',sig,needle;END IF;
  EXECUTE replace(d,needle,replacement);
 END LOOP;
 -- Both dispatch versions retain the full existing adapter/ledger path. The v1 call
 -- cannot bypass protected channels for this source; technical rules use v2 only.
 d:=pg_get_functiondef('public.notification_workflow_dispatch(uuid,uuid,integer,text,uuid,jsonb,text,text,text)'::regprocedure);
 needle:='BEGIN';IF (length(d)-length(replace(d,needle,'')))/length(needle)<>1 THEN RAISE EXCEPTION 'Unknown inapp technical seam';END IF;
 EXECUTE replace(d,needle,E'BEGIN\n IF p_entity=''deal_technical_scope_requests'' THEN RAISE EXCEPTION ''Use os canais protegidos para o pedido técnico.'' USING ERRCODE=''42501'';END IF;');
 d:=pg_get_functiondef('public.notification_workflow_dispatch_v2(uuid,uuid,integer,text,uuid,jsonb,text,text,text,jsonb)'::regprocedure);
 needle:='''workflow_owner'',''user'',''source_responsible'',''source_creator'',''area_manager''';
 IF (length(d)-length(replace(d,needle,'')))/length(needle)<>1 THEN RAISE EXCEPTION 'Unknown technical recipient enum seam';END IF;
 d:=replace(d,needle,'''technical_substitute'','||needle);
 needle:='CASE kind';IF (length(d)-length(replace(d,needle,'')))/length(needle)<>1 THEN RAISE EXCEPTION 'Unknown technical recipient seam';END IF;
 d:=replace(d,needle,E'IF kind=''technical_substitute'' AND p_entity<>''deal_technical_scope_requests'' THEN RAISE EXCEPTION ''Substituto exige pedido técnico.'' USING ERRCODE=''22023'';END IF;\n CASE kind\n WHEN ''technical_substitute'' THEN selected:=ARRAY[public.deal_technical_scope_notification_substitute(p_record)];');
 needle:='href:=CASE p_entity';IF (length(d)-length(replace(d,needle,'')))/length(needle)<>1 THEN RAISE EXCEPTION 'Unknown technical href seam';END IF;
 d:=replace(d,needle,needle||E' WHEN ''deal_technical_scope_requests'' THEN (SELECT public.deal_technical_scope_href(r) FROM public.deal_technical_scope_requests r WHERE id=p_record AND workspace_id=w)');
 needle:='FOR rule IN SELECT value FROM jsonb_array_elements(p_rules) LOOP';
 IF (length(d)-length(replace(d,needle,'')))/length(needle)<>1 THEN RAISE EXCEPTION 'Unknown technical config seam';END IF;
 d:=replace(d,needle,E'IF p_entity=''deal_technical_scope_requests'' THEN\n IF NOT techerp_api.technical_scope_actions_valid(jsonb_build_array(jsonb_build_object(''type'',''send_notification'',''recipients'',p_rules,''delivery'',config)),resolved_event,coalesce((source->>''urgent'')::boolean,false)) THEN RAISE EXCEPTION ''Canais técnicos inválidos.'' USING ERRCODE=''42501'';END IF;\n END IF;\n '||needle);
 -- Ignore caller-supplied title/body for the technical source, even for forged service calls.
 needle:='href:=CASE p_entity';d:=replace(d,needle,E'IF p_entity=''deal_technical_scope_requests'' THEN title:=''Solicitação técnica atualizada'';body:=''Acesse o pedido técnico para consultar a atualização e seus prazos.'';END IF;\n '||needle);
 EXECUTE d;
END $extend$;

-- A source reference in Workflow preview/list is evaluated using the current reader,
-- never the CRM deal projection; no write action is authorized for this entity.
DO $reference$ DECLARE d text;needle text;BEGIN
 d:=pg_get_functiondef('public.sales_event_reference_access(text,uuid)'::regprocedure);needle:='BEGIN';
 IF (length(d)-length(replace(d,needle,'')))/length(needle)<>1 THEN RAISE EXCEPTION 'Unknown technical reference seam';END IF;
 EXECUTE replace(d,needle,E'BEGIN\n IF e=''deal_technical_scope_requests'' THEN RETURN public.deal_technical_scope_access(i,''view'');END IF;');
END $reference$;

-- One bounded priority slice reserves the existing engine for urgent/time-critical
-- technical events. Workspaces with >100 eligible workflows use the regular queue,
-- so a priority batch can never mark an event processed after truncating its rules.
CREATE FUNCTION public.deal_technical_scope_notification_batches(p_limit integer DEFAULT 10) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$ DECLARE candidate uuid;BEGIN
 PERFORM techerp_api.notification_service();IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 10 THEN RAISE EXCEPTION 'Lote técnico inválido.' USING ERRCODE='22023';END IF;
 -- Explicit activation monitors still-open deadlines, including missed deadlines before
 -- activation. It never replays historical opening/ready/cancelled transitions.
 FOR candidate IN SELECT o.id FROM public.deal_technical_scope_occurrences o
 WHERE o.deadline_kind IS NOT NULL AND public.deal_technical_scope_occurrence_current(o.id)
 AND NOT EXISTS(SELECT 1 FROM public.notification_business_event_proofs p WHERE p.workspace_id=o.workspace_id AND p.event_key=o.event_key AND p.occurrence_key='technical:'||o.id)
 AND EXISTS(SELECT 1 FROM public.workflows f WHERE f.workspace_id=o.workspace_id AND f.entity='deal_technical_scope_requests' AND f.enabled AND f.status='published' AND f.trigger#>>'{notification_event,key}'=o.event_key)
 ORDER BY o.deadline_at,o.id LIMIT p_limit LOOP PERFORM techerp_api.technical_scope_emit(candidate);END LOOP;
 RETURN coalesce((WITH rules AS(SELECT workspace_id,array_agg(id ORDER BY id) ids FROM public.workflows WHERE entity='deal_technical_scope_requests' AND enabled AND status='published' GROUP BY workspace_id HAVING count(*)<=100),
 events AS(SELECT e.* FROM public.workflow_events e JOIN rules f USING(workspace_id) WHERE e.entity='deal_technical_scope_requests' AND e.processed_at IS NULL AND e.run_at<=now()
 ORDER BY CASE WHEN e.notification_event_key IN('crm.technical_scope.first_response_overdue','crm.technical_scope.delivery_overdue') THEN 0 WHEN e.after->>'urgent'='true' THEN 1 ELSE 2 END,e.created_at,e.id LIMIT p_limit),
 batches AS(SELECT e.workspace_id,array_agg(e.id ORDER BY e.created_at,e.id) ids FROM events e GROUP BY e.workspace_id)
 SELECT jsonb_agg(jsonb_build_object('workspaceId',b.workspace_id,'eventIds',b.ids,'workflowIds',r.ids) ORDER BY b.workspace_id) FROM batches b JOIN rules r USING(workspace_id)),'[]');
END $$;
REVOKE ALL ON FUNCTION public.deal_technical_scope_notification_batches(integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.deal_technical_scope_notification_batches(integer) TO service_role;

CREATE TABLE public.deal_technical_scope_notification_workflows(
 workspace_id uuid NOT NULL REFERENCES public.workspaces(id),event_key text NOT NULL,
 workflow_id uuid NOT NULL UNIQUE REFERENCES public.workflows(id),installed_by uuid NOT NULL REFERENCES public.profiles(id),
 definition jsonb NOT NULL,installed_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(workspace_id,event_key),
 CHECK(techerp_api.technical_scope_event(event_key))
);
CREATE TABLE public.deal_technical_scope_notification_activations(
 workspace_id uuid NOT NULL REFERENCES public.workspaces(id),actor_id uuid NOT NULL REFERENCES public.profiles(id),operation_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(workspace_id,actor_id,operation_id)
);
ALTER TABLE public.deal_technical_scope_notification_workflows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deal_technical_scope_notification_activations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.deal_technical_scope_notification_workflows,public.deal_technical_scope_notification_activations FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION techerp_api.technical_scope_notification_actor(p_manage boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$ DECLARE c jsonb:=public.work_access_context();w uuid:=(c->>'workspace')::uuid;u uuid:=auth.uid();BEGIN
 IF u IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' OR current_setting('app.api_subject',true)='on' OR c->>'actor' IS DISTINCT FROM u::text OR NOT public.is_workspace_member(w,u)
 OR NOT(c->'keys'?'techsales.technical_scope.assign.workspace') OR NOT(c->'keys'?'system.workflows.view.workspace') THEN RAISE EXCEPTION 'Sem permissão para consultar os avisos técnicos.' USING ERRCODE='42501';END IF;
 IF p_manage AND(coalesce((c->>'read_only')::boolean,true) OR NOT(c->'keys' ?& ARRAY['system.workflows.create.workspace','system.workflows.update.workspace','system.workflows.manage.workspace'])
  OR NOT techerp_api.notification_transport_allowed(w,u,'email') OR NOT techerp_api.notification_transport_allowed(w,u,'whatsapp')) THEN RAISE EXCEPTION 'A ativação exige gerenciar Workflows e os canais externos, sem modo somente leitura.' USING ERRCODE='42501';END IF;
 RETURN c;
END $$;
CREATE FUNCTION techerp_api.technical_scope_workflow_definition(f public.workflows) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $$
 SELECT jsonb_build_object('name',f.name,'entity',f.entity,'enabled',f.enabled,'owner_id',f.owner_id,'execution_user_id',f.execution_user_id,'status',f.status,'published_version',f.published_version,
 'trigger',f.trigger,'actions',f.actions,'goal_filters',f.goal_filters,'draft_trigger',f.draft_trigger,'draft_actions',f.draft_actions,'draft_goal_filters',f.draft_goal_filters)
$$;
-- Same canonical authenticated draft -> publication fields as saveWorkflow/publishWorkflow.
-- The private non-owner role applies the installed Workflow RLS, instead of bypassing it.
CREATE FUNCTION techerp_api.technical_scope_workflow_install(p_key text,p_name text,p_actions jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$ DECLARE c jsonb:=public.work_access_context();u uuid:=auth.uid();w uuid:=(c->>'workspace')::uuid;i uuid;t jsonb;BEGIN
 IF auth.role() IS DISTINCT FROM 'authenticated' OR c->>'actor' IS DISTINCT FROM u::text OR coalesce((c->>'read_only')::boolean,true)
 OR NOT(c->'keys' ?& ARRAY['techsales.technical_scope.assign.workspace','system.workflows.view.workspace','system.workflows.create.workspace','system.workflows.update.workspace','system.workflows.manage.workspace'])
 OR techerp_api.technical_scope_event(p_key) IS NOT TRUE THEN RAISE EXCEPTION 'Ativação técnica indisponível.' USING ERRCODE='42501';END IF;
 t:=jsonb_build_object('event','updated','notification_event',jsonb_build_object('key',p_key),'filters','[]'::jsonb,'reenroll',jsonb_build_object('enabled',true,'events',jsonb_build_array('updated')));
 INSERT INTO public.workflows(workspace_id,owner_id,name,entity,enabled,status,trigger,actions,goal_filters,draft_trigger,draft_actions,draft_goal_filters)
 VALUES(w,u,p_name,'deal_technical_scope_requests',true,'draft','{}','[]','[]',t,p_actions,'[]') RETURNING id INTO i;
 UPDATE public.workflows SET trigger=draft_trigger,actions=draft_actions,goal_filters=draft_goal_filters,status='published',published_version=coalesce(published_version,0)+1,execution_user_id=u,last_published_at=clock_timestamp() WHERE id=i AND workspace_id=w;
 IF NOT FOUND THEN RAISE EXCEPTION 'Publicação de workflow não autorizada.' USING ERRCODE='42501';END IF;RETURN i;
END $$;
DO $owner$ DECLARE had boolean:=has_schema_privilege('techerp_api_subject','techerp_api','CREATE');BEGIN
 IF NOT had THEN GRANT CREATE ON SCHEMA techerp_api TO techerp_api_subject;END IF;
 ALTER FUNCTION techerp_api.technical_scope_workflow_install(text,text,jsonb) OWNER TO techerp_api_subject;
 IF NOT had THEN REVOKE CREATE ON SCHEMA techerp_api FROM techerp_api_subject;END IF;
END $owner$;
REVOKE ALL ON FUNCTION techerp_api.technical_scope_notification_actor(boolean),techerp_api.technical_scope_workflow_definition(public.workflows),techerp_api.technical_scope_workflow_install(text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
DO $installer$ BEGIN EXECUTE format('GRANT EXECUTE ON FUNCTION techerp_api.technical_scope_workflow_install(text,text,jsonb) TO %I',current_user);END $installer$;
GRANT EXECUTE ON FUNCTION techerp_api.technical_scope_event(text) TO techerp_api_subject;
CREATE FUNCTION public.deal_technical_scope_notification_setup(p_workspace uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c jsonb:=techerp_api.technical_scope_notification_actor();w uuid:=(c->>'workspace')::uuid;u uuid:=auth.uid();p public.notification_delivery_policies;items jsonb;enabled boolean;manage boolean;es text;ws text;er text;wr text;BEGIN
 IF p_workspace IS DISTINCT FROM w THEN RAISE EXCEPTION 'O workspace mudou; reabra a configuração.' USING ERRCODE='42501';END IF;
 SELECT * INTO p FROM public.notification_delivery_policies WHERE workspace_id=w;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',f.id,'eventKey',m.event_key,'name',f.name,'status',f.status,'enabled',f.enabled,'version',coalesce(f.published_version,0),'modified',m.definition IS DISTINCT FROM techerp_api.technical_scope_workflow_definition(f)) ORDER BY m.event_key),'[]'),
 count(*)=8 AND bool_and(f.enabled AND f.status='published' AND f.entity='deal_technical_scope_requests' AND f.trigger#>>'{notification_event,key}'=m.event_key AND public.is_workspace_member(w,coalesce(f.execution_user_id,f.owner_id)) AND public.sales_context_access(public.work_subject_context(w,coalesce(f.execution_user_id,f.owner_id)),w,'system.workflows','view',ARRAY[f.owner_id]) AND public.sales_context_access(public.work_subject_context(w,coalesce(f.execution_user_id,f.owner_id)),w,'system.workflows','manage',ARRAY[f.owner_id])) INTO items,enabled FROM public.deal_technical_scope_notification_workflows m JOIN public.workflows f ON f.id=m.workflow_id AND f.workspace_id=m.workspace_id WHERE m.workspace_id=w;
 manage:=NOT coalesce((c->>'read_only')::boolean,true) AND c->'keys' ?& ARRAY['system.workflows.create.workspace','system.workflows.update.workspace','system.workflows.manage.workspace']
 AND techerp_api.notification_transport_allowed(w,u,'email') AND techerp_api.notification_transport_allowed(w,u,'whatsapp');
 es:=CASE WHEN NOT coalesce(p.email_enabled,false) THEN 'disabled' ELSE 'configured' END;
 er:=CASE WHEN es='disabled' THEN 'E-mail desativado na política do workspace; os avisos no app continuam sujeitos às preferências.' ELSE 'Política habilitada. Permissões, endereço confirmado, preferências e horário de silêncio serão conferidos em cada entrega.' END;
 ws:=CASE WHEN NOT coalesce(p.whatsapp_enabled,false) THEN 'disabled'
 WHEN NOT EXISTS(SELECT 1 FROM public.wa_cloud_numbers n JOIN public.wa_cloud_connections x ON x.id=n.connection_id AND x.workspace_id=n.workspace_id WHERE n.workspace_id=w AND n.phone_number_id=p.wa_sender_id AND n.available AND n.status='CONNECTED' AND x.enabled AND x.webhook_verified_at IS NOT NULL AND upper(coalesce(n.quality_rating,'')) IN('HIGH','GREEN')) OR p.wa_template_name IS NULL OR p.wa_estimated_unit_micros<=0 OR p.wa_daily_budget_micros<p.wa_estimated_unit_micros THEN 'unknown'
 WHEN NOT EXISTS(SELECT 1 FROM public.notification_delivery_consents WHERE workspace_id=w AND user_id=u AND granted_at IS NOT NULL AND revoked_at IS NULL) THEN 'consent_required' ELSE 'configured' END;
 wr:=CASE ws WHEN 'disabled' THEN 'WhatsApp desativado na política do workspace; a ativação técnica não altera canais nem consentimentos.' WHEN 'unknown' THEN 'Confira remetente oficial, modelo UTILITY aprovado, qualidade, orçamento e política na NOTIFICA-CENTRAL.' WHEN 'consent_required' THEN 'Seu consentimento não está registrado. Cada destinatário deve consentir e manter seu telefone válido; não há adesão automática.' ELSE 'Configuração detectada. Cada entrega ainda depende do consentimento individual, modelo aprovado, preferências, silêncio e limites; somente urgências ou atrasos usam WhatsApp.' END;
 IF NOT manage THEN er:=er||' Para ativar, são necessárias permissões de Workflows e de envio por e-mail/WhatsApp.';END IF;
 RETURN jsonb_build_object('canManage',manage,'enabled',coalesce(enabled,false),'workflows',items,'readiness',jsonb_build_object('email',jsonb_build_object('status',es,'reason',er),'whatsapp',jsonb_build_object('status',ws,'reason',wr)));
END $$;
CREATE FUNCTION public.deal_technical_scope_notifications_activate(p_workspace uuid,p_operation uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c jsonb:=techerp_api.technical_scope_notification_actor(true);w uuid:=(c->>'workspace')::uuid;u uuid:=auth.uid();key text;label text;i uuid;normal jsonb;urgent jsonb;actions jsonb;recipients jsonb;f public.workflows;m public.deal_technical_scope_notification_workflows;BEGIN
 IF p_workspace IS DISTINCT FROM w THEN RAISE EXCEPTION 'O workspace mudou; reabra a configuração.' USING ERRCODE='42501';END IF;
 IF p_operation IS NULL THEN RAISE EXCEPTION 'Operação de ativação inválida.' USING ERRCODE='22023';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('technical-notification-setup:'||w,0));
 FOR key,label IN VALUES('crm.technical_scope.requested','Apoio técnico solicitado'),('crm.technical_scope.clarification_requested','Complementação ao Comercial'),('crm.technical_scope.complemented','Informações técnicas complementadas'),('crm.technical_scope.ready','Escopo técnico concluído'),('crm.technical_scope.deadline_changed','Prazos técnicos alterados'),('crm.technical_scope.cancelled','Solicitação técnica cancelada'),('crm.technical_scope.first_response_overdue','Primeira resposta técnica atrasada'),('crm.technical_scope.delivery_overdue','Entrega técnica atrasada') LOOP
  SELECT * INTO m FROM public.deal_technical_scope_notification_workflows WHERE workspace_id=w AND event_key=key;
  IF FOUND THEN SELECT * INTO f FROM public.workflows WHERE id=m.workflow_id AND workspace_id=w;
   IF NOT FOUND OR m.definition IS DISTINCT FROM techerp_api.technical_scope_workflow_definition(f) THEN RAISE EXCEPTION 'Uma regra técnica foi alterada. Revise-a em Workflows; a ativação não sobrescreve alterações.' USING ERRCODE='40001';END IF;
   CONTINUE;
  END IF;
  recipients:=CASE WHEN key IN('crm.technical_scope.ready','crm.technical_scope.clarification_requested') THEN '[{"kind":"source_creator"}]'::jsonb
   WHEN key IN('crm.technical_scope.first_response_overdue','crm.technical_scope.delivery_overdue') THEN '[{"kind":"source_responsible"},{"kind":"technical_substitute"}]'::jsonb
   WHEN key IN('crm.technical_scope.deadline_changed','crm.technical_scope.cancelled') THEN '[{"kind":"source_responsible"},{"kind":"source_creator"}]'::jsonb ELSE '[{"kind":"source_responsible"}]'::jsonb END;
  normal:=jsonb_build_object('type','send_notification','title',label,'body','Acesse o pedido técnico para consultar a atualização e seus prazos.','recipients',recipients,'delivery',jsonb_build_object('channels',jsonb_build_array('inapp','email'),'fallback','none','priority','normal'));
  urgent:=jsonb_set(normal,'{delivery}',jsonb_build_object('channels',jsonb_build_array('inapp','whatsapp'),'fallback','email','priority','high'));
  actions:=CASE WHEN key IN('crm.technical_scope.first_response_overdue','crm.technical_scope.delivery_overdue') THEN jsonb_build_array(urgent) ELSE jsonb_build_array(jsonb_build_object('type','branch_if','filters',jsonb_build_array(jsonb_build_object('field','urgent','op','eq','value',true)),'then',jsonb_build_array(urgent),'else',jsonb_build_array(normal))) END;
  i:=techerp_api.technical_scope_workflow_install(key,'Apoio técnico · '||label,actions);SELECT * INTO f FROM public.workflows WHERE id=i AND workspace_id=w;
  IF f.status IS DISTINCT FROM 'published' OR f.execution_user_id IS DISTINCT FROM u THEN RAISE EXCEPTION 'A regra técnica não foi publicada.';END IF;
  INSERT INTO public.deal_technical_scope_notification_workflows(workspace_id,event_key,workflow_id,installed_by,definition) VALUES(w,key,i,u,techerp_api.technical_scope_workflow_definition(f));
 END LOOP;
 INSERT INTO public.deal_technical_scope_notification_activations(workspace_id,actor_id,operation_id) VALUES(w,u,p_operation) ON CONFLICT DO NOTHING;
 RETURN public.deal_technical_scope_notification_setup(p_workspace);
END $$;
REVOKE ALL ON FUNCTION public.deal_technical_scope_notification_setup(uuid),public.deal_technical_scope_notifications_activate(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.deal_technical_scope_notification_setup(uuid),public.deal_technical_scope_notifications_activate(uuid,uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
