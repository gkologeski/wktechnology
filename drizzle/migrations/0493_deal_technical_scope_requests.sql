-- Package6. Dedicated technical projection; no commercial fields or automatic role grants.
INSERT INTO public.permissions(key,module,resource,action,scope,label_pt,description,is_system) VALUES
('techsales.technical_scope.view.own','techsales','technical_scope','view','own','Consultar solicitações técnicas próprias','Exige membro ativo, workspace selecionado, escopo real e ausência de negação. Não concede acesso financeiro.',true),
('techsales.technical_scope.view.team','techsales','technical_scope','view','team','Consultar solicitações técnicas da equipe','Exige membro ativo, workspace selecionado, escopo real e ausência de negação. Não concede acesso financeiro.',true),
('techsales.technical_scope.view.workspace','techsales','technical_scope','view','workspace','Consultar solicitações técnicas do workspace','Exige membro ativo, workspace selecionado, escopo real e ausência de negação. Não concede acesso financeiro.',true),
('techsales.technical_scope.create.own','techsales','technical_scope','create','own','Solicitar apoio técnico no negócio','Exige membro ativo, workspace selecionado, escopo real e ausência de negação. Não concede acesso financeiro.',true),
('techsales.technical_scope.update.own','techsales','technical_scope','update','own','Gerenciar solicitações técnicas próprias','Exige membro ativo, workspace selecionado, escopo real e ausência de negação. Não concede acesso financeiro.',true),
('techsales.technical_scope.update.team','techsales','technical_scope','update','team','Gerenciar solicitações técnicas da equipe','Exige membro ativo, workspace selecionado, escopo real e ausência de negação. Não concede acesso financeiro.',true),
('techsales.technical_scope.update.workspace','techsales','technical_scope','update','workspace','Gerenciar solicitações técnicas do workspace','Exige membro ativo, workspace selecionado, escopo real e ausência de negação. Não concede acesso financeiro.',true),
('techsales.technical_scope.assign.workspace','techsales','technical_scope','assign','workspace','Configurar responsáveis pelo escopo técnico','Exige membro ativo, workspace selecionado, escopo real e ausência de negação. Não concede acesso financeiro.',true),
('techsales.technical_scope_reply.view.own','techsales','technical_scope_reply','view','own','Consultar pedidos técnicos atribuídos','Exige membro ativo, workspace selecionado, escopo real e ausência de negação. Não concede acesso financeiro.',true),
('techsales.technical_scope_reply.view.team','techsales','technical_scope_reply','view','team','Consultar pedidos técnicos atribuídos — equipe','Exige membro ativo, workspace selecionado, escopo real e ausência de negação. Não concede acesso financeiro.',true),
('techsales.technical_scope_reply.view.workspace','techsales','technical_scope_reply','view','workspace','Consultar pedidos técnicos atribuídos — workspace','Exige membro ativo, workspace selecionado, escopo real e ausência de negação. Não concede acesso financeiro.',true),
('techsales.technical_scope_reply.update.own','techsales','technical_scope_reply','update','own','Responder pedidos técnicos atribuídos','Exige membro ativo, workspace selecionado, escopo real e ausência de negação. Não concede acesso financeiro.',true),
('techsales.technical_scope_reply.update.team','techsales','technical_scope_reply','update','team','Responder pedidos técnicos atribuídos — equipe','Exige membro ativo, workspace selecionado, escopo real e ausência de negação. Não concede acesso financeiro.',true),
('techsales.technical_scope_reply.update.workspace','techsales','technical_scope_reply','update','workspace','Responder pedidos técnicos atribuídos — workspace','Exige membro ativo, workspace selecionado, escopo real e ausência de negação. Não concede acesso financeiro.',true)
ON CONFLICT(key) DO NOTHING;

-- Source readers must run the caller's actual restrictive RLS even when an
-- outer RPC owns the isolated request ledger. No human/service can assume this role.
DO $$BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='techerp_technical_scope_reader') THEN RAISE EXCEPTION 'Unexpected technical reader role; review before installation.';END IF;
 CREATE ROLE techerp_technical_scope_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS INHERIT;
END $$;
GRANT authenticated TO techerp_technical_scope_reader;
-- PostgreSQL16+ does not automatically grant SET/INHERIT to a role creator.
-- Permit ownership installation only; the installer gets no inherited reader privileges.
GRANT techerp_technical_scope_reader TO CURRENT_USER WITH SET TRUE;
GRANT techerp_technical_scope_reader TO CURRENT_USER WITH INHERIT FALSE;
GRANT USAGE,CREATE ON SCHEMA public TO techerp_technical_scope_reader;

CREATE TABLE public.deal_technical_scope_settings(
 workspace_id uuid PRIMARY KEY REFERENCES public.workspaces(id),manager_id uuid NOT NULL REFERENCES public.profiles(id),substitute_id uuid REFERENCES public.profiles(id),
 updated_by uuid NOT NULL REFERENCES public.profiles(id),updated_at timestamptz NOT NULL DEFAULT now(),CHECK(manager_id IS DISTINCT FROM substitute_id)
);
CREATE TABLE public.deal_technical_scope_requests(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid NOT NULL REFERENCES public.workspaces(id),deal_id uuid NOT NULL REFERENCES public.deals(id),
 quote_id uuid REFERENCES public.quotes(id),proposal_id uuid REFERENCES public.proposals(id),
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 3 AND 240),question text NOT NULL CHECK(length(btrim(question)) BETWEEN 10 AND 6000),
 assignee_id uuid NOT NULL REFERENCES public.profiles(id),requested_by uuid NOT NULL REFERENCES public.profiles(id),
 first_response_due_at timestamptz NOT NULL,delivery_due_at timestamptz NOT NULL,urgent boolean NOT NULL DEFAULT false,
 status text NOT NULL DEFAULT 'requested' CHECK(status IN('requested','working','clarification','ready','cancelled')),
 version integer NOT NULL DEFAULT 1 CHECK(version>0),source_items jsonb NOT NULL,initial_scope jsonb NOT NULL,
 first_responded_at timestamptz,response_scope jsonb,response_text text,responded_by uuid REFERENCES public.profiles(id),responded_at timestamptz,response_author_kind text CHECK(response_author_kind IN('commercial','technical')),
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),UNIQUE(workspace_id,id),CHECK(isfinite(first_response_due_at) AND isfinite(delivery_due_at) AND first_response_due_at<=delivery_due_at)
);
CREATE INDEX deal_technical_scope_deal_idx ON public.deal_technical_scope_requests(workspace_id,deal_id,created_at DESC);
CREATE INDEX deal_technical_scope_assignee_idx ON public.deal_technical_scope_requests(workspace_id,assignee_id,status,delivery_due_at);
CREATE UNIQUE INDEX deal_technical_scope_one_open ON public.deal_technical_scope_requests(workspace_id,deal_id,coalesce(quote_id,'00000000-0000-0000-0000-000000000000'::uuid),coalesce(proposal_id,'00000000-0000-0000-0000-000000000000'::uuid)) WHERE status IN('requested','working','clarification');
CREATE TABLE public.deal_technical_scope_events(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid NOT NULL,request_id uuid NOT NULL,version integer NOT NULL,actor_id uuid NOT NULL REFERENCES public.profiles(id),
 actor_name text NOT NULL,author_kind text NOT NULL CHECK(author_kind IN('commercial','technical')),operation_id uuid NOT NULL,action text NOT NULL,message text NOT NULL,
 input jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(workspace_id,actor_id,operation_id),UNIQUE(request_id,version),
 FOREIGN KEY(workspace_id,request_id) REFERENCES public.deal_technical_scope_requests(workspace_id,id)
);
CREATE TABLE public.deal_technical_scope_settings_events(
 workspace_id uuid NOT NULL REFERENCES public.workspaces(id),actor_id uuid NOT NULL REFERENCES public.profiles(id),operation_id uuid NOT NULL,manager_id uuid NOT NULL,substitute_id uuid,
 created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(workspace_id,actor_id,operation_id)
);
REVOKE ALL ON public.deal_technical_scope_settings,public.deal_technical_scope_requests,public.deal_technical_scope_events,public.deal_technical_scope_settings_events FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.deal_technical_scope_requests,public.deal_technical_scope_events TO authenticated;
ALTER TABLE public.deal_technical_scope_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deal_technical_scope_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deal_technical_scope_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deal_technical_scope_settings_events ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.deal_technical_scope_key(c jsonb,w uuid,r text,a text,owners uuid[]) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $$
 SELECT coalesce(c->>'workspace'=w::text AND c->>'actor' IS NOT NULL
 AND r IN('techsales.technical_scope','techsales.technical_scope_reply') AND a IN('view','create','update','assign')
 AND (a='view' OR NOT coalesce((c->>'read_only')::boolean,true))
 AND (c->'keys' ? (r||'.'||a||'.workspace')
 OR (c->'keys' ? (r||'.'||a||'.own') AND (c->>'actor')::uuid=ANY(owners))
 OR (c->'keys' ? (r||'.'||a||'.team') AND ((c->>'actor')::uuid=ANY(owners) OR EXISTS(SELECT 1 FROM unnest(owners)x WHERE c->'team'?x::text)))),false)
$$;
CREATE FUNCTION public.deal_technical_scope_commercial(c jsonb,d uuid,a text,creator uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE w uuid:=(c->>'workspace')::uuid;BEGIN
 IF NOT public.deal_technical_scope_key(c,w,'techsales.technical_scope','view',ARRAY[creator]) OR NOT public.deal_technical_scope_key(c,w,'techsales.technical_scope',a,ARRAY[creator]) THEN RETURN false;END IF;
 RETURN public.sales_record_access('deals',d,'view');
END $$;
CREATE FUNCTION public.deal_technical_scope_reply(c jsonb,w uuid,assignee uuid,a text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=public,pg_temp AS $$
 SELECT coalesce((c->>'actor')::uuid=assignee AND public.deal_technical_scope_key(c,w,'techsales.technical_scope_reply','view',ARRAY[assignee]) AND public.deal_technical_scope_key(c,w,'techsales.technical_scope_reply',a,ARRAY[assignee]),false)
$$;
CREATE FUNCTION public.deal_technical_scope_person(w uuid,u uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c jsonb;active boolean;eligible boolean;label text;born timestamptz;BEGIN
 IF u IS NULL THEN RETURN NULL;END IF;
 SELECT p.full_name,p.created_at,public.is_workspace_member(w,p.id) INTO label,born,active FROM public.profiles p WHERE p.id=u AND EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.workspace_id=w AND m.user_id=p.id);
 IF NOT FOUND THEN RETURN NULL;END IF;
 c:=public.work_subject_context(w,u);eligible:=active AND public.deal_technical_scope_reply(c,w,u,'update');
 RETURN jsonb_build_object('id',u,'name',coalesce(nullif(label,''),'Membro'),'active',active,'eligible',eligible,'createdAt',born);
END $$;
CREATE FUNCTION public.deal_technical_scope_origin(c jsonb,d uuid,q uuid,p uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE w uuid:=(c->>'workspace')::uuid;pd uuid;pq uuid;items jsonb;saved jsonb;label text;BEGIN
 IF NOT public.sales_record_access('deals',d,'view') THEN RAISE EXCEPTION 'Negócio indisponível.' USING ERRCODE='42501';END IF;
 SELECT name INTO label FROM public.deals WHERE id=d AND workspace_id=w AND deleted_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Negócio indisponível.' USING ERRCODE='42501';END IF;
 IF p IS NOT NULL THEN
  IF NOT public.sales_record_access('proposals',p,'view') THEN RAISE EXCEPTION 'Proposta indisponível.' USING ERRCODE='42501';END IF;
  SELECT deal_id,quote_id,public.proposal_service_scope_public(variables->'service_scope') INTO pd,pq,saved FROM public.proposals WHERE id=p AND workspace_id=w;
  IF NOT FOUND OR pd IS DISTINCT FROM d OR (q IS NOT NULL AND q IS DISTINCT FROM pq) THEN RAISE EXCEPTION 'Proposta não pertence à origem.' USING ERRCODE='42501';END IF;q:=pq;
 END IF;
 IF q IS NOT NULL THEN
  IF NOT public.sales_record_access('quotes',q,'view') OR NOT EXISTS(SELECT 1 FROM public.quotes WHERE id=q AND workspace_id=w AND deal_id=d) THEN RAISE EXCEPTION 'Cotação indisponível nesta origem.' USING ERRCODE='42501';END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',i.id,'name',i.name,'quantity',i.quantity,'unit',i.unit,'service_catalog_id',i.service_catalog_id,'service_catalog_name',s.name,'service_catalog_code',s.code) ORDER BY i.position,i.id),'[]') INTO items
  FROM public.quote_line_items i LEFT JOIN public.service_catalog s ON s.id=i.service_catalog_id AND s.workspace_id=w WHERE i.workspace_id=w AND i.quote_id=q;
 END IF;
 IF items IS NULL OR jsonb_array_length(items)=0 THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',i.id,'name',i.name,'quantity',i.quantity,'unit',i.unit,'service_catalog_id',i.service_catalog_id,'service_catalog_name',s.name,'service_catalog_code',s.code) ORDER BY i.position,i.id),'[]') INTO items
  FROM public.deal_line_items i LEFT JOIN public.service_catalog s ON s.id=i.service_catalog_id AND s.workspace_id=w WHERE i.workspace_id=w AND i.deal_id=d;
 END IF;
 IF jsonb_array_length(items)>100 THEN RAISE EXCEPTION 'A origem excede 100 itens técnicos.';END IF;
 RETURN jsonb_build_object('dealId',d,'dealLabel',label,'quoteId',q,'proposalId',p,'items',items,'initialScope',saved);
END $$;
CREATE FUNCTION public.deal_technical_scope_validate(w uuid,s jsonb,items jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v jsonb;x jsonb;expected jsonb;BEGIN
 IF s IS NULL OR s->'archivedServices' IS DISTINCT FROM '[]'::jsonb THEN RAISE EXCEPTION 'Use apenas o escopo ativo para a solicitação.';END IF;
 IF jsonb_array_length(items)>0 THEN
  IF jsonb_array_length(items) IS DISTINCT FROM jsonb_array_length(s->'services') THEN RAISE EXCEPTION 'Os itens do escopo divergem da origem.';END IF;
  FOR x IN SELECT value FROM jsonb_array_elements(s->'services') LOOP
   SELECT value INTO expected FROM jsonb_array_elements(items) WHERE value->>'id'=x->>'id';
   IF expected IS NULL OR x->>'origin' IS DISTINCT FROM 'item' OR x->'service_catalog_id' IS DISTINCT FROM expected->'service_catalog_id' OR x->>'name' IS DISTINCT FROM expected->>'name' THEN RAISE EXCEPTION 'Item técnico não pertence à origem.';END IF;
  END LOOP;
 ELSE
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(s->'services') service_row(value) WHERE service_row.value->>'origin' IS DISTINCT FROM 'manual' OR service_row.value->'service_catalog_id' IS DISTINCT FROM 'null'::jsonb) THEN RAISE EXCEPTION 'Escopo manual não cria vínculo de catálogo.';END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(s->'services') service_row(value) WHERE service_row.value->>'service_catalog_id' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.service_catalog cat WHERE cat.id=(service_row.value->>'service_catalog_id')::uuid AND cat.workspace_id=w)) THEN RAISE EXCEPTION 'Catálogo do item indisponível neste workspace.';END IF;
 v:=jsonb_set(s,'{services}',coalesce((SELECT jsonb_agg(jsonb_set(jsonb_set(value,'{origin}','"manual"'),'{service_catalog_id}','null')) FROM jsonb_array_elements(s->'services')),'[]'));
 PERFORM public.proposal_service_scope_validate(v,NULL,w,NULL,NULL);
END $$;
CREATE FUNCTION public.deal_technical_scope_access(i uuid,a text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c jsonb:=public.work_access_context();r public.deal_technical_scope_requests;BEGIN
 IF auth.uid() IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' THEN RETURN false;END IF;
 SELECT * INTO r FROM public.deal_technical_scope_requests WHERE id=i AND workspace_id=(c->>'workspace')::uuid;
 IF NOT FOUND THEN RETURN false;END IF;
 RETURN public.deal_technical_scope_commercial(c,r.deal_id,a,r.requested_by) OR public.deal_technical_scope_reply(c,r.workspace_id,r.assignee_id,a);
END $$;
CREATE POLICY technical_scope_read ON public.deal_technical_scope_requests FOR SELECT TO authenticated USING(public.deal_technical_scope_access(id,'view'));
CREATE POLICY technical_scope_event_read ON public.deal_technical_scope_events FOR SELECT TO authenticated USING(public.deal_technical_scope_access(request_id,'view'));
CREATE FUNCTION public.deal_technical_scope_immutable() RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$BEGIN RAISE EXCEPTION 'O histórico técnico é imutável.';END $$;
CREATE TRIGGER technical_scope_events_immutable BEFORE UPDATE OR DELETE ON public.deal_technical_scope_events FOR EACH ROW EXECUTE FUNCTION public.deal_technical_scope_immutable();
CREATE TRIGGER technical_scope_settings_events_immutable BEFORE UPDATE OR DELETE ON public.deal_technical_scope_settings_events FOR EACH ROW EXECUTE FUNCTION public.deal_technical_scope_immutable();

CREATE FUNCTION public.deal_technical_scope_capabilities(c jsonb,r public.deal_technical_scope_requests) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE manage boolean;reply boolean;apply boolean:=false;src jsonb;BEGIN
 manage:=public.deal_technical_scope_commercial(c,r.deal_id,'update',r.requested_by);
 reply:=public.deal_technical_scope_reply(c,r.workspace_id,r.assignee_id,'update');
 IF r.status='ready' AND public.deal_technical_scope_commercial(c,r.deal_id,'view',r.requested_by) THEN
  BEGIN
   src:=public.deal_technical_scope_origin(c,r.deal_id,r.quote_id,r.proposal_id);
   apply:=src->'items'=r.source_items AND coalesce(c->'keys' ?| ARRAY['techsales.proposals.create.own','techsales.proposals.create.team','techsales.proposals.create.workspace','techsales.proposals.update.own','techsales.proposals.update.team','techsales.proposals.update.workspace'],false) AND NOT coalesce((c->>'read_only')::boolean,true);
  EXCEPTION WHEN insufficient_privilege THEN apply:=false;END;
 END IF;
 RETURN jsonb_build_object('canCreate',public.deal_technical_scope_commercial(c,r.deal_id,'create',(c->>'actor')::uuid),'canManage',manage AND r.status NOT IN('ready','cancelled'),'canRespondTechnical',reply AND r.status NOT IN('ready','cancelled'),'canRespondCommercial',manage AND r.status NOT IN('ready','cancelled'),'canApply',apply,'canConfigure',public.deal_technical_scope_key(c,r.workspace_id,'techsales.technical_scope','assign','{}'));
END $$;
CREATE FUNCTION public.deal_technical_scope_history_data(w uuid,i uuid,p_offset integer,p_version integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE total integer;events jsonb;BEGIN
 SELECT count(*) INTO total FROM public.deal_technical_scope_events WHERE workspace_id=w AND request_id=i AND version<=p_version;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',e.id,'version',e.version,'action',e.action,'actorId',e.actor_id,'actorName',e.actor_name,'authorKind',e.author_kind,'message',e.message,'createdAt',e.created_at,'details',jsonb_strip_nulls(jsonb_build_object('firstResponseDueAt',e.input->'data'->'firstResponseDueAt','deliveryDueAt',e.input->'data'->'deliveryDueAt'))) ORDER BY e.version),'[]') INTO events FROM(SELECT * FROM public.deal_technical_scope_events WHERE workspace_id=w AND request_id=i AND version<=p_version ORDER BY version LIMIT 20 OFFSET p_offset)e;
 RETURN jsonb_build_object('events',events,'total',total,'offset',p_offset,'limit',20,'hasMore',p_offset+20<total,'version',p_version);
END $$;
CREATE FUNCTION public.deal_technical_scope_document(c jsonb,r public.deal_technical_scope_requests) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT jsonb_build_object('id',r.id,'dealId',r.deal_id,'quoteId',r.quote_id,'proposalId',r.proposal_id,'title',r.title,'question',r.question,'assigneeId',r.assignee_id,'assigneeName',coalesce((SELECT full_name FROM profiles WHERE id=r.assignee_id),'Membro'),'requestedBy',r.requested_by,'requestedByName',coalesce((SELECT full_name FROM profiles WHERE id=r.requested_by),'Membro'),'firstResponseDueAt',r.first_response_due_at,'deliveryDueAt',r.delivery_due_at,'urgent',r.urgent,'status',r.status,'version',r.version,'createdAt',r.created_at,'updatedAt',r.updated_at,'firstRespondedAt',r.first_responded_at,'respondedAt',r.responded_at,'respondedBy',r.responded_by,'responseAuthorKind',r.response_author_kind,'responseText',r.response_text,'initialScope',r.initial_scope,'responseScope',r.response_scope,'items',r.source_items,'history',public.deal_technical_scope_history_data(r.workspace_id,r.id,greatest(r.version-20,0),r.version)->'events','historyTotal',r.version,'capabilities',public.deal_technical_scope_capabilities(c,r))
$$;
CREATE FUNCTION public.deal_technical_scope_context(p_deal uuid,p_quote uuid DEFAULT NULL,p_proposal uuid DEFAULT NULL,p_request uuid DEFAULT NULL,p_offset integer DEFAULT 0) RETURNS jsonb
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
  SELECT * INTO r FROM public.deal_technical_scope_requests WHERE workspace_id=w AND deal_id=p_deal AND public.deal_technical_scope_reply(c,w,assignee_id,'view') AND (p_quote IS NULL OR quote_id=p_quote) AND (p_proposal IS NULL OR proposal_id=p_proposal) AND(p_request IS NULL OR id=p_request) ORDER BY created_at DESC LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'Solicitação indisponível.' USING ERRCODE='42501';END IF;
  src:=jsonb_build_object('dealId',r.deal_id,'dealLabel',r.title,'quoteId',r.quote_id,'proposalId',r.proposal_id,'items',r.source_items,'initialScope',r.initial_scope);
 END IF;
 SELECT count(*) INTO total FROM public.deal_technical_scope_requests x WHERE x.workspace_id=w AND x.deal_id=p_deal AND (public.deal_technical_scope_commercial(c,x.deal_id,'view',x.requested_by) OR public.deal_technical_scope_reply(c,w,x.assignee_id,'view'));
 SELECT coalesce(jsonb_agg(public.deal_technical_scope_document(c,x) ORDER BY x.created_at DESC,x.id),'[]') INTO requests FROM(SELECT * FROM public.deal_technical_scope_requests x WHERE x.workspace_id=w AND x.deal_id=p_deal AND(p_request IS NULL OR x.id=p_request) AND (public.deal_technical_scope_commercial(c,x.deal_id,'view',x.requested_by) OR public.deal_technical_scope_reply(c,w,x.assignee_id,'view')) ORDER BY x.created_at DESC,x.id LIMIT 10 OFFSET CASE WHEN p_request IS NULL THEN p_offset ELSE 0 END)x;
 IF p_request IS NOT NULL AND jsonb_array_length(requests)=0 THEN RAISE EXCEPTION 'Solicitação indisponível.' USING ERRCODE='42501';END IF;
 can_configure:=public.deal_technical_scope_key(c,w,'techsales.technical_scope','assign','{}');
 IF commercial OR can_configure THEN
  SELECT * INTO cfg FROM public.deal_technical_scope_settings WHERE workspace_id=w;
  people:=coalesce((SELECT jsonb_agg(p) FROM (SELECT public.deal_technical_scope_person(w,cfg.manager_id) p UNION ALL SELECT public.deal_technical_scope_person(w,cfg.substitute_id))x WHERE p IS NOT NULL),'[]');
 END IF;
 RETURN src||jsonb_build_object('requests',requests,'requestPage',jsonb_build_object('offset',CASE WHEN p_request IS NULL THEN p_offset ELSE 0 END,'limit',10,'total',total,'hasMore',p_request IS NULL AND p_offset+10<total),'assignees',people,'settings',jsonb_build_object('manager',CASE WHEN commercial OR can_configure THEN public.deal_technical_scope_person(w,cfg.manager_id) END,'substitute',CASE WHEN commercial OR can_configure THEN public.deal_technical_scope_person(w,cfg.substitute_id) END),'capabilities',jsonb_build_object('canCreate',commercial AND public.deal_technical_scope_commercial(c,p_deal,'create',auth.uid()),'canManage',false,'canRespondTechnical',false,'canRespondCommercial',false,'canApply',false,'canConfigure',can_configure));
END $$;

CREATE FUNCTION public.deal_technical_scope_create(p_operation uuid,p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c jsonb:=public.work_access_context();w uuid:=(c->>'workspace')::uuid;r public.deal_technical_scope_requests;old public.deal_technical_scope_events;src jsonb;cfg public.deal_technical_scope_settings;person jsonb;fingerprint jsonb;BEGIN
 IF auth.uid() IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' OR w IS NULL OR NOT public.deal_technical_scope_commercial(c,(p_data->>'dealId')::uuid,'create',auth.uid()) THEN RAISE EXCEPTION 'Sem permissão para solicitar apoio técnico.' USING ERRCODE='42501';END IF;
 IF p_operation IS NULL OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR p_data-ARRAY['dealId','quoteId','proposalId','title','question','assigneeId','firstResponseDueAt','deliveryDueAt','urgent','initialScope']<>'{}' THEN RAISE EXCEPTION 'Dados técnicos inválidos.';END IF;
 fingerprint:=jsonb_build_object('action','create','data',p_data);
 PERFORM pg_advisory_xact_lock(hashtextextended(w::text||auth.uid()::text||p_operation::text,0));
 SELECT * INTO old FROM public.deal_technical_scope_events WHERE workspace_id=w AND actor_id=auth.uid() AND operation_id=p_operation;
 IF FOUND THEN
  IF old.input IS DISTINCT FROM fingerprint THEN RAISE EXCEPTION 'Chave idempotente reutilizada com dados diferentes.';END IF;
  SELECT * INTO r FROM public.deal_technical_scope_requests WHERE id=old.request_id AND workspace_id=w;
  RETURN public.deal_technical_scope_document(c,r);
 END IF;
 src:=public.deal_technical_scope_origin(c,(p_data->>'dealId')::uuid,(p_data->>'quoteId')::uuid,(p_data->>'proposalId')::uuid);
 SELECT * INTO cfg FROM public.deal_technical_scope_settings WHERE workspace_id=w;
 r.assignee_id:=(p_data->>'assigneeId')::uuid;person:=public.deal_technical_scope_person(w,r.assignee_id);
 IF r.assignee_id IS NULL OR (r.assignee_id IS DISTINCT FROM cfg.manager_id AND r.assignee_id IS DISTINCT FROM cfg.substitute_id) OR coalesce((person->>'eligible')::boolean,false) IS NOT TRUE THEN RAISE EXCEPTION 'Configure um responsável técnico ativo com permissão de resposta.' USING ERRCODE='42501';END IF;
 r.first_response_due_at:=(p_data->>'firstResponseDueAt')::timestamptz;r.delivery_due_at:=(p_data->>'deliveryDueAt')::timestamptz;
 IF r.first_response_due_at IS NULL OR r.delivery_due_at IS NULL OR NOT isfinite(r.first_response_due_at) OR NOT isfinite(r.delivery_due_at) OR r.first_response_due_at<now() OR r.first_response_due_at>r.delivery_due_at THEN RAISE EXCEPTION 'Informe os prazos de primeira resposta e entrega.';END IF;
 r.initial_scope:=p_data->'initialScope';PERFORM public.deal_technical_scope_validate(w,r.initial_scope,src->'items');
 r.id:=gen_random_uuid();r.workspace_id:=w;r.deal_id:=(src->>'dealId')::uuid;r.quote_id:=(src->>'quoteId')::uuid;r.proposal_id:=(src->>'proposalId')::uuid;
 r.title:=p_data->>'title';r.question:=p_data->>'question';r.requested_by:=auth.uid();r.urgent:=coalesce((p_data->>'urgent')::boolean,false);r.status:='requested';r.version:=1;r.source_items:=src->'items';r.created_at:=now();r.updated_at:=now();
 INSERT INTO public.deal_technical_scope_requests SELECT r.*;
 INSERT INTO public.deal_technical_scope_events(workspace_id,request_id,version,actor_id,actor_name,author_kind,operation_id,action,message,input) VALUES(w,r.id,1,auth.uid(),coalesce((SELECT full_name FROM profiles WHERE id=auth.uid()),'Membro'),'commercial',p_operation,'create',r.question,fingerprint);
 RETURN public.deal_technical_scope_document(c,r);
END $$;
CREATE FUNCTION public.deal_technical_scope_manage(p_id uuid,p_version integer,p_operation uuid,p_action text,p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c jsonb:=public.work_access_context();w uuid:=(c->>'workspace')::uuid;r public.deal_technical_scope_requests;old public.deal_technical_scope_events;technical boolean;kind text;fingerprint jsonb;BEGIN
 IF auth.uid() IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' OR w IS NULL OR p_operation IS NULL THEN RAISE EXCEPTION 'Sem permissão para atualizar solicitação.' USING ERRCODE='42501';END IF;
 IF p_action NOT IN('start','request_information','add_information','reschedule','respond_technical','respond_commercial','cancel') OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR p_data-ARRAY['message','responseScope','firstResponseDueAt','deliveryDueAt']<>'{}' OR length(btrim(p_data->>'message')) NOT BETWEEN 10 AND 6000 THEN RAISE EXCEPTION 'Ação ou mensagem inválida.';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(w::text||auth.uid()::text||p_operation::text,0));
 SELECT * INTO r FROM public.deal_technical_scope_requests WHERE id=p_id AND workspace_id=w FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Solicitação indisponível.' USING ERRCODE='42501';END IF;
 technical:=p_action IN('start','request_information','respond_technical');kind:=CASE WHEN technical THEN 'technical' ELSE 'commercial' END;
 IF (technical AND NOT public.deal_technical_scope_reply(c,w,r.assignee_id,'update')) OR (NOT technical AND NOT public.deal_technical_scope_commercial(c,r.deal_id,'update',r.requested_by)) THEN RAISE EXCEPTION 'Sem permissão para esta ação técnica.' USING ERRCODE='42501';END IF;
 fingerprint:=jsonb_build_object('id',p_id,'version',p_version,'action',p_action,'data',p_data);
 SELECT * INTO old FROM public.deal_technical_scope_events WHERE workspace_id=w AND actor_id=auth.uid() AND operation_id=p_operation;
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

CREATE FUNCTION public.deal_technical_scope_configure(p_manager uuid,p_substitute uuid,p_operation uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c jsonb:=public.work_access_context();w uuid:=(c->>'workspace')::uuid;old public.deal_technical_scope_settings_events;m jsonb;s jsonb;BEGIN
 IF auth.uid() IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' OR NOT public.deal_technical_scope_key(c,w,'techsales.technical_scope','assign','{}') THEN RAISE EXCEPTION 'Sem permissão para configurar responsáveis técnicos.' USING ERRCODE='42501';END IF;
 IF p_operation IS NULL OR p_manager IS NULL OR p_manager IS NOT DISTINCT FROM p_substitute THEN RAISE EXCEPTION 'Responsáveis inválidos.';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(w::text||auth.uid()::text||p_operation::text,0));
 SELECT * INTO old FROM public.deal_technical_scope_settings_events WHERE workspace_id=w AND actor_id=auth.uid() AND operation_id=p_operation;
 IF FOUND THEN IF (old.manager_id,old.substitute_id) IS DISTINCT FROM (p_manager,p_substitute) THEN RAISE EXCEPTION 'Chave idempotente reutilizada.';END IF;RETURN jsonb_build_object('configured',true);END IF;
 m:=public.deal_technical_scope_person(w,p_manager);s:=public.deal_technical_scope_person(w,p_substitute);
 IF coalesce((m->>'eligible')::boolean,false) IS NOT TRUE OR (p_substitute IS NOT NULL AND s IS NULL) THEN RAISE EXCEPTION 'Gestor deve estar ativo e habilitado; substituto deve pertencer ao workspace.' USING ERRCODE='42501';END IF;
 INSERT INTO public.deal_technical_scope_settings(workspace_id,manager_id,substitute_id,updated_by) VALUES(w,p_manager,p_substitute,auth.uid()) ON CONFLICT(workspace_id) DO UPDATE SET manager_id=excluded.manager_id,substitute_id=excluded.substitute_id,updated_by=excluded.updated_by,updated_at=now();
 INSERT INTO public.deal_technical_scope_settings_events(workspace_id,actor_id,operation_id,manager_id,substitute_id) VALUES(w,auth.uid(),p_operation,p_manager,p_substitute);
 RETURN jsonb_build_object('configured',true);
END $$;
CREATE FUNCTION public.deal_technical_scope_members(p_search text DEFAULT '') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c jsonb:=public.work_access_context();w uuid:=(c->>'workspace')::uuid;result jsonb;BEGIN
 IF auth.uid() IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' OR NOT public.deal_technical_scope_key(c,w,'techsales.technical_scope','assign','{}') THEN RAISE EXCEPTION 'Sem permissão para configurar responsáveis.' USING ERRCODE='42501';END IF;
 IF length(coalesce(p_search,''))>120 THEN RAISE EXCEPTION 'Busca excede o limite.';END IF;
 SELECT coalesce(jsonb_agg(public.deal_technical_scope_person(w,x.id)),'[]') INTO result FROM (SELECT p.id FROM public.profiles p WHERE EXISTS(SELECT 1 FROM public.workspace_members m WHERE m.workspace_id=w AND m.user_id=p.id) AND (nullif(btrim(p_search),'') IS NULL OR p.full_name ILIKE '%'||replace(replace(replace(btrim(p_search),'\','\\'),'%','\%'),'_','\_')||'%') ORDER BY p.created_at DESC,p.id LIMIT 25)x;
 RETURN result;
END $$;
CREATE FUNCTION public.deal_technical_scope_history(p_id uuid,p_offset integer DEFAULT 0,p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE r public.deal_technical_scope_requests;BEGIN
 IF p_offset IS NULL OR p_offset<0 OR p_offset>1000000 OR NOT public.deal_technical_scope_access(p_id,'view') THEN RAISE EXCEPTION 'Histórico indisponível.' USING ERRCODE='42501';END IF;
 SELECT * INTO r FROM public.deal_technical_scope_requests WHERE id=p_id AND workspace_id=(public.work_access_context()->>'workspace')::uuid;
 IF p_version IS NULL THEN p_version:=r.version;END IF;
 IF p_version<1 OR p_version>r.version THEN RAISE EXCEPTION 'REVISION_CONFLICT: recarregue o histórico.' USING ERRCODE='40001';END IF;
 RETURN public.deal_technical_scope_history_data(r.workspace_id,r.id,p_offset,p_version);
END $$;
CREATE FUNCTION public.deal_technical_scope_queue(p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c jsonb:=public.work_access_context();w uuid:=(c->>'workspace')::uuid;result jsonb;total integer;BEGIN
 IF p_offset IS NULL OR p_offset<0 OR p_offset>1000000 THEN RAISE EXCEPTION 'Página inválida.';END IF;
 IF auth.uid() IS NULL OR auth.role() IS DISTINCT FROM 'authenticated' OR w IS NULL OR NOT coalesce(c->'keys' ?| ARRAY['techsales.technical_scope.view.own','techsales.technical_scope.view.team','techsales.technical_scope.view.workspace','techsales.technical_scope_reply.view.own','techsales.technical_scope_reply.view.team','techsales.technical_scope_reply.view.workspace'],false) THEN RAISE EXCEPTION 'Sem permissão para consultar solicitações técnicas.' USING ERRCODE='42501';END IF;
 SELECT count(*) INTO total FROM public.deal_technical_scope_requests r WHERE r.workspace_id=w AND(public.deal_technical_scope_commercial(c,r.deal_id,'view',r.requested_by) OR public.deal_technical_scope_reply(c,w,r.assignee_id,'view'));
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'dealId',x.deal_id,'quoteId',x.quote_id,'proposalId',x.proposal_id,'title',x.title,'status',x.status,'firstResponseDueAt',x.first_response_due_at,'deliveryDueAt',x.delivery_due_at,'assigneeId',x.assignee_id,'assigneeName',coalesce((SELECT full_name FROM profiles WHERE id=x.assignee_id),'Membro'),'capabilities',public.deal_technical_scope_capabilities(c,x)) ORDER BY x.delivery_due_at,x.id),'[]') INTO result
 FROM (SELECT * FROM public.deal_technical_scope_requests r WHERE r.workspace_id=w AND (public.deal_technical_scope_commercial(c,r.deal_id,'view',r.requested_by) OR public.deal_technical_scope_reply(c,w,r.assignee_id,'view')) ORDER BY CASE WHEN status IN('requested','working','clarification') THEN 0 ELSE 1 END,delivery_due_at,id LIMIT 100 OFFSET p_offset)x;
 RETURN jsonb_build_object('items',result,'offset',p_offset,'limit',100,'total',total,'hasMore',p_offset+100<total);
END $$;
DO $$DECLARE f regprocedure;BEGIN
 FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname ~ '^deal_technical_scope_' LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',f);
 END LOOP;
 FOREACH f IN ARRAY ARRAY['public.deal_technical_scope_access(uuid,text)'::regprocedure,'public.deal_technical_scope_context(uuid,uuid,uuid,uuid,integer)'::regprocedure,'public.deal_technical_scope_create(uuid,jsonb)'::regprocedure,'public.deal_technical_scope_manage(uuid,integer,uuid,text,jsonb)'::regprocedure,'public.deal_technical_scope_configure(uuid,uuid,uuid)'::regprocedure,'public.deal_technical_scope_members(text)'::regprocedure,'public.deal_technical_scope_queue(integer)'::regprocedure,'public.deal_technical_scope_history(uuid,integer,integer)'::regprocedure] LOOP
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',f);
 END LOOP;
END $$;
ALTER FUNCTION public.deal_technical_scope_commercial(jsonb,uuid,text,uuid) OWNER TO techerp_technical_scope_reader;
ALTER FUNCTION public.deal_technical_scope_origin(jsonb,uuid,uuid,uuid) OWNER TO techerp_technical_scope_reader;
GRANT EXECUTE ON FUNCTION public.deal_technical_scope_key(jsonb,uuid,text,text,uuid[]),public.proposal_service_scope_public(jsonb) TO techerp_technical_scope_reader;
-- Install explicit EXECUTE as the new owner, including when the migrator is
-- NOSUPERUSER and its new role membership does not inherit owner privileges.
DO $$DECLARE installer name:=current_user;BEGIN
 SET LOCAL ROLE techerp_technical_scope_reader;
 EXECUTE format('GRANT EXECUTE ON FUNCTION public.deal_technical_scope_commercial(jsonb,uuid,text,uuid),public.deal_technical_scope_origin(jsonb,uuid,uuid,uuid) TO %I',installer);
 EXECUTE format('SET LOCAL ROLE %I',installer);
END $$;
REVOKE CREATE ON SCHEMA public FROM techerp_technical_scope_reader;
GRANT techerp_technical_scope_reader TO CURRENT_USER WITH SET FALSE;
NOTIFY pgrst,'reload schema';
