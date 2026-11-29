-- Synthetic tables only. Functions and all 12 activities triggers below are verbatim
-- production metadata captured read-only for package 7; no real records are included.
CREATE TABLE public.activities(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid NOT NULL,owner_id uuid,assigned_to uuid,assigned_user_id uuid,created_by uuid,
 type text,subject text,body text,due_date timestamptz,completed boolean DEFAULT false,task_status text,task_priority text,task_type text,
 related_lead_id uuid,related_contact_id uuid,related_company_id uuid,related_deal_id uuid,related_ticket_id uuid,deleted_at timestamptz,
 wa_reminders_disabled boolean DEFAULT false,external_ids jsonb DEFAULT '{}',custom_fields jsonb DEFAULT '{}',remind_before_minutes integer,
 recurrence jsonb,recurrence_parent_id uuid,outcome_set_at timestamptz,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now()
);
ALTER TABLE public.activities ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.activities TO authenticated;
CREATE POLICY activities_view ON public.activities FOR SELECT TO authenticated USING(sales_context_access((SELECT sales_access_context()),workspace_id,'techsales.tasks','view',ARRAY[coalesce(assigned_to,owner_id)]));
CREATE POLICY activities_insert ON public.activities FOR INSERT TO authenticated WITH CHECK(sales_context_access((SELECT sales_access_context()),workspace_id,'techsales.tasks','create',ARRAY[coalesce(assigned_to,owner_id)]));
CREATE POLICY activities_update ON public.activities FOR UPDATE TO authenticated USING(sales_context_access((SELECT sales_access_context()),workspace_id,'techsales.tasks','update',ARRAY[coalesce(assigned_to,owner_id)]));
CREATE POLICY activities_delete ON public.activities FOR DELETE TO authenticated USING(sales_context_access((SELECT sales_access_context()),workspace_id,'techsales.tasks','delete',ARRAY[coalesce(assigned_to,owner_id)]));
INSERT INTO public.sales_resource_catalog VALUES('activities','techsales.activities',ARRAY['assigned_to','owner_id'],false,NULL,NULL,'id');
ALTER TABLE public.workspace_members ADD COLUMN joined_at timestamptz DEFAULT now();
ALTER TABLE public.view_as_sessions ADD COLUMN id uuid PRIMARY KEY DEFAULT gen_random_uuid();
CREATE TABLE public.view_as_test_records(id uuid DEFAULT gen_random_uuid(),session_id uuid,workspace_id uuid,table_name text,record_id uuid,created_at timestamptz DEFAULT now(),UNIQUE(table_name,record_id));
CREATE TABLE public.platform_admins(user_id uuid);
CREATE TABLE public.contract_handoffs(id uuid,activity_id uuid,workspace_id uuid,deal_id uuid,actor_id uuid,assignee_id uuid,due_at timestamptz,status text);
CREATE TABLE public.tickets(id uuid,workspace_id uuid);
ALTER TABLE public.leads ADD COLUMN status text DEFAULT 'new';
CREATE TABLE public.prospecting_sequence_runs(id uuid,workspace_id uuid,state text,task_completed_at timestamptz,cohort_person_id uuid,version_id uuid,cursor integer);
CREATE TABLE public.prospecting_sequence_effects(run_id uuid,id uuid,kind text,status text,step_id uuid);
CREATE TABLE public.prospecting_sequence_cohort_people(id uuid,entity text,source_id uuid);
CREATE TABLE public.prospecting_sequence_versions(id uuid,definition jsonb);
CREATE TABLE public.workspace_realtime_signals(workspace_id uuid,table_name text,nonce uuid,updated_at timestamptz,UNIQUE(workspace_id,table_name));

-- Production function SHA-256: 88ed16840f1fd1bc74afeaefaa2bc7f0881f533814a9be4141030a4a972e7569
CREATE OR REPLACE FUNCTION public.auto_advance_lead_stage()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.related_lead_id IS NOT NULL AND NEW.type IN ('email','call','meeting') THEN
    UPDATE public.leads
       SET status = 'contacted'
     WHERE id = NEW.related_lead_id
       AND status = 'new';
  END IF;
  RETURN NEW;
END $function$
;

-- Production function SHA-256: 7a163dfb591b15d71823848edddfeece93e91d4d23d11cb90e682bc0090ef40e
CREATE OR REPLACE FUNCTION public.set_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
 IF TG_OP = 'UPDATE' AND public.crm_is_derivation_backfill(to_jsonb(OLD),to_jsonb(NEW)) THEN RETURN NEW; END IF; NEW.updated_at = now(); RETURN NEW; END; $function$
;

-- Production function SHA-256: de4241a920d97cc9c1687535ff9559cf0750b030df10ce135b63eebbb030157a
CREATE OR REPLACE FUNCTION public.contract_handoff_task_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE h contract_handoffs;BEGIN
 SELECT * INTO h FROM contract_handoffs WHERE activity_id=CASE WHEN TG_OP='DELETE' THEN OLD.id ELSE NEW.id END;
 IF h.id IS NULL THEN IF TG_OP='DELETE' THEN RETURN OLD;ELSE RETURN NEW;END IF;END IF;
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Tarefa controlada pela jornada. Use o encaminhamento para tratar a pendência.';END IF;
 IF NEW.workspace_id IS DISTINCT FROM h.workspace_id OR NEW.related_deal_id IS DISTINCT FROM h.deal_id OR NEW.owner_id IS DISTINCT FROM h.actor_id OR NEW.assigned_to IS DISTINCT FROM h.assignee_id OR NEW.due_date IS DISTINCT FROM h.due_at OR NEW.type::text<>'task' OR NEW.completed IS DISTINCT FROM (h.status IN('done','canceled')) OR (lower(coalesce(NEW.task_status,''))='completed') IS DISTINCT FROM (h.status IN('done','canceled')) OR NEW.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'Responsável, prazo e conclusão desta tarefa são controlados pelo encaminhamento e pela ação real na origem.' USING ERRCODE='42501';END IF;
 RETURN NEW;
END $function$
;

-- Production function SHA-256: fefb8e6d9329cb84509c4515f56f430ec9382ff54bc26ff648f058b53dba5fa2
CREATE OR REPLACE FUNCTION public.prospecting_sequence_activity_signal()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
 IF NEW.id IS DISTINCT FROM OLD.id OR NEW.workspace_id IS DISTINCT FROM OLD.workspace_id OR NEW.completed IS NOT DISTINCT FROM OLD.completed THEN RETURN NEW;END IF;
 UPDATE public.prospecting_sequence_runs r SET task_completed_at=CASE WHEN NEW.completed THEN coalesce(NEW.outcome_set_at,NEW.updated_at,now()) ELSE NULL END
 WHERE r.workspace_id=NEW.workspace_id AND r.state IN('waiting_task','paused') AND EXISTS(
  SELECT 1 FROM public.prospecting_sequence_effects e JOIN public.prospecting_sequence_cohort_people p ON p.id=r.cohort_person_id JOIN public.prospecting_sequence_versions v ON v.id=r.version_id
  WHERE e.run_id=r.id AND e.id=NEW.id AND e.kind IN('call','task') AND e.status='succeeded' AND e.step_id::text=v.definition->'steps'->(r.cursor-1)->>'id'
  AND CASE p.entity WHEN 'contact' THEN NEW.related_contact_id=p.source_id ELSE NEW.related_lead_id=p.source_id END);
 RETURN NEW;
END $function$
;

-- Production function SHA-256: b329cd07472f05c53074a87eb0cd2ad4429d1659e6b34eda55d54ddd3a61e7ca
CREATE OR REPLACE FUNCTION public.activities_spawn_recurrence()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  r jsonb := NEW.recurrence;
  freq text; n int; base timestamptz; nxt timestamptz; ends text; cnt int; done int;
BEGIN
  IF NEW.type <> 'task' OR r IS NULL OR NOT NEW.completed OR coalesce(OLD.completed,false) THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM activities WHERE recurrence_parent_id = NEW.id) THEN RETURN NEW; END IF;
  freq := coalesce(r->>'frequency','weekly');
  n := greatest(coalesce((r->>'interval')::int,1),1);
  base := coalesce(NEW.due_date, now());
  nxt := CASE freq
    WHEN 'daily' THEN base + make_interval(days => n)
    WHEN 'monthly' THEN base + make_interval(months => n)
    WHEN 'quarterly' THEN base + make_interval(months => 3*n)
    WHEN 'yearly' THEN base + make_interval(years => n)
    ELSE base + make_interval(weeks => n) END;
  ends := coalesce(r->>'ends','never');
  done := coalesce((r->>'occurrence')::int,1);
  IF ends = 'on_date' AND (r->>'end_date') IS NOT NULL AND nxt::date > (r->>'end_date')::date THEN RETURN NEW; END IF;
  IF ends = 'after' THEN
    cnt := coalesce((r->>'count')::int,1);
    IF done >= cnt THEN RETURN NEW; END IF;
  END IF;
  INSERT INTO activities (workspace_id, owner_id, created_by, assigned_to, type, subject, body, due_date,
    remind_before_minutes, task_priority, task_type, task_status, recurrence, recurrence_parent_id,
    related_company_id, related_contact_id, related_deal_id, related_lead_id, related_ticket_id)
  VALUES (NEW.workspace_id, NEW.owner_id, NEW.created_by, NEW.assigned_to, 'task', NEW.subject, NEW.body, nxt,
    NEW.remind_before_minutes, NEW.task_priority, NEW.task_type, 'not_started',
    jsonb_set(r, '{occurrence}', to_jsonb(done+1)), NEW.id,
    NEW.related_company_id, NEW.related_contact_id, NEW.related_deal_id, NEW.related_lead_id, NEW.related_ticket_id);
  RETURN NEW;
END $function$
;

-- Production function SHA-256: ed3af68c0899e470b1ff338f510b753f21ac86f19dde402ed432432ba7b50db5
CREATE OR REPLACE FUNCTION public.set_workspace_on_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_ws uuid;
BEGIN
  v_ws := (to_jsonb(NEW) ->> 'workspace_id')::uuid;

  IF v_ws IS NULL THEN
    IF v_uid IS NOT NULL THEN
      v_ws := public.default_workspace_for_user(v_uid);
      IF v_ws IS NOT NULL THEN
        NEW := jsonb_populate_record(NEW, jsonb_build_object('workspace_id', v_ws));
      END IF;
    END IF;
  ELSE
    IF v_uid IS NOT NULL
       AND NOT public.is_platform_admin(v_uid)
       AND NOT public.is_workspace_member(v_ws, v_uid) THEN
      RAISE EXCEPTION 'Access denied: user is not a member of workspace %', v_ws
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$
;

-- Production function SHA-256: 12f5b7d34e05ea6f62bf3eec4412eb5d2a02ebf2ebf195e9f3bebe2502bae791
CREATE OR REPLACE FUNCTION public.sync_responsible_columns()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ DECLARE rec jsonb:=to_jsonb(NEW); BEGIN IF TG_OP='UPDATE' AND public.crm_is_derivation_backfill(to_jsonb(OLD),to_jsonb(NEW)) THEN RETURN NEW; END IF; IF TG_OP='INSERT' AND (rec ? 'assigned_to') AND NEW.assigned_to IS NULL THEN IF rec ? 'owner_id' THEN NEW.assigned_to:=NEW.owner_id; END IF; END IF; IF (rec ? 'assigned_user_id') AND (rec ? 'assigned_to') THEN NEW.assigned_user_id:=NEW.assigned_to; END IF; RETURN NEW; END $function$
;

-- Production function SHA-256: 349b3accf346321bd3d5cdec1e87550ba9b49fecf7c8bfb885e28601b7a67806
CREATE OR REPLACE FUNCTION public.view_as_guard_test_links()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE k text; v text; rec jsonb;
BEGIN
  IF public.current_role_test_session() IS NULL THEN RETURN NEW; END IF;
  rec := to_jsonb(NEW);
  FOREACH k IN ARRAY ARRAY['company_id','contact_id','lead_id','deal_id','parent_company_id','parent_id','entity_id','related_id'] LOOP
    v := rec->>k;
    IF v IS NOT NULL AND v <> '' AND (TG_OP = 'INSERT' OR v IS DISTINCT FROM to_jsonb(OLD)->>k) THEN
      IF NOT public.is_test_record(v::uuid) THEN
        RAISE EXCEPTION 'Modo teste: não é possível vincular a registros reais.' USING ERRCODE = '42501';
      END IF;
    END IF;
  END LOOP;
  RETURN NEW;
END $function$
;

-- Production function SHA-256: 59b0e822fb39a541f27f608cbb86c3d189a0dc0e1f653e744da47cbe9c676996
CREATE OR REPLACE FUNCTION public.view_as_register_test_record()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE s uuid := public.current_role_test_session();
BEGIN
  IF s IS NOT NULL THEN
    INSERT INTO public.view_as_test_records (session_id, workspace_id, table_name, record_id)
    VALUES (s, NEW.workspace_id, TG_TABLE_NAME, NEW.id) ON CONFLICT DO NOTHING;
  END IF;
  RETURN NULL;
END $function$
;

-- Production function SHA-256: 66806df9787128b7861175bcdd0bb41081a5df62abdde562bfca84e1524a58ee
CREATE OR REPLACE FUNCTION public.signal_workspace_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF OLD.workspace_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.workspaces WHERE id=OLD.workspace_id) THEN
    INSERT INTO public.workspace_realtime_signals (workspace_id,table_name,nonce,updated_at)
    VALUES (OLD.workspace_id,TG_TABLE_NAME,gen_random_uuid(),now())
    ON CONFLICT (workspace_id,table_name) DO UPDATE SET nonce=EXCLUDED.nonce,updated_at=EXCLUDED.updated_at;
  END IF;
  RETURN OLD;
END $function$
;

-- Production function SHA-256: ea225878f476068c17752a25f61566285ec0d97bee9114eb7541d0b470b4c4aa
CREATE OR REPLACE FUNCTION public.sales_row_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE n jsonb:=to_jsonb(NEW);o jsonb;c jsonb;w uuid:=nullif(n->>'workspace_id','')::uuid;m sales_resource_catalog;f jsonb;rw uuid;target uuid;rr text;responsible text;BEGIN
 IF TG_OP='UPDATE' THEN
  o:=to_jsonb(OLD);
  IF n->'workspace_id' IS DISTINCT FROM o->'workspace_id' THEN RAISE EXCEPTION 'Workspace imutável.' USING ERRCODE='42501';END IF;
 END IF;
 SELECT * INTO m FROM sales_resource_catalog WHERE table_name=TG_TABLE_NAME;
 IF w IS NULL AND m.parent_table IS NOT NULL THEN
  EXECUTE format('SELECT workspace_id FROM public.%I WHERE id=$1',m.parent_table) INTO w USING nullif(n->>m.parent_column::text,'')::uuid;
 END IF;
 -- Foreign-key tenant boundaries remain mandatory even for trusted workers.
 FOR f IN SELECT * FROM jsonb_array_elements(TG_ARGV[0]::jsonb) LOOP
  target:=nullif(n->>(f->>'column'),'')::uuid;
  IF target IS NULL THEN CONTINUE;END IF;
  EXECUTE format('SELECT workspace_id FROM public.%I WHERE %I=$1',f->>'table',f->>'reference') INTO rw USING target;
  IF rw IS NOT NULL AND w IS DISTINCT FROM rw THEN RAISE EXCEPTION 'Vínculo pertence a outro workspace.' USING ERRCODE='42501';END IF;
 END LOOP;
 IF auth.uid() IS NULL OR auth.role()='service_role' THEN RETURN NEW;END IF;
 SELECT * INTO m FROM sales_resource_catalog WHERE table_name=TG_TABLE_NAME;
 IF NOT FOUND THEN RETURN NEW;END IF;
 IF TG_OP='UPDATE' AND n->'owner_id' IS DISTINCT FROM o->'owner_id' THEN RAISE EXCEPTION 'Autor imutável.' USING ERRCODE='42501';END IF;
 IF m.parent_table IS NOT NULL THEN RETURN NEW;END IF;
 c:=sales_access_context();
 rr:=CASE WHEN TG_TABLE_NAME='activities' AND coalesce(o->>'type',n->>'type')='note' THEN 'techsales.notes' WHEN TG_TABLE_NAME='activities' AND coalesce(o->>'type',n->>'type')='task' THEN 'techsales.tasks' ELSE m.resource END;
 IF TG_OP='UPDATE' AND n->'owner_id' IS DISTINCT FROM o->'owner_id' THEN RAISE EXCEPTION 'Autor imutável.' USING ERRCODE='42501';END IF;
 FOREACH responsible IN ARRAY m.responsibles LOOP
  IF responsible='owner_id' THEN CONTINUE;END IF;
  IF TG_OP='UPDATE' AND n->responsible IS DISTINCT FROM o->responsible THEN
   IF NOT sales_record_context_access(c,TG_TABLE_NAME,(o->>'id')::uuid,'assign') THEN RAISE EXCEPTION 'Sem permissão de atribuição.' USING ERRCODE='42501';END IF;
  END IF;
  target:=nullif(n->>responsible,'')::uuid;
  IF TG_OP='INSERT' AND target IS NOT NULL AND target IS DISTINCT FROM auth.uid() AND NOT sales_context_access(c,w,rr,'assign',ARRAY[target]) THEN RAISE EXCEPTION 'Atribuição inicial não autorizada.' USING ERRCODE='42501';END IF;
  IF target IS NOT NULL AND (TG_OP='INSERT' OR n->responsible IS DISTINCT FROM o->responsible)
    AND NOT EXISTS(SELECT 1 FROM workspace_members WHERE workspace_id=w AND user_id=target AND status='active') THEN RAISE EXCEPTION 'Responsável deve ser membro ativo do workspace.' USING ERRCODE='42501';END IF;
 END LOOP;
 IF TG_OP='INSERT' AND n?'owner_id' AND nullif(n->>'owner_id','')::uuid IS DISTINCT FROM auth.uid() AND NOT(TG_TABLE_NAME IN('meetings','live_chat_sessions') AND nullif(n->>'owner_id','')::uuid=w) THEN RAISE EXCEPTION 'Autor deve ser o usuário autenticado.' USING ERRCODE='42501';END IF;
 RETURN NEW;
END $function$
;

CREATE TRIGGER activities_auto_advance_lead AFTER INSERT ON public.activities FOR EACH ROW EXECUTE FUNCTION auto_advance_lead_stage();

CREATE TRIGGER activities_updated BEFORE UPDATE ON public.activities FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER contract_handoff_task_guard BEFORE INSERT OR DELETE OR UPDATE ON public.activities FOR EACH ROW EXECUTE FUNCTION contract_handoff_task_guard();

CREATE TRIGGER sequence_activity_signal AFTER UPDATE OF completed ON public.activities FOR EACH ROW EXECUTE FUNCTION prospecting_sequence_activity_signal();

CREATE TRIGGER trg_activities_spawn_recurrence AFTER UPDATE OF completed ON public.activities FOR EACH ROW EXECUTE FUNCTION activities_spawn_recurrence();

CREATE TRIGGER trg_auto_advance_lead_stage AFTER INSERT ON public.activities FOR EACH ROW EXECUTE FUNCTION auto_advance_lead_stage();

CREATE TRIGGER trg_set_workspace_activities BEFORE INSERT ON public.activities FOR EACH ROW EXECUTE FUNCTION set_workspace_on_insert();

CREATE TRIGGER trg_sync_responsible BEFORE INSERT OR UPDATE ON public.activities FOR EACH ROW EXECUTE FUNCTION sync_responsible_columns();

CREATE TRIGGER view_as_guard_links BEFORE INSERT OR UPDATE ON public.activities FOR EACH ROW EXECUTE FUNCTION view_as_guard_test_links();

CREATE TRIGGER view_as_register AFTER INSERT ON public.activities FOR EACH ROW EXECUTE FUNCTION view_as_register_test_record();

CREATE TRIGGER workspace_delete_signal AFTER DELETE ON public.activities FOR EACH ROW EXECUTE FUNCTION signal_workspace_delete();

CREATE TRIGGER zzzz_sales_structure BEFORE INSERT OR UPDATE ON public.activities FOR EACH ROW EXECUTE FUNCTION sales_row_guard('[{"column": "related_lead_id", "table": "leads", "reference": "id"}, {"column": "related_contact_id", "table": "contacts", "reference": "id"}, {"column": "related_company_id", "table": "companies", "reference": "id"}, {"column": "related_deal_id", "table": "deals", "reference": "id"}, {"column": "related_ticket_id", "table": "tickets", "reference": "id"}]');
