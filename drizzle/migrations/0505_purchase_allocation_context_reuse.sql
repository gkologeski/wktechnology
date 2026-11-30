-- P14: reuse canonical caller contexts within one allocation validation.
-- Follow-up to immutable/applied 0504; no stored allocation is rewritten.
-- CREATE OR REPLACE preserves existing signatures/owners/ACLs. No new grants,
-- role changes, input flags, statement budgets, JIT settings or business writes.
-- visible_targets remains subject-owned: the outer projects/deals SELECTs and
-- the canonical invoker resolver still run under actual caller RLS.
-- Each context is obtained from its existing canonical resolver inside the
-- function, once per invocation; no caller-provided context or GUC is trusted.
-- graph_valid retains every subject visibility call, every project/deal pair,
-- all issuer/currency/role checks and the unchanged external stamp/late checks.

CREATE OR REPLACE FUNCTION purchase_allocations_private.visible_targets(p_workspace uuid,p_items jsonb) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 WITH sales_context AS MATERIALIZED(SELECT public.sales_access_context() AS ctx),
 project_ids AS MATERIALIZED(SELECT DISTINCT (i.value->>'projectId')::uuid id FROM jsonb_array_elements(p_items)i),
 deal_ids AS MATERIALIZED(SELECT DISTINCT (d.value->>'dealId')::uuid id FROM jsonb_array_elements(p_items)i CROSS JOIN LATERAL jsonb_array_elements(i.value->'deals')d),
 visible_projects AS MATERIALIZED(SELECT p.id FROM public.projects p JOIN project_ids x ON x.id=p.id WHERE p.workspace_id=p_workspace AND public.work_record_access('techprojects.projects',p.id,'view')),
 visible_deals AS MATERIALIZED(SELECT d.id FROM public.deals d JOIN deal_ids x ON x.id=d.id CROSS JOIN sales_context sc WHERE d.workspace_id=p_workspace AND d.deleted_at IS NULL AND sales_private.record_access_ctx(sc.ctx,'deals',d.id,'view'))
 SELECT (SELECT count(*) FROM project_ids)=(SELECT count(*) FROM visible_projects)
  AND (SELECT count(*) FROM deal_ids)=(SELECT count(*) FROM visible_deals)
$$;

CREATE OR REPLACE FUNCTION purchase_allocations_private.graph_valid(p public.contracts,p_items jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE item jsonb;selected_deal record;sale_refs uuid[];eligible_sale_deals uuid[];
 work_ctx jsonb:=public.work_access_context();sales_ctx jsonb:=public.sales_access_context();BEGIN
 sale_refs:=purchase_allocations_private.sale_ids(p.id);
 IF NOT purchase_allocations_private.issuer_ready(p) OR EXISTS(SELECT 1 FROM unnest(sale_refs)sid LEFT JOIN public.contracts s ON s.id=sid WHERE NOT purchase_allocations_private.sale_compatible(p,s)) THEN RETURN false;END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
  IF NOT purchase_allocations_private.project_compatible(p,(item->>'projectId')::uuid) THEN RETURN false;END IF;
 END LOOP;
 IF NOT purchase_allocations_private.project_deals_visible(p.workspace_id,p_items) THEN RETURN false;END IF;
 -- Pair eligibility has been proven above under real RLS. Materialize readable
 -- sales once, then verify each distinct deal's current issuer/scope once.
 SELECT coalesce(array_agg(DISTINCT s.deal_id) FILTER(WHERE s.deal_id IS NOT NULL),'{}'::uuid[]) INTO eligible_sale_deals FROM public.contracts s
  WHERE s.id=ANY(sale_refs) AND s.workspace_id=p.workspace_id AND purchase_allocations_private.visible_contract(s.id)
   AND public.work_record_context_access(work_ctx,'techcontracts.contracts',s.id,'view') AND purchase_allocations_private.sale_compatible(p,s);
 FOR selected_deal IN SELECT DISTINCT (d.value->>'dealId')::uuid id FROM jsonb_array_elements(p_items)i CROSS JOIN LATERAL jsonb_array_elements(i.value->'deals')d LOOP
  IF NOT(selected_deal.id=ANY(eligible_sale_deals)) OR NOT purchase_allocations_private.visible_deal(selected_deal.id)
   OR NOT sales_private.record_access_ctx(sales_ctx,'deals',selected_deal.id,'view') OR NOT EXISTS(SELECT 1 FROM public.deals d WHERE d.id=selected_deal.id AND d.workspace_id=p.workspace_id AND d.deleted_at IS NULL
    AND(nullif(to_jsonb(d)->>'legal_entity_id','') IS NULL OR nullif(to_jsonb(d)->>'legal_entity_id','')::uuid=coalesce(p.contracting_legal_entity_id,p.legal_entity_id))) THEN RETURN false;END IF;
 END LOOP;RETURN true;
END $$;
