import { Badge } from "@/components/ui/badge";
import type { TechnicalScopeDeadline } from "@/lib/deals/technical-scope-deadlines";
import type { DealTechnicalScopeRequest } from "@/lib/deals/technical-scope-types";

export function TechnicalScopeDeadlineStatus({ deadline }: { deadline: TechnicalScopeDeadline }) {
  return (
    <Badge variant={deadline.state === "overdue" ? "destructive" : "outline"}>
      {deadline.label}
    </Badge>
  );
}

const taskStatusLabel = {
  pending: "Aguardando atendimento",
  working: "Em atendimento",
  done: "Concluída",
  cancelled: "Cancelada",
  blocked: "Bloqueada",
} as const;

export function TechnicalScopeTaskStatus({ task }: { task: DealTechnicalScopeRequest["task"] }) {
  if (!task) return null;
  return (
    <p className="text-xs text-muted-foreground" aria-label="Tarefa de atendimento técnico">
      Tarefa de atendimento · {taskStatusLabel[task.status]}
    </p>
  );
}

export function TechnicalScopeSubstitutionStatus({
  substitution,
  activeOverdue,
}: {
  substitution: DealTechnicalScopeRequest["substitution"];
  activeOverdue: boolean;
}) {
  if (!activeOverdue || !substitution) return null;
  const message = {
    waiting: "Aguardando encaminhamento ao substituto habilitado.",
    unavailable: "Sem substituto ativo e autorizado; o responsável original permanece.",
    delegated: "Encaminhamento ao substituto registrado; o responsável original permanece.",
  }[substitution.state];
  if (!message) return null;
  return (
    <section
      aria-label="Encaminhamento ao substituto"
      className="space-y-1 rounded-md bg-muted/50 p-3 text-xs"
    >
      <p role="status">{message}</p>
      {substitution.state === "delegated" && (
        <p className="text-muted-foreground">
          O registro do encaminhamento não confirma que o aviso foi entregue.
        </p>
      )}
    </section>
  );
}
