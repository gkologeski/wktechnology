CREATE OR REPLACE FUNCTION public.contract_approval_assume(p_contract uuid,p_approval uuid,p_expected_approver uuid,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE w uuid;u uuid:=auth.uid();c contracts;a contract_approvals;previous_approver uuid;previous_assigned uuid;h contract_handoffs;BEGIN
 w:=public.contract_approval_substitution_authorize(p_contract,true);
 IF length(btrim(coalesce(p_reason,''))) NOT BETWEEN 10 AND 2000 THEN RAISE EXCEPTION 'Informe a justificativa da substituição (10 a 2000 caracteres).' USING ERRCODE='22023';END IF;
 -- Match the canonical decision and billing lock order: contract, then approval.
 SELECT * INTO c FROM public.contracts WHERE id=p_contract AND workspace_id=w FOR UPDATE;
 -- The worker owns a handoff before assigning an unclaimed approval. Never wait
 -- on that worker while holding its target approval: return a retryable conflict.
 BEGIN
  PERFORM 1 FROM public.contract_handoffs WHERE workspace_id=w AND contract_id=c.id AND source_id=p_approval
   AND step IN('approval_legal','approval_finance','approval_purchasing') AND status IN('queued','pending','blocked') FOR UPDATE NOWAIT;
 EXCEPTION WHEN lock_not_available THEN RAISE EXCEPTION 'Esta etapa está sendo atualizada pelo encaminhamento. Recarregue e tente novamente.' USING ERRCODE='23514';END;
 SELECT * INTO a FROM public.contract_approvals WHERE id=p_approval AND contract_id=c.id AND workspace_id=w FOR UPDATE;
 PERFORM public.contract_approval_substitution_authorize(p_contract,true);
 IF c.id IS NULL OR a.id IS NULL OR NOT public.work_record_access('techcontracts.approvals',a.id,'view') THEN RAISE EXCEPTION 'Aprovação indisponível.' USING ERRCODE='42501';END IF;
 IF c.status::text<>'in_review' OR a.status::text<>'pending' OR a.superseded_at IS NOT NULL THEN RAISE EXCEPTION 'Somente uma etapa pendente do processo atual em revisão pode ser assumida.' USING ERRCODE='23514';END IF;
 IF a.approver_id IS DISTINCT FROM p_expected_approver THEN RAISE EXCEPTION 'O responsável pela etapa mudou. Recarregue antes de assumir.' USING ERRCODE='23514';END IF;
 IF a.approver_id=u THEN RETURN public.contract_approval_substitution_context(c.id);END IF;
 previous_approver:=a.approver_id;previous_assigned:=a.assigned_to;
 UPDATE public.contract_approvals SET approver_id=u,assigned_to=u WHERE id=a.id;
 -- Keep the existing task and deadline, but open one fresh attempt so only the
 -- current substitute receives the new bell and transactional email notice.
 FOR h IN SELECT * FROM public.contract_handoffs WHERE workspace_id=w AND contract_id=c.id AND source_id=a.id
  AND step='approval_'||a.stage::text AND cycle=coalesce(a.generation::text,a.id::text)
  AND status IN('queued','pending','blocked') FOR UPDATE LOOP
  UPDATE public.contract_handoffs SET requested_user_id=u,assignee_id=u,
   assignee_name=(SELECT full_name FROM public.profiles WHERE id=u),
   status='queued',blocked_reason=NULL,next_check_at=now(),updated_at=now() WHERE id=h.id;
  UPDATE public.activities SET assigned_to=u WHERE id=h.activity_id AND workspace_id=w AND NOT coalesce(completed,false);
  INSERT INTO public.contract_handoff_events(workspace_id,handoff_id,actor_id,kind,detail)
   VALUES(w,h.id,u,'approver_substituted',jsonb_build_object('previous_assignee_id',h.assignee_id,'assignee_id',u,'approval_id',a.id,'reason',btrim(p_reason)));
 END LOOP;
 INSERT INTO public.contract_events(workspace_id,contract_id,actor_id,event_type,payload)
 VALUES(w,c.id,u,'approval_substituted',jsonb_build_object('approval_id',a.id,'stage',a.stage,'generation',a.generation,
  'previous_approver_id',previous_approver,'previous_assigned_to',previous_assigned,'acting_approver_id',u,
  'reason',btrim(p_reason),'decision_unchanged',true));
 RETURN public.contract_approval_substitution_context(c.id);
END $$;
REVOKE ALL ON FUNCTION public.contract_approval_assume(uuid,uuid,uuid,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.contract_approval_assume(uuid,uuid,uuid,text) TO authenticated;
NOTIFY pgrst, 'reload schema';