REVOKE ALL ON FUNCTION public.project_reference_audit() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.project_reference_guard() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.project_list_reference_guard() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.project_task_list_reference_guard() FROM PUBLIC,anon,authenticated;