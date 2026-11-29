// Schemas Zod isolados para import por server functions.
// Extraído de workflows.functions.ts porque o split transform do TanStack
// remove helpers de module-scope do bundle onde createServerFn é chamado.
import { z } from "zod";
import { notificationDeliveryConfigSchema } from "@/lib/notifications/delivery-types";
import { notificationRecipientRulesSchema } from "@/lib/notification-recipients";
import { isWorkflowReadonlySource } from "./types";
import {
  getWorkflowNotificationEvent,
  notificationEventSelectionSchema,
  notificationEventActionProblem,
  notificationEventConfigurationProblem,
} from "./notification-events";

export const EntityEnum = z.enum([
  "leads",
  "contacts",
  "companies",
  "deals",
  "tickets",
  "ats_jobs",
  "ats_candidates",
  "ats_applications",
  "ats_interviews",
  "ats_offers",
  "projects",
  "project_tasks",
  "project_milestones",
  "contracts",
  "financial_entries",
  "bank_payments",
  "quotes",
  "proposals",
  "services",
  "recurring_plans",
  "subscription_invoices",
  "customer_invoices",
  "people",
  "people_documents",
  "hiring_preparation_requests",
  "hiring_fiscal_documents",
  "whatsapp_messages",
  "inbox_channel_occurrences",
  "deal_technical_scope_requests",
]);

const WritableTableEnum = z.enum([
  "leads",
  "contacts",
  "companies",
  "deals",
  "tickets",
  "ats_jobs",
  "ats_candidates",
  "ats_applications",
  "ats_interviews",
  "activities",
  "projects",
  "project_tasks",
  "project_milestones",
  "contracts",
  "financial_entries",
  "bank_payments",
  "quotes",
  "proposals",
  "services",
  "recurring_plans",
  "subscription_invoices",
  "customer_invoices",
]);

export const FilterSchema = z.object({
  field: z.string().min(1).max(100),
  op: z.enum(["eq", "neq", "in", "contains", "gt", "lt", "changed_to", "is_empty", "is_not_empty"]),
  value: z.unknown().optional(),
});

/** Profundidade máxima de agrupamento de condições (grupo dentro de grupo). */
export const MAX_CONDITION_DEPTH = 3;

type ConditionNode =
  | z.infer<typeof FilterSchema>
  | { logic: "and" | "or"; conditions: ConditionNode[] };

export const ConditionSchema: z.ZodType<ConditionNode> = z.lazy(() =>
  z.union([
    z.object({
      logic: z.enum(["and", "or"]),
      conditions: z.array(ConditionSchema).max(20),
    }),
    FilterSchema,
  ]),
);

function assertConditionDepth(nodes: unknown, depth = 1): void {
  if (depth > MAX_CONDITION_DEPTH)
    throw new Error("profundidade máxima de grupos de condições excedida");
  if (!Array.isArray(nodes)) return;
  for (const n of nodes) {
    if (n && typeof n === "object" && Array.isArray((n as { conditions?: unknown }).conditions)) {
      assertConditionDepth((n as { conditions: unknown[] }).conditions, depth + 1);
    }
  }
}

/** Lista de condições (aceita condições simples e grupos aninhados). */
export const ConditionListSchema = z
  .array(ConditionSchema)
  .max(20)
  .superRefine((val, ctx) => {
    try {
      assertConditionDepth(val);
    } catch (e) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: (e as Error).message });
    }
  });

export const EventEnum = z.enum(["created", "updated", "stage_changed"]);

export const TimeTriggerConfigSchema = z.object({
  kind: z.enum([
    "time_since_field",
    "no_activity_for",
    "stuck_in_stage_for",
    "field_unchanged_for",
  ]),
  field: z.string().max(100).optional(),
  amount: z.number().int().min(1).max(100_000),
  unit: z.enum(["minutes", "hours", "days"]),
  filters: ConditionListSchema.optional(),
});

export const TriggerSchema = z
  .object({
    event: EventEnum,
    notification_event: notificationEventSelectionSchema.optional(),
    filters: ConditionListSchema.default([]),
    reenroll: z
      .object({
        enabled: z.boolean(),
        events: z.array(EventEnum).max(3).optional(),
      })
      .optional(),
    goal_filters: ConditionListSchema.optional(),
    time_based: TimeTriggerConfigSchema.optional(),
  })
  .superRefine((trigger, ctx) => {
    if (trigger.notification_event && trigger.time_based)
      ctx.addIssue({
        code: "custom",
        path: ["time_based"],
        message: "O evento de negócio já possui seu próprio gatilho.",
      });
  });

type ActionInput = Record<string, unknown>;

export const SimpleActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("set_field"), field: z.string().min(1).max(100), value: z.unknown() }),
  z.object({
    type: z.literal("create_activity"),
    activity_type: z.string().max(50).optional(),
    subject: z.string().min(1).max(500),
    body: z.string().max(5000).optional(),
    due_in_days: z.number().int().min(0).max(365).optional(),
  }),
  z.object({
    type: z.literal("create_survey_activity"),
    source: z.enum(["survey_template", "prospecting_questionnaire"]),
    source_id: z.string().uuid(),
    subject: z.string().max(500).optional(),
    body: z.string().max(5000).optional(),
    due_in_days: z.number().int().min(0).max(365).optional(),
  }),
  z.object({
    type: z.literal("open_deal_dialog"),
    pipeline_id: z.string().uuid().optional(),
    stage_value: z.string().max(100).optional(),
    due_rule: z.enum(["last_business_day_of_month", "none"]).optional(),
    subject: z.string().max(500).optional(),
  }),
  z.object({ type: z.literal("assign_to"), user_id: z.string().uuid() }),
  z.object({ type: z.literal("rotate_assign"), rule_id: z.string().uuid() }),
  z.object({ type: z.literal("add_to_sequence"), sequence_id: z.string().uuid() }),
  z.object({
    type: z.literal("send_notification"),
    title: z.string().min(1).max(200),
    body: z.string().max(2000).optional(),
    user_id: z.union([z.string().uuid(), z.literal("").transform(() => undefined)]).optional(),
    recipients: notificationRecipientRulesSchema.optional(),
    delivery: notificationDeliveryConfigSchema.optional(),
  }),
  z.object({
    type: z.literal("webhook"),
    url: z.string().url().max(500),
    payload: z.record(z.string(), z.unknown()).optional(),
  }),
  z.object({
    type: z.literal("delay"),
    amount: z.number().int().min(1).max(10080),
    unit: z.enum(["minutes", "hours", "days"]),
  }),
  z.object({
    type: z.literal("create_ats_job"),
    title: z.string().min(1).max(200),
    department: z.string().max(100).optional(),
    headcount: z.number().int().min(1).max(50).optional(),
    hiring_manager_id: z.string().uuid().optional(),
    recruiter_id: z.string().uuid().optional(),
    notify_user_id: z.string().uuid().optional(),
  }),
  z.object({
    type: z.literal("advance_ats_application_stage"),
    stage_value: z.string().min(1).max(100),
  }),
  z.object({
    type: z.literal("create_ats_candidate"),
    full_name: z.string().min(1).max(200),
    email: z.string().max(200).optional(),
    phone: z.string().max(50).optional(),
    source: z.string().max(50).optional(),
  }),
  z.object({
    type: z.literal("assign_recruiter"),
    user_id: z.string().uuid(),
    target: z.enum(["auto", "job", "candidate", "application", "interview"]).optional(),
  }),
  // Fase 1 — Criar entidade
  z.object({
    type: z.literal("create_lead"),
    first_name: z.string().min(1).max(120),
    job_title: z.string().max(2000).optional(),
    last_name: z.string().max(120).optional(),
    email: z.string().max(200).optional(),
    phone: z.string().max(50).optional(),
    company_name: z.string().max(200).optional(),
    source: z.string().max(80).optional(),
    owner_id: z.string().uuid().optional(),
    extra_fields: z.record(z.string(), z.unknown()).optional(),
  }),
  z.object({
    type: z.literal("create_contact"),
    first_name: z.string().min(1).max(120),
    last_name: z.string().max(120).optional(),
    email: z.string().max(200).optional(),
    phone: z.string().max(50).optional(),
    job_title: z.string().max(120).optional(),
    company_name: z.string().max(200).optional(),
    owner_id: z.string().uuid().optional(),
    extra_fields: z.record(z.string(), z.unknown()).optional(),
  }),
  z.object({
    type: z.literal("create_company"),
    name: z.string().min(1).max(200),
    domain: z.string().max(200).optional(),
    industry: z.string().max(120).optional(),
    owner_id: z.string().uuid().optional(),
    extra_fields: z.record(z.string(), z.unknown()).optional(),
  }),
  z.object({
    type: z.literal("create_deal"),
    name: z.string().min(1).max(200),
    value: z.number().nonnegative().optional(),
    currency: z.string().max(10).optional(),
    pipeline_id: z.string().uuid().optional(),
    stage_id: z.string().uuid().optional(),
    owner_id: z.string().uuid().optional(),
    extra_fields: z.record(z.string(), z.unknown()).optional(),
  }),
  z.object({
    type: z.literal("create_ticket"),
    subject: z.string().min(1).max(300),
    description: z.string().max(5000).optional(),
    priority: z.enum(["low", "normal", "high", "urgent"]).optional(),
    pipeline_id: z.string().uuid().optional(),
    assignee_id: z.string().uuid().optional(),
    extra_fields: z.record(z.string(), z.unknown()).optional(),
  }),
  z.object({
    type: z.literal("create_task"),
    subject: z.string().min(1).max(300),
    body: z.string().max(5000).optional(),
    due_in_days: z.number().int().min(0).max(365).optional(),
    assignee_id: z.string().uuid().optional(),
    extra_fields: z.record(z.string(), z.unknown()).optional(),
  }),

  // Fase 2 — CRM avançado
  z.object({
    type: z.literal("copy_field_from_association"),
    association: z.string().min(1).max(60),
    source_field: z.string().min(1).max(100),
    target_field: z.string().min(1).max(100),
  }),
  z.object({
    type: z.literal("associate_records"),
    association: z.string().min(1).max(60),
    target_id: z.string().min(1).max(200),
  }),
  z.object({
    type: z.literal("disassociate_records"),
    association: z.string().min(1).max(60),
  }),
  z.object({
    type: z.literal("clear_field"),
    field: z.string().min(1).max(100),
  }),
  z.object({
    type: z.literal("increment_field"),
    field: z.string().min(1).max(100),
    amount: z.number().int().min(-1_000_000).max(1_000_000),
  }),
  z.object({
    type: z.literal("send_email"),
    template_id: z.string().uuid().optional(),
    subject: z.string().min(1).max(300),
    body: z.string().min(1).max(20_000),
    to_field: z.string().max(100).optional(),
  }),
  z.object({
    type: z.literal("sdr_agent"),
    mode: z.enum(["on", "off"]),
    playbook_id: z.string().uuid().optional(),
  }),
  z.object({
    type: z.literal("share_booking_link"),
    booking_page_id: z.union([z.string().uuid(), z.literal("")]),
  }),
  z.object({
    type: z.literal("share_material"),
    material_id: z.union([z.string().uuid(), z.literal("")]),
  }),
  z.object({
    type: z.literal("linkedin_task"),
    note: z.string().min(1).max(1000),
    due_in_days: z.number().int().min(0).max(60).optional(),
  }),
  z.object({
    type: z.literal("handoff"),
    user_id: z.string().uuid().optional(),
    reason: z.string().min(1).max(500),
  }),
  z.object({
    type: z.literal("send_whatsapp"),
    template_name: z.string().max(200).optional(),
    template_language: z.string().max(10).optional(),
    template_variables: z.array(z.string().max(1000)).max(20).optional(),
    body: z.string().max(4000).optional(),
    to_field: z.string().max(100).optional(),
  }),
  z.object({
    type: z.literal("delay_until_date"),
    field: z.string().min(1).max(100),
    offset_amount: z.number().int().min(-100_000).max(100_000).optional(),
    offset_unit: z.enum(["minutes", "hours", "days"]).optional(),
  }),
  // Fase 5 — Utilitários avançados
  z.object({
    type: z.literal("format_data"),
    op: z.enum([
      "upper",
      "lower",
      "trim",
      "date_add",
      "date_format",
      "number_round",
      "template_string",
    ]),
    source_field: z.string().max(100).optional(),
    target_var: z
      .string()
      .min(1)
      .max(60)
      .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, "nome inválido"),
    template: z.string().max(4000).optional(),
    format: z.string().max(60).optional(),
    amount: z.number().min(-1_000_000).max(1_000_000).optional(),
    unit: z.enum(["minutes", "hours", "days"]).optional(),
  }),
  z.object({
    type: z.literal("send_slack"),
    channel: z.string().max(60).optional(),
    text: z.string().min(1).max(4000),
  }),
  z.object({
    type: z.literal("send_teams"),
    webhook_url: z.string().url().max(500),
    title: z.string().max(200).optional(),
    text: z.string().min(1).max(4000),
  }),
  z.object({
    type: z.literal("approval_step"),
    title: z.string().min(1).max(200),
    note: z.string().max(2000).optional(),
    approver_user_id: z.string().uuid().optional(),
    halt_on_reject: z.boolean().optional(),
  }),
  // Ações genéricas cross-módulo — funcionam sobre qualquer tabela da whitelist.
  z.object({
    type: z.literal("create_record"),
    table: WritableTableEnum,
    values: z.record(z.string(), z.unknown()),
    /** Se omitido, usa ctx.ownerId no campo owner_id (quando a tabela tem). */
    owner_id: z.string().uuid().optional(),
  }),
  z.object({
    type: z.literal("update_record"),
    table: WritableTableEnum,
    /** ID do registro alvo. Aceita tokens (ex: "{{id}}" no próprio registro). */
    target_id: z.string().min(1).max(200),
    values: z.record(z.string(), z.unknown()),
  }),
  z.object({
    type: z.literal("delete_record"),
    table: WritableTableEnum,
    target_id: z.string().min(1).max(200),
  }),
  z.object({ type: z.literal("open_contract_draft") }),
  z.object({
    type: z.literal("create_contract_from_deal"),
    role: z.enum(["provider", "client"]).optional(),
    document_kind: z.enum(["contract", "amendment", "purchase"]).optional(),
    title: z.string().max(300).optional(),
    status: z.string().max(40).optional(),
    starts_at: z.string().max(100).optional(),
    template_id: z.string().uuid().optional(),
    copy_line_items: z.boolean().optional(),
    skip_if_exists: z.boolean().optional(),
  }),
  z.object({ type: z.literal("ensure_deal_delivery") }),
  // Contratação e desligamento — Fase 1
  z.object({
    type: z.literal("create_person_from_candidate"),
    access_model_id: z.string().uuid().optional(),
    entity_id: z.string().uuid().optional(),
    ends_at: z.string().optional(),
    reason: z.string().max(2000).optional(),
    employment_type: z.enum(["pj", "clt", "contractor", "intern", "other"]).optional(),
    department: z.string().max(80).optional(),
    role_title: z.string().max(200).optional(),
    hire_date: z.string().max(100).optional(),
    monthly_cost: z.string().max(100).optional(),
    cost_hour: z.string().max(100).optional(),
  }),
  z.object({
    type: z.literal("create_contract_document"),
    kind: z.enum(["client", "provider"]).optional(),
    person_id: z.string().max(200).optional(),
    title: z.string().max(300).optional(),
    starts_at: z.string().max(100).optional(),
    monthly_value: z.string().max(100).optional(),
    template_id: z.string().uuid().optional(),
    status: z.string().max(40).optional(),
    skip_if_exists: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("create_allocation"),
    person_id: z.string().max(200).optional(),
    project_id: z.string().max(200).optional(),
    role_title: z.string().max(200).optional(),
    allocation_pct: z.string().max(100).optional(),
    billable_rate: z.string().max(100).optional(),
    cost_rate: z.string().max(100).optional(),
    starts_at: z.string().max(100).optional(),
  }),
  z.object({
    type: z.literal("create_payable_schedule"),
    person_id: z.string().max(200).optional(),
    amount: z.string().min(1).max(100),
    description: z.string().max(300).optional(),
    installments: z.number().int().min(1).max(24).optional(),
    day_of_month: z.number().int().min(1).max(28).optional(),
    starts_at: z.string().max(100).optional(),
  }),
  z.object({
    type: z.literal("create_receivable_invoice"),
    amount: z.string().min(1).max(100),
    description: z.string().max(300).optional(),
    company_id: z.string().max(200).optional(),
    due_in_days: z.number().int().min(0).max(365).optional(),
  }),
  z.object({
    type: z.literal("provision_workspace_user"),
    email: z.string().max(300).optional(),
    role: z.enum(["admin", "manager", "member"]).optional(),
    permission_set_id: z.string().uuid(),
  }),
  z.object({ type: z.literal("terminate_contracts"), person_id: z.string().max(200).optional() }),
  z.object({ type: z.literal("close_allocations"), person_id: z.string().max(200).optional() }),
  z.object({ type: z.literal("revoke_access"), person_id: z.string().max(200).optional() }),
  z.object({
    type: z.literal("cancel_payable_schedules"),
    person_id: z.string().max(200).optional(),
  }),
  z.object({
    type: z.literal("disconnect_integrations"),
    person_id: z.string().max(200).optional(),
  }),
  z.object({
    type: z.literal("transfer_portfolio"),
    person_id: z.string().max(200).optional(),
    to_user_id: z.string().max(200).optional(),
  }),
]);

const MAX_BRANCH_DEPTH = 3;

export function parseActionsAtDepth(input: unknown, depth: number): ActionInput[] {
  if (!Array.isArray(input)) throw new Error("actions deve ser um array");
  if (input.length > 20) throw new Error("máximo 20 ações por ramo");
  return input.map((raw) => parseActionAtDepth(raw, depth));
}

export function parseActionAtDepth(raw: unknown, depth: number): ActionInput {
  if (raw && typeof raw === "object") {
    const src = raw as ActionInput;
    if (src.type === "branch_if") {
      if (depth >= MAX_BRANCH_DEPTH) throw new Error("profundidade máxima de branch_if excedida");
      const filters = ConditionListSchema.parse(src.filters ?? []);
      const thenActions = parseActionsAtDepth(src.then ?? [], depth + 1);
      const elseActions = parseActionsAtDepth(src.else ?? [], depth + 1);
      return { type: "branch_if", filters, then: thenActions, else: elseActions };
    }
    if (src.type === "wait_for_reply") {
      if (depth >= MAX_BRANCH_DEPTH) throw new Error("profundidade máxima excedida");
      const base = z
        .object({
          channels: z
            .array(z.enum(["whatsapp", "email"]))
            .min(1)
            .max(2),
          timeout_amount: z.number().int().min(1).max(720),
          timeout_unit: z.enum(["hours", "days"]),
        })
        .parse(src);
      return {
        type: "wait_for_reply",
        ...base,
        then: parseActionsAtDepth(src.then ?? [], depth + 1),
        else: parseActionsAtDepth(src.else ?? [], depth + 1),
      };
    }
    if (src.type === "switch_by_value") {
      if (depth >= MAX_BRANCH_DEPTH) throw new Error("profundidade máxima excedida");
      const field = z.string().min(1).max(100).parse(src.field);
      const rawCases = Array.isArray(src.cases) ? src.cases : [];
      if (rawCases.length > 20) throw new Error("máximo 20 cases");
      const cases = rawCases.map((c) => {
        const co = (c ?? {}) as ActionInput;
        return {
          label: typeof co.label === "string" ? co.label : undefined,
          value: co.value,
          actions: parseActionsAtDepth(co.actions ?? [], depth + 1),
        };
      });
      const def = parseActionsAtDepth(src.default ?? [], depth + 1);
      const match = src.match === "all" ? ("all" as const) : ("any" as const);
      return { type: "switch_by_value", field, match, cases, default: def };
    }
    if (src.type === "parallel") {
      if (depth >= MAX_BRANCH_DEPTH) throw new Error("profundidade máxima excedida");
      const rawBranches = Array.isArray(src.branches) ? src.branches : [];
      if (rawBranches.length < 2 || rawBranches.length > 5)
        throw new Error("Caminhos em paralelo precisam de 2 a 5 caminhos.");
      const join = z.enum(["all", "any"]).parse(src.join ?? "all");
      const branches = rawBranches.map((b) => {
        const bo = (b ?? {}) as ActionInput;
        return {
          label: typeof bo.label === "string" ? bo.label.slice(0, 80) : undefined,
          actions: parseActionsAtDepth(bo.actions ?? [], depth + 1),
        };
      });
      return { type: "parallel", join, branches };
    }
    if (src.type === "branch_multi") {
      if (depth >= MAX_BRANCH_DEPTH) throw new Error("profundidade máxima excedida");
      const rawBranches = Array.isArray(src.branches) ? src.branches : [];
      if (rawBranches.length > 10) throw new Error("máximo 10 branches");
      const branches = rawBranches.map((b) => {
        const bo = (b ?? {}) as ActionInput;
        return {
          label: typeof bo.label === "string" ? bo.label : undefined,
          filters: ConditionListSchema.parse(bo.filters ?? []),
          actions: parseActionsAtDepth(bo.actions ?? [], depth + 1),
        };
      });
      const elseActions = parseActionsAtDepth(src.else ?? [], depth + 1);
      return { type: "branch_multi", branches, else: elseActions };
    }
  }
  return SimpleActionSchema.parse(raw) as unknown as ActionInput;
}

export const SaveSchema = z
  .object({
    id: z.string().uuid().optional(),
    name: z.string().min(1).max(120),
    entity: EntityEnum,
    enabled: z.boolean(),
    trigger: TriggerSchema,
    actions: z
      .array(z.unknown())
      .min(1)
      .max(20)
      .transform((arr, ctx) => {
        try {
          return parseActionsAtDepth(arr, 0);
        } catch (error) {
          ctx.addIssue({
            code: "custom",
            fatal: true,
            message: error instanceof Error ? error.message : "Ação inválida.",
          });
          return z.NEVER;
        }
      }),
  })
  .superRefine((workflow, ctx) => {
    const actionProblem =
      notificationEventActionProblem(workflow.trigger.notification_event?.key, workflow.actions) ??
      notificationEventConfigurationProblem(workflow.trigger.notification_event?.key, workflow);
    if (actionProblem) ctx.addIssue({ code: "custom", path: ["actions"], message: actionProblem });
    if (isWorkflowReadonlySource(workflow.entity) && !workflow.trigger.notification_event)
      ctx.addIssue({
        code: "custom",
        path: ["trigger", "notification_event"],
        message: "Esta origem somente aceita eventos de negócio comprovados.",
      });
    if (
      workflow.trigger.notification_event &&
      getWorkflowNotificationEvent(workflow.trigger.notification_event.key)?.entity !==
        workflow.entity
    )
      ctx.addIssue({
        code: "custom",
        path: ["trigger", "notification_event", "key"],
        message: "O evento não pertence à entidade deste workflow.",
      });
  });
