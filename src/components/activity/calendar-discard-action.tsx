import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { discardCalendarEvent } from "@/lib/calendar.functions";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
} from "@/components/ui/alert-dialog";

/** Account RLS hides this action from colleagues; the server checks again before any effect. */
export function CalendarDiscardAction({ eventId }: { eventId: string }) {
  const permissions = usePermissions();
  const [open, setOpen] = useState(false);
  const allowed = permissions.canAny([
    "system.calendars.delete.own",
    "system.calendars.delete.team",
    "system.calendars.delete.workspace",
    "system.calendars.delete.org",
  ]);
  const access = useQuery({
    queryKey: ["calendar-discard-access", permissions.workspaceId, eventId],
    enabled: allowed && !!permissions.workspaceId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("calendar_events")
        .select("calendar_account_id, start_at")
        .eq("workspace_id", permissions.workspaceId!)
        .eq("id", eventId)
        .maybeSingle();
      if (error) throw error;
      if (
        !data?.calendar_account_id ||
        !data.start_at ||
        new Date(data.start_at).getTime() <= Date.now()
      )
        return false;
      const account = await supabase
        .from("calendar_accounts")
        .select("id")
        .eq("id", data.calendar_account_id)
        .eq("workspace_id", permissions.workspaceId!)
        .maybeSingle();
      if (account.error) throw account.error;
      return !!account.data;
    },
  });
  const discard = useServerFn(discardCalendarEvent);
  const mutation = useMutation({
    mutationFn: () => discard({ data: { id: eventId } }),
    onSuccess: () => {
      setOpen(false);
      toast.success("Evento removido da timeline.");
      window.dispatchEvent(new CustomEvent("activities:changed"));
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Falha ao conferir o evento."),
  });
  if (!allowed || !access.data) return null;
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
        Remover da timeline
      </Button>
      <AlertDialog
        open={open}
        onOpenChange={(value) => {
          if (!mutation.isPending) setOpen(value);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remover evento desmarcado?</AlertDialogTitle>
            <AlertDialogDescription>
              Vamos conferir se o evento foi desmarcado ou removido no Google. Apenas esta
              ocorrência futura será removida da timeline; o Google e o histórico passado não serão
              alterados.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={mutation.isPending}>Cancelar</AlertDialogCancel>
            <Button disabled={mutation.isPending} onClick={() => mutation.mutate()}>
              {mutation.isPending ? "Conferindo no Google…" : "Conferir e remover"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
