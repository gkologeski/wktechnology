CREATE OR REPLACE FUNCTION public.project_time_can_track(p_user uuid,p_project uuid,p_day date) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM projects pr WHERE pr.id=p_project AND public.is_workspace_member(pr.workspace_id,p_user) AND public.is_workspace_admin_v2(pr.workspace_id,p_user))
 OR CASE WHEN EXISTS(SELECT 1 FROM hiring_access_grants g JOIN projects pr ON pr.workspace_id=g.workspace_id WHERE pr.id=p_project AND g.user_id=p_user AND g.revoked_at IS NULL) THEN
 EXISTS(SELECT 1 FROM people_allocations a JOIN people pe ON pe.id=a.person_id JOIN hiring_engagements e ON e.id=a.hiring_engagement_id JOIN hiring_access_grants g ON g.engagement_id=e.id JOIN projects pr ON pr.id=a.project_id JOIN contracts pc ON pc.id=e.purchase_contract_id AND pc.workspace_id=e.workspace_id
 WHERE pc.role::text='client' AND pc.status::text IN('active','renewing') AND pc.contracting_legal_entity_id=e.legal_entity_id AND pc.starts_at<=p_day AND(pc.ends_at IS NULL OR pc.ends_at>=p_day) AND a.project_id=p_project AND pe.profile_id=p_user AND a.status='active' AND a.can_track_time AND a.workspace_id=pr.workspace_id AND g.user_id=p_user AND g.revoked_at IS NULL AND e.status='active' AND pe.status='active' AND NOT pe.archived AND(pe.hire_date IS NULL OR pe.hire_date<=p_day)
 AND a.starts_at<=p_day AND(a.ends_at IS NULL OR a.ends_at>=p_day) AND e.starts_at<=p_day AND(e.ends_at IS NULL OR e.ends_at>=p_day)
 AND public.is_workspace_member(a.workspace_id,p_user)
 AND(e.purpose<>'client' OR public.hiring_contract_signature_reason(e.commercial_contract_id,e.workspace_id,pr.deal_id) IS NULL))
 ELSE EXISTS(SELECT 1 FROM project_members m WHERE m.project_id=p_project AND m.user_id=p_user AND m.can_track_time IS NOT FALSE)
 OR EXISTS(SELECT 1 FROM people_allocations a JOIN people pe ON pe.id=a.person_id JOIN projects pr ON pr.id=a.project_id WHERE a.project_id=p_project AND pe.profile_id=p_user AND a.status='active' AND a.can_track_time AND a.workspace_id=pr.workspace_id AND(a.starts_at IS NULL OR a.starts_at<=p_day) AND(a.ends_at IS NULL OR a.ends_at>=p_day)) END
$$;
REVOKE ALL ON FUNCTION public.project_time_can_track(uuid, uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_time_can_track(uuid, uuid, date) TO authenticated;
NOTIFY pgrst,'reload schema';