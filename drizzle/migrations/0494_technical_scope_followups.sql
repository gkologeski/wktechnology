-- Technical follow-up domain. No historical backfill, access grants or external sends.
-- Canonical Workflow producers/delivery adapters are installed by the following migration.
CREATE TABLE public.deal_technical_scope_tasks(
 request_id uuid PRIMARY KEY,workspace_id uuid NOT NULL,activity_id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now(),followup_checked_at timestamptz,
 FOREIGN KEY(workspace_id,request_id) REFERENCES public.deal_technical_scope_requests(workspace_id,id),
 FOREIGN KEY(activity_id) REFERENCES public.activities(id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX technical_scope_task_due_cursor ON public.deal_technical_scope_tasks(followup_checked_at,request_id);
CREATE INDEX technical_scope_first_response_due ON public.deal_technical_scope_requests(first_response_due_at,id) WHERE status NOT IN('ready','cancelled') AND first_responded_at IS NULL;
CREATE INDEX technical_scope_delivery_due ON public.deal_technical_scope_requests(delivery_due_at,id) WHERE status NOT IN('ready','cancelled');
CREATE TABLE public.deal_technical_scope_occurrences(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid NOT NULL,request_id uuid NOT NULL,
 event_key text NOT NULL CHECK(event_key IN('crm.technical_scope.requested','crm.technical_scope.clarification_requested','crm.technical_scope.complemented','crm.technical_scope.ready','crm.technical_scope.deadline_changed','crm.technical_scope.cancelled','crm.technical_scope.first_response_overdue','crm.technical_scope.delivery_overdue')),
 request_version integer NOT NULL CHECK(request_version>0),domain_event_id uuid REFERENCES public.deal_technical_scope_events(id),
 actor_id uuid REFERENCES public.profiles(id),deadline_kind text CHECK(deadline_kind IN('first_response','delivery')),deadline_at timestamptz,deadline_generation integer CHECK(deadline_generation>0),
 recipient_purpose text NOT NULL DEFAULT 'normal' CHECK(recipient_purpose IN('normal','primary','substitute')),target_user_id uuid REFERENCES public.profiles(id),
 snapshot jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(workspace_id,request_id) REFERENCES public.deal_technical_scope_requests(workspace_id,id),
 CHECK((deadline_kind IS NULL AND deadline_at IS NULL AND deadline_generation IS NULL AND domain_event_id IS NOT NULL AND actor_id IS NOT NULL AND recipient_purpose='normal' AND target_user_id IS NULL) OR (deadline_kind IS NOT NULL AND deadline_at IS NOT NULL AND deadline_generation IS NOT NULL AND isfinite(deadline_at) AND domain_event_id IS NULL AND actor_id IS NULL AND recipient_purpose IN('primary','substitute') AND target_user_id IS NOT NULL))
);
CREATE UNIQUE INDEX technical_scope_occurrence_history ON public.deal_technical_scope_occurrences(domain_event_id,event_key) WHERE domain_event_id IS NOT NULL;
CREATE UNIQUE INDEX technical_scope_occurrence_deadline ON public.deal_technical_scope_occurrences(request_id,event_key,deadline_at,deadline_generation,recipient_purpose,target_user_id) WHERE deadline_kind IS NOT NULL;
CREATE INDEX technical_scope_occurrence_request ON public.deal_technical_scope_occurrences(workspace_id,request_id,created_at DESC);
CREATE TABLE public.deal_technical_scope_delegations(
 workspace_id uuid NOT NULL,request_id uuid NOT NULL,delegate_id uuid NOT NULL REFERENCES public.profiles(id),
 primary_id uuid NOT NULL REFERENCES public.profiles(id),deadline_kind text NOT NULL CHECK(deadline_kind IN('first_response','delivery')),
 deadline_at timestamptz NOT NULL CHECK(isfinite(deadline_at)),deadline_generation integer NOT NULL CHECK(deadline_generation>0),created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(request_id,delegate_id,deadline_kind,deadline_at,deadline_generation),
 FOREIGN KEY(workspace_id,request_id) REFERENCES public.deal_technical_scope_requests(workspace_id,id)
);
ALTER TABLE public.deal_technical_scope_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deal_technical_scope_occurrences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deal_technical_scope_delegations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.deal_technical_scope_tasks,public.deal_technical_scope_occurrences,public.deal_technical_scope_delegations FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.deal_technical_scope_href(r public.deal_technical_scope_requests) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $$
 SELECT '/deals/'||r.deal_id||'/technical-scope?request='||r.id||CASE WHEN r.quote_id IS NULL THEN '' ELSE '&quote='||r.quote_id END||CASE WHEN r.proposal_id IS NULL THEN '' ELSE '&proposal='||r.proposal_id END
$$;
CREATE FUNCTION public.deal_technical_scope_delegate_current(r public.deal_technical_scope_requests,u uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c jsonb;BEGIN
 IF u IS NULL OR r.status IN('ready','cancelled') OR NOT public.is_workspace_member(r.workspace_id,u)
 OR NOT EXISTS(SELECT 1 FROM public.deal_technical_scope_settings s WHERE s.workspace_id=r.workspace_id AND s.substitute_id=u AND s.substitute_id IS DISTINCT FROM r.assignee_id) THEN RETURN false;END IF;
 c:=public.work_subject_context(r.workspace_id,u);
 IF NOT public.deal_technical_scope_reply(c,r.workspace_id,u,'update') THEN RETURN false;END IF;
 RETURN EXISTS(SELECT 1 FROM public.deal_technical_scope_delegations d WHERE d.workspace_id=r.workspace_id AND d.request_id=r.id AND d.delegate_id=u AND d.primary_id=r.assignee_id
  AND d.deadline_at=CASE d.deadline_kind WHEN 'first_response' THEN r.first_response_due_at ELSE r.delivery_due_at END
  AND NOT EXISTS(SELECT 1 FROM public.deal_technical_scope_events e WHERE e.request_id=r.id AND e.workspace_id=r.workspace_id AND e.action='reschedule' AND e.version>d.deadline_generation));
END $$;


CREATE FUNCTION public.deal_technical_scope_responder(c jsonb,r public.deal_technical_scope_requests,a text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT public.deal_technical_scope_reply(c,r.workspace_id,r.assignee_id,a)
 OR (public.deal_technical_scope_delegate_current(r,(c->>'actor')::uuid)
  AND public.deal_technical_scope_reply(c,r.workspace_id,(c->>'actor')::uuid,a))
$$;
CREATE FUNCTION public.deal_technical_scope_notification_substitute(p_request uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE r public.deal_technical_scope_requests;u uuid;BEGIN
 SELECT * INTO r FROM public.deal_technical_scope_requests WHERE id=p_request;
 IF NOT FOUND THEN RETURN NULL;END IF;
 SELECT substitute_id INTO u FROM public.deal_technical_scope_settings WHERE workspace_id=r.workspace_id;
 RETURN CASE WHEN public.deal_technical_scope_delegate_current(r,u) THEN u END;
END $$;
CREATE FUNCTION public.deal_technical_scope_notification_snapshot(p_request uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE r public.deal_technical_scope_requests;BEGIN
 SELECT * INTO r FROM public.deal_technical_scope_requests WHERE id=p_request;
 IF NOT FOUND THEN RETURN NULL;END IF;
 RETURN jsonb_build_object('id',r.id,'workspace_id',r.workspace_id,'deal_id',r.deal_id,'quote_id',r.quote_id,'proposal_id',r.proposal_id,
 'owner_id',r.requested_by,'created_by',r.requested_by,'assigned_to',r.assignee_id,'substitute_id',public.deal_technical_scope_notification_substitute(r.id),
 'status',r.status,'urgent',r.urgent,'version',r.version,'first_response_due_at',r.first_response_due_at,'delivery_due_at',r.delivery_due_at,
 'first_responded_at',r.first_responded_at,'created_at',r.created_at,'updated_at',r.updated_at);
END $$;
CREATE FUNCTION public.deal_technical_scope_occurrence_snapshot(p_occurrence uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT o.snapshot||jsonb_build_object('occurrence_id',o.id,'event_key',o.event_key,'actor_id',o.actor_id,'occurred_at',o.created_at,'deadline_at',o.deadline_at,'notification_purpose',o.recipient_purpose,'notification_target_id',o.target_user_id)
 FROM public.deal_technical_scope_occurrences o WHERE o.id=p_occurrence
$$;
CREATE FUNCTION public.deal_technical_scope_occurrence_current(p_occurrence uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE o public.deal_technical_scope_occurrences;r public.deal_technical_scope_requests;e public.deal_technical_scope_events;BEGIN
 SELECT * INTO o FROM public.deal_technical_scope_occurrences WHERE id=p_occurrence;
 IF NOT FOUND THEN RETURN false;END IF;
 SELECT * INTO r FROM public.deal_technical_scope_requests WHERE id=o.request_id AND workspace_id=o.workspace_id;
 IF NOT FOUND OR public.is_test_record(r.deal_id) OR public.is_test_record(r.id) THEN RETURN false;END IF;
 IF o.deadline_kind IS NOT NULL THEN
  RETURN r.status NOT IN('ready','cancelled') AND o.deadline_at<=now()
   AND o.deadline_at=CASE o.deadline_kind WHEN 'first_response' THEN r.first_response_due_at ELSE r.delivery_due_at END
   AND(o.deadline_kind<>'first_response' OR r.first_responded_at IS NULL)
   AND NOT EXISTS(SELECT 1 FROM public.deal_technical_scope_events history WHERE history.request_id=r.id AND history.workspace_id=r.workspace_id AND history.action='reschedule' AND history.version>o.deadline_generation)
   AND CASE o.recipient_purpose WHEN 'primary' THEN o.target_user_id=r.assignee_id WHEN 'substitute' THEN public.deal_technical_scope_delegate_current(r,o.target_user_id) ELSE false END;
 END IF;
 SELECT * INTO e FROM public.deal_technical_scope_events WHERE id=o.domain_event_id AND workspace_id=o.workspace_id AND request_id=o.request_id;
 IF NOT FOUND OR e.version<>o.request_version OR e.actor_id IS DISTINCT FROM o.actor_id OR r.version<o.request_version THEN RETURN false;END IF;
 RETURN CASE o.event_key
 WHEN 'crm.technical_scope.requested' THEN e.action='create' AND r.status NOT IN('ready','cancelled') AND r.first_responded_at IS NULL
 WHEN 'crm.technical_scope.clarification_requested' THEN e.action='request_information' AND r.status='clarification' AND r.version=o.request_version
 WHEN 'crm.technical_scope.complemented' THEN e.action='add_information' AND r.status='working' AND r.version=o.request_version
 WHEN 'crm.technical_scope.ready' THEN e.action IN('respond_technical','respond_commercial') AND r.status='ready' AND r.version=o.request_version
 WHEN 'crm.technical_scope.deadline_changed' THEN e.action='reschedule' AND r.status NOT IN('ready','cancelled') AND (o.snapshot->>'first_response_due_at')::timestamptz=r.first_response_due_at AND (o.snapshot->>'delivery_due_at')::timestamptz=r.delivery_due_at
 WHEN 'crm.technical_scope.cancelled' THEN e.action='cancel' AND r.status='cancelled' AND r.version=o.request_version
 ELSE false END;
END $$;
CREATE FUNCTION public.deal_technical_scope_occurrence_target(p_occurrence uuid,p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT coalesce((SELECT public.deal_technical_scope_occurrence_current(o.id) AND(o.recipient_purpose='normal' OR o.target_user_id=p_user) FROM public.deal_technical_scope_occurrences o WHERE o.id=p_occurrence),false)
$$;
CREATE TRIGGER technical_scope_occurrences_immutable BEFORE UPDATE OR DELETE ON public.deal_technical_scope_occurrences FOR EACH ROW EXECUTE FUNCTION public.deal_technical_scope_immutable();
CREATE TRIGGER technical_scope_delegations_immutable BEFORE UPDATE OR DELETE ON public.deal_technical_scope_delegations FOR EACH ROW EXECUTE FUNCTION public.deal_technical_scope_immutable();

CREATE FUNCTION public.deal_technical_scope_task_visible(w uuid,i uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c jsonb;r uuid;BEGIN
 SELECT request_id INTO r FROM public.deal_technical_scope_tasks WHERE workspace_id=w AND activity_id=i;
 IF NOT FOUND THEN RETURN true;END IF;
 c:=public.work_access_context();
 IF auth.uid() IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' OR c->>'workspace' IS DISTINCT FROM w::text THEN RETURN false;END IF;
 RETURN public.deal_technical_scope_access(r,'view');
END $$;
-- Resolve blocked managed tasks once, instead of looking up every ordinary activity.
-- The policy stores the function OID. Application roles receive EXECUTE solely for
-- that policy evaluation; no schema USAGE means direct SQL/PostgREST calls cannot
-- resolve this private function or disclose the blocked activity identifiers.
CREATE SCHEMA techerp_technical_policy AUTHORIZATION CURRENT_USER;
REVOKE ALL ON SCHEMA techerp_technical_policy FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION techerp_technical_policy.blocked_tasks() RETURNS SETOF uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c jsonb:=public.work_access_context();w uuid:=(c->>'workspace')::uuid;BEGIN
 IF auth.uid() IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' OR w IS NULL THEN RETURN;END IF;
 RETURN QUERY SELECT t.activity_id FROM public.deal_technical_scope_tasks t
 JOIN public.deal_technical_scope_requests r ON r.id=t.request_id AND r.workspace_id=t.workspace_id
 WHERE t.workspace_id=w AND(public.deal_technical_scope_commercial(c,r.deal_id,'view',r.requested_by) OR public.deal_technical_scope_responder(c,r,'view')) IS NOT TRUE;
END $$;
REVOKE ALL ON FUNCTION techerp_technical_policy.blocked_tasks() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION techerp_technical_policy.blocked_tasks() TO authenticated;
CREATE POLICY technical_scope_managed_task_select ON public.activities AS RESTRICTIVE FOR SELECT TO authenticated USING(
 CASE WHEN(SELECT auth.uid() IS NOT NULL AND auth.role()='authenticated') AND workspace_id=(SELECT(public.work_access_context()->>'workspace')::uuid)
 THEN id NOT IN(SELECT techerp_technical_policy.blocked_tasks())
 ELSE public.deal_technical_scope_task_visible(workspace_id,id) END
);

CREATE FUNCTION public.deal_technical_scope_task_authority(n jsonb,o jsonb,p_op text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE t public.deal_technical_scope_tasks;r public.deal_technical_scope_requests;expected_status text;expected_priority text;BEGIN
 SELECT * INTO t FROM public.deal_technical_scope_tasks WHERE activity_id=(coalesce(n,o)->>'id')::uuid;
 IF NOT FOUND THEN RETURN false;END IF;
 IF p_op='DELETE' THEN RAISE EXCEPTION 'Tarefa controlada pela solicitação técnica.' USING ERRCODE='42501';END IF;
 IF p_op NOT IN('INSERT','UPDATE') OR public.is_read_only_view() THEN RAISE EXCEPTION 'Operação técnica indisponível.' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM public.deal_technical_scope_requests WHERE id=t.request_id AND workspace_id=t.workspace_id;
 IF NOT FOUND OR(auth.uid() IS NOT NULL AND(auth.role() IS DISTINCT FROM 'authenticated' OR NOT(public.deal_technical_scope_access(r.id,'view')
  OR(r.status='ready' AND r.responded_by=auth.uid() AND r.response_author_kind='technical'
   AND public.deal_technical_scope_reply(public.work_access_context(),r.workspace_id,auth.uid(),'update')
   AND EXISTS(SELECT 1 FROM public.deal_technical_scope_events history WHERE history.workspace_id=r.workspace_id AND history.request_id=r.id AND history.version=r.version AND history.actor_id=auth.uid() AND history.action='respond_technical'))))) THEN RAISE EXCEPTION 'Origem técnica indisponível.' USING ERRCODE='42501';END IF;
 expected_status:=CASE WHEN r.status IN('ready','cancelled') THEN 'completed' WHEN r.status='requested' THEN 'not_started' ELSE 'in_progress' END;
 expected_priority:=CASE WHEN r.urgent OR r.status NOT IN('ready','cancelled') AND(r.delivery_due_at<=now() OR r.first_responded_at IS NULL AND r.first_response_due_at<=now()) THEN 'high' ELSE 'medium' END;
 IF n->'workspace_id' IS DISTINCT FROM to_jsonb(r.workspace_id) OR n->'owner_id' IS DISTINCT FROM to_jsonb(r.assignee_id) OR n->'assigned_to' IS DISTINCT FROM to_jsonb(r.assignee_id) OR n->'created_by' IS DISTINCT FROM to_jsonb(r.requested_by)
 OR n->>'type' IS DISTINCT FROM 'task' OR n->>'subject' IS DISTINCT FROM 'Preparar escopo técnico' OR n->>'body' IS DISTINCT FROM 'Responda pela solicitação técnica: '||public.deal_technical_scope_href(r)
 OR (n->>'due_date')::timestamptz IS DISTINCT FROM r.delivery_due_at OR (n->>'completed')::boolean IS DISTINCT FROM (r.status IN('ready','cancelled')) OR n->>'task_status' IS DISTINCT FROM expected_status OR n->>'task_priority' IS DISTINCT FROM expected_priority
 OR n->>'related_lead_id' IS NOT NULL OR n->>'related_contact_id' IS NOT NULL OR n->>'related_company_id' IS NOT NULL OR n->>'related_deal_id' IS NOT NULL OR n->>'related_ticket_id' IS NOT NULL OR n->>'deleted_at' IS NOT NULL
 OR n->'external_ids' IS DISTINCT FROM jsonb_build_object('technical_scope_request_id',r.id) OR n->'wa_reminders_disabled' IS DISTINCT FROM 'true'::jsonb OR n->>'recurrence' IS NOT NULL OR n->>'remind_before_minutes' IS NOT NULL
 OR n->'custom_fields' IS DISTINCT FROM jsonb_build_object('technical_scope_request_id',r.id,'technical_scope_href',public.deal_technical_scope_href(r)) THEN RAISE EXCEPTION 'Responsável, prazo e conclusão são controlados pela solicitação técnica.' USING ERRCODE='42501';END IF;
 IF p_op='UPDATE' AND(n-ARRAY['owner_id','assigned_to','subject','body','due_date','completed','task_status','task_priority','updated_at','external_ids','custom_fields','wa_reminders_disabled','remind_before_minutes','recurrence']) IS DISTINCT FROM(o-ARRAY['owner_id','assigned_to','subject','body','due_date','completed','task_status','task_priority','updated_at','external_ids','custom_fields','wa_reminders_disabled','remind_before_minutes','recurrence']) THEN RAISE EXCEPTION 'Dados da tarefa técnica são protegidos pela origem.' USING ERRCODE='42501';END IF;
 RETURN true;
END $$;
CREATE FUNCTION public.deal_technical_scope_task_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$ BEGIN
 PERFORM public.deal_technical_scope_task_authority(CASE WHEN TG_OP<>'DELETE' THEN to_jsonb(NEW) END,CASE WHEN TG_OP<>'INSERT' THEN to_jsonb(OLD) END,TG_OP);
 IF TG_OP='DELETE' THEN RETURN OLD;ELSE RETURN NEW;END IF;
END $$;
CREATE TRIGGER technical_scope_managed_task_guard BEFORE INSERT OR UPDATE OR DELETE ON public.activities FOR EACH ROW EXECUTE FUNCTION public.deal_technical_scope_task_guard();
CREATE FUNCTION public.deal_technical_scope_task_sync(p_request uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE r public.deal_technical_scope_requests;t public.deal_technical_scope_tasks;state text;priority text;BEGIN
 SELECT * INTO r FROM public.deal_technical_scope_requests WHERE id=p_request;
 IF NOT FOUND OR public.is_read_only_view() OR public.is_test_record(r.deal_id) OR public.is_test_record(r.id) THEN RETURN;END IF;
 INSERT INTO public.deal_technical_scope_tasks(request_id,workspace_id) VALUES(r.id,r.workspace_id) ON CONFLICT(request_id) DO NOTHING;
 SELECT * INTO t FROM public.deal_technical_scope_tasks WHERE request_id=r.id AND workspace_id=r.workspace_id;
 state:=CASE WHEN r.status IN('ready','cancelled') THEN 'completed' WHEN r.status='requested' THEN 'not_started' ELSE 'in_progress' END;
 priority:=CASE WHEN r.urgent OR r.status NOT IN('ready','cancelled') AND(r.delivery_due_at<=now() OR r.first_responded_at IS NULL AND r.first_response_due_at<=now()) THEN 'high' ELSE 'medium' END;
 INSERT INTO public.activities(id,workspace_id,owner_id,assigned_to,created_by,type,subject,body,due_date,completed,task_status,task_priority,related_deal_id,wa_reminders_disabled,external_ids,custom_fields,remind_before_minutes,recurrence)
 VALUES(t.activity_id,r.workspace_id,r.assignee_id,r.assignee_id,r.requested_by,'task','Preparar escopo técnico','Responda pela solicitação técnica: '||public.deal_technical_scope_href(r),r.delivery_due_at,r.status IN('ready','cancelled'),state,priority,NULL,true,jsonb_build_object('technical_scope_request_id',r.id),jsonb_build_object('technical_scope_request_id',r.id,'technical_scope_href',public.deal_technical_scope_href(r)),NULL,NULL)
 ON CONFLICT(id) DO UPDATE SET owner_id=excluded.owner_id,assigned_to=excluded.assigned_to,subject=excluded.subject,body=excluded.body,due_date=excluded.due_date,completed=excluded.completed,task_status=excluded.task_status,task_priority=excluded.task_priority,external_ids=excluded.external_ids,custom_fields=excluded.custom_fields,wa_reminders_disabled=excluded.wa_reminders_disabled,remind_before_minutes=NULL,recurrence=NULL
 WHERE(activities.owner_id,activities.assigned_to,activities.subject,activities.body,activities.due_date,activities.completed,activities.task_status,activities.task_priority,activities.external_ids,activities.custom_fields,activities.wa_reminders_disabled,activities.remind_before_minutes,activities.recurrence)IS DISTINCT FROM(excluded.owner_id,excluded.assigned_to,excluded.subject,excluded.body,excluded.due_date,excluded.completed,excluded.task_status,excluded.task_priority,excluded.external_ids,excluded.custom_fields,excluded.wa_reminders_disabled,NULL,NULL);
END $$;
CREATE FUNCTION public.deal_technical_scope_task_summary(r public.deal_technical_scope_requests) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT jsonb_build_object('id',t.activity_id,'status',CASE r.status WHEN 'ready' THEN 'done' WHEN 'cancelled' THEN 'cancelled' WHEN 'requested' THEN 'pending' ELSE 'working' END,'dueAt',r.delivery_due_at,'href',NULL,'executeHref',public.deal_technical_scope_href(r)) FROM public.deal_technical_scope_tasks t WHERE t.request_id=r.id AND t.workspace_id=r.workspace_id
$$;
CREATE FUNCTION public.deal_technical_scope_occurrence_add(r public.deal_technical_scope_requests,p_key text,p_domain uuid DEFAULT NULL,p_kind text DEFAULT NULL,p_due timestamptz DEFAULT NULL,p_purpose text DEFAULT 'normal',p_target uuid DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE e public.deal_technical_scope_events;i uuid;generation integer;BEGIN
 IF public.is_read_only_view() OR public.is_test_record(r.deal_id) OR public.is_test_record(r.id) THEN RETURN NULL;END IF;
 IF p_domain IS NOT NULL THEN
  SELECT * INTO e FROM public.deal_technical_scope_events WHERE id=p_domain AND workspace_id=r.workspace_id AND request_id=r.id AND version=r.version;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ocorrência técnica sem origem verificável.' USING ERRCODE='42501';END IF;
 END IF;
 IF p_kind IS NOT NULL THEN SELECT coalesce(max(version),1) INTO generation FROM public.deal_technical_scope_events WHERE workspace_id=r.workspace_id AND request_id=r.id AND action='reschedule';END IF;
 INSERT INTO public.deal_technical_scope_occurrences(workspace_id,request_id,event_key,request_version,domain_event_id,actor_id,deadline_kind,deadline_at,deadline_generation,recipient_purpose,target_user_id,snapshot)
 VALUES(r.workspace_id,r.id,p_key,r.version,p_domain,CASE WHEN p_domain IS NOT NULL THEN e.actor_id END,p_kind,p_due,generation,p_purpose,p_target,public.deal_technical_scope_notification_snapshot(r.id)) ON CONFLICT DO NOTHING RETURNING id INTO i;
 RETURN i;
END $$;
CREATE FUNCTION public.deal_technical_scope_followup_capture() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE r public.deal_technical_scope_requests;key text;BEGIN
 SELECT * INTO r FROM public.deal_technical_scope_requests WHERE id=NEW.request_id AND workspace_id=NEW.workspace_id AND version=NEW.version;
 IF NOT FOUND THEN RAISE EXCEPTION 'Histórico técnico fora da versão atual.' USING ERRCODE='40001';END IF;
 IF public.is_read_only_view() OR public.is_test_record(r.id) OR public.is_test_record(r.deal_id) THEN RETURN NEW;END IF;
 PERFORM public.deal_technical_scope_task_sync(r.id);
 key:=CASE NEW.action WHEN 'create' THEN 'requested' WHEN 'request_information' THEN 'clarification_requested' WHEN 'add_information' THEN 'complemented' WHEN 'respond_technical' THEN 'ready' WHEN 'respond_commercial' THEN 'ready' WHEN 'reschedule' THEN 'deadline_changed' WHEN 'cancel' THEN 'cancelled' END;
 IF key IS NOT NULL THEN PERFORM public.deal_technical_scope_occurrence_add(r,'crm.technical_scope.'||key,NEW.id);END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER technical_scope_followup_capture AFTER INSERT ON public.deal_technical_scope_events FOR EACH ROW EXECUTE FUNCTION public.deal_technical_scope_followup_capture();
CREATE FUNCTION public.deal_technical_scope_due_tick(p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE r public.deal_technical_scope_requests;s public.deal_technical_scope_settings;kind text;due timestamptz;made uuid;generation integer;n integer:=0;delegated integer:=0;synced integer:=0;BEGIN
 PERFORM techerp_api.notification_service();
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Limite inválido.';END IF;
 FOR r IN SELECT x.* FROM public.deal_technical_scope_requests x JOIN public.deal_technical_scope_tasks t ON t.request_id=x.id AND t.workspace_id=x.workspace_id
 WHERE x.status NOT IN('ready','cancelled') AND(x.delivery_due_at<=now() OR x.first_responded_at IS NULL AND x.first_response_due_at<=now())
 ORDER BY t.followup_checked_at NULLS FIRST,least(x.delivery_due_at,CASE WHEN x.first_responded_at IS NULL THEN x.first_response_due_at ELSE x.delivery_due_at END),x.id LIMIT p_limit FOR UPDATE OF x SKIP LOCKED LOOP
  IF public.is_test_record(r.id) OR public.is_test_record(r.deal_id) THEN CONTINUE;END IF;
  PERFORM public.deal_technical_scope_task_sync(r.id);synced:=synced+1;
  UPDATE public.deal_technical_scope_tasks SET followup_checked_at=clock_timestamp() WHERE request_id=r.id;
  SELECT * INTO s FROM public.deal_technical_scope_settings WHERE workspace_id=r.workspace_id;
  SELECT coalesce(max(version),1) INTO generation FROM public.deal_technical_scope_events WHERE workspace_id=r.workspace_id AND request_id=r.id AND action='reschedule';
  FOREACH kind IN ARRAY ARRAY['first_response','delivery'] LOOP
   due:=CASE kind WHEN 'first_response' THEN r.first_response_due_at ELSE r.delivery_due_at END;
   IF due>now() OR(kind='first_response' AND r.first_responded_at IS NOT NULL) THEN CONTINUE;END IF;
   IF s.substitute_id IS NOT NULL AND s.substitute_id IS DISTINCT FROM r.assignee_id AND coalesce((public.deal_technical_scope_person(r.workspace_id,s.substitute_id)->>'eligible')::boolean,false) THEN
    INSERT INTO public.deal_technical_scope_delegations(workspace_id,request_id,delegate_id,primary_id,deadline_kind,deadline_at,deadline_generation)VALUES(r.workspace_id,r.id,s.substitute_id,r.assignee_id,kind,due,generation)ON CONFLICT DO NOTHING;
    IF FOUND THEN delegated:=delegated+1;END IF;
    made:=public.deal_technical_scope_occurrence_add(r,'crm.technical_scope.'||CASE kind WHEN 'first_response' THEN 'first_response_overdue' ELSE 'delivery_overdue' END,NULL,kind,due,'substitute',s.substitute_id);
    IF made IS NOT NULL THEN n:=n+1;END IF;
   END IF;
   made:=public.deal_technical_scope_occurrence_add(r,'crm.technical_scope.'||CASE kind WHEN 'first_response' THEN 'first_response_overdue' ELSE 'delivery_overdue' END,NULL,kind,due,'primary',r.assignee_id);
   IF made IS NOT NULL THEN n:=n+1;END IF;
  END LOOP;
 END LOOP;
 RETURN jsonb_build_object('enqueued',n,'delegated',delegated,'tasks_synced',synced);
END $$;

-- Preserve existing function OIDs, ownership and authenticated entrypoint grants.
CREATE OR REPLACE FUNCTION public.deal_technical_scope_access(i uuid,a text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c jsonb:=public.work_access_context();r public.deal_technical_scope_requests;BEGIN
 IF auth.uid() IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' THEN RETURN false;END IF;
 SELECT * INTO r FROM public.deal_technical_scope_requests WHERE id=i AND workspace_id=(c->>'workspace')::uuid;
 IF NOT FOUND THEN RETURN false;END IF;
 RETURN public.deal_technical_scope_commercial(c,r.deal_id,a,r.requested_by) OR public.deal_technical_scope_responder(c,r,a);
END $$;

-- Preserve existing function OIDs, ownership and authenticated entrypoint grants.
CREATE OR REPLACE FUNCTION public.deal_technical_scope_capabilities(c jsonb,r public.deal_technical_scope_requests) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE manage boolean;reply boolean;apply boolean:=false;src jsonb;BEGIN
 manage:=public.deal_technical_scope_commercial(c,r.deal_id,'update',r.requested_by);
 reply:=public.deal_technical_scope_responder(c,r,'update');
 IF r.status='ready' AND public.deal_technical_scope_commercial(c,r.deal_id,'view',r.requested_by) THEN
  BEGIN
   src:=public.deal_technical_scope_origin(c,r.deal_id,r.quote_id,r.proposal_id);
   apply:=src->'items'=r.source_items AND coalesce(c->'keys' ?| ARRAY['techsales.proposals.create.own','techsales.proposals.create.team','techsales.proposals.create.workspace','techsales.proposals.update.own','techsales.proposals.update.team','techsales.proposals.update.workspace'],false) AND NOT coalesce((c->>'read_only')::boolean,true);
  EXCEPTION WHEN insufficient_privilege THEN apply:=false;END;
 END IF;
 RETURN jsonb_build_object('canCreate',public.deal_technical_scope_commercial(c,r.deal_id,'create',(c->>'actor')::uuid),'canManage',manage AND r.status NOT IN('ready','cancelled'),'canRespondTechnical',reply AND r.status NOT IN('ready','cancelled'),'canRespondCommercial',manage AND r.status NOT IN('ready','cancelled'),'canApply',apply,'canConfigure',public.deal_technical_scope_key(c,r.workspace_id,'techsales.technical_scope','assign','{}'));
END $$;

CREATE FUNCTION public.deal_technical_scope_substitution_summary(r public.deal_technical_scope_requests) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE u uuid;eligible boolean;BEGIN
 IF r.status IN('ready','cancelled') OR NOT(r.delivery_due_at<=now() OR r.first_responded_at IS NULL AND r.first_response_due_at<=now()) THEN RETURN NULL;END IF;
 SELECT substitute_id INTO u FROM public.deal_technical_scope_settings WHERE workspace_id=r.workspace_id;
 IF public.deal_technical_scope_delegate_current(r,u) THEN RETURN jsonb_build_object('state','delegated','label','Encaminhamento ao substituto registrado');END IF;
 eligible:=u IS NOT NULL AND u IS DISTINCT FROM r.assignee_id AND coalesce((public.deal_technical_scope_person(r.workspace_id,u)->>'eligible')::boolean,false);
 RETURN CASE WHEN eligible THEN jsonb_build_object('state','waiting','label','Encaminhamento ao substituto aguardando verificação de prazo') ELSE jsonb_build_object('state','unavailable','label','Sem substituto ativo e autorizado; responsável original permanece') END;
END $$;

-- Preserve existing function OIDs, ownership and authenticated entrypoint grants.
CREATE OR REPLACE FUNCTION public.deal_technical_scope_document(c jsonb,r public.deal_technical_scope_requests) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT jsonb_build_object('id',r.id,'dealId',r.deal_id,'quoteId',r.quote_id,'proposalId',r.proposal_id,'title',r.title,'question',r.question,'assigneeId',r.assignee_id,'assigneeName',coalesce((SELECT full_name FROM profiles WHERE id=r.assignee_id),'Membro'),'requestedBy',r.requested_by,'requestedByName',coalesce((SELECT full_name FROM profiles WHERE id=r.requested_by),'Membro'),'firstResponseDueAt',r.first_response_due_at,'deliveryDueAt',r.delivery_due_at,'urgent',r.urgent,'status',r.status,'version',r.version,'createdAt',r.created_at,'updatedAt',r.updated_at,'firstRespondedAt',r.first_responded_at,'respondedAt',r.responded_at,'respondedBy',r.responded_by,'responseAuthorKind',r.response_author_kind,'responseText',r.response_text,'initialScope',r.initial_scope,'responseScope',r.response_scope,'items',r.source_items,'history',public.deal_technical_scope_history_data(r.workspace_id,r.id,greatest(r.version-20,0),r.version)->'events','historyTotal',r.version,'capabilities',public.deal_technical_scope_capabilities(c,r),'task',public.deal_technical_scope_task_summary(r),'substitution',public.deal_technical_scope_substitution_summary(r))
$$;

-- Preserve existing function OIDs, ownership and authenticated entrypoint grants.
CREATE OR REPLACE FUNCTION public.deal_technical_scope_context(p_deal uuid,p_quote uuid DEFAULT NULL,p_proposal uuid DEFAULT NULL,p_request uuid DEFAULT NULL,p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c jsonb:=public.work_access_context();w uuid:=(c->>'workspace')::uuid;commercial boolean;src jsonb;r public.deal_technical_scope_requests;requests jsonb;cfg public.deal_technical_scope_settings;people jsonb:='[]';can_configure boolean;total integer;BEGIN
 IF p_offset IS NULL OR p_offset<0 OR p_offset>1000000 THEN RAISE EXCEPTION 'Página inválida.';END IF;
 IF auth.uid() IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' OR w IS NULL THEN RAISE EXCEPTION 'Sem permissão para escopo técnico.' USING ERRCODE='42501';END IF;
 commercial:=public.deal_technical_scope_commercial(c,p_deal,'view',auth.uid());
 IF commercial THEN
  BEGIN src:=public.deal_technical_scope_origin(c,p_deal,p_quote,p_proposal);
  EXCEPTION WHEN insufficient_privilege THEN commercial:=false;END;
 END IF;
 IF NOT commercial THEN
  SELECT x.* INTO r FROM public.deal_technical_scope_requests x WHERE x.workspace_id=w AND x.deal_id=p_deal AND public.deal_technical_scope_responder(c,x,'view') AND (p_quote IS NULL OR x.quote_id=p_quote) AND (p_proposal IS NULL OR x.proposal_id=p_proposal) AND(p_request IS NULL OR x.id=p_request) ORDER BY x.created_at DESC LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'Solicitação indisponível.' USING ERRCODE='42501';END IF;
  src:=jsonb_build_object('dealId',r.deal_id,'dealLabel',r.title,'quoteId',r.quote_id,'proposalId',r.proposal_id,'items',r.source_items,'initialScope',r.initial_scope);
 END IF;
 SELECT count(*) INTO total FROM public.deal_technical_scope_requests x WHERE x.workspace_id=w AND x.deal_id=p_deal AND (public.deal_technical_scope_commercial(c,x.deal_id,'view',x.requested_by) OR public.deal_technical_scope_responder(c,x,'view'));
 SELECT coalesce(jsonb_agg(public.deal_technical_scope_document(c,x) ORDER BY x.created_at DESC,x.id),'[]') INTO requests FROM(SELECT * FROM public.deal_technical_scope_requests x WHERE x.workspace_id=w AND x.deal_id=p_deal AND(p_request IS NULL OR x.id=p_request) AND (public.deal_technical_scope_commercial(c,x.deal_id,'view',x.requested_by) OR public.deal_technical_scope_responder(c,x,'view')) ORDER BY x.created_at DESC,x.id LIMIT 10 OFFSET CASE WHEN p_request IS NULL THEN p_offset ELSE 0 END)x;
 IF p_request IS NOT NULL AND jsonb_array_length(requests)=0 THEN RAISE EXCEPTION 'Solicitação indisponível.' USING ERRCODE='42501';END IF;
 can_configure:=public.deal_technical_scope_key(c,w,'techsales.technical_scope','assign','{}');
 IF commercial OR can_configure THEN
  SELECT * INTO cfg FROM public.deal_technical_scope_settings WHERE workspace_id=w;
  people:=coalesce((SELECT jsonb_agg(p) FROM (SELECT public.deal_technical_scope_person(w,cfg.manager_id) p UNION ALL SELECT public.deal_technical_scope_person(w,cfg.substitute_id))x WHERE p IS NOT NULL),'[]');
 END IF;
 RETURN src||jsonb_build_object('requests',requests,'requestPage',jsonb_build_object('offset',CASE WHEN p_request IS NULL THEN p_offset ELSE 0 END,'limit',10,'total',total,'hasMore',p_request IS NULL AND p_offset+10<total),'assignees',people,'settings',jsonb_build_object('manager',CASE WHEN commercial OR can_configure THEN public.deal_technical_scope_person(w,cfg.manager_id) END,'substitute',CASE WHEN commercial OR can_configure THEN public.deal_technical_scope_person(w,cfg.substitute_id) END),'capabilities',jsonb_build_object('canCreate',commercial AND public.deal_technical_scope_commercial(c,p_deal,'create',auth.uid()),'canManage',false,'canRespondTechnical',false,'canRespondCommercial',false,'canApply',false,'canConfigure',can_configure));
END $$;

-- Preserve existing function OIDs, ownership and authenticated entrypoint grants.
CREATE OR REPLACE FUNCTION public.deal_technical_scope_manage(p_id uuid,p_version integer,p_operation uuid,p_action text,p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c jsonb:=public.work_access_context();w uuid:=(c->>'workspace')::uuid;r public.deal_technical_scope_requests;old public.deal_technical_scope_events;technical boolean;kind text;fingerprint jsonb;BEGIN
 IF auth.uid() IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' OR w IS NULL OR p_operation IS NULL THEN RAISE EXCEPTION 'Sem permissão para atualizar solicitação.' USING ERRCODE='42501';END IF;
 IF p_action NOT IN('start','request_information','add_information','reschedule','respond_technical','respond_commercial','cancel') OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR p_data-ARRAY['message','responseScope','firstResponseDueAt','deliveryDueAt']<>'{}' OR length(btrim(p_data->>'message')) NOT BETWEEN 10 AND 6000 THEN RAISE EXCEPTION 'Ação ou mensagem inválida.';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(w::text||auth.uid()::text||p_operation::text,0));
 SELECT * INTO r FROM public.deal_technical_scope_requests WHERE id=p_id AND workspace_id=w FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Solicitação indisponível.' USING ERRCODE='42501';END IF;
 technical:=p_action IN('start','request_information','respond_technical');kind:=CASE WHEN technical THEN 'technical' ELSE 'commercial' END;
 fingerprint:=jsonb_build_object('id',p_id,'version',p_version,'action',p_action,'data',p_data);
 SELECT * INTO old FROM public.deal_technical_scope_events WHERE workspace_id=w AND actor_id=auth.uid() AND operation_id=p_operation;
 -- Terminal delegation is revoked. Only the actual author can recover the exact
 -- already-committed response after an uncertain network result; no new action runs.
 IF technical AND NOT public.deal_technical_scope_responder(c,r,'update') THEN
  IF p_action='respond_technical' AND old.id IS NOT NULL AND old.request_id=r.id AND old.action='respond_technical' AND old.version=r.version
   AND old.input IS NOT DISTINCT FROM fingerprint AND r.status='ready' AND r.responded_by=auth.uid() AND r.response_author_kind='technical'
   AND public.deal_technical_scope_reply(c,w,auth.uid(),'update') THEN RETURN public.deal_technical_scope_document(c,r);END IF;
  RAISE EXCEPTION 'Sem permissão para esta ação técnica.' USING ERRCODE='42501';
 END IF;
 IF NOT technical AND NOT public.deal_technical_scope_commercial(c,r.deal_id,'update',r.requested_by) THEN RAISE EXCEPTION 'Sem permissão para esta ação técnica.' USING ERRCODE='42501';END IF;
 IF FOUND THEN IF old.input IS DISTINCT FROM fingerprint THEN RAISE EXCEPTION 'Chave idempotente reutilizada com dados diferentes.';END IF;RETURN public.deal_technical_scope_document(c,r);END IF;
 IF p_version IS DISTINCT FROM r.version THEN RAISE EXCEPTION 'REVISION_CONFLICT: recarregue a solicitação antes de salvar.' USING ERRCODE='40001';END IF;
 IF r.status IN('ready','cancelled') THEN RAISE EXCEPTION 'Solicitação concluída ou cancelada mantém seu histórico.';END IF;
 IF p_action NOT IN('respond_technical','respond_commercial') AND p_data ? 'responseScope' THEN RAISE EXCEPTION 'Escopo de resposta somente na entrega.';END IF;
 IF p_action<>'reschedule' AND p_data ?| ARRAY['firstResponseDueAt','deliveryDueAt'] THEN RAISE EXCEPTION 'Prazos somente na ação de reagendamento.';END IF;
 CASE p_action
 WHEN 'start' THEN IF r.status<>'requested' THEN RAISE EXCEPTION 'A solicitação já foi iniciada.';END IF;r.status:='working';
 WHEN 'request_information' THEN r.status:='clarification';
 WHEN 'add_information' THEN IF r.status<>'clarification' THEN RAISE EXCEPTION 'Não há complementação pendente.';END IF;r.status:='working';
 WHEN 'reschedule' THEN
  r.first_response_due_at:=(p_data->>'firstResponseDueAt')::timestamptz;r.delivery_due_at:=(p_data->>'deliveryDueAt')::timestamptz;
  IF r.first_response_due_at IS NULL OR r.delivery_due_at IS NULL OR NOT isfinite(r.first_response_due_at) OR NOT isfinite(r.delivery_due_at) OR r.first_response_due_at<now() OR r.first_response_due_at>r.delivery_due_at THEN RAISE EXCEPTION 'Informe os novos prazos e o motivo.';END IF;
 WHEN 'respond_technical','respond_commercial' THEN
  r.response_scope:=p_data->'responseScope';PERFORM public.deal_technical_scope_validate(w,r.response_scope,r.source_items);
  IF NOT EXISTS(SELECT 1 FROM(
   SELECT value AS answer FROM jsonb_each_text(r.response_scope->'general')
   UNION ALL SELECT a.value FROM jsonb_array_elements(r.response_scope->'services') x CROSS JOIN LATERAL jsonb_each_text(x->'answers') a
   UNION ALL SELECT x->>'freeNotes' FROM jsonb_array_elements(r.response_scope->'services') x
   UNION ALL SELECT x->>'modalityNotes' FROM jsonb_array_elements(r.response_scope->'services') x
  ) answers WHERE answer ~ '[^[:space:]]') THEN RAISE EXCEPTION 'Preencha ao menos uma informação do escopo antes de concluir.';END IF;
  IF length(btrim(p_data->>'message'))<30 THEN RAISE EXCEPTION 'Detalhe a resposta antes de entregar o escopo.';END IF;
  r.response_text:=p_data->>'message';r.responded_by:=auth.uid();r.responded_at:=now();r.response_author_kind:=kind;r.status:='ready';
 WHEN 'cancel' THEN r.status:='cancelled';
 ELSE RAISE EXCEPTION 'Ação inválida.';END CASE;
 IF technical OR p_action='respond_commercial' THEN r.first_responded_at:=coalesce(r.first_responded_at,now());END IF;
 r.version:=r.version+1;r.updated_at:=now();
 UPDATE public.deal_technical_scope_requests SET first_response_due_at=r.first_response_due_at,delivery_due_at=r.delivery_due_at,status=r.status,version=r.version,first_responded_at=r.first_responded_at,response_scope=r.response_scope,response_text=r.response_text,responded_by=r.responded_by,responded_at=r.responded_at,response_author_kind=r.response_author_kind,updated_at=r.updated_at WHERE id=r.id AND workspace_id=w;
 INSERT INTO public.deal_technical_scope_events(workspace_id,request_id,version,actor_id,actor_name,author_kind,operation_id,action,message,input) VALUES(w,r.id,r.version,auth.uid(),coalesce((SELECT full_name FROM profiles WHERE id=auth.uid()),'Membro'),kind,p_operation,p_action,p_data->>'message',fingerprint);
 RETURN public.deal_technical_scope_document(c,r);
END $$;

-- Narrow, proof-bound managed-task projection; all other historical paths remain verbatim.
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
 IF TG_TABLE_NAME='activities' AND public.deal_technical_scope_task_authority(n,o,TG_OP) THEN RETURN NEW;END IF;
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

-- The request queue remains a scoped technical projection, never an activities catalogue.
CREATE OR REPLACE FUNCTION public.deal_technical_scope_queue(p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c jsonb:=public.work_access_context();w uuid:=(c->>'workspace')::uuid;result jsonb;total integer;BEGIN
 IF p_offset IS NULL OR p_offset<0 OR p_offset>1000000 THEN RAISE EXCEPTION 'Página inválida.';END IF;
 IF auth.uid() IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' OR w IS NULL OR NOT coalesce(c->'keys' ?| ARRAY['techsales.technical_scope.view.own','techsales.technical_scope.view.team','techsales.technical_scope.view.workspace','techsales.technical_scope_reply.view.own','techsales.technical_scope_reply.view.team','techsales.technical_scope_reply.view.workspace'],false) THEN RAISE EXCEPTION 'Sem permissão para consultar solicitações técnicas.' USING ERRCODE='42501';END IF;
 WITH visible AS MATERIALIZED(
  SELECT r AS request_row,r.id,CASE WHEN r.status IN('ready','cancelled') THEN 1 ELSE 0 END closed_rank,
   CASE WHEN r.status NOT IN('ready','cancelled') AND(r.delivery_due_at<=now() OR r.first_responded_at IS NULL AND r.first_response_due_at<=now()) THEN 0 ELSE 1 END overdue_rank,
   CASE WHEN r.urgent THEN 0 ELSE 1 END urgent_rank,
   CASE WHEN r.first_responded_at IS NULL THEN least(r.first_response_due_at,r.delivery_due_at) ELSE r.delivery_due_at END relevant_due
  FROM public.deal_technical_scope_requests r WHERE r.workspace_id=w AND(public.deal_technical_scope_commercial(c,r.deal_id,'view',r.requested_by) OR public.deal_technical_scope_responder(c,r,'view'))
 ),page AS(SELECT * FROM visible ORDER BY closed_rank,overdue_rank,urgent_rank,relevant_due,id LIMIT 100 OFFSET p_offset)
 SELECT(SELECT count(*)FROM visible),coalesce(jsonb_agg(jsonb_build_object('id',x.id,'dealId',(x.request_row).deal_id,'quoteId',(x.request_row).quote_id,'proposalId',(x.request_row).proposal_id,'title',(x.request_row).title,'status',(x.request_row).status,'firstResponseDueAt',(x.request_row).first_response_due_at,'deliveryDueAt',(x.request_row).delivery_due_at,'firstRespondedAt',(x.request_row).first_responded_at,'urgent',(x.request_row).urgent,'assigneeId',(x.request_row).assignee_id,'assigneeName',coalesce((SELECT full_name FROM profiles WHERE id=(x.request_row).assignee_id),'Membro'),'capabilities',public.deal_technical_scope_capabilities(c,x.request_row),'task',public.deal_technical_scope_task_summary(x.request_row)) ORDER BY x.closed_rank,x.overdue_rank,x.urgent_rank,x.relevant_due,x.id),'[]') INTO total,result FROM page x;
 RETURN jsonb_build_object('items',result,'offset',p_offset,'limit',100,'total',total,'hasMore',p_offset+100<total);
END $$;

DO $$DECLARE f regprocedure;BEGIN
 FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname IN('deal_technical_scope_href','deal_technical_scope_delegate_current','deal_technical_scope_responder','deal_technical_scope_notification_substitute','deal_technical_scope_notification_snapshot','deal_technical_scope_occurrence_snapshot','deal_technical_scope_occurrence_current','deal_technical_scope_occurrence_target','deal_technical_scope_task_visible','deal_technical_scope_task_authority','deal_technical_scope_task_guard','deal_technical_scope_task_sync','deal_technical_scope_task_summary','deal_technical_scope_substitution_summary','deal_technical_scope_occurrence_add','deal_technical_scope_followup_capture','deal_technical_scope_due_tick') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',f);
 END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION public.deal_technical_scope_task_visible(uuid,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.deal_technical_scope_due_tick(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.deal_technical_scope_notification_snapshot(uuid),public.deal_technical_scope_occurrence_snapshot(uuid),public.deal_technical_scope_occurrence_current(uuid),public.deal_technical_scope_occurrence_target(uuid,uuid),public.deal_technical_scope_notification_substitute(uuid) TO techerp_api_subject;
NOTIFY pgrst,'reload schema';
