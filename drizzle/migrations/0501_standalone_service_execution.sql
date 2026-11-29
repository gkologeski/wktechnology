-- P12: standalone operational services. No financial event, contract or role grant.
-- Keep operational provenance outside services: existing signed row JSON is unchanged.
ALTER TABLE public.services ALTER COLUMN contract_id DROP NOT NULL;
INSERT INTO public.permissions(key,module,resource,action,scope,label_pt,description,is_system) VALUES
 ('techservice.services.create_without_contract.workspace','techservice','services','create','workspace','Criar serviço sem contrato','Exige também criação e leitura de Serviços. Registra motivo; não gera contrato ou financeiro.',true),
 ('techservice.services.start_without_contract.workspace','techservice','services','manage','workspace','Iniciar execução sem contrato','Exige também edição, leitura e gestão da execução. Não gera nem agenda cobrança.',true)
ON CONFLICT(key) DO NOTHING;

CREATE SCHEMA services_private;
REVOKE ALL ON SCHEMA services_private FROM PUBLIC,anon,authenticated,service_role;
-- PostgreSQL requires CREATE for the destination owner during ALTER FUNCTION
-- OWNER, including on Supabase's non-superuser postgres installer. The private
-- non-login writer receives it only while these four helpers change owner.
GRANT USAGE,CREATE ON SCHEMA services_private TO techerp_api_subject;
DO $$BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='techerp_api_subject' AND NOT rolcanlogin AND NOT rolbypassrls AND NOT rolsuper)
 THEN RAISE EXCEPTION 'Unsafe standalone-service RLS writer';END IF;
END $$;
CREATE TABLE services_private.standalone_service_entries(
 service_id uuid PRIMARY KEY,workspace_id uuid NOT NULL,actor_id uuid NOT NULL,request_id uuid NOT NULL,
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 10 AND 2000),
 origin_deal_id uuid,role public.contract_role NOT NULL,normalized_fields jsonb NOT NULL,
 request_fingerprint text NOT NULL CHECK(request_fingerprint~'^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),UNIQUE(workspace_id,actor_id,request_id),
 CHECK(role='provider' OR origin_deal_id IS NULL)
);
CREATE INDEX standalone_service_entries_deal ON services_private.standalone_service_entries(workspace_id,origin_deal_id,service_id) WHERE origin_deal_id IS NOT NULL;
CREATE TABLE services_private.execution_starts(
 service_id uuid PRIMARY KEY,workspace_id uuid NOT NULL,actor_id uuid NOT NULL,started_on date NOT NULL,
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 10 AND 2000),created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
-- One-use capability, never supplied by a caller, prevents reuse of a deleted UUID.
CREATE TABLE services_private.standalone_service_insert_tickets(
 service_id uuid PRIMARY KEY,workspace_id uuid NOT NULL,actor_id uuid NOT NULL,
 operation text NOT NULL CHECK(operation IN('create','start'))
);
ALTER TABLE services_private.standalone_service_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE services_private.execution_starts ENABLE ROW LEVEL SECURITY;
ALTER TABLE services_private.standalone_service_insert_tickets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON services_private.standalone_service_entries,services_private.execution_starts,services_private.standalone_service_insert_tickets FROM PUBLIC,anon,authenticated,service_role,techerp_api_subject;

CREATE FUNCTION services_private.immutable_execution_entry() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN RAISE EXCEPTION 'O histórico da execução é imutável.' USING ERRCODE='42501';END $$;
CREATE TRIGGER immutable_execution_entry BEFORE UPDATE OR DELETE ON services_private.standalone_service_entries FOR EACH ROW EXECUTE FUNCTION services_private.immutable_execution_entry();
CREATE TRIGGER immutable_execution_start BEFORE UPDATE OR DELETE ON services_private.execution_starts FOR EACH ROW EXECUTE FUNCTION services_private.immutable_execution_entry();

-- These helpers run the caller's genuine authenticated RLS without exposing a
-- private table or permitting the browser to assume the non-bypass writer role.
CREATE FUNCTION services_private.visible_service(p_service uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM public.services WHERE id=p_service)
$$;
ALTER FUNCTION services_private.visible_service(uuid) OWNER TO techerp_api_subject;
CREATE FUNCTION services_private.visible_deal(p_deal uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM public.deals WHERE id=p_deal AND deleted_at IS NULL)
$$;
ALTER FUNCTION services_private.visible_deal(uuid) OWNER TO techerp_api_subject;
CREATE FUNCTION services_private.insert_service(p_id uuid,p_workspace uuid,p_actor uuid,p_fields jsonb,p_currency text) RETURNS public.services
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE s public.services;BEGIN
 INSERT INTO public.services(id,workspace_id,owner_id,contract_id,role,name,description,type,status,quantity,unit,unit_price,currency,cadence,starts_at,ends_at,next_billing_at,metadata,billing_hold,billing_hold_schedule)
 VALUES(p_id,p_workspace,p_actor,NULL,(p_fields->>'role')::public.contract_role,p_fields->>'name',p_fields->>'description',
  (p_fields->>'type')::public.service_type,'pending',(p_fields->>'quantity')::numeric,p_fields->>'unit',0,p_currency,NULL,
  (p_fields->>'starts_at')::date,(p_fields->>'ends_at')::date,NULL,'{}',NULL,NULL) RETURNING * INTO s;
 RETURN s;
END $$;
ALTER FUNCTION services_private.insert_service(uuid,uuid,uuid,jsonb,text) OWNER TO techerp_api_subject;
CREATE FUNCTION services_private.start_service(p_service uuid,p_start date) RETURNS public.services
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE s public.services;BEGIN
 UPDATE public.services SET status='active',starts_at=p_start,next_billing_at=NULL WHERE id=p_service RETURNING * INTO s;
 IF s.id IS NULL THEN RAISE EXCEPTION 'Serviço indisponível.' USING ERRCODE='42501';END IF;RETURN s;
END $$;
ALTER FUNCTION services_private.start_service(uuid,date) OWNER TO techerp_api_subject;
REVOKE CREATE ON SCHEMA services_private FROM techerp_api_subject;

CREATE FUNCTION services_private.start_transition_authorized(p_service uuid,p_workspace uuid,p_start date) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM services_private.execution_starts x JOIN services_private.standalone_service_entries e USING(service_id,workspace_id)
 WHERE x.service_id=p_service AND x.workspace_id=p_workspace AND x.actor_id=auth.uid() AND x.started_on=p_start)
$$;
REVOKE ALL ON FUNCTION services_private.start_transition_authorized(uuid,uuid,date) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION services_private.start_transition_authorized(uuid,uuid,date) TO techerp_api_subject;

-- The only private helper callable by authenticated SQL; schema is not exposed
-- through PostgREST. Boolean only, with live caller RLS and exact update scope.
CREATE FUNCTION services_private.operational_service_authorized(p_service uuid,p_workspace uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c jsonb:=public.work_access_context();u uuid:=auth.uid();w uuid:=(c->>'workspace')::uuid;BEGIN
 IF u IS NULL OR w IS NULL OR w IS DISTINCT FROM p_workspace OR public.is_read_only_view() OR NOT public.is_workspace_member(w,u)
  OR NOT EXISTS(SELECT 1 FROM services_private.standalone_service_entries WHERE service_id=p_service AND workspace_id=w) THEN RETURN false;END IF;
 BEGIN PERFORM public.work_area_authorize('techservice.services','update',p_service);
 EXCEPTION WHEN insufficient_privilege THEN RETURN false;END;
 RETURN services_private.visible_service(p_service);
END $$;

CREATE FUNCTION services_private.protect_standalone_service() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE e services_private.standalone_service_entries;x services_private.execution_starts;t text;u uuid:=auth.uid();source_entity uuid;
 completion public.service_execution_completions;
BEGIN
 IF TG_OP='DELETE' THEN
  IF EXISTS(SELECT 1 FROM services_private.execution_starts WHERE service_id=OLD.id) THEN
   RAISE EXCEPTION 'Execução iniciada deve preservar seu histórico.' USING ERRCODE='42501';END IF;RETURN OLD;
 END IF;
 SELECT * INTO e FROM services_private.standalone_service_entries WHERE service_id=CASE WHEN TG_OP='UPDATE' THEN OLD.id ELSE NEW.id END;
 IF e.service_id IS NULL THEN
  IF TG_OP='INSERT' AND NEW.contract_id IS NULL THEN
   -- NULL contract_id always requires authoritative provenance and a ticket, even for an owner.
   RAISE EXCEPTION 'Use Novo serviço sem contrato com motivo e permissão específica.' USING ERRCODE='42501';
  END IF;
  IF TG_OP='UPDATE' AND OLD.contract_id IS NOT NULL AND NEW.contract_id IS NULL THEN
   RAISE EXCEPTION 'Não é permitido remover a origem contratual por edição.' USING ERRCODE='42501';END IF;
  RETURN NEW;
 END IF;
 IF NEW.id IS DISTINCT FROM e.service_id OR NEW.workspace_id IS DISTINCT FROM e.workspace_id OR NEW.role IS DISTINCT FROM e.role OR NEW.contract_id IS NOT NULL
  OR NEW.unit_price<>0 OR NEW.next_billing_at IS NOT NULL OR NEW.billing_hold IS NOT NULL OR NEW.billing_hold_schedule IS NOT NULL
  OR NEW.source_deal_line_item_id IS NOT NULL OR NEW.metadata<>'{}'::jsonb OR NEW.cadence IS NOT NULL OR NEW.billing_model IS NOT NULL
  OR NEW.percent IS NOT NULL OR NEW.percent_base_amount IS NOT NULL THEN
  RAISE EXCEPTION 'Serviço operacional sem contrato não gera financeiro nem herda dados comerciais.' USING ERRCODE='42501';END IF;
 IF TG_OP='INSERT' THEN
  DELETE FROM services_private.standalone_service_insert_tickets WHERE service_id=NEW.id AND workspace_id=NEW.workspace_id AND actor_id=u AND operation='create' RETURNING operation INTO t;
  IF t IS NULL OR NEW.owner_id<>e.actor_id OR u IS DISTINCT FROM e.actor_id OR NEW.status<>'pending' THEN
   RAISE EXCEPTION 'Entrada avulsa sem autorização de uso único.' USING ERRCODE='42501';END IF;
  IF e.role='provider' AND e.origin_deal_id IS NOT NULL THEN
   SELECT d.legal_entity_id INTO source_entity FROM public.deals d WHERE d.id=e.origin_deal_id AND d.workspace_id=NEW.workspace_id AND d.deleted_at IS NULL;
   IF NOT FOUND THEN RAISE EXCEPTION 'Negócio de origem indisponível.' USING ERRCODE='42501';END IF;
   -- Own WK legal entity only; never carry the customer's prices or commercial
   -- fields. The later canonical CNPJ trigger validates active/same workspace.
   NEW.legal_entity_id:=source_entity;
  END IF;
  RETURN NEW;
 END IF;
 IF (to_jsonb(NEW)-ARRAY['name','description','quantity','unit','status','starts_at','ends_at','updated_at','assigned_to','delivery_owner_id'])
  IS DISTINCT FROM(to_jsonb(OLD)-ARRAY['name','description','quantity','unit','status','starts_at','ends_at','updated_at','assigned_to','delivery_owner_id']) THEN
  RAISE EXCEPTION 'Origem, identidade e dados financeiros são protegidos até a associação posterior.' USING ERRCODE='42501';END IF;
 SELECT * INTO x FROM services_private.execution_starts WHERE service_id=NEW.id AND workspace_id=NEW.workspace_id;
 IF NEW.status IS DISTINCT FROM OLD.status THEN
  IF OLD.status='pending' AND NEW.status='active' THEN
   DELETE FROM services_private.standalone_service_insert_tickets WHERE service_id=NEW.id AND workspace_id=NEW.workspace_id AND actor_id=u AND operation='start' RETURNING operation INTO t;
   IF t IS NULL OR x.service_id IS NULL OR NEW.starts_at IS DISTINCT FROM x.started_on OR x.actor_id IS DISTINCT FROM u THEN
    RAISE EXCEPTION 'Use Iniciar execução para registrar data real e motivo.' USING ERRCODE='42501';END IF;
  ELSIF OLD.status IN('active','paused') AND NEW.status='completed' THEN
   SELECT * INTO completion FROM public.service_execution_completions WHERE service_id=NEW.id AND workspace_id=NEW.workspace_id;
   IF completion.id IS NULL OR NEW.ends_at IS DISTINCT FROM completion.completed_on OR completion.created_by IS DISTINCT FROM u THEN
    RAISE EXCEPTION 'Use Concluir execução para registrar a entrega.' USING ERRCODE='42501';END IF;
  ELSE RAISE EXCEPTION 'A situação operacional só muda pelo fluxo auditado.' USING ERRCODE='42501';END IF;
 END IF;
 IF OLD.status<>'pending' AND NEW.starts_at IS DISTINCT FROM OLD.starts_at THEN
  RAISE EXCEPTION 'A data real de início é imutável.' USING ERRCODE='42501';END IF;
 IF NEW.ends_at IS DISTINCT FROM OLD.ends_at AND OLD.status<>'pending' AND NOT(NEW.status='completed' AND OLD.status IN('active','paused')) THEN
  RAISE EXCEPTION 'Registre a data real pelo fluxo de conclusão.' USING ERRCODE='42501';END IF;
 IF NEW.starts_at IS NOT NULL AND NEW.ends_at IS NOT NULL AND NEW.ends_at<NEW.starts_at THEN RAISE EXCEPTION 'O fim não pode anteceder o início.' USING ERRCODE='22023';END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER aa_standalone_service_guard BEFORE INSERT OR UPDATE OR DELETE ON public.services FOR EACH ROW EXECUTE FUNCTION services_private.protect_standalone_service();

-- P12 does not establish project/billing associations (the later consolidation
-- package owns that operation). In particular NULL contract_id must not pass a
-- legacy `<> contract_id` condition and create a project-derived invoice.
CREATE FUNCTION services_private.prevent_derived_standalone_link() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF NEW.service_id IS NULL OR NOT EXISTS(SELECT 1 FROM services_private.standalone_service_entries WHERE service_id=NEW.service_id) THEN RETURN NEW;END IF;
 IF TG_TABLE_NAME='financial_entries' THEN
  IF NEW.origin_type::text NOT IN('service','contract','project_milestone','project_measurement') OR NEW.origin_type IS NULL THEN RETURN NEW;END IF;
  RAISE EXCEPTION 'Serviço avulso tem financeiro manual com alçadas próprias; não permite cobrança automática.' USING ERRCODE='23514';
 END IF;
 RAISE EXCEPTION 'Vínculos de projeto deste serviço exigem associação operacional própria; mantenha a execução avulsa.' USING ERRCODE='23514';
END $$;
CREATE TRIGGER aa_standalone_service_project_link BEFORE INSERT OR UPDATE OF service_id ON public.projects FOR EACH ROW EXECUTE FUNCTION services_private.prevent_derived_standalone_link();
CREATE TRIGGER aa_standalone_service_billing_config BEFORE INSERT OR UPDATE OF service_id ON public.project_billing_configs FOR EACH ROW EXECUTE FUNCTION services_private.prevent_derived_standalone_link();
CREATE TRIGGER aa_standalone_service_finance_origin BEFORE INSERT OR UPDATE OF service_id,origin_type ON public.financial_entries FOR EACH ROW EXECUTE FUNCTION services_private.prevent_derived_standalone_link();

CREATE FUNCTION public.service_standalone_create(p_request uuid,p_fields jsonb,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c jsonb:=public.work_access_context();w uuid:=(c->>'workspace')::uuid;u uuid:=auth.uid();f jsonb;e services_private.standalone_service_entries;
 s public.services;service_uuid uuid;qty numeric;st date;en date;deal uuid;digest text;currency text;why text:=btrim(coalesce(p_reason,''));r text;t text;
BEGIN
 IF u IS NULL OR c->>'actor' IS DISTINCT FROM u::text OR w IS NULL OR NOT public.is_workspace_member(w,u) OR public.is_read_only_view() THEN RAISE EXCEPTION 'Membro ativo e workspace selecionado são obrigatórios.' USING ERRCODE='42501';END IF;
 PERFORM public.work_area_authorize('techservice.services','create');PERFORM public.work_area_authorize('techservice.services','view');
 IF NOT public.user_has_permission(u,w,'techservice.services.create_without_contract.workspace') THEN RAISE EXCEPTION 'Sem permissão para criar serviço sem contrato.' USING ERRCODE='42501';END IF;
 IF p_request IS NULL OR length(why) NOT BETWEEN 10 AND 2000 OR jsonb_typeof(p_fields) IS DISTINCT FROM 'object' OR octet_length(p_fields::text)>20000
  OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_fields) k WHERE k NOT IN('name','description','type','quantity','unit','starts_at','ends_at','role','deal_id')) THEN RAISE EXCEPTION 'Entrada operacional inválida; informe motivo e somente os campos permitidos.' USING ERRCODE='22023';END IF;
 IF jsonb_typeof(p_fields->'name') IS DISTINCT FROM 'string' OR length(btrim(p_fields->>'name')) NOT BETWEEN 1 AND 255
  OR(p_fields?'description' AND p_fields->'description'<>'null'::jsonb AND(jsonb_typeof(p_fields->'description')<>'string' OR length(p_fields->>'description')>5000))
  OR(p_fields?'unit' AND p_fields->'unit'<>'null'::jsonb AND(jsonb_typeof(p_fields->'unit')<>'string' OR length(p_fields->>'unit')>40)) THEN RAISE EXCEPTION 'Nome, descrição ou unidade inválidos.' USING ERRCODE='22023';END IF;
 r:=p_fields->>'role';t:=coalesce(p_fields->>'type','one_time');
 IF r IS NULL OR r NOT IN('provider','client') OR t NOT IN('one_time','recurring','usage_based','milestone')
  OR(jsonb_typeof(p_fields->'quantity') IS DISTINCT FROM 'number' AND p_fields?'quantity') THEN RAISE EXCEPTION 'Informe o papel e um tipo/quantidade válidos.' USING ERRCODE='22023';END IF;
 qty:=coalesce((p_fields->>'quantity')::numeric,1);
 IF qty::text IN('NaN','Infinity','-Infinity') OR qty<0 OR qty>9999999999.9999 OR qty<>round(qty,4) THEN RAISE EXCEPTION 'Quantidade fora do limite ou precisão permitida.' USING ERRCODE='22023';END IF;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['starts_at','ends_at']) k WHERE p_fields?k AND p_fields->k<>'null'::jsonb AND(jsonb_typeof(p_fields->k)<>'string' OR p_fields->>k !~ '^\d{4}-\d{2}-\d{2}$')) THEN RAISE EXCEPTION 'Datas inválidas.' USING ERRCODE='22023';END IF;
 BEGIN st:=(p_fields->>'starts_at')::date;en:=(p_fields->>'ends_at')::date;
 EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN RAISE EXCEPTION 'Datas inválidas.' USING ERRCODE='22023';END;
 IF(st IS NOT NULL AND NOT isfinite(st)) OR(en IS NOT NULL AND NOT isfinite(en)) OR(st IS NOT NULL AND en IS NOT NULL AND en<st) THEN RAISE EXCEPTION 'Período inválido.' USING ERRCODE='22023';END IF;
 IF p_fields->>'deal_id' IS NOT NULL THEN
  IF r<>'provider' THEN RAISE EXCEPTION 'Serviço contratado de prestadora não recebe o negócio ou dados comerciais do cliente.' USING ERRCODE='22023';END IF;
  IF jsonb_typeof(p_fields->'deal_id')<>'string' OR p_fields->>'deal_id' !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' THEN RAISE EXCEPTION 'Negócio inválido.' USING ERRCODE='22023';END IF;
  deal:=(p_fields->>'deal_id')::uuid;
  IF NOT services_private.visible_deal(deal) OR NOT EXISTS(SELECT 1 FROM public.deals WHERE id=deal AND workspace_id=w AND deleted_at IS NULL) THEN RAISE EXCEPTION 'Negócio indisponível.' USING ERRCODE='42501';END IF;
 END IF;
 f:=jsonb_build_object('name',btrim(p_fields->>'name'),'description',nullif(btrim(p_fields->>'description'),''),'type',t,'quantity',qty,'unit',nullif(btrim(p_fields->>'unit'),''),'starts_at',st,'ends_at',en,'role',r,'deal_id',deal);
 digest:=encode(extensions.digest(convert_to(jsonb_build_object('fields',f,'reason',why)::text,'UTF8'),'sha256'),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended('standalone-service:'||w||':'||u||':'||p_request,0));
 c:=public.work_access_context();
 IF c->>'workspace' IS DISTINCT FROM w::text OR c->>'actor' IS DISTINCT FROM u::text OR public.is_read_only_view()
  OR NOT public.is_workspace_member(w,u) OR NOT public.user_has_permission(u,w,'techservice.services.create_without_contract.workspace') THEN RAISE EXCEPTION 'Acesso alterado durante a solicitação.' USING ERRCODE='42501';END IF;
 PERFORM public.work_area_authorize('techservice.services','create');PERFORM public.work_area_authorize('techservice.services','view');
 SELECT * INTO e FROM services_private.standalone_service_entries WHERE workspace_id=w AND actor_id=u AND request_id=p_request;
 IF e.service_id IS NOT NULL THEN
  IF e.request_fingerprint<>digest THEN RAISE EXCEPTION 'A mesma solicitação já foi usada com outros dados.' USING ERRCODE='23514';END IF;
  IF NOT services_private.visible_service(e.service_id) THEN RAISE EXCEPTION 'Serviço existente indisponível.' USING ERRCODE='42501';END IF;
  SELECT * INTO s FROM public.services WHERE id=e.service_id AND workspace_id=w;
 ELSE
  service_uuid:=gen_random_uuid();
  INSERT INTO services_private.standalone_service_entries(service_id,workspace_id,actor_id,request_id,reason,origin_deal_id,role,normalized_fields,request_fingerprint) VALUES(service_uuid,w,u,p_request,why,deal,r::public.contract_role,f,digest);
  INSERT INTO services_private.standalone_service_insert_tickets VALUES(service_uuid,w,u,'create');
  SELECT upper(coalesce(nullif(to_jsonb(x)->>'default_currency',''),nullif(to_jsonb(x)->>'currency',''),'BRL')) INTO currency FROM public.workspaces x WHERE x.id=w;
  IF currency IS NULL OR currency !~ '^[A-Z]{3}$' THEN currency:='BRL';END IF;
  s:=services_private.insert_service(service_uuid,w,u,f,currency);
 END IF;
 RETURN jsonb_build_object('service',jsonb_build_object('id',s.id,'name',s.name,'status',s.status,'type',s.type,'quantity',s.quantity,'unit',s.unit,'starts_at',s.starts_at,'ends_at',s.ends_at,'role',s.role,'contract_id',s.contract_id),'created',e.service_id IS NULL,'duplicate',e.service_id IS NOT NULL);
END $$;

CREATE FUNCTION public.service_execution_start(p_service uuid,p_starts date,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE w uuid;u uuid:=auth.uid();s public.services;e services_private.standalone_service_entries;x services_private.execution_starts;why text:=btrim(coalesce(p_reason,''));BEGIN
 w:=public.work_area_authorize('techservice.services','update',p_service);
 IF u IS NULL OR w IS NULL OR NOT public.is_workspace_member(w,u) OR public.is_read_only_view() OR NOT services_private.visible_service(p_service)
  OR NOT public.user_has_permission(u,w,'techservice.service_execution.manage.workspace') OR NOT public.user_has_permission(u,w,'techservice.services.start_without_contract.workspace') THEN RAISE EXCEPTION 'Sem permissão para iniciar execução sem contrato.' USING ERRCODE='42501';END IF;
 IF p_starts IS NULL OR NOT isfinite(p_starts) OR p_starts>current_date OR length(why) NOT BETWEEN 10 AND 2000 THEN RAISE EXCEPTION 'Informe início real não futuro e motivo com ao menos 10 caracteres.' USING ERRCODE='22023';END IF;
 SELECT * INTO s FROM public.services WHERE id=p_service AND workspace_id=w FOR UPDATE;
 PERFORM public.work_area_authorize('techservice.services','update',p_service);
 IF NOT public.is_workspace_member(w,u) OR public.is_read_only_view() OR NOT public.user_has_permission(u,w,'techservice.service_execution.manage.workspace')
  OR NOT public.user_has_permission(u,w,'techservice.services.start_without_contract.workspace') THEN RAISE EXCEPTION 'Acesso alterado durante o início.' USING ERRCODE='42501';END IF;
 SELECT * INTO e FROM services_private.standalone_service_entries WHERE service_id=s.id AND workspace_id=w;
 IF e.service_id IS NULL OR s.contract_id IS NOT NULL THEN RAISE EXCEPTION 'Este caminho é exclusivo de novos serviços avulsos.' USING ERRCODE='23514';END IF;
 SELECT * INTO x FROM services_private.execution_starts WHERE service_id=s.id;
 IF x.service_id IS NOT NULL THEN
  IF(x.started_on,x.reason) IS DISTINCT FROM(p_starts,why) THEN RAISE EXCEPTION 'O início já foi registrado com outros dados.' USING ERRCODE='23514';END IF;
 ELSE
  IF s.status<>'pending' OR(s.ends_at IS NOT NULL AND s.ends_at<p_starts) THEN RAISE EXCEPTION 'Serviço ou período indisponível para início.' USING ERRCODE='23514';END IF;
  INSERT INTO services_private.execution_starts VALUES(s.id,w,u,p_starts,why,clock_timestamp());
  INSERT INTO services_private.standalone_service_insert_tickets VALUES(s.id,w,u,'start');
  s:=services_private.start_service(s.id,p_starts);
 END IF;
 RETURN jsonb_build_object('service',jsonb_build_object('id',s.id,'name',s.name,'status',s.status,'type',s.type,'quantity',s.quantity,'unit',s.unit,'starts_at',s.starts_at,'ends_at',s.ends_at,'role',s.role,'contract_id',s.contract_id),'created',x.service_id IS NULL,'duplicate',x.service_id IS NOT NULL);
END $$;

CREATE FUNCTION public.service_execution_context(p_service uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE w uuid;e services_private.standalone_service_entries;x services_private.execution_starts;BEGIN
 w:=public.work_area_authorize('techservice.services','view',p_service);
 IF w IS NULL OR auth.uid() IS NULL OR NOT public.is_workspace_member(w,auth.uid()) OR NOT services_private.visible_service(p_service) THEN RAISE EXCEPTION 'Serviço indisponível.' USING ERRCODE='42501';END IF;
 SELECT * INTO e FROM services_private.standalone_service_entries WHERE service_id=p_service AND workspace_id=w;
 IF e.service_id IS NULL THEN RETURN NULL;END IF;
 SELECT * INTO x FROM services_private.execution_starts WHERE service_id=p_service AND workspace_id=w;
 RETURN jsonb_build_object('entry',jsonb_build_object('requestId',e.request_id,'reason',e.reason,'actorId',e.actor_id,'createdAt',e.created_at,'actorName',(SELECT p.full_name FROM public.profiles p WHERE p.id=e.actor_id AND EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.workspace_id=w AND m.user_id=p.id)),'originDealId',CASE WHEN e.origin_deal_id IS NOT NULL AND services_private.visible_deal(e.origin_deal_id) THEN e.origin_deal_id END,'role',e.role),
  'start',CASE WHEN x.service_id IS NOT NULL THEN jsonb_build_object('startedOn',x.started_on,'reason',x.reason,'actorId',x.actor_id,'createdAt',x.created_at,'actorName',(SELECT p.full_name FROM public.profiles p WHERE p.id=x.actor_id AND EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.workspace_id=w AND m.user_id=p.id))) END,'financialMode','manual');
END $$;
CREATE FUNCTION public.service_standalone_for_deal(p_deal uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c jsonb:=public.work_access_context();w uuid:=(c->>'workspace')::uuid;r jsonb;BEGIN
 IF w IS NULL OR c->>'actor' IS NULL OR NOT services_private.visible_deal(p_deal) OR NOT EXISTS(SELECT 1 FROM public.deals WHERE id=p_deal AND workspace_id=w AND deleted_at IS NULL) THEN RAISE EXCEPTION 'Negócio indisponível.' USING ERRCODE='42501';END IF;
 PERFORM public.work_area_authorize('techservice.services','view');
 WITH visible AS MATERIALIZED(SELECT s.* FROM services_private.standalone_service_entries e JOIN public.services s ON s.id=e.service_id AND s.workspace_id=e.workspace_id
 WHERE e.workspace_id=w AND e.origin_deal_id=p_deal AND e.role='provider' AND s.role='provider' AND s.contract_id IS NULL AND services_private.visible_service(s.id)
 ORDER BY s.created_at,s.id LIMIT 501)
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'status',s.status,'type',s.type,'quantity',s.quantity,'unit',s.unit,'starts_at',s.starts_at,'ends_at',s.ends_at,'role',s.role,'contract_id',s.contract_id) ORDER BY s.created_at,s.id),'[]') INTO r
 FROM visible s;
 IF jsonb_array_length(r)>500 THEN RAISE EXCEPTION 'Mais de 500 serviços avulsos vinculados. Abra a listagem Serviços para consultar todos com filtros.' USING ERRCODE='22023';END IF;
 RETURN r;
END $$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA services_private FROM PUBLIC,anon,authenticated,service_role;
-- Helpers have an internal non-API owner; only the outer checked RPC owner calls them.
GRANT EXECUTE ON FUNCTION services_private.start_transition_authorized(uuid,uuid,date) TO techerp_api_subject;
GRANT USAGE ON SCHEMA services_private TO authenticated;
GRANT EXECUTE ON FUNCTION services_private.operational_service_authorized(uuid,uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.service_standalone_create(uuid,jsonb,text),public.service_execution_start(uuid,date,text),public.service_execution_context(uuid),public.service_standalone_for_deal(uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.service_standalone_create(uuid,jsonb,text),public.service_execution_start(uuid,date,text),public.service_execution_context(uuid),public.service_standalone_for_deal(uuid) TO authenticated;

-- Preserve every legacy authorization and financial derivation. Only immutable
-- standalone provenance chooses the new non-financial branch. No metadata/GUC bypass.
CREATE OR REPLACE FUNCTION public.work_service_billing_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
BEGIN
 IF current_user IN('postgres','supabase_admin','service_role') THEN RETURN NEW;END IF;
 IF services_private.operational_service_authorized(NEW.id,NEW.workspace_id) THEN RETURN NEW;END IF;
 IF (TG_OP='INSERT' AND (NEW.billing_hold IS NOT NULL OR NEW.billing_hold_schedule IS NOT NULL)) OR (TG_OP='UPDATE' AND (NEW.billing_hold IS DISTINCT FROM OLD.billing_hold OR NEW.billing_hold_schedule IS DISTINCT FROM OLD.billing_hold_schedule)) THEN RAISE EXCEPTION 'Retenção da cobrança só pode ser alterada pelo fluxo autorizado de faturamento.' USING ERRCODE='42501';END IF;
 IF NEW.status='completed' AND (TG_OP='INSERT' OR OLD.status<>'completed') THEN RAISE EXCEPTION 'Use Concluir execução para registrar a data real e a justificativa, sem alterar a cobrança.' USING ERRCODE='42501';END IF;
 IF TG_OP='UPDATE' AND OLD.status='completed' AND NEW.status<>'completed' THEN RAISE EXCEPTION 'Execução concluída com evidência: não é permitido reabri-la por edição direta.' USING ERRCODE='42501';END IF;
 IF (TG_OP='INSERT' AND (NEW.status='active' OR NEW.next_billing_at IS NOT NULL)) OR (TG_OP='UPDATE' AND ((NEW.status='active' AND OLD.status<>'active') OR NEW.next_billing_at IS DISTINCT FROM OLD.next_billing_at OR (OLD.status='active' AND (NEW.unit_price,NEW.quantity,NEW.cadence,NEW.starts_at,NEW.ends_at) IS DISTINCT FROM (OLD.unit_price,OLD.quantity,OLD.cadence,OLD.starts_at,OLD.ends_at)))) THEN PERFORM public.work_area_authorize('techservice.billing','manage');END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.service_bill_checked(p_service uuid, p_mode text, p_starts date DEFAULT NULL::date)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $function$
DECLARE s services;c contracts;actor uuid:=auth.uid();w uuid;billing_date date;upcoming date;next_status service_status;inserted uuid;generated boolean:=false;BEGIN
 IF EXISTS(SELECT 1 FROM services_private.standalone_service_entries WHERE service_id=p_service) THEN
  IF auth.uid() IS NULL THEN
   IF coalesce(auth.role(),'')='service_role' AND p_mode='tick' THEN
    RETURN jsonb_build_object('authorized',true,'generated',false,'duplicate',false,'skippedOwned',false,'executionOnly',true);
   END IF;RAISE EXCEPTION 'Sessão obrigatória.' USING ERRCODE='42501';
  END IF;
  PERFORM public.work_area_authorize('techservice.services','update',p_service);
  IF NOT services_private.visible_service(p_service) THEN RAISE EXCEPTION 'Serviço indisponível.' USING ERRCODE='42501';END IF;
  IF p_mode IS DISTINCT FROM 'tick' THEN RAISE EXCEPTION 'Use Iniciar execução: serviço operacional não gera financeiro.' USING ERRCODE='23514';END IF;
  RETURN jsonb_build_object('authorized',true,'generated',false,'duplicate',false,'skippedOwned',false,'executionOnly',true);
 END IF;

 IF p_mode NOT IN('activate','tick') THEN RAISE EXCEPTION 'Ação inválida.';END IF;
 SELECT * INTO s FROM services WHERE id=p_service FOR UPDATE;
 IF s.id IS NULL THEN RAISE EXCEPTION 'Serviço indisponível.' USING ERRCODE='42501';END IF;
 IF actor IS NOT NULL THEN
 w:=work_area_authorize('techservice.services','update',s.id);PERFORM work_area_authorize('techservice.billing','manage');
 IF NOT finance_scope_access(w,'entries','view',actor) THEN RAISE EXCEPTION 'Sem acesso aos lançamentos financeiros.' USING ERRCODE='42501';END IF;
 IF NOT(user_has_permission(actor,w,'techfinance.entries.create.own') OR user_has_permission(actor,w,'techfinance.entries.create.workspace')) THEN RAISE EXCEPTION 'Sem permissão para gerar lançamentos financeiros.' USING ERRCODE='42501';END IF;
 ELSIF coalesce(auth.role(),'')='service_role' THEN
 actor:=s.owner_id;w:=s.workspace_id;
 IF NOT work_delegated_authorize(w,actor,'service_billing',s.id) THEN RETURN jsonb_build_object('authorized',false,'generated',false,'skippedOwned',false,'duplicate',false);END IF;
 ELSE RAISE EXCEPTION 'Sessão obrigatória.' USING ERRCODE='42501';END IF;
 IF p_mode='activate' THEN
 IF s.status IN('active','completed') THEN RETURN jsonb_build_object('authorized',true,'generated',false,'duplicate',true,'skippedOwned',false,'service',to_jsonb(s));END IF;
 IF s.status<>'pending' THEN RAISE EXCEPTION 'Serviço indisponível para ativação.' USING ERRCODE='23514';END IF;
 billing_date:=coalesce(p_starts,s.starts_at,current_date);
 IF s.contract_id IS NOT NULL THEN
  SELECT * INTO c FROM contracts WHERE id=s.contract_id;
  IF c.id IS NOT NULL AND NOT contract_service_billing_eligible(c) THEN
   UPDATE services SET status='active',starts_at=billing_date,next_billing_at=NULL,billing_hold='awaiting_signature',billing_hold_schedule=NULL WHERE id=s.id RETURNING * INTO s;
   RETURN jsonb_build_object('authorized',true,'generated',false,'duplicate',false,'skippedOwned',false,'awaitingSignature',true,'service',to_jsonb(s));
  END IF;
 END IF;
 ELSE
 IF s.billing_hold IS NOT NULL OR s.status<>'active' OR s.type<>'recurring' OR s.next_billing_at IS NULL OR s.next_billing_at>current_date THEN RETURN jsonb_build_object('authorized',true,'generated',false,'duplicate',false,'skippedOwned',false,'service',to_jsonb(s));END IF;
 billing_date:=s.next_billing_at;
 END IF;
 IF s.type='one_time' OR p_mode='tick' THEN
 IF project_billing_service_owned(s.id,billing_date) THEN
 IF p_mode='activate' THEN RAISE EXCEPTION 'Cobrança deste serviço pertence às medições.' USING ERRCODE='23514';END IF;
 RETURN jsonb_build_object('authorized',true,'generated',false,'skippedOwned',true,'duplicate',false);
 END IF;
 INSERT INTO financial_entries(workspace_id,owner_id,direction,origin_type,origin_id,service_id,contract_id,description,amount,currency,competence_date,due_date,status)
 VALUES(w,actor,CASE WHEN s.role='provider' THEN 'receivable'::financial_direction ELSE 'payable'::financial_direction END,'service',s.id,s.id,s.contract_id,s.name,s.quantity*s.unit_price,s.currency,billing_date,CASE WHEN p_mode='activate' AND c.id IS NOT NULL AND NOT contract_is_signed_for_billing(c) THEN coalesce((SELECT min(due_date) FROM contract_acceptance_billing_releases WHERE contract_id=c.id AND content_hash=contract_commercial_content_hash(c.id)),billing_date) ELSE billing_date END,'open')
 ON CONFLICT(service_id,competence_date) WHERE origin_type='service' AND service_id IS NOT NULL DO NOTHING RETURNING id INTO inserted;
 generated:=inserted IS NOT NULL;
 END IF;
 IF p_mode='activate' THEN
 next_status:='active'::service_status;
 upcoming:=CASE WHEN s.type='recurring' THEN billing_date END;
 ELSE
 upcoming:=services_next_billing(billing_date,s.cadence);
 next_status:=CASE WHEN s.ends_at IS NOT NULL AND upcoming>s.ends_at THEN 'completed'::service_status ELSE 'active'::service_status END;
 IF next_status='completed' THEN upcoming:=NULL;END IF;
 END IF;
 UPDATE services SET status=next_status,starts_at=CASE WHEN p_mode='activate' THEN billing_date ELSE starts_at END,next_billing_at=upcoming WHERE id=s.id RETURNING * INTO s;
 RETURN jsonb_build_object('authorized',true,'generated',generated,'skippedOwned',false,'duplicate',NOT generated AND (p_mode='tick' OR s.type='one_time'),'service',to_jsonb(s));
END $function$;

CREATE OR REPLACE FUNCTION public.service_activate_with_terms(p_service uuid, p_starts date, p_schedule jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public','pg_temp'
AS $function$
DECLARE s services;c contracts;actor uuid:=auth.uid();w uuid;start_date date;item jsonb;n int:=0;total numeric:=0;cnt int;inserted uuid;next_status service_status;
BEGIN
 IF EXISTS(SELECT 1 FROM services_private.standalone_service_entries WHERE service_id=p_service) THEN
  PERFORM public.work_area_authorize('techservice.services','update',p_service);
  IF NOT services_private.visible_service(p_service) THEN RAISE EXCEPTION 'Serviço indisponível.' USING ERRCODE='42501';END IF;
  RAISE EXCEPTION 'Serviço operacional avulso não aceita cronograma ou geração financeira.' USING ERRCODE='23514';
 END IF;

 IF actor IS NULL THEN RAISE EXCEPTION 'Sessão obrigatória.' USING ERRCODE='42501';END IF;
 SELECT * INTO s FROM services WHERE id=p_service FOR UPDATE;
 IF s.id IS NULL THEN RAISE EXCEPTION 'Serviço indisponível.' USING ERRCODE='42501';END IF;
 w:=work_area_authorize('techservice.services','update',s.id);
 PERFORM work_area_authorize('techservice.billing','manage');
 IF NOT finance_scope_access(w,'entries','view',actor) THEN RAISE EXCEPTION 'Sem acesso aos lançamentos financeiros.' USING ERRCODE='42501';END IF;
 IF NOT(user_has_permission(actor,w,'techfinance.entries.create.own') OR user_has_permission(actor,w,'techfinance.entries.create.workspace')) THEN RAISE EXCEPTION 'Sem permissão para gerar lançamentos financeiros.' USING ERRCODE='42501';END IF;
 IF s.status IN('active','completed') THEN RETURN jsonb_build_object('generated',0,'duplicate',true,'service',to_jsonb(s));END IF;
 IF s.status<>'pending' THEN RAISE EXCEPTION 'Serviço indisponível para ativação.' USING ERRCODE='23514';END IF;
 IF s.contract_id IS NULL THEN RAISE EXCEPTION 'Serviço sem contrato.' USING ERRCODE='23514';END IF;
 SELECT * INTO c FROM contracts WHERE id=s.contract_id AND workspace_id=w;
 IF c.id IS NULL THEN RAISE EXCEPTION 'Contrato indisponível.' USING ERRCODE='42501';END IF;
 IF NOT (c.payment_terms ? 'plan') THEN RAISE EXCEPTION 'Contrato sem condições de pagamento.' USING ERRCODE='23514';END IF;
 IF jsonb_typeof(p_schedule)<>'array' OR jsonb_array_length(p_schedule)=0 OR jsonb_array_length(p_schedule)>240 THEN RAISE EXCEPTION 'Cronograma inválido.' USING ERRCODE='22023';END IF;
 SELECT coalesce(sum((x->>'amount')::numeric),0) INTO total FROM jsonb_array_elements(p_schedule) x;
 IF c.total_value IS NOT NULL AND abs(total-c.total_value)>0.01 THEN RAISE EXCEPTION 'As parcelas não fecham com o valor do contrato.' USING ERRCODE='23514';END IF;
 start_date:=coalesce(p_starts,s.starts_at,current_date);
 IF NOT contract_service_billing_eligible(c) THEN
  UPDATE services SET status='active',starts_at=start_date,next_billing_at=NULL,billing_hold='awaiting_signature',billing_hold_schedule=p_schedule WHERE id=s.id RETURNING * INTO s;
  RETURN jsonb_build_object('generated',0,'duplicate',false,'awaitingSignature',true,'service',to_jsonb(s));
 END IF;
 SELECT count(*) INTO cnt FROM financial_entries WHERE workspace_id=w AND external_ref LIKE 'payment-terms:'||c.id::text||':%';
 IF cnt=0 THEN
  FOR item IN SELECT * FROM jsonb_array_elements(p_schedule) LOOP
   n:=n+1;
   IF (item->>'amount')::numeric<=0 THEN CONTINUE;END IF;
   INSERT INTO financial_entries(workspace_id,owner_id,direction,origin_type,origin_id,contract_id,service_id,counterparty_company_id,description,amount,currency,competence_date,due_date,status,external_ref,installment_number,installment_total,notes,metadata)
   VALUES(w,actor,CASE WHEN c.role='client' THEN 'payable'::financial_direction ELSE 'receivable'::financial_direction END,'contract',c.id,c.id,s.id,c.counterparty_company_id,
     left(coalesce(c.title,'Contrato')||' — '||coalesce(item->>'label','Parcela'),300),(item->>'amount')::numeric,coalesce(c.currency,s.currency,'BRL'),
     coalesce((SELECT min(due_date) FROM contract_acceptance_billing_releases WHERE contract_id=c.id AND content_hash=contract_commercial_content_hash(c.id)),(item->>'dueDate')::date,start_date),coalesce((SELECT min(due_date) FROM contract_acceptance_billing_releases WHERE contract_id=c.id AND content_hash=contract_commercial_content_hash(c.id)),(item->>'dueDate')::date,start_date),'open',
     'payment-terms:'||c.id::text||':'||n::text,n,jsonb_array_length(p_schedule),
     CASE WHEN NOT contract_is_signed_for_billing(c) THEN 'Liberado por aceite comercial; vencimento conforme acordo registrado.' ELSE CASE item->>'dueEvent' WHEN 'milestone' THEN 'Vence na entrega do marco: ajuste a data quando o marco for entregue.' WHEN 'signature' THEN 'Vence na assinatura do contrato.' END END,
     jsonb_build_object('payment_terms',true,'due_event',item->>'dueEvent'))
   ON CONFLICT DO NOTHING RETURNING id INTO inserted;
  END LOOP;
 END IF;
 next_status:='active'::service_status;
 UPDATE services SET status=next_status,starts_at=start_date,next_billing_at=NULL,billing_hold=NULL,billing_hold_schedule=NULL WHERE id=s.id RETURNING * INTO s;
 RETURN jsonb_build_object('generated',CASE WHEN cnt=0 THEN n ELSE 0 END,'duplicate',cnt>0,'service',to_jsonb(s));
END $function$;

REVOKE ALL ON FUNCTION public.work_service_billing_guard() FROM PUBLIC,anon,authenticated,service_role;
NOTIFY pgrst,'reload schema';
