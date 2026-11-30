-- P15: read-only internal profitability over explicit P14 allocation and Finance.
-- No financial title, payment, document, signature, origin, rate or grant is changed.
CREATE SCHEMA purchase_profitability_private;
REVOKE ALL ON SCHEMA purchase_profitability_private FROM PUBLIC,anon,authenticated,service_role;
DO $$BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='techerp_api_subject' AND NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls)
 THEN RAISE EXCEPTION 'Unsafe profitability RLS subject';END IF;
END $$;
GRANT USAGE,CREATE ON SCHEMA purchase_profitability_private TO techerp_api_subject;

-- Largest-remainder distribution in integer cents, including the undistributed
-- remainder. Explicit zero is real zero; null is unknown, never invented zero.
CREATE FUNCTION purchase_profitability_private.money_share(p_amount numeric,p_items jsonb,p_project uuid,p_deal uuid) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public AS $$
DECLARE total_cents numeric:=round(p_amount*100);project_row record;child_row record;project_cents numeric;result numeric:=0;child_items jsonb;BEGIN
 IF p_amount IS NULL OR p_amount::text IN('NaN','Infinity','-Infinity') OR p_amount<0 THEN RETURN NULL;END IF;
 IF p_project IS NOT NULL AND EXISTS(SELECT 1 FROM jsonb_array_elements(p_items)i WHERE i->>'projectId'=p_project::text AND i->'basisPoints'='null'::jsonb) THEN RETURN NULL;END IF;
 FOR project_row IN
  WITH rows AS(SELECT i->>'projectId' id,coalesce((i->>'basisPoints')::integer,0)bp,i->'deals' deals FROM jsonb_array_elements(p_items)i
   UNION ALL SELECT '~remaining',10000-coalesce(sum((i->>'basisPoints')::integer),0)::integer,'[]'::jsonb FROM jsonb_array_elements(p_items)i),
  exact AS(SELECT *,floor(total_cents*bp/10000) base,mod(total_cents*bp,10000) remainder FROM rows),
  ranked AS(SELECT *,row_number()OVER(ORDER BY remainder DESC,id) rank,total_cents-sum(base)OVER() extras FROM exact)
  SELECT *,base+CASE WHEN rank<=extras THEN 1 ELSE 0 END cents FROM ranked ORDER BY id
 LOOP
  IF project_row.id='~remaining' OR(p_project IS NOT NULL AND project_row.id<>p_project::text) THEN CONTINUE;END IF;
  project_cents:=project_row.cents;
  IF p_deal IS NULL THEN result:=result+project_cents;CONTINUE;END IF;
  child_items:=project_row.deals;
  FOR child_row IN
   WITH rows AS(SELECT d->>'dealId' id,(d->>'basisPoints')::integer bp FROM jsonb_array_elements(child_items)d
    UNION ALL SELECT '~remaining',10000-coalesce(sum((d->>'basisPoints')::integer),0)::integer FROM jsonb_array_elements(child_items)d),
   exact AS(SELECT *,floor(project_cents*bp/10000) base,mod(project_cents*bp,10000) remainder FROM rows),
   ranked AS(SELECT *,row_number()OVER(ORDER BY remainder DESC,id) rank,project_cents-sum(base)OVER() extras FROM exact)
   SELECT *,base+CASE WHEN rank<=extras THEN 1 ELSE 0 END cents FROM ranked
  LOOP IF child_row.id=p_deal::text THEN result:=result+child_row.cents;END IF;END LOOP;
 END LOOP;
 RETURN result/100;
END $$;

-- The only monetary table reader runs as the non-bypass caller subject, with
-- actual restrictive policies AND canonical Finance own/team/workspace gates.
CREATE FUNCTION purchase_profitability_private.finance_rows(p_workspace uuid,p_ids uuid[],p_from date,p_to date) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 WITH context AS MATERIALIZED(SELECT public.finance_access_context()c,public.shared_field_context()->'rules' rules),
 capability AS MATERIALIZED(SELECT c,
  coalesce(c->>'workspace'=p_workspace::text AND c->>'actor'=auth.uid()::text AND EXISTS(SELECT 1 FROM jsonb_object_keys(c->'keys')k WHERE k IN('techfinance.entries.view.own','techfinance.entries.view.team','techfinance.entries.view.workspace')) AND coalesce(public.shared_field_mode_for(rules,'financial_entries','amount'),'')NOT IN('hidden','masked'),false)entries,
  coalesce(c->>'workspace'=p_workspace::text AND c->>'actor'=auth.uid()::text AND EXISTS(SELECT 1 FROM jsonb_object_keys(c->'keys')k WHERE k IN('techfinance.payments.view.own','techfinance.payments.view.team','techfinance.payments.view.workspace')) AND coalesce(public.shared_field_mode_for(rules,'financial_payments','amount'),'')NOT IN('hidden','masked'),false)payments FROM context),
 visible_entries AS MATERIALIZED(SELECT e.id,e.amount,e.direction,e.currency,e.competence_date FROM public.financial_entries e CROSS JOIN capability cap WHERE cap.entries AND e.workspace_id=p_workspace AND e.id=ANY(p_ids) AND public.finance_context_entry_access(cap.c,e.workspace_id,'view',coalesce(e.assigned_to,e.owner_id))),
 visible_payments AS MATERIALIZED(SELECT p.id,p.entry_id,p.amount,p.paid_at FROM public.financial_payments p CROSS JOIN capability cap WHERE cap.entries AND cap.payments AND p.workspace_id=p_workspace AND p.entry_id IN(SELECT id FROM visible_entries) AND p.paid_at BETWEEN p_from AND p_to AND public.finance_context_payment_access(cap.c,p.entry_id,p.workspace_id,'view'))
 SELECT jsonb_build_object('canReadEntries',cap.entries,'canReadPayments',cap.entries AND cap.payments,
  'entries',coalesce((SELECT jsonb_agg(to_jsonb(e)ORDER BY e.id)FROM visible_entries e),'[]'),
  'payments',coalesce((SELECT jsonb_agg(to_jsonb(p)ORDER BY p.id)FROM visible_payments p),'[]'))FROM capability cap
$$;
ALTER FUNCTION purchase_profitability_private.finance_rows(uuid,uuid[],date,date) OWNER TO techerp_api_subject;
REVOKE CREATE ON SCHEMA purchase_profitability_private FROM techerp_api_subject;

CREATE FUNCTION public.purchase_profitability(p_project uuid,p_deal uuid,p_from date,p_to date,p_currency text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE ctx jsonb:=public.work_access_context();w uuid:=(ctx->>'workspace')::uuid;u uuid:=auth.uid();rules jsonb:=public.shared_field_context()->'rules';
 result jsonb;issues text[]:='{}';finance_issues text[]:='{}';plans jsonb:='[]';all_items jsonb:='[]';plan jsonb;item jsonb;row_data record;c public.contracts;
 source_count integer:=0;project_rows integer:=0;deal_rows integer:=0;complete boolean:=true;cost_known boolean:=true;contracted numeric:=0;share numeric;
 guard_ids uuid[]:='{}';sale_ids uuid[]:='{}';purchase_ids uuid[]:='{}';invalid_purchase_ids uuid[]:='{}';refs uuid[];mapping jsonb:='{}';map_item jsonb;data jsonb;entry jsonb;payment jsonb;
 fin_complete boolean:=true;cash_complete boolean:=true;revenue numeric:=0;cost numeric:=0;received numeric:=0;paid numeric:=0;expected_payments integer;
 scoped boolean;entry_items jsonb;entry_contract uuid;source public.contracts;remaining integer;status text:='complete';BEGIN
 IF (p_project IS NULL)=(p_deal IS NULL) OR p_from IS NULL OR p_to IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_to) OR p_to<p_from OR p_to-p_from>366 OR p_currency IS NULL OR p_currency!~'^[A-Z]{3}$'
 THEN RAISE EXCEPTION 'Informe projeto ou negócio, moeda e período válido de até 366 dias.' USING ERRCODE='22023';END IF;
 IF u IS NULL OR w IS NULL OR ctx->>'actor' IS DISTINCT FROM u::text OR NOT public.is_workspace_member(w,u)
  OR NOT public.user_has_permission(u,w,'techprojects.profitability.view.workspace')
  OR NOT public.user_has_permission(u,w,'techcontracts.purchase_allocations.view.workspace')
 THEN RAISE EXCEPTION 'Sem permissão para consultar rentabilidade e rateio interno.' USING ERRCODE='42501';END IF;
 IF p_project IS NOT NULL AND(NOT public.work_record_context_access(ctx,'techprojects.projects',p_project,'view') OR NOT purchase_allocations_private.visible_project(p_project))
  OR p_deal IS NOT NULL AND(NOT public.sales_record_access('deals',p_deal,'view') OR NOT purchase_allocations_private.visible_deal(p_deal))
 THEN RAISE EXCEPTION 'Origem indisponível para este acesso.' USING ERRCODE='42501';END IF;
 result:=jsonb_build_object('available',true,'scope',CASE WHEN p_project IS NULL THEN 'deal' ELSE 'project' END,'currency',p_currency,'from',p_from,'to',p_to);
 FOR row_data IN
  SELECT r.* FROM purchase_allocations_private.heads h JOIN purchase_allocations_private.revisions r ON r.id=h.revision_id AND r.workspace_id=h.workspace_id
   WHERE h.workspace_id=w AND CASE WHEN p_project IS NOT NULL THEN r.items@>jsonb_build_array(jsonb_build_object('projectId',p_project))
    ELSE r.items@>jsonb_build_array(jsonb_build_object('deals',jsonb_build_array(jsonb_build_object('dealId',p_deal)))) END
   ORDER BY h.purchase_id LIMIT 51
 LOOP
  source_count:=source_count+1;project_rows:=project_rows+jsonb_array_length(row_data.items);
  SELECT deal_rows+coalesce(sum(jsonb_array_length(i->'deals')),0)::integer INTO deal_rows FROM jsonb_array_elements(row_data.items)i;
  IF source_count>50 OR project_rows>50 OR deal_rows>200 THEN RETURN result||jsonb_build_object('status','limited','issues',jsonb_build_array('LIMITED'));END IF;
  BEGIN c:=purchase_allocations_private.purchase_actor(row_data.purchase_id,false,false);
  EXCEPTION WHEN insufficient_privilege THEN RETURN result||jsonb_build_object('status','restricted','issues',jsonb_build_array('SOURCE_UNAVAILABLE'));END;
  IF coalesce(public.shared_field_mode_for(rules,'contracts','total_value'),'')IN('hidden','masked') THEN RETURN result||jsonb_build_object('status','restricted','issues',jsonb_build_array('SOURCE_UNAVAILABLE'));END IF;
  all_items:=all_items||row_data.items;
  plans:=plans||jsonb_build_array(jsonb_build_object('id',c.id,'items',row_data.items,'stamp',row_data.graph_stamp,'amount',c.total_value,'currency',c.currency));
  purchase_ids:=array_append(purchase_ids,c.id);
 END LOOP;
 IF source_count=0 THEN complete:=false;cost_known:=false;issues:=array_append(issues,'NO_ALLOCATION');END IF;
 IF NOT purchase_allocations_private.visible_targets(w,all_items) THEN RETURN result||jsonb_build_object('status','restricted','issues',jsonb_build_array('SOURCE_UNAVAILABLE'));END IF;
 FOR plan IN SELECT value FROM jsonb_array_elements(plans) LOOP
  SELECT * INTO c FROM public.contracts WHERE id=(plan->>'id')::uuid AND workspace_id=w;
  IF plan->>'stamp' IS DISTINCT FROM purchase_allocations_private.graph_stamp(c,plan->'items') OR NOT purchase_allocations_private.graph_valid(c,plan->'items') OR c.status::text IN('canceled','cancelled','terminated') THEN
   complete:=false;cost_known:=false;invalid_purchase_ids:=array_append(invalid_purchase_ids,c.id);issues:=array_append(issues,'NEEDS_REVIEW');CONTINUE;
  END IF;
  IF c.currency IS DISTINCT FROM p_currency THEN complete:=false;cost_known:=false;invalid_purchase_ids:=array_append(invalid_purchase_ids,c.id);issues:=array_append(issues,'CURRENCY_MISMATCH');CONTINUE;END IF;
  SELECT 10000-coalesce(sum((i->>'basisPoints')::integer),0)::integer INTO remaining FROM jsonb_array_elements(plan->'items')i;
  IF remaining>0 OR EXISTS(SELECT 1 FROM jsonb_array_elements(plan->'items')i WHERE i->'basisPoints'='null'::jsonb)
   OR(p_deal IS NOT NULL AND EXISTS(SELECT 1 FROM jsonb_array_elements(plan->'items')i WHERE EXISTS(SELECT 1 FROM jsonb_array_elements(i->'deals')d WHERE d->>'dealId'=p_deal::text)AND(SELECT coalesce(sum((d->>'basisPoints')::integer),0)FROM jsonb_array_elements(i->'deals')d)<10000))
  THEN complete:=false;issues:=array_append(issues,'PARTIAL_ALLOCATION');END IF;
  share:=purchase_profitability_private.money_share(c.total_value,plan->'items',p_project,p_deal);
  IF share IS NULL THEN complete:=false;cost_known:=false;issues:=array_append(issues,'UNKNOWN_COST');ELSE contracted:=contracted+share;END IF;
 END LOOP;
 -- Sales attribution is independent from purchase percentage or sales hours.
 IF p_deal IS NOT NULL THEN
  SELECT coalesce(array_agg(sale.id),'{}')INTO sale_ids FROM public.contracts sale WHERE sale.workspace_id=w AND sale.role::text='provider'AND sale.deal_id=p_deal;
 END IF;
 -- A financial entry is one source even if direct/P13/service references repeat.
 -- Direct project attribution takes precedence over a contract-wide allocation.
 FOR row_data IN
  WITH candidate_ids AS MATERIALIZED(
   SELECT e.id FROM public.financial_entries e WHERE e.workspace_id=w AND e.project_id=p_project
   UNION SELECT e.id FROM public.financial_entries e WHERE e.workspace_id=w AND e.contract_id=ANY(purchase_ids||sale_ids)
   UNION SELECT a.entry_id FROM finance_reconciliation_private.contract_associations a WHERE a.workspace_id=w AND a.contract_id=ANY(purchase_ids||sale_ids)
   UNION SELECT e.id FROM public.financial_entries e JOIN public.services s ON s.id=e.service_id AND s.workspace_id=e.workspace_id WHERE e.workspace_id=w AND s.contract_id=ANY(purchase_ids||sale_ids)
   UNION SELECT e.id FROM public.financial_entries e JOIN services_private.contract_associations a ON a.service_id=e.service_id AND a.workspace_id=e.workspace_id WHERE e.workspace_id=w AND a.contract_id=ANY(purchase_ids||sale_ids)
  )
  SELECT e.*,a.contract_id reconciled_contract,a.target_identity,
   array_remove(ARRAY[e.contract_id,a.contract_id,s.contract_id,sa.contract_id],NULL)contract_refs
  FROM candidate_ids candidates JOIN public.financial_entries e ON e.id=candidates.id
  LEFT JOIN finance_reconciliation_private.contract_associations a ON a.entry_id=e.id AND a.workspace_id=e.workspace_id
  LEFT JOIN public.services s ON s.id=e.service_id AND s.workspace_id=e.workspace_id
  LEFT JOIN services_private.contract_associations sa ON sa.service_id=e.service_id AND sa.workspace_id=e.workspace_id
  WHERE e.workspace_id=w AND e.status::text<>'cancelled'
   AND(e.competence_date BETWEEN p_from AND p_to OR EXISTS(SELECT 1 FROM public.financial_payments p WHERE p.entry_id=e.id AND p.workspace_id=w AND p.paid_at BETWEEN p_from AND p_to))
 LOOP
  -- Authorize every candidate before projecting even its validation category.
  -- Hidden/field-masked source diagnostics must not become a currency/value oracle.
  guard_ids:=array_append(guard_ids,row_data.id);
  SELECT coalesce(array_agg(DISTINCT x),'{}')INTO refs FROM unnest(row_data.contract_refs)x;
  entry_items:=NULL;scoped:=false;entry_contract:=NULL;
  IF cardinality(refs)>1 THEN fin_complete:=false;cash_complete:=false;finance_issues:=array_append(finance_issues,'AMBIGUOUS_SOURCE');CONTINUE;END IF;
  IF cardinality(refs)=1 THEN entry_contract:=refs[1];END IF;
  IF p_project IS NOT NULL AND row_data.project_id=p_project THEN scoped:=true;entry_items:=jsonb_build_array(jsonb_build_object('projectId',p_project,'basisPoints',10000,'deals','[]'::jsonb));
  ELSIF row_data.direction::text='receivable'AND p_deal IS NOT NULL AND entry_contract=ANY(sale_ids) THEN
   IF NOT purchase_allocations_private.visible_contract(entry_contract) OR NOT public.work_record_context_access(ctx,'techcontracts.contracts',entry_contract,'view') THEN RETURN result||jsonb_build_object('status','restricted','issues',jsonb_build_array('SOURCE_UNAVAILABLE'));END IF;
   scoped:=true;
  ELSIF row_data.direction::text='payable'AND entry_contract=ANY(purchase_ids) THEN
   IF entry_contract=ANY(invalid_purchase_ids) THEN fin_complete:=false;cash_complete:=false;CONTINUE;END IF;
   SELECT value->'items'INTO entry_items FROM jsonb_array_elements(plans)WHERE value->>'id'=entry_contract::text;
   IF row_data.project_id IS NOT NULL THEN
    -- The entry already names one project: only its optional child split may
    -- distribute it to a deal; the project percentage must not be applied twice.
    SELECT jsonb_build_array(jsonb_build_object('projectId',row_data.project_id,'basisPoints',10000,'deals',i->'deals'))INTO entry_items
     FROM jsonb_array_elements(entry_items)i WHERE i->>'projectId'=row_data.project_id::text;
   END IF;
   scoped:=entry_items IS NOT NULL;
  END IF;
  IF NOT scoped THEN CONTINUE;END IF;
  IF row_data.amount IS NULL OR row_data.amount::text IN('NaN','Infinity','-Infinity') OR row_data.amount<0 THEN fin_complete:=false;cash_complete:=false;finance_issues:=array_append(finance_issues,'UNKNOWN_AMOUNT');CONTINUE;END IF;
  IF row_data.currency IS DISTINCT FROM p_currency THEN fin_complete:=false;cash_complete:=false;finance_issues:=array_append(finance_issues,'CURRENCY_MISMATCH');CONTINUE;END IF;
  IF entry_contract IS NOT NULL THEN
   SELECT * INTO source FROM public.contracts WHERE id=entry_contract AND workspace_id=w;
   IF source.id IS NULL OR coalesce(source.contracting_legal_entity_id,source.legal_entity_id) IS NULL OR source.currency IS DISTINCT FROM row_data.currency
    OR row_data.legal_entity_id IS DISTINCT FROM coalesce(source.contracting_legal_entity_id,source.legal_entity_id)
    OR(row_data.direction::text='payable'AND source.role::text<>'client') OR(row_data.direction::text='receivable'AND source.role::text<>'provider')
    OR row_data.counterparty_company_id IS DISTINCT FROM source.counterparty_company_id
    OR(row_data.reconciled_contract IS NOT NULL AND(row_data.target_identity IS DISTINCT FROM finance_reconciliation_private.contract_identity(source)))
   THEN fin_complete:=false;cash_complete:=false;finance_issues:=array_append(finance_issues,'AMBIGUOUS_SOURCE');CONTINUE;END IF;
  END IF;
  -- Keep one copy of each allocation plan. Repeating the complete 50-project
  -- graph inside every title makes JSONB concatenation quadratic in title count.
  mapping:=mapping||jsonb_build_object(row_data.id::text,jsonb_build_object('plan',entry_contract,'direction',row_data.direction,'project',row_data.project_id,'direct',p_project IS NOT NULL AND row_data.project_id=p_project));
 END LOOP;
 data:=purchase_profitability_private.finance_rows(w,guard_ids,p_from,p_to);
 IF(data->>'canReadEntries')::boolean IS DISTINCT FROM true OR jsonb_array_length(data->'entries')<>cardinality(guard_ids) THEN
  issues:=array_append(issues,'FINANCE_UNAVAILABLE');status:='restricted';
 ELSE
  issues:=issues||finance_issues;
  FOR entry IN SELECT value FROM jsonb_array_elements(data->'entries') LOOP
   IF NOT(mapping ? (entry->>'id')) THEN CONTINUE;END IF;
   IF(entry->>'competence_date')::date NOT BETWEEN p_from AND p_to THEN CONTINUE;END IF;
   map_item:=mapping->(entry->>'id');
   IF entry->>'direction'='receivable' THEN revenue:=revenue+(entry->>'amount')::numeric;
   ELSE
    IF(map_item->>'direct')::boolean THEN share:=(entry->>'amount')::numeric;
    ELSE
     SELECT value->'items'INTO entry_items FROM jsonb_array_elements(plans)WHERE value->>'id'=map_item->>'plan';
     IF map_item->>'project'IS NOT NULL THEN SELECT jsonb_build_array(jsonb_build_object('projectId',i->>'projectId','basisPoints',10000,'deals',i->'deals'))INTO entry_items FROM jsonb_array_elements(entry_items)i WHERE i->>'projectId'=map_item->>'project';END IF;
     share:=purchase_profitability_private.money_share((entry->>'amount')::numeric,entry_items,p_project,p_deal);
    END IF;
    IF share IS NULL THEN fin_complete:=false;ELSE cost:=cost+share;END IF;
   END IF;
  END LOOP;
  result:=result||jsonb_build_object('finance',jsonb_build_object('revenue',CASE WHEN fin_complete THEN revenue END,'cost',CASE WHEN fin_complete THEN cost END,'margin',CASE WHEN fin_complete AND complete AND cost_known THEN revenue-cost END));
  SELECT count(*)INTO expected_payments FROM public.financial_payments p WHERE p.workspace_id=w AND p.entry_id=ANY(guard_ids)AND p.paid_at BETWEEN p_from AND p_to;
  IF(data->>'canReadPayments')::boolean IS DISTINCT FROM true OR jsonb_array_length(data->'payments')<>expected_payments THEN issues:=array_append(issues,'PAYMENTS_UNAVAILABLE');
  ELSE
   FOR payment IN SELECT value FROM jsonb_array_elements(data->'payments') LOOP
    IF NOT(mapping ? (payment->>'entry_id')) THEN CONTINUE;END IF;
    IF payment->>'amount' IS NULL OR payment->>'amount'IN('NaN','Infinity','-Infinity') OR(payment->>'amount')::numeric<0 THEN cash_complete:=false;issues:=array_append(issues,'UNKNOWN_AMOUNT');CONTINUE;END IF;
    map_item:=mapping->(payment->>'entry_id');
    IF map_item->>'direction'='receivable' THEN received:=received+(payment->>'amount')::numeric;
    ELSE
     IF(map_item->>'direct')::boolean THEN share:=(payment->>'amount')::numeric;
     ELSE
      SELECT value->'items'INTO entry_items FROM jsonb_array_elements(plans)WHERE value->>'id'=map_item->>'plan';
      IF map_item->>'project'IS NOT NULL THEN SELECT jsonb_build_array(jsonb_build_object('projectId',i->>'projectId','basisPoints',10000,'deals',i->'deals'))INTO entry_items FROM jsonb_array_elements(entry_items)i WHERE i->>'projectId'=map_item->>'project';END IF;
      share:=purchase_profitability_private.money_share((payment->>'amount')::numeric,entry_items,p_project,p_deal);
     END IF;
     IF share IS NULL THEN cash_complete:=false;ELSE paid:=paid+share;END IF;
    END IF;
   END LOOP;
   result:=result||jsonb_build_object('cash',jsonb_build_object('received',CASE WHEN cash_complete THEN received END,'paid',CASE WHEN cash_complete THEN paid END,'margin',CASE WHEN cash_complete AND complete AND cost_known THEN received-paid END));
  END IF;
 END IF;
 IF status<>'restricted'AND(NOT complete OR NOT fin_complete OR NOT cash_complete OR cardinality(issues)>0)THEN status:='partial';END IF;
 SELECT coalesce(array_agg(DISTINCT x ORDER BY x),'{}')INTO issues FROM unnest(issues)x;
 RETURN result||jsonb_build_object('status',status,'issues',to_jsonb(issues),'contracted',jsonb_build_object('allocatedCost',CASE WHEN cost_known THEN contracted END,'complete',complete AND cost_known,'sources',source_count));
END $$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA purchase_profitability_private FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION purchase_profitability_private.finance_rows(uuid,uuid[],date,date) TO techerp_api_subject;
REVOKE ALL ON FUNCTION public.purchase_profitability(uuid,uuid,date,date,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.purchase_profitability(uuid,uuid,date,date,text) TO authenticated;
NOTIFY pgrst,'reload schema';
