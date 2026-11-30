-- P18: immutable, internal preparation. No contract, document, signature or finance rewrite.
INSERT INTO public.permissions(key,module,resource,action,scope,label_pt,description,is_system) VALUES
 ('techcontracts.purchase_regularization.view.workspace','techcontracts','purchase_regularization','view','workspace','Ver preparação de regularização de compra','Exige leitura da própria compra e do conteúdo comercial de compra. Não dá acesso às condições da cliente.',true),
 ('techcontracts.purchase_regularization.manage.workspace','techcontracts','purchase_regularization','manage','workspace','Preparar regularização de compra','Registra condições conferidas e motivo em histórico interno. Não altera documentos nem gera obrigações financeiras.',true)
ON CONFLICT(key) DO NOTHING;
CREATE SCHEMA purchase_regularization_private;
REVOKE ALL ON SCHEMA purchase_regularization_private FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE purchase_regularization_private.revisions(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),workspace_id uuid NOT NULL,contract_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision>0),actor_id uuid NOT NULL,request_id uuid NOT NULL,
 request_hash text NOT NULL CHECK(request_hash~'^[a-f0-9]{64}$'),source_stamp text NOT NULL CHECK(source_stamp~'^[a-f0-9]{64}$'),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 10 AND 2000),confirmed boolean NOT NULL,
 data jsonb NOT NULL CHECK(jsonb_typeof(data)='object'),created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(contract_id,revision),UNIQUE(workspace_id,actor_id,request_id)
);
CREATE TABLE purchase_regularization_private.heads(
 contract_id uuid PRIMARY KEY,workspace_id uuid NOT NULL,revision_id uuid NOT NULL REFERENCES purchase_regularization_private.revisions(id)
);
CREATE INDEX purchase_regularization_history ON purchase_regularization_private.revisions(contract_id,revision DESC);
ALTER TABLE purchase_regularization_private.revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_regularization_private.heads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA purchase_regularization_private FROM PUBLIC,anon,authenticated,service_role,techerp_api_subject;
CREATE FUNCTION purchase_regularization_private.immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$BEGIN RAISE EXCEPTION 'O histórico da preparação é imutável.' USING ERRCODE='42501';END $$;
CREATE TRIGGER purchase_regularization_immutable BEFORE UPDATE OR DELETE ON purchase_regularization_private.revisions FOR EACH ROW EXECUTE FUNCTION purchase_regularization_private.immutable();

CREATE FUNCTION purchase_regularization_private.actor(p_contract uuid,p_write boolean) RETURNS public.contracts
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c public.contracts;BEGIN
 c:=purchase_allocations_private.purchase_actor(p_contract,p_write,false);
 IF NOT purchase_allocations_private.has_key('techcontracts.purchase_regularization.view.workspace')
  OR NOT purchase_allocations_private.has_key('techcontracts.purchase_proposals.view.workspace')
  OR(p_write AND NOT purchase_allocations_private.has_key('techcontracts.purchase_regularization.manage.workspace'))
 THEN RAISE EXCEPTION 'Sem acesso à preparação desta compra.' USING ERRCODE='42501';END IF;
 -- A governed hiring contract retains its own preparation and review path.
 IF nullif(to_jsonb(c)->>'hiring_request_origin','') IS NOT NULL OR nullif(to_jsonb(c)->>'hiring_person_id','') IS NOT NULL
 THEN RAISE EXCEPTION 'Use a preparação governada desta contratação.' USING ERRCODE='42501';END IF;
 RETURN c;
END $$;
CREATE FUNCTION purchase_regularization_private.source_stamp(p_contract uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT encode(extensions.digest(jsonb_build_object(
  'contract',to_jsonb(c),
  'allocation',(SELECT r.id FROM purchase_allocations_private.heads h JOIN purchase_allocations_private.revisions r ON r.id=h.revision_id WHERE h.purchase_id=c.id),
  'documents',coalesce((SELECT jsonb_agg(jsonb_build_object('id',d.id,'version',d.version,'status',d.status,'attachment',d.attachment_id,'sha',d.sha256) ORDER BY d.version) FROM public.contract_purchase_proposals d WHERE d.contract_id=c.id AND d.workspace_id=c.workspace_id),'[]'::jsonb)
 )::text,'sha256'),'hex') FROM public.contracts c WHERE c.id=p_contract
$$;
CREATE FUNCTION purchase_regularization_private.validate_data(p jsonb,p_confirmed boolean) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public AS $$
DECLARE k text;n numeric;v jsonb;seen uuid[]:='{}';i uuid;total integer:=0;missing boolean:=false;BEGIN
 IF p IS NULL OR jsonb_typeof(p)<>'object' OR octet_length(p::text)>20000
  OR EXISTS(SELECT 1 FROM jsonb_object_keys(p)x WHERE x NOT IN('hours','businessDays','startsOn','endsOn','sourceReference','notes','payments'))
  OR NOT(p?&ARRAY['hours','businessDays','startsOn','endsOn','sourceReference','notes','payments'])
 THEN RAISE EXCEPTION 'Condições da preparação inválidas.' USING ERRCODE='22023';END IF;
 FOREACH k IN ARRAY ARRAY['hours','businessDays'] LOOP
  IF jsonb_typeof(p->k)='null' THEN missing:=true;
  ELSIF jsonb_typeof(p->k)<>'number' THEN RAISE EXCEPTION 'Horas ou prazo inválidos.' USING ERRCODE='22023';
  ELSE n:=(p->>k)::numeric;IF n<=0 OR n>(CASE WHEN k='hours' THEN 1000000 ELSE 10000 END) OR(k='businessDays' AND n<>trunc(n)) THEN RAISE EXCEPTION 'Horas ou prazo fora do intervalo.' USING ERRCODE='22023';END IF;END IF;
 END LOOP;
 FOREACH k IN ARRAY ARRAY['startsOn','endsOn'] LOOP
  IF jsonb_typeof(p->k)='null' THEN missing:=true;
  ELSIF jsonb_typeof(p->k)<>'string' OR(p->>k)!~'^\d{4}-\d{2}-\d{2}$' THEN RAISE EXCEPTION 'Data inválida.' USING ERRCODE='22023';
  ELSE PERFORM(p->>k)::date;END IF;
 END LOOP;
 IF p->>'startsOn' IS NOT NULL AND p->>'endsOn' IS NOT NULL AND(p->>'endsOn')::date<(p->>'startsOn')::date THEN RAISE EXCEPTION 'O término não pode anteceder o início.' USING ERRCODE='22023';END IF;
 IF jsonb_typeof(p->'sourceReference')<>'string' OR length(p->>'sourceReference')>500 OR jsonb_typeof(p->'notes')<>'string' OR length(p->>'notes')>4000
  OR jsonb_typeof(p->'payments')<>'array' OR jsonb_array_length(p->'payments')>24
 THEN RAISE EXCEPTION 'Fonte, observações ou parcelas inválidas.' USING ERRCODE='22023';END IF;
 FOR v IN SELECT value FROM jsonb_array_elements(p->'payments') LOOP
  IF jsonb_typeof(v)<>'object' OR NOT(v?&ARRAY['id','basisPoints','expectedOn']) OR EXISTS(SELECT 1 FROM jsonb_object_keys(v)x WHERE x NOT IN('id','basisPoints','expectedOn'))
   OR jsonb_typeof(v->'id')<>'string' OR jsonb_typeof(v->'basisPoints')<>'number'
  THEN RAISE EXCEPTION 'Parcela inválida.' USING ERRCODE='22023';END IF;
  i:=(v->>'id')::uuid;n:=(v->>'basisPoints')::numeric;
  IF i=ANY(seen) OR n<>trunc(n) OR n<0 OR n>10000 THEN RAISE EXCEPTION 'Percentual ou identificação de parcela inválido.' USING ERRCODE='22023';END IF;
  seen:=array_append(seen,i);total:=total+n::integer;
  IF jsonb_typeof(v->'expectedOn')='null' THEN missing:=true;
  ELSIF jsonb_typeof(v->'expectedOn')<>'string' OR(v->>'expectedOn')!~'^\d{4}-\d{2}-\d{2}$' THEN RAISE EXCEPTION 'Data prevista inválida.' USING ERRCODE='22023';
  ELSE PERFORM(v->>'expectedOn')::date;END IF;
 END LOOP;
 IF total>10000 THEN RAISE EXCEPTION 'As parcelas não podem ultrapassar 100%%.' USING ERRCODE='22023';END IF;
 IF p_confirmed AND(missing OR total<>10000 OR length(btrim(p->>'sourceReference'))=0)
 THEN RAISE EXCEPTION 'Confira horas, prazo, datas, fonte e 100%% das parcelas antes de registrar a conferência.' USING ERRCODE='22023';END IF;
END $$;

CREATE FUNCTION public.contract_purchase_regularization_context(p_contract uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c public.contracts;r purchase_regularization_private.revisions;h jsonb;stamp text;BEGIN
 c:=purchase_regularization_private.actor(p_contract,false);stamp:=purchase_regularization_private.source_stamp(c.id);
 SELECT x.* INTO r FROM purchase_regularization_private.heads hd JOIN purchase_regularization_private.revisions x ON x.id=hd.revision_id WHERE hd.contract_id=c.id AND hd.workspace_id=c.workspace_id;
 SELECT coalesce(jsonb_agg(jsonb_build_object('revision',x.revision,'actorId',x.actor_id,'reason',x.reason,'createdAt',x.created_at,'confirmed',x.confirmed) ORDER BY x.revision DESC),'[]'::jsonb) INTO h
  FROM(SELECT * FROM purchase_regularization_private.revisions WHERE contract_id=c.id AND workspace_id=c.workspace_id ORDER BY revision DESC LIMIT 20)x;
 RETURN jsonb_build_object('contractId',c.id,'sourceStamp',stamp,'revision',coalesce(r.revision,0),
  'canManage',purchase_allocations_private.has_key('techcontracts.purchase_regularization.manage.workspace') AND public.work_record_access('techcontracts.contracts',c.id,'update') AND NOT public.is_read_only_view(),
  'needsReview',r.id IS NOT NULL AND r.source_stamp IS DISTINCT FROM stamp,'confirmed',coalesce(r.confirmed,false),
  'data',coalesce(r.data,'{"hours":null,"businessDays":null,"startsOn":null,"endsOn":null,"sourceReference":"","notes":"","payments":[]}'::jsonb),
  'history',h,'historyHasMore',coalesce(r.revision,0)>20,
  'document',jsonb_build_object('status',c.status,'hasSignedDate',nullif(to_jsonb(c)->>'signed_at','') IS NOT NULL));
END $$;

CREATE FUNCTION public.contract_purchase_regularization_save(p_contract uuid,p_expected_revision integer,p_expected_source_stamp text,p_request uuid,p_reason text,p_confirmed boolean,p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c public.contracts;r purchase_regularization_private.revisions;old purchase_regularization_private.revisions;cur integer;stamp text;fingerprint text;BEGIN
 c:=purchase_regularization_private.actor(p_contract,true);
 IF p_request IS NULL OR p_expected_revision IS NULL OR p_expected_revision<0 OR p_confirmed IS NULL OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 10 AND 2000
  OR p_expected_source_stamp IS NULL OR p_expected_source_stamp!~'^[a-f0-9]{64}$'
 THEN RAISE EXCEPTION 'Revisão, motivo ou confirmação inválidos.' USING ERRCODE='22023';END IF;
 PERFORM purchase_regularization_private.validate_data(p_data,p_confirmed);
 IF NOT purchase_allocations_private.writable_contract(c.id) THEN RAISE EXCEPTION 'Compra indisponível para alteração.' USING ERRCODE='42501';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('purchase-regularization:'||c.id::text,0));
 -- Recheck after acquiring the lock; no update to the contract is performed.
 c:=purchase_regularization_private.actor(p_contract,true);stamp:=purchase_regularization_private.source_stamp(c.id);
 fingerprint:=encode(extensions.digest(jsonb_build_object('contract',c.id,'expected',p_expected_revision,'stamp',p_expected_source_stamp,'reason',btrim(p_reason),'confirmed',p_confirmed,'data',p_data)::text,'sha256'),'hex');
 SELECT * INTO old FROM purchase_regularization_private.revisions WHERE workspace_id=c.workspace_id AND actor_id=auth.uid() AND request_id=p_request;
 IF old.id IS NOT NULL THEN
  IF old.request_hash IS DISTINCT FROM fingerprint THEN RAISE EXCEPTION 'Identificador já usado para outra preparação.' USING ERRCODE='40001';END IF;
  RETURN public.contract_purchase_regularization_context(c.id);
 END IF;
 SELECT x.revision INTO cur FROM purchase_regularization_private.heads h JOIN purchase_regularization_private.revisions x ON x.id=h.revision_id WHERE h.contract_id=c.id;
 IF coalesce(cur,0)<>p_expected_revision OR stamp IS DISTINCT FROM p_expected_source_stamp THEN RAISE EXCEPTION 'A compra ou sua preparação mudou. Reabra para conferir a versão atual.' USING ERRCODE='40001';END IF;
 INSERT INTO purchase_regularization_private.revisions(workspace_id,contract_id,revision,actor_id,request_id,request_hash,source_stamp,reason,confirmed,data)
 VALUES(c.workspace_id,c.id,coalesce(cur,0)+1,auth.uid(),p_request,fingerprint,stamp,btrim(p_reason),p_confirmed,p_data) RETURNING * INTO r;
 INSERT INTO purchase_regularization_private.heads(contract_id,workspace_id,revision_id) VALUES(c.id,c.workspace_id,r.id)
 ON CONFLICT(contract_id) DO UPDATE SET revision_id=EXCLUDED.revision_id;
 RETURN public.contract_purchase_regularization_context(c.id);
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA purchase_regularization_private FROM PUBLIC,anon,authenticated,service_role,techerp_api_subject;
REVOKE ALL ON FUNCTION public.contract_purchase_regularization_context(uuid),public.contract_purchase_regularization_save(uuid,integer,text,uuid,text,boolean,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.contract_purchase_regularization_context(uuid),public.contract_purchase_regularization_save(uuid,integer,text,uuid,text,boolean,jsonb) TO authenticated;
