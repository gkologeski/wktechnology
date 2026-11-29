// Only proved operational metadata crosses the Workflow/notification boundary.
// Questions, answers, service snapshots and either party's commercial data stay private.
export const TECHNICAL_SCOPE_EVENT_KEYS = [
  "crm.technical_scope.requested",
  "crm.technical_scope.clarification_requested",
  "crm.technical_scope.complemented",
  "crm.technical_scope.ready",
  "crm.technical_scope.deadline_changed",
  "crm.technical_scope.cancelled",
  "crm.technical_scope.first_response_overdue",
  "crm.technical_scope.delivery_overdue",
] as const;
export type TechnicalScopeEventKey = (typeof TECHNICAL_SCOPE_EVENT_KEYS)[number];
export const TECHNICAL_SCOPE_EVENT_DEFINITIONS = (
  [
    ["crm.technical_scope.requested", "Apoio técnico solicitado", "transition"],
    [
      "crm.technical_scope.clarification_requested",
      "Complementação solicitada ao Comercial",
      "transition",
    ],
    ["crm.technical_scope.complemented", "Informações técnicas complementadas", "transition"],
    ["crm.technical_scope.ready", "Escopo técnico concluído", "transition"],
    ["crm.technical_scope.deadline_changed", "Prazos técnicos alterados", "transition"],
    ["crm.technical_scope.cancelled", "Solicitação técnica cancelada", "transition"],
    ["crm.technical_scope.first_response_overdue", "Primeira resposta técnica atrasada", "overdue"],
    ["crm.technical_scope.delivery_overdue", "Entrega do escopo técnico atrasada", "overdue"],
  ] as const
).map(([key, label, scheduling]) => ({
  key,
  label,
  description: "Ocorrência comprovada do pedido técnico, sem valores ou documentos comerciais.",
  entity: "deal_technical_scope_requests" as const,
  moduleKey: "crm" as const,
  scheduling,
  deadline: false as const,
}));

export const TECHNICAL_SCOPE_NOTIFICATION_FIELDS = [
  "id",
  "workspace_id",
  "deal_id",
  "quote_id",
  "proposal_id",
  "assigned_to",
  "owner_id",
  "created_by",
  "status",
  "urgent",
  "first_response_due_at",
  "delivery_due_at",
  "first_responded_at",
  "version",
  "occurrence_id",
  "event_key",
  "actor_id",
  "occurred_at",
  "deadline_kind",
  "deadline_at",
  "notification_purpose",
  "notification_target_id",
  "substitute_id",
  "created_at",
  "updated_at",
] as const;

export function isTechnicalScopeEvent(key: unknown): key is TechnicalScopeEventKey {
  return typeof key === "string" && (TECHNICAL_SCOPE_EVENT_KEYS as readonly string[]).includes(key);
}

/** Only neutral protected notifications and metadata branches are valid for this source. */
export function technicalScopeActionProblem(
  actions: readonly unknown[],
  key?: string | null,
  urgent = false,
): string | null {
  for (const value of actions) {
    if (!value || typeof value !== "object" || Array.isArray(value))
      return "Ação indisponível neste evento técnico.";
    const action = value as Record<string, unknown>;
    if (action.type === "send_notification") {
      if (
        !action.delivery ||
        action.user_id ||
        !Array.isArray(action.recipients) ||
        !action.recipients.length
      )
        return "Use o aviso protegido com canais explícitos e destinatários atuais do pedido.";
      if (
        action.recipients.some(
          (r: unknown) =>
            !r ||
            typeof r !== "object" ||
            Array.isArray(r) ||
            !["source_responsible", "source_creator", "technical_substitute"].includes(
              String((r as Record<string, unknown>).kind),
            ) ||
            Object.keys(r).some((k) => k !== "kind"),
        )
      )
        return "Escolha o responsável técnico, o Comercial solicitante ou o substituto vigente.";
      const delivery = action.delivery as Record<string, unknown>;
      if (delivery.followup)
        return "Os prazos do pedido técnico controlam os atrasos; a leitura do aviso não encerra a tarefa.";
      if (
        Array.isArray(delivery.channels) &&
        delivery.channels.includes("whatsapp") &&
        !urgent &&
        ![
          "crm.technical_scope.first_response_overdue",
          "crm.technical_scope.delivery_overdue",
        ].includes(key ?? "")
      )
        return "WhatsApp técnico é reservado a urgências ou atrasos; condicione o ramo à urgência do pedido.";
    } else if (action.type === "branch_if") {
      const requiresUrgent =
        Array.isArray(action.filters) &&
        action.filters.some(
          (f: unknown) =>
            f &&
            typeof f === "object" &&
            !Array.isArray(f) &&
            (f as Record<string, unknown>).field === "urgent" &&
            (f as Record<string, unknown>).op === "eq" &&
            (f as Record<string, unknown>).value === true,
        );
      for (const [branch, branchUrgent] of [
        ["then", urgent || requiresUrgent],
        ["else", urgent],
      ] as const) {
        if (!Array.isArray(action[branch])) return "Ramo técnico inválido.";
        const problem = technicalScopeActionProblem(action[branch] as unknown[], key, branchUrgent);
        if (problem) return problem;
      }
    } else return "Este evento técnico usa somente avisos protegidos e condições sobre metadados.";
  }
  return null;
}
