-- Retire the dedicated pilot, not the legacy Apollo integration.
-- Preserve the historical attempts for audit, out of the public API and
-- without table or column access for application roles.
REVOKE ALL ON FUNCTION public.apply_apollo_mobile_5000(uuid, uuid, timestamptz, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.reserve_apollo_mobile_5000(uuid, uuid, uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
DROP FUNCTION public.apply_apollo_mobile_5000(uuid, uuid, timestamptz, text, text) RESTRICT;
--> statement-breakpoint
DROP FUNCTION public.reserve_apollo_mobile_5000(uuid, uuid, uuid, text) RESTRICT;
--> statement-breakpoint
REVOKE ALL ON TABLE public.apollo_mobile_5000_attempts FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
REVOKE UPDATE (status, request_id, person_id) ON TABLE public.apollo_mobile_5000_attempts
  FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
ALTER TABLE public.apollo_mobile_5000_attempts SET SCHEMA sales_private;
--> statement-breakpoint
NOTIFY pgrst, 'reload schema';
