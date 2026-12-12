import type { SupabaseClient } from "@supabase/supabase-js";
import { getActiveWorkspaceId } from "@/lib/access-control/enforce.server";
import { assertSalesRecord } from "@/lib/access-control/sales-core.server";
import { assertChannelAccountOwnerOrAdmin } from "@/lib/access-control/channel-account-guard.server";
type AuditRow = {
  workspace_owner_id: string;
  actor_user_id: string;
  entity: string;
  entity_id: string;
  action: string;
  before: {
    id: string;
    calendar_account_id: string | null;
    provider_event_id: string;
    start_at: string | null;
  };
  metadata: Record<string, boolean>;
};
export async function discardCalendarEventAsUser(
  data: { id: string },
  context: { supabase: SupabaseClient; userId: string },
  effects: {
    confirmRemoved: (accountId: string, providerId: string) => Promise<boolean>;
    audit: (row: AuditRow) => PromiseLike<{ error: { message: string } | null }>;
  },
) {
  const ws = await getActiveWorkspaceId(context.supabase, context.userId);
  const { data: event, error } = await context.supabase
    .from("calendar_events")
    .select("id, calendar_account_id, provider_event_id, start_at")
    .eq("id", data.id)
    .eq("workspace_id", ws)
    .maybeSingle();
  if (error || !event?.calendar_account_id)
    throw new Error("Evento indisponível ou sem acesso à agenda.");
  await assertSalesRecord(
    context.supabase,
    "calendar_accounts",
    event.calendar_account_id,
    "delete",
  );
  await assertChannelAccountOwnerOrAdmin(
    context.supabase,
    "calendar_accounts",
    event.calendar_account_id,
    context.userId,
  );
  if (!event.start_at || new Date(event.start_at).getTime() <= Date.now())
    throw new Error("Reuniões passadas são preservadas como histórico.");
  if (!(await effects.confirmRemoved(event.calendar_account_id, event.provider_event_id)))
    throw new Error("O evento ainda existe no Google. Desmarque na origem e tente novamente.");
  // Record the confirmed attempt before deleting; failed RLS deletion is not logged as success.
  const { error: auditError } = await effects.audit({
    workspace_owner_id: ws,
    actor_user_id: context.userId,
    entity: "calendar_event",
    entity_id: data.id,
    action: "calendar_event.discard_confirmed",
    before: event,
    metadata: { google_removal_confirmed: true, local_delete_requested: true },
  });
  if (auditError)
    throw new Error("Não foi possível registrar a conferência. Nenhum evento foi removido.");
  const { data: removed, error: removeError } = await context.supabase
    .from("calendar_events")
    .delete()
    .eq("id", data.id)
    .eq("workspace_id", ws)
    .eq("calendar_account_id", event.calendar_account_id)
    .eq("provider_event_id", event.provider_event_id)
    .gt("start_at", new Date().toISOString())
    .select("id");
  if (removeError || removed?.length !== 1)
    throw new Error("Não foi possível remover o evento. Confira sua permissão e tente novamente.");
  return { ok: true };
}
