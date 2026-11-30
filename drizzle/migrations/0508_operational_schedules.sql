-- P16. Explicit calendars and independent operational schedules. No document,
-- contract/service/project date, People target, SLA or financial write.
INSERT INTO public.permissions(key,module,resource,action,scope,label_pt,description,is_system) VALUES
 ('techcontracts.business_calendars.view.workspace','techcontracts','business_calendars','view','workspace','Consultar calendários operacionais','Consulta calendários do workspace ativo. Não altera cronogramas ou metas individuais.',true),
 ('techcontracts.business_calendars.manage.workspace','techcontracts','business_calendars','manage','workspace','Gerenciar calendários operacionais','Grava versões explícitas de semana, fuso e exceções; não modifica retroativamente cronogramas existentes.',true),
 ('techcontracts.operational_schedules.manage.workspace','techcontracts','operational_schedules','manage','workspace','Gerenciar cronograma operacional','Exige leitura e edição do próprio contrato. Registra previsão separada de documentos, execução e financeiro.',true)
ON CONFLICT(key) DO NOTHING;
CREATE SCHEMA operational_schedule_private;
REVOKE ALL ON SCHEMA operational_schedule_private FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE operational_schedule_private.calendar_revisions(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid NOT NULL,calendar_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision>0),actor_id uuid NOT NULL,request_id uuid NOT NULL,
 request_fingerprint text NOT NULL CHECK(request_fingerprint~'^[a-f0-9]{64}$'),reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 10 AND 2000),definition jsonb NOT NULL CHECK(jsonb_typeof(definition)='object'),created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(calendar_id,revision),UNIQUE(workspace_id,actor_id,request_id)
);
CREATE TABLE operational_schedule_private.calendar_heads(calendar_id uuid PRIMARY KEY,workspace_id uuid NOT NULL,revision_id uuid NOT NULL REFERENCES operational_schedule_private.calendar_revisions(id));
CREATE INDEX operational_calendar_workspace ON operational_schedule_private.calendar_heads(workspace_id,calendar_id);
CREATE TABLE operational_schedule_private.schedule_revisions(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid NOT NULL,contract_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision>0),actor_id uuid NOT NULL,request_id uuid NOT NULL,
 request_fingerprint text NOT NULL CHECK(request_fingerprint~'^[a-f0-9]{64}$'),reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 10 AND 2000),calendar_revision_id uuid NOT NULL REFERENCES operational_schedule_private.calendar_revisions(id),
 plan jsonb NOT NULL CHECK(jsonb_typeof(plan)='object'),computed jsonb NOT NULL CHECK(jsonb_typeof(computed)='object'),source_hash text NOT NULL CHECK(source_hash~'^[a-f0-9]{64}$'),created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(contract_id,revision),UNIQUE(workspace_id,actor_id,request_id)
);
CREATE TABLE operational_schedule_private.schedule_heads(contract_id uuid PRIMARY KEY,workspace_id uuid NOT NULL,revision_id uuid NOT NULL REFERENCES operational_schedule_private.schedule_revisions(id));
CREATE INDEX operational_schedule_history ON operational_schedule_private.schedule_revisions(contract_id,revision DESC);
ALTER TABLE operational_schedule_private.calendar_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE operational_schedule_private.calendar_heads ENABLE ROW LEVEL SECURITY;
ALTER TABLE operational_schedule_private.schedule_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE operational_schedule_private.schedule_heads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA operational_schedule_private FROM PUBLIC,anon,authenticated,service_role,techerp_api_subject;
CREATE FUNCTION operational_schedule_private.immutable_revision() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN RAISE EXCEPTION 'O histórico operacional é imutável.' USING ERRCODE='42501';END $$;
CREATE TRIGGER business_calendar_immutable BEFORE UPDATE OR DELETE ON operational_schedule_private.calendar_revisions FOR EACH ROW EXECUTE FUNCTION operational_schedule_private.immutable_revision();
CREATE TRIGGER operational_schedule_immutable BEFORE UPDATE OR DELETE ON operational_schedule_private.schedule_revisions FOR EACH ROW EXECUTE FUNCTION operational_schedule_private.immutable_revision();

GRANT USAGE,CREATE ON SCHEMA operational_schedule_private TO techerp_api_subject;
CREATE FUNCTION operational_schedule_private.visible_contract(p_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$SELECT EXISTS(SELECT 1 FROM public.contracts WHERE id=p_id)$$;
CREATE FUNCTION operational_schedule_private.writable_contract(p_id uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE found_id uuid;BEGIN SELECT id INTO found_id FROM public.contracts WHERE id=p_id FOR UPDATE;RETURN found_id IS NOT NULL;END $$;
ALTER FUNCTION operational_schedule_private.visible_contract(uuid) OWNER TO techerp_api_subject;
ALTER FUNCTION operational_schedule_private.writable_contract(uuid) OWNER TO techerp_api_subject;
REVOKE CREATE ON SCHEMA operational_schedule_private FROM techerp_api_subject;
CREATE FUNCTION operational_schedule_private.actor() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c jsonb:=public.work_access_context();BEGIN
 IF auth.uid() IS NULL OR c->>'actor' IS DISTINCT FROM auth.uid()::text OR c->>'workspace' IS NULL OR NOT public.is_workspace_member((c->>'workspace')::uuid,auth.uid()) THEN RAISE EXCEPTION 'Workspace indisponível.' USING ERRCODE='42501';END IF;RETURN c;
END $$;
CREATE FUNCTION operational_schedule_private.has_key(c jsonb,p_key text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT coalesce((c->'keys')?p_key,false) AND public.user_has_permission(auth.uid(),(c->>'workspace')::uuid,p_key)
$$;
CREATE FUNCTION operational_schedule_private.contract(p_id uuid,p_write boolean) RETURNS public.contracts LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE ctx jsonb:=operational_schedule_private.actor();c public.contracts;BEGIN
 IF NOT public.work_record_context_access(ctx,'techcontracts.contracts',p_id,'view') OR NOT operational_schedule_private.visible_contract(p_id) THEN RAISE EXCEPTION 'Contrato indisponível.' USING ERRCODE='42501';END IF;
 SELECT * INTO c FROM public.contracts WHERE id=p_id AND workspace_id=(ctx->>'workspace')::uuid;
 IF c.id IS NULL OR(p_write AND(public.is_read_only_view() OR NOT public.work_record_context_access(ctx,'techcontracts.contracts',p_id,'update') OR NOT operational_schedule_private.has_key(ctx,'techcontracts.operational_schedules.manage.workspace'))) THEN RAISE EXCEPTION 'Sem permissão para alterar o cronograma.' USING ERRCODE='42501';END IF;RETURN c;
END $$;
CREATE FUNCTION operational_schedule_private.date_value(p_text text) RETURNS date LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public AS $$
DECLARE d date;BEGIN
 IF p_text IS NULL OR p_text!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR left(p_text,4)='0000' THEN RAISE EXCEPTION 'Data inválida.' USING ERRCODE='22023';END IF;
 BEGIN d:=p_text::date;EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'Data inválida.' USING ERRCODE='22023';END;
 IF to_char(d,'YYYY-MM-DD')<>p_text THEN RAISE EXCEPTION 'Data inválida.' USING ERRCODE='22023';END IF;RETURN d;
END $$;
CREATE FUNCTION operational_schedule_private.calendar_definition(p jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE entry jsonb;days integer[]:='{}';dates date[]:='{}';d date;n numeric;exceptions jsonb:='[]';BEGIN
 IF p IS NULL OR jsonb_typeof(p)<>'object' OR EXISTS(SELECT 1 FROM jsonb_object_keys(p)k WHERE k NOT IN('name','timeZone','weekdays','exceptions','confirmed'))
 OR NOT(p?'name' AND p?'timeZone' AND p?'weekdays' AND p?'exceptions' AND p?'confirmed') OR p->'confirmed'<>'true'::jsonb
 OR jsonb_typeof(p->'name')<>'string' OR length(btrim(p->>'name')) NOT BETWEEN 1 AND 120 OR jsonb_typeof(p->'timeZone')<>'string'
 OR length(btrim(p->>'timeZone')) NOT BETWEEN 1 AND 100 OR NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=btrim(p->>'timeZone'))
 OR jsonb_typeof(p->'weekdays')<>'array' OR jsonb_array_length(p->'weekdays') NOT BETWEEN 1 AND 7
 OR jsonb_typeof(p->'exceptions')<>'array' OR jsonb_array_length(p->'exceptions')>500 THEN RAISE EXCEPTION 'Confira nome, fuso, expediente e exceções do calendário.' USING ERRCODE='22023';END IF;
 FOR entry IN SELECT value FROM jsonb_array_elements(p->'weekdays') LOOP
  IF jsonb_typeof(entry)<>'number' THEN RAISE EXCEPTION 'Dia da semana inválido.' USING ERRCODE='22023';END IF;n:=entry::text::numeric;
  IF n<>trunc(n) OR n NOT BETWEEN 1 AND 7 OR n::integer=ANY(days) THEN RAISE EXCEPTION 'Dia da semana inválido ou repetido.' USING ERRCODE='22023';END IF;days:=array_append(days,n::integer);
 END LOOP;
 FOR entry IN SELECT value FROM jsonb_array_elements(p->'exceptions') LOOP
  IF jsonb_typeof(entry)<>'object' OR EXISTS(SELECT 1 FROM jsonb_object_keys(entry)k WHERE k NOT IN('date','isWorking','label')) OR NOT(entry?'date' AND entry?'isWorking' AND entry?'label') OR jsonb_typeof(entry->'date')<>'string' OR jsonb_typeof(entry->'isWorking')<>'boolean' OR jsonb_typeof(entry->'label')<>'string' OR length(btrim(entry->>'label'))>120 THEN RAISE EXCEPTION 'Exceção inválida.' USING ERRCODE='22023';END IF;
  d:=operational_schedule_private.date_value(entry->>'date');IF d=ANY(dates) THEN RAISE EXCEPTION 'Data de exceção repetida.' USING ERRCODE='22023';END IF;dates:=array_append(dates,d);
  exceptions:=exceptions||jsonb_build_array(jsonb_build_object('date',d,'isWorking',entry->'isWorking','label',btrim(entry->>'label')));
 END LOOP;
 RETURN jsonb_build_object('name',btrim(p->>'name'),'timeZone',btrim(p->>'timeZone'),'confirmed',true,'weekdays',(SELECT jsonb_agg(x ORDER BY x) FROM unnest(days)x),'exceptions',(SELECT coalesce(jsonb_agg(x.value ORDER BY x.value->>'date'),'[]') FROM jsonb_array_elements(exceptions)x));
END $$;
CREATE FUNCTION operational_schedule_private.schedule_plan(p jsonb) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public AS $$
DECLARE entry jsonb;items jsonb:='[]';seen uuid[]:='{}';i uuid;offset_days numeric;duration_days numeric;start_on date;BEGIN
 IF p IS NULL OR jsonb_typeof(p)<>'object' OR EXISTS(SELECT 1 FROM jsonb_object_keys(p)k WHERE k NOT IN('startOn','includeStartDay','items')) OR NOT(p?'startOn' AND p?'includeStartDay' AND p?'items') OR jsonb_typeof(p->'includeStartDay')<>'boolean' OR jsonb_typeof(p->'items')<>'array' OR jsonb_array_length(p->'items')>50 THEN RAISE EXCEPTION 'Plano inválido; informe até 50 etapas.' USING ERRCODE='22023';END IF;
 IF p->'startOn'<>'null'::jsonb THEN IF jsonb_typeof(p->'startOn')<>'string' THEN RAISE EXCEPTION 'Data de início inválida.' USING ERRCODE='22023';END IF;start_on:=operational_schedule_private.date_value(p->>'startOn');END IF;
 FOR entry IN SELECT value FROM jsonb_array_elements(p->'items') LOOP
  IF jsonb_typeof(entry)<>'object' OR EXISTS(SELECT 1 FROM jsonb_object_keys(entry)k WHERE k NOT IN('id','label','offsetBusinessDays','durationBusinessDays')) OR NOT(entry?'id' AND entry?'label' AND entry?'offsetBusinessDays' AND entry?'durationBusinessDays') OR jsonb_typeof(entry->'id')<>'string' OR(entry->>'id')!~*'^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' OR jsonb_typeof(entry->'label')<>'string' OR length(btrim(entry->>'label')) NOT BETWEEN 1 AND 200 OR jsonb_typeof(entry->'offsetBusinessDays')<>'number' OR jsonb_typeof(entry->'durationBusinessDays')<>'number' THEN RAISE EXCEPTION 'Etapa inválida.' USING ERRCODE='22023';END IF;
  i:=(entry->>'id')::uuid;offset_days:=(entry->>'offsetBusinessDays')::numeric;duration_days:=(entry->>'durationBusinessDays')::numeric;
  IF i=ANY(seen) OR offset_days<>trunc(offset_days) OR offset_days NOT BETWEEN 0 AND 1000 OR duration_days<>trunc(duration_days) OR duration_days NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Identificador ou duração de etapa inválidos.' USING ERRCODE='22023';END IF;seen:=array_append(seen,i);
  items:=items||jsonb_build_array(jsonb_build_object('id',i,'label',btrim(entry->>'label'),'offsetBusinessDays',offset_days::integer,'durationBusinessDays',duration_days::integer));
 END LOOP;RETURN jsonb_build_object('startOn',start_on,'includeStartDay',p->'includeStartDay','items',items);
END $$;
CREATE FUNCTION operational_schedule_private.calculate(cal jsonb,plan jsonb) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public AS $$
DECLARE needed integer;days integer[];overrides jsonb;dates date[]:='{}';d date;scanned integer:=0;working boolean;items jsonb;BEGIN
 IF jsonb_array_length(plan->'items')=0 THEN RETURN jsonb_build_object('status','empty','firstWorkingOn',NULL,'endsOn',NULL,'items','[]'::jsonb);END IF;
 IF plan->'startOn'='null'::jsonb THEN RETURN jsonb_build_object('status','start_required','firstWorkingOn',NULL,'endsOn',NULL,'items',(SELECT jsonb_agg(jsonb_build_object('id',x.value->>'id','startsOn',NULL,'endsOn',NULL)) FROM jsonb_array_elements(plan->'items')x));END IF;
 SELECT max((x.value->>'offsetBusinessDays')::integer+(x.value->>'durationBusinessDays')::integer) INTO needed FROM jsonb_array_elements(plan->'items')x;
 SELECT array_agg(x.value::text::integer) INTO days FROM jsonb_array_elements(cal->'weekdays')x;
 SELECT coalesce(jsonb_object_agg(x.value->>'date',x.value->'isWorking'),'{}') INTO overrides FROM jsonb_array_elements(cal->'exceptions')x;
 d:=(plan->>'startOn')::date;IF NOT(plan->>'includeStartDay')::boolean THEN d:=d+1;END IF;
 WHILE cardinality(dates)<needed AND scanned<needed*7+507 LOOP
  IF extract(year FROM d)>9999 THEN RAISE EXCEPTION 'O cálculo ultrapassa o intervalo de datas suportado.' USING ERRCODE='22023';END IF;
  working:=CASE WHEN overrides?to_char(d,'YYYY-MM-DD') THEN(overrides->>to_char(d,'YYYY-MM-DD'))::boolean ELSE extract(isodow FROM d)::integer=ANY(days) END;
  IF working THEN dates:=array_append(dates,d);END IF;d:=d+1;scanned:=scanned+1;
 END LOOP;
 IF cardinality(dates)<>needed THEN RAISE EXCEPTION 'Não foi possível calcular o prazo com este calendário.' USING ERRCODE='22023';END IF;
 SELECT jsonb_agg(jsonb_build_object('id',x.value->>'id','startsOn',dates[(x.value->>'offsetBusinessDays')::integer+1],'endsOn',dates[(x.value->>'offsetBusinessDays')::integer+(x.value->>'durationBusinessDays')::integer]) ORDER BY x.ordinality) INTO items FROM jsonb_array_elements(plan->'items') WITH ORDINALITY x(value,ordinality);
 RETURN jsonb_build_object('status','ready','firstWorkingOn',dates[1],'endsOn',dates[needed],'items',items);
END $$;
CREATE FUNCTION operational_schedule_private.source_hash(c public.contracts) RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT encode(extensions.digest(convert_to(jsonb_build_object('id',c.id,'workspace',c.workspace_id,'role',c.role,'entity',coalesce(c.contracting_legal_entity_id,c.legal_entity_id),'starts',c.starts_at,'ends',c.ends_at)::text,'UTF8'),'sha256'),'hex')
$$;
CREATE FUNCTION operational_schedule_private.calendar_row(r operational_schedule_private.calendar_revisions) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public AS $$ SELECT jsonb_build_object('id',r.calendar_id,'revisionId',r.id,'revision',r.revision,'definition',r.definition) $$;
CREATE FUNCTION public.business_calendar_list() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c jsonb:=operational_schedule_private.actor();w uuid:=(c->>'workspace')::uuid;items jsonb;BEGIN
 IF NOT operational_schedule_private.has_key(c,'techcontracts.business_calendars.view.workspace') THEN RAISE EXCEPTION 'Sem permissão para consultar calendários.' USING ERRCODE='42501';END IF;
 SELECT coalesce(jsonb_agg(operational_schedule_private.calendar_row(r) ORDER BY r.definition->>'name',r.calendar_id),'[]') INTO items FROM(SELECT v.* FROM operational_schedule_private.calendar_heads h JOIN operational_schedule_private.calendar_revisions v ON v.id=h.revision_id AND v.calendar_id=h.calendar_id AND v.workspace_id=h.workspace_id WHERE h.workspace_id=w ORDER BY v.definition->>'name',v.calendar_id LIMIT 100)r;
 RETURN jsonb_build_object('items',items,'canManage',NOT public.is_read_only_view() AND operational_schedule_private.has_key(c,'techcontracts.business_calendars.manage.workspace'),'hasMore',EXISTS(SELECT 1 FROM operational_schedule_private.calendar_heads WHERE workspace_id=w OFFSET 100 LIMIT 1));
END $$;
CREATE FUNCTION public.business_calendar_save(p_calendar uuid,p_expected_revision integer,p_request uuid,p_reason text,p_definition jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c jsonb:=operational_schedule_private.actor();w uuid:=(c->>'workspace')::uuid;definition jsonb;why text:=btrim(coalesce(p_reason,''));fp text;r operational_schedule_private.calendar_revisions;prior operational_schedule_private.calendar_revisions;target_calendar_id uuid:=coalesce(p_calendar,gen_random_uuid());BEGIN
 IF public.is_read_only_view() OR NOT operational_schedule_private.has_key(c,'techcontracts.business_calendars.view.workspace') OR NOT operational_schedule_private.has_key(c,'techcontracts.business_calendars.manage.workspace') THEN RAISE EXCEPTION 'Sem permissão para gerenciar calendários.' USING ERRCODE='42501';END IF;
 IF p_expected_revision IS NULL OR p_expected_revision<0 OR p_request IS NULL OR length(why) NOT BETWEEN 10 AND 2000 THEN RAISE EXCEPTION 'Informe revisão, operação e motivo de 10 a 2000 caracteres.' USING ERRCODE='22023';END IF;
 definition:=operational_schedule_private.calendar_definition(p_definition);fp:=encode(extensions.digest(convert_to(jsonb_build_object('calendar',p_calendar,'revision',p_expected_revision,'definition',definition,'reason',why)::text,'UTF8'),'sha256'),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended('business-calendar:'||w||':'||coalesce(p_calendar::text,auth.uid()::text),0));
 c:=operational_schedule_private.actor();
 IF (c->>'workspace')::uuid IS DISTINCT FROM w THEN RAISE EXCEPTION 'O workspace mudou; recarregue antes de salvar.' USING ERRCODE='42501';END IF;
 IF public.is_read_only_view() OR NOT operational_schedule_private.has_key(c,'techcontracts.business_calendars.view.workspace') OR NOT operational_schedule_private.has_key(c,'techcontracts.business_calendars.manage.workspace') THEN RAISE EXCEPTION 'Sem permissão para gerenciar calendários.' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM operational_schedule_private.calendar_revisions WHERE workspace_id=w AND actor_id=auth.uid() AND request_id=p_request;
 IF r.id IS NOT NULL THEN IF r.request_fingerprint IS DISTINCT FROM fp THEN RAISE EXCEPTION 'Operação já usada com outros dados.' USING ERRCODE='23514';END IF;RETURN operational_schedule_private.calendar_row(r)||jsonb_build_object('duplicate',true);END IF;
 SELECT v.* INTO prior FROM operational_schedule_private.calendar_heads h JOIN operational_schedule_private.calendar_revisions v ON v.id=h.revision_id AND v.calendar_id=h.calendar_id AND v.workspace_id=h.workspace_id WHERE h.calendar_id=target_calendar_id AND h.workspace_id=w;
 IF(p_calendar IS NOT NULL AND prior.id IS NULL) THEN RAISE EXCEPTION 'Calendário indisponível.' USING ERRCODE='42501';END IF;
 IF coalesce(prior.revision,0)<>p_expected_revision THEN RAISE EXCEPTION 'O calendário mudou; recarregue antes de salvar.' USING ERRCODE='40001';END IF;
 INSERT INTO operational_schedule_private.calendar_revisions(workspace_id,calendar_id,revision,actor_id,request_id,request_fingerprint,reason,definition) VALUES(w,target_calendar_id,coalesce(prior.revision,0)+1,auth.uid(),p_request,fp,why,definition) RETURNING * INTO r;
 INSERT INTO operational_schedule_private.calendar_heads(calendar_id,workspace_id,revision_id) VALUES(target_calendar_id,w,r.id) ON CONFLICT(calendar_id) DO UPDATE SET revision_id=excluded.revision_id;
 RETURN operational_schedule_private.calendar_row(r)||jsonb_build_object('duplicate',false);
END $$;
CREATE FUNCTION public.contract_schedule_context(p_contract uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c public.contracts:=operational_schedule_private.contract(p_contract,false);ctx jsonb:=operational_schedule_private.actor();r operational_schedule_private.schedule_revisions;cal operational_schedule_private.calendar_revisions;history jsonb;BEGIN
 SELECT v.* INTO r FROM operational_schedule_private.schedule_heads h JOIN operational_schedule_private.schedule_revisions v ON v.id=h.revision_id AND v.contract_id=h.contract_id AND v.workspace_id=h.workspace_id WHERE h.contract_id=c.id AND h.workspace_id=c.workspace_id;
 IF r.id IS NOT NULL THEN SELECT * INTO cal FROM operational_schedule_private.calendar_revisions WHERE id=r.calendar_revision_id AND workspace_id=c.workspace_id;END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('revision',x.revision,'reason',x.reason,'createdAt',x.created_at,'actorName',(SELECT p.full_name FROM public.profiles p WHERE p.id=x.actor_id AND EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.workspace_id=c.workspace_id AND m.user_id=p.id))) ORDER BY x.revision DESC),'[]') INTO history FROM(SELECT * FROM operational_schedule_private.schedule_revisions WHERE contract_id=c.id AND workspace_id=c.workspace_id ORDER BY revision DESC LIMIT 20)x;
 RETURN jsonb_build_object('available',true,'revision',coalesce(r.revision,0),'revisionId',r.id,
  'canManage',NOT public.is_read_only_view() AND public.work_record_context_access(ctx,'techcontracts.contracts',c.id,'update') AND operational_schedule_private.has_key(ctx,'techcontracts.operational_schedules.manage.workspace'),
  'canViewCalendars',operational_schedule_private.has_key(ctx,'techcontracts.business_calendars.view.workspace'),
  'canManageCalendars',NOT public.is_read_only_view() AND operational_schedule_private.has_key(ctx,'techcontracts.business_calendars.view.workspace') AND operational_schedule_private.has_key(ctx,'techcontracts.business_calendars.manage.workspace'),
  'needsReview',r.id IS NOT NULL AND r.source_hash IS DISTINCT FROM operational_schedule_private.source_hash(c),
  'calendarUpdated',cal.id IS NOT NULL AND EXISTS(SELECT 1 FROM operational_schedule_private.calendar_heads h WHERE h.calendar_id=cal.calendar_id AND h.workspace_id=c.workspace_id AND h.revision_id<>cal.id),
  'calendarSnapshot',CASE WHEN cal.id IS NOT NULL THEN operational_schedule_private.calendar_row(cal) ELSE NULL END,'plan',r.plan,'computed',r.computed,'reason',r.reason,'actorName',(SELECT p.full_name FROM public.profiles p WHERE p.id=r.actor_id AND EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.workspace_id=c.workspace_id AND m.user_id=p.id)),'createdAt',r.created_at,'history',history);
END $$;
CREATE FUNCTION public.contract_schedule_preview(p_contract uuid,p_calendar_revision uuid,p_plan jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c public.contracts:=operational_schedule_private.contract(p_contract,true);ctx jsonb:=operational_schedule_private.actor();cal operational_schedule_private.calendar_revisions;plan jsonb;computed jsonb;BEGIN
 IF NOT operational_schedule_private.has_key(ctx,'techcontracts.business_calendars.view.workspace') THEN RAISE EXCEPTION 'Sem permissão para selecionar calendário.' USING ERRCODE='42501';END IF;
 SELECT * INTO cal FROM operational_schedule_private.calendar_revisions WHERE id=p_calendar_revision AND workspace_id=c.workspace_id;
 IF cal.id IS NULL THEN RAISE EXCEPTION 'Versão do calendário indisponível.' USING ERRCODE='42501';END IF;
 plan:=operational_schedule_private.schedule_plan(p_plan);computed:=operational_schedule_private.calculate(cal.definition,plan);
 RETURN jsonb_build_object('computed',computed,'previewHash',encode(extensions.digest(convert_to(jsonb_build_object('source',operational_schedule_private.source_hash(c),'calendar',cal.id,'plan',plan,'computed',computed)::text,'UTF8'),'sha256'),'hex'));
END $$;
CREATE FUNCTION public.contract_schedule_save(p_contract uuid,p_calendar_revision uuid,p_plan jsonb,p_expected_revision integer,p_request uuid,p_reason text,p_preview_hash text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c public.contracts;plan jsonb:=operational_schedule_private.schedule_plan(p_plan);why text:=btrim(coalesce(p_reason,''));fp text;prior operational_schedule_private.schedule_revisions;r operational_schedule_private.schedule_revisions;preview jsonb;BEGIN
 IF p_expected_revision IS NULL OR p_expected_revision<0 OR p_request IS NULL OR length(why) NOT BETWEEN 10 AND 2000 OR p_preview_hash IS NULL OR p_preview_hash!~'^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'Informe revisão, operação, motivo e prévia válida.' USING ERRCODE='22023';END IF;
 c:=operational_schedule_private.contract(p_contract,true);
 IF NOT operational_schedule_private.writable_contract(c.id) THEN RAISE EXCEPTION 'A política atual não permite editar este contrato.' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('operational-schedule:'||c.workspace_id||':'||c.id,0));
 c:=operational_schedule_private.contract(p_contract,true);
 fp:=encode(extensions.digest(convert_to(jsonb_build_object('contract',c.id,'calendar',p_calendar_revision,'plan',plan,'revision',p_expected_revision,'reason',why,'preview',p_preview_hash)::text,'UTF8'),'sha256'),'hex');
 SELECT * INTO r FROM operational_schedule_private.schedule_revisions WHERE workspace_id=c.workspace_id AND actor_id=auth.uid() AND request_id=p_request;
 IF r.id IS NOT NULL THEN IF r.contract_id IS DISTINCT FROM c.id OR r.request_fingerprint IS DISTINCT FROM fp THEN RAISE EXCEPTION 'Operação já usada com outros dados.' USING ERRCODE='23514';END IF;RETURN public.contract_schedule_context(c.id)||jsonb_build_object('duplicate',true);END IF;
 preview:=public.contract_schedule_preview(c.id,p_calendar_revision,plan);
 IF preview->>'previewHash' IS DISTINCT FROM p_preview_hash THEN RAISE EXCEPTION 'A origem ou a prévia mudou; confira novamente.' USING ERRCODE='40001';END IF;
 SELECT v.* INTO prior FROM operational_schedule_private.schedule_heads h JOIN operational_schedule_private.schedule_revisions v ON v.id=h.revision_id AND v.contract_id=h.contract_id AND v.workspace_id=h.workspace_id WHERE h.contract_id=c.id AND h.workspace_id=c.workspace_id;
 IF coalesce(prior.revision,0)<>p_expected_revision THEN RAISE EXCEPTION 'O cronograma mudou; recarregue antes de salvar.' USING ERRCODE='40001';END IF;
 INSERT INTO operational_schedule_private.schedule_revisions(workspace_id,contract_id,revision,actor_id,request_id,request_fingerprint,reason,calendar_revision_id,plan,computed,source_hash) VALUES(c.workspace_id,c.id,coalesce(prior.revision,0)+1,auth.uid(),p_request,fp,why,p_calendar_revision,plan,preview->'computed',operational_schedule_private.source_hash(c)) RETURNING * INTO r;
 INSERT INTO operational_schedule_private.schedule_heads(contract_id,workspace_id,revision_id) VALUES(c.id,c.workspace_id,r.id) ON CONFLICT(contract_id) DO UPDATE SET revision_id=excluded.revision_id;
 RETURN public.contract_schedule_context(c.id)||jsonb_build_object('duplicate',false);
END $$;
-- P17 consumes only a reference resolved in the server; the browser cannot
-- provide a snapshot. No schedule means NULL, never a presumed start date.
CREATE FUNCTION operational_schedule_private.schedule_snapshot(p_contract uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c public.contracts:=operational_schedule_private.contract(p_contract,false);r operational_schedule_private.schedule_revisions;BEGIN
 SELECT v.* INTO r FROM operational_schedule_private.schedule_heads h JOIN operational_schedule_private.schedule_revisions v ON v.id=h.revision_id AND v.contract_id=h.contract_id AND v.workspace_id=h.workspace_id WHERE h.contract_id=c.id AND h.workspace_id=c.workspace_id;
 RETURN CASE WHEN r.id IS NULL THEN NULL ELSE jsonb_build_object('revisionId',r.id,'revision',r.revision,'sourceHash',r.source_hash) END;
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA operational_schedule_private FROM PUBLIC,anon,authenticated,service_role,techerp_api_subject;
GRANT EXECUTE ON FUNCTION operational_schedule_private.visible_contract(uuid),operational_schedule_private.writable_contract(uuid) TO techerp_api_subject;
REVOKE ALL ON FUNCTION public.business_calendar_list(),public.business_calendar_save(uuid,integer,uuid,text,jsonb),public.contract_schedule_context(uuid),public.contract_schedule_preview(uuid,uuid,jsonb),public.contract_schedule_save(uuid,uuid,jsonb,integer,uuid,text,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.business_calendar_list(),public.business_calendar_save(uuid,integer,uuid,text,jsonb),public.contract_schedule_context(uuid),public.contract_schedule_preview(uuid,uuid,jsonb),public.contract_schedule_save(uuid,uuid,jsonb,integer,uuid,text,text) TO authenticated;
NOTIFY pgrst,'reload schema';
