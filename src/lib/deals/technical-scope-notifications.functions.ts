import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { workRpc } from "@/lib/access-control/work-core.server";
import type { TechnicalScopeNotificationSetup } from "./technical-scope-notification-types";

export const getTechnicalScopeNotificationSetup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ workspaceId: z.string().uuid() }).strict())
  .handler(
    ({ context, data }): Promise<TechnicalScopeNotificationSetup> =>
      workRpc(context.supabase, "deal_technical_scope_notification_setup", {
        p_workspace: data.workspaceId,
      }),
  );

export const activateTechnicalScopeNotifications = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({ workspaceId: z.string().uuid(), operationId: z.string().uuid() }).strict(),
  )
  .handler(
    ({ context, data }): Promise<TechnicalScopeNotificationSetup> =>
      workRpc(context.supabase, "deal_technical_scope_notifications_activate", {
        p_operation: data.operationId,
        p_workspace: data.workspaceId,
      }),
  );
