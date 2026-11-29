import { INBOX_CHANNEL_RUNTIME_READY, INBOX_OCCURRENCE_FIELDS } from "./inbox-channel-events";
import { TECHNICAL_SCOPE_NOTIFICATION_FIELDS } from "./technical-scope-events";
import type { NotificationDeliveryConfig } from "@/lib/notifications/delivery-types";
import type { NotificationRecipientRule } from "@/lib/notification-recipients";
import type { WorkflowNotificationEventSelection } from "./notification-events";

export type WorkflowEntity =
  | "leads"
  | "contacts"
  | "companies"
  | "deals"
  | "tickets"
  | "ats_jobs"
  | "ats_candidates"
  | "ats_applications"
  | "ats_interviews"
  | "ats_offers"
  // Cross-módulo (Fase workflows-erp)
  | "projects"
  | "project_tasks"
  | "project_milestones"
  | "contracts"
  | "financial_entries"
  | "bank_payments"
  | "quotes"
  | "proposals"
  | "services"
  | "recurring_plans"
  | "subscription_invoices"
  | "customer_invoices"
  // Contratação e desligamento (Fase 4)
  | "people"
  | "people_documents"
  | "hiring_preparation_requests"
  | "hiring_fiscal_documents"
  | "whatsapp_messages"
  | "inbox_channel_occurrences"
  | "deal_technical_scope_requests";

/** Named occurrences can read these sources; generic actions cannot mutate them. */
export const WORKFLOW_READONLY_SOURCE_TABLES = [
  "ats_offers",
  "people_documents",
  "hiring_preparation_requests",
  "hiring_fiscal_documents",
  "whatsapp_messages",
  "inbox_channel_occurrences",
  "deal_technical_scope_requests",
] as const;

export function isWorkflowReadonlySource(table: string): boolean {
  return (WORKFLOW_READONLY_SOURCE_TABLES as readonly string[]).includes(table);
}

/**
 * Tabelas permitidas em ações genéricas create_record / update_record / delete_record.
 * Precisa bater 1:1 com as policies RLS e triggers do engine.
 */
export const WORKFLOW_WRITABLE_TABLES = [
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
] as const;
export type WorkflowWritableTable = (typeof WORKFLOW_WRITABLE_TABLES)[number];

export type WorkflowEventType = "created" | "updated" | "stage_changed";

export type FilterOp =
  | "eq"
  | "neq"
  | "in"
  | "contains"
  | "gt"
  | "lt"
  | "changed_to"
  | "is_empty"
  | "is_not_empty";

export interface WorkflowFilter {
  field: string;
  op: FilterOp;
  value?: unknown;
  /**
   * Só para campos de lista (`line_items.*`): a condição vale quando qualquer
   * item atende (`any`, padrão) ou quando todos atendem (`all`).
   */
  match?: "any" | "all";
}

/** Grupo de condições combinadas com E/OU (agrupamento aninhado, estilo HubSpot). */
export interface WorkflowFilterGroup {
  logic: "and" | "or";
  conditions: WorkflowCondition[];
}

/** Nó de condição: uma condição simples ou um grupo aninhado. */
export type WorkflowCondition = WorkflowFilter | WorkflowFilterGroup;

export function isFilterGroup(node: WorkflowCondition): node is WorkflowFilterGroup {
  return (
    typeof node === "object" &&
    node !== null &&
    Array.isArray((node as WorkflowFilterGroup).conditions)
  );
}

export type TimeTriggerKind =
  | "time_since_field"
  | "no_activity_for"
  | "stuck_in_stage_for"
  | "field_unchanged_for";

export interface TimeTriggerConfig {
  kind: TimeTriggerKind;
  /** Campo de referência (data). Para no_activity_for usa-se `updated_at` por padrão. */
  field?: string;
  amount: number;
  unit: "minutes" | "hours" | "days";
  /** Filtros aplicados na varredura para restringir os registros elegíveis. */
  filters?: WorkflowCondition[];
}

export interface WorkflowTrigger {
  event: WorkflowEventType;
  /** Canonical business event, proven in the database; separate from generic CRUD triggers. */
  notification_event?: WorkflowNotificationEventSelection;
  filters?: WorkflowCondition[];
  reenroll?: {
    enabled: boolean;
    events?: WorkflowEventType[];
  };
  /** Fase 3 — critérios de meta. Se todos passarem no processamento do evento,
   *  o registro sai do workflow sem executar novas ações. */
  goal_filters?: WorkflowCondition[];
  /** Fase 5c — quando presente, o workflow é disparado pelo cron temporal
   *  (não por eventos CRUD). Gera evento sintético do tipo `event`. */
  time_based?: TimeTriggerConfig;
}

export interface SwitchCase {
  label?: string;
  value: unknown;
  actions: WorkflowAction[];
}

export interface MultiBranch {
  label?: string;
  filters: WorkflowCondition[];
  actions: WorkflowAction[];
}

export type WorkflowAction =
  | { type: "set_field"; field: string; value: unknown }
  | { type: "set_substatus"; substatus_id: string }
  | {
      type: "create_activity";
      activity_type?: string;
      subject: string;
      body?: string;
      due_in_days?: number;
    }
  | {
      /** Cria uma atividade de pesquisa pendente (aba Pesquisas) para ser respondida. */
      type: "create_survey_activity";
      source: "survey_template" | "prospecting_questionnaire";
      source_id: string;
      subject?: string;
      body?: string;
      due_in_days?: number;
    }
  | {
      /**
       * Registra uma intenção pendente para abrir, na tela do registro, o modal
       * de criação de oportunidade (negócio) já pré-preenchido. Não cria o
       * negócio automaticamente — a confirmação é sempre do usuário.
       */
      type: "open_deal_dialog";
      pipeline_id?: string;
      stage_value?: string;
      /** Regra da data de previsão de fechamento sugerida no modal. */
      due_rule?: "last_business_day_of_month" | "none";
      subject?: string;
    }
  | { type: "assign_to"; user_id: string }
  | { type: "rotate_assign"; rule_id: string }
  | { type: "add_to_sequence"; sequence_id: string }
  | {
      type: "send_notification";
      title: string;
      body?: string;
      /** Legacy explicit recipient; preserved for saved workflows. */
      user_id?: string;
      /** Explicit rules take precedence over the legacy recipient/default. */
      recipients?: NotificationRecipientRule[];
      /** Explicit multichannel delivery; absent keeps the legacy in-app-only path. */
      delivery?: NotificationDeliveryConfig;
    }
  | { type: "webhook"; url: string; payload?: Record<string, unknown> }
  | { type: "delay"; amount: number; unit: "minutes" | "hours" | "days" }
  | {
      type: "branch_if";
      filters: WorkflowCondition[];
      then: WorkflowAction[];
      else: WorkflowAction[];
    }
  // Prospecção multicanal: aguarda resposta real (WhatsApp/e-mail) com prazo.
  // `then` = respondeu; `else` = prazo esgotado sem resposta.
  | {
      type: "wait_for_reply";
      channels: ("whatsapp" | "email")[];
      timeout_amount: number;
      timeout_unit: "hours" | "days";
      then: WorkflowAction[];
      else: WorkflowAction[];
    }
  // Liga ou desliga o agente SDR (versão publicada) na conversa de WhatsApp do registro.
  | { type: "sdr_agent"; mode: "on" | "off"; playbook_id?: string }
  // Entrega a conversa para uma pessoa: pausa o agente, define responsável e avisa.
  | { type: "handoff"; user_id?: string; reason: string }
  // Caminhos em paralelo: cada caminho segue sozinho (inclusive com esperas);
  // "all" continua quando todos terminam, "any" quando o primeiro termina e
  // cancela os demais.
  | {
      type: "parallel";
      join: "all" | "any";
      branches: { label?: string; actions: WorkflowAction[] }[];
    }
  // Prepara o link da página de agendamento do workspace em {{vars.booking_url}}.
  | { type: "share_booking_link"; booking_page_id: string }
  // Prepara o link de um material APROVADO em {{vars.material_url}} / {{vars.material_title}}.
  | { type: "share_material"; material_id: string }
  | { type: "linkedin_task"; note: string; due_in_days?: number }
  | {
      type: "create_ats_job";
      title: string;
      department?: string;
      headcount?: number;
      hiring_manager_id?: string;
      recruiter_id?: string;
      notify_user_id?: string;
    }
  | {
      type: "advance_ats_application_stage";
      stage_value: string;
    }
  | {
      type: "create_ats_candidate";
      full_name: string;
      email?: string;
      phone?: string;
      source?: string;
    }
  | {
      type: "assign_recruiter";
      user_id: string;
      target?: "auto" | "job" | "candidate" | "application" | "interview";
    }
  // Fase 1 — Criar entidade
  | {
      type: "create_lead";
      first_name: string;
      job_title?: string;
      last_name?: string;
      email?: string;
      phone?: string;
      company_name?: string;
      source?: string;
      owner_id?: string;
      extra_fields?: Record<string, unknown>;
    }
  | {
      type: "create_contact";
      first_name: string;
      last_name?: string;
      email?: string;
      phone?: string;
      job_title?: string;
      company_name?: string;
      owner_id?: string;
      extra_fields?: Record<string, unknown>;
    }
  | {
      type: "create_company";
      name: string;
      domain?: string;
      industry?: string;
      owner_id?: string;
      extra_fields?: Record<string, unknown>;
    }
  | {
      type: "create_deal";
      name: string;
      value?: number;
      currency?: string;
      pipeline_id?: string;
      stage_id?: string;
      owner_id?: string;
      extra_fields?: Record<string, unknown>;
    }
  | {
      type: "create_ticket";
      subject: string;
      description?: string;
      priority?: string;
      pipeline_id?: string;
      assignee_id?: string;
      extra_fields?: Record<string, unknown>;
    }
  | {
      type: "create_task";
      subject: string;
      body?: string;
      due_in_days?: number;
      assignee_id?: string;
      extra_fields?: Record<string, unknown>;
    }

  // Fase 2 — CRM avançado
  | {
      type: "copy_field_from_association";
      association: string; // chave em ENTITY_ASSOCIATIONS
      source_field: string;
      target_field: string;
    }
  | {
      type: "associate_records";
      association: string;
      target_id: string; // uuid ou {{token}}
    }
  | {
      type: "disassociate_records";
      association: string;
    }
  | { type: "clear_field"; field: string }
  | { type: "increment_field"; field: string; amount: number }
  | {
      type: "send_email";
      template_id?: string;
      subject: string;
      body: string;
      to_field?: string; // default: "email"
    }
  | {
      type: "send_whatsapp";
      template_name?: string;
      /** Idioma do modelo aprovado (ex.: pt_BR). */
      template_language?: string;
      /** Valores das variáveis do corpo do modelo, na ordem {{1}}, {{2}}… (aceita tokens). */
      template_variables?: string[];
      body?: string;
      to_field?: string; // default: "phone"
    }
  // Fase 3 — Fluxo avançado
  | {
      type: "switch_by_value";
      field: string;
      /** Só para campos `line_items.*`: qualquer item ou todos. Default: "any". */
      match?: "any" | "all";
      cases: SwitchCase[];
      default: WorkflowAction[];
    }
  | {
      type: "branch_multi";
      branches: MultiBranch[];
      else: WorkflowAction[];
    }
  | {
      type: "delay_until_date";
      field: string; // campo tipo data no registro
      offset_amount?: number; // pode ser negativo
      offset_unit?: "minutes" | "hours" | "days";
    }
  // Fase 5 — Utilitários avançados
  | {
      type: "format_data";
      op:
        | "upper"
        | "lower"
        | "trim"
        | "date_add"
        | "date_format"
        | "number_round"
        | "template_string";
      /** Campo do registro para ler o valor de entrada (ex: "name" ou "created_at"). Ignorado quando op=template_string. */
      source_field?: string;
      /** Nome da variável do run onde o resultado é armazenado (acessível via {{vars.NAME}}). */
      target_var: string;
      /** Para template_string: template com tokens {{field}} / {{vars.X}}. */
      template?: string;
      /** Para date_format. Ex: "yyyy-MM-dd" ou "dd/MM/yyyy HH:mm". */
      format?: string;
      /** Para date_add / number_round: quantidade / precisão. */
      amount?: number;
      /** Para date_add. */
      unit?: "minutes" | "hours" | "days";
    }
  | {
      type: "send_slack";
      /** Canal legado preservado; overrides bloqueiam o envio por Incoming Webhook. */
      channel?: string;
      /** Texto legado preservado para revisão; transporte usa modelo neutro protegido. */
      text: string;
    }
  | {
      type: "send_teams";
      /** Incoming webhook URL do Teams (configurável por ação; fica no workflow). */
      webhook_url: string;
      title?: string;
      text: string;
    }
  // Fase 5b — Aprovações
  | {
      type: "approval_step";
      /** Título da aprovação exibido para o aprovador. Aceita tokens. */
      title: string;
      /** Nota/contexto para o aprovador. Aceita tokens. */
      note?: string;
      /** Usuário responsável pela decisão. Se vazio, usa o owner do workflow. */
      approver_user_id?: string;
      /** Se true, ao rejeitar interrompe a run com erro; se false, apenas ignora o restante. */
      halt_on_reject?: boolean;
    }
  // Ações genéricas cross-módulo
  | {
      type: "create_record";
      table: WorkflowWritableTable;
      values: Record<string, unknown>;
      owner_id?: string;
    }
  | {
      type: "update_record";
      table: WorkflowWritableTable;
      target_id: string;
      values: Record<string, unknown>;
    }
  | {
      type: "delete_record";
      table: WorkflowWritableTable;
      target_id: string;
    }
  // ACEITE-MINUTA: abre a minuta da proposta aceita para o aprovador jurídico.
  | { type: "open_contract_draft" }
  // Contratos — criação a partir do negócio (configurada pelo usuário no workflow)
  | {
      type: "create_contract_from_deal";
      /** Papel do contrato: prestação (provider) ou compra (client). */
      role?: "provider" | "client";
      /** contract | amendment | purchase. Padrão: contract. */
      document_kind?: string;
      /** Título do contrato. Aceita tokens. Padrão: "Contrato — {nome do negócio}". */
      title?: string;
      /** Situação inicial. Padrão: draft. */
      status?: string;
      /** Início da vigência. Aceita tokens/data ISO. */
      starts_at?: string;
      /** Modelo de contrato usado para preencher o corpo. */
      template_id?: string;
      /** Copiar itens de linha do negócio como serviços do contrato. Padrão: true. */
      copy_line_items?: boolean;
      /** Não recriar se o negócio já tem contrato do mesmo tipo. Padrão: true. */
      skip_if_exists?: boolean;
      /**
       * Demais campos do contrato (valores, moeda, pagamento, vigência…).
       * Aceitam tokens do negócio; resolvidos e convertidos na execução.
       */
      extra_fields?: Record<string, unknown>;
    }
  // Projetos — criar ou vincular a entrega do negócio ganho (política do workspace)
  | {
      type: "ensure_deal_delivery";
    }
  // Contratação e desligamento — Fase 1 (valores aceitam tokens)
  | {
      type: "create_person_from_candidate";
      access_model_id?: string;
      entity_id?: string;
      ends_at?: string;
      reason?: string;
      employment_type?: "pj" | "clt" | "contractor" | "intern" | "other";
      /** Área: Comercial, Técnica, RH, Financeiro, Administrativo… */
      department?: string;
      role_title?: string;
      hire_date?: string;
      monthly_cost?: string;
      cost_hour?: string;
    }
  | {
      type: "create_contract_document";
      /** client = compra (contratamos a PJ); provider = prestação. Padrão: client. */
      kind?: "client" | "provider";
      person_id?: string;
      title?: string;
      starts_at?: string;
      monthly_value?: string;
      template_id?: string;
      status?: string;
      skip_if_exists?: boolean;
    }
  | {
      type: "create_allocation";
      person_id?: string;
      project_id?: string;
      role_title?: string;
      allocation_pct?: string;
      billable_rate?: string;
      cost_rate?: string;
      starts_at?: string;
    }
  | {
      type: "create_payable_schedule";
      person_id?: string;
      amount: string;
      description?: string;
      installments?: number;
      day_of_month?: number;
      starts_at?: string;
    }
  | {
      type: "create_receivable_invoice";
      amount: string;
      description?: string;
      company_id?: string;
      due_in_days?: number;
    }
  | {
      type: "provision_workspace_user";
      email?: string;
      role?: "admin" | "manager" | "member";
      permission_set_id: string;
    }
  // Desligamento — Fase 4 (atuam na pessoa do gatilho ou de {{vars.contratacao.person_id}})
  | { type: "terminate_contracts"; person_id?: string }
  | { type: "close_allocations"; person_id?: string }
  | { type: "revoke_access"; person_id?: string }
  | { type: "cancel_payable_schedules"; person_id?: string }
  | { type: "disconnect_integrations"; person_id?: string }
  | { type: "transfer_portfolio"; person_id?: string; to_user_id?: string };

export type WorkflowActionType = WorkflowAction["type"];

export const ENTITY_LABELS: Record<WorkflowEntity, string> = {
  leads: "Leads",
  contacts: "Contatos",
  companies: "Empresas",
  deals: "Negócios",
  tickets: "Tickets",
  ats_jobs: "Vagas (ATS)",
  ats_candidates: "Candidatos (ATS)",
  ats_applications: "Aplicações (ATS)",
  ats_interviews: "Entrevistas (ATS)",
  ats_offers: "Ofertas (ATS)",
  projects: "Projetos",
  project_tasks: "Tarefas de projeto",
  project_milestones: "Marcos de projeto",
  contracts: "Contratos",
  financial_entries: "Lançamentos financeiros",
  bank_payments: "Pagamentos bancários",
  quotes: "Cotações",
  proposals: "Propostas",
  services: "Serviços",
  recurring_plans: "Planos recorrentes",
  subscription_invoices: "Faturas de assinatura",
  customer_invoices: "Faturas de clientes",
  people: "Pessoas (TechPeople)",
  people_documents: "Documentos de pessoas",
  hiring_preparation_requests: "Solicitações profissionais de preparação",
  hiring_fiscal_documents: "Documentos fiscais de contratação",
  whatsapp_messages: "Mensagens de WhatsApp (Inbox)",
  inbox_channel_occurrences: "Atendimento multicanal (Inbox)",
  deal_technical_scope_requests: "Solicitações de escopo técnico",
};

// Grupos por módulo (para dropdown do builder).
export const ENTITY_GROUPS: Array<{ label: string; entities: WorkflowEntity[] }> = [
  {
    label: "Vendas",
    entities: [
      "leads",
      "contacts",
      "companies",
      "deals",
      "quotes",
      "proposals",
      "deal_technical_scope_requests",
    ],
  },
  {
    label: "Atendimento",
    entities: [
      "tickets",
      "whatsapp_messages",
      ...(INBOX_CHANNEL_RUNTIME_READY ? ["inbox_channel_occurrences" as const] : []),
    ],
  },
  {
    label: "Recrutamento",
    entities: ["ats_jobs", "ats_candidates", "ats_applications", "ats_interviews", "ats_offers"],
  },
  { label: "Pessoas", entities: ["people", "people_documents", "hiring_preparation_requests"] },
  { label: "Projetos", entities: ["projects", "project_tasks", "project_milestones"] },
  { label: "Contratos e catálogo", entities: ["contracts", "services"] },
  {
    label: "Financeiro",
    entities: [
      "financial_entries",
      "hiring_fiscal_documents",
      "bank_payments",
      "customer_invoices",
      "subscription_invoices",
      "recurring_plans",
    ],
  },
];

export const EVENT_LABELS: Record<WorkflowEventType, string> = {
  created: "Quando for criado",
  updated: "Quando for atualizado",
  stage_changed: "Quando mudar de etapa",
};

export const ACTION_LABELS: Record<WorkflowActionType, string> = {
  set_field: "Atualizar campo",
  set_substatus: "Atualizar substatus",
  create_activity: "Criar atividade",
  create_survey_activity: "Criar pesquisa (atividade)",
  open_deal_dialog: "Abrir criação de oportunidade",
  assign_to: "Atribuir a usuário",
  rotate_assign: "Distribuir via regra (rotação)",
  add_to_sequence: "Adicionar a sequência",
  send_notification: "Enviar notificação",
  webhook: "Disparar webhook",
  delay: "Esperar (delay)",
  branch_if: "Se / Então / Senão",
  create_ats_job: "Abrir vaga no ATS (rascunho)",
  advance_ats_application_stage: "Mover aplicação para etapa (ATS)",
  create_ats_candidate: "Criar candidato (ATS)",
  assign_recruiter: "Atribuir recrutador (ATS)",
  create_lead: "Criar lead",
  create_contact: "Criar contato",
  create_company: "Criar empresa",
  create_deal: "Criar negócio",
  create_ticket: "Criar ticket",
  create_task: "Criar tarefa",
  copy_field_from_association: "Copiar campo de associação",
  associate_records: "Associar registro",
  disassociate_records: "Desassociar registro",
  clear_field: "Limpar campo",
  increment_field: "Incrementar campo",
  send_email: "Enviar email",
  send_whatsapp: "Enviar WhatsApp",
  wait_for_reply: "Aguardar resposta",
  sdr_agent: "Ligar/desligar agente SDR",
  handoff: "Transferir para pessoa",
  parallel: "Caminhos em paralelo",
  share_booking_link: "Link de agendamento",
  share_material: "Material de apoio",
  linkedin_task: "Tarefa de LinkedIn (manual)",
  switch_by_value: "Ramificar por valor (switch)",
  branch_multi: "Ramificação múltipla",
  delay_until_date: "Esperar até data",
  format_data: "Formatar dados",
  send_slack: "Enviar mensagem no Slack",
  send_teams: "Enviar mensagem no Teams",
  approval_step: "Aprovação humana",
  create_record: "Criar registro (qualquer módulo)",
  update_record: "Atualizar registro (qualquer módulo)",
  delete_record: "Excluir registro (qualquer módulo)",
  create_contract_from_deal: "Criar contrato a partir do negócio",
  open_contract_draft: "Abrir minuta para revisão jurídica",
  ensure_deal_delivery: "Criar ou vincular projeto de entrega",
  create_person_from_candidate: "Criar pessoa a partir do candidato",
  create_contract_document: "Gerar contrato do profissional",
  create_allocation: "Criar alocação",
  create_payable_schedule: "Programar contas a pagar",
  create_receivable_invoice: "Lançar conta a receber",
  provision_workspace_user: "Provisionar acesso de usuário",
  terminate_contracts: "Encerrar contratos (distrato)",
  close_allocations: "Encerrar alocações",
  revoke_access: "Revogar acesso de usuário",
  cancel_payable_schedules: "Cancelar parcelas futuras",
  disconnect_integrations: "Desligar agendas e e-mails",
  transfer_portfolio: "Transferir carteira",
};

// Categorias exibidas na biblioteca de ações do builder (estilo HubSpot).
export const ACTION_CATEGORIES: Array<{ label: string; actions: WorkflowActionType[] }> = [
  {
    label: "Controle de fluxo",
    actions: [
      "delay",
      "delay_until_date",
      "branch_if",
      "switch_by_value",
      "branch_multi",
      "parallel",
      "approval_step",
    ],
  },
  {
    label: "CRM",
    actions: [
      "set_field",
      "set_substatus",
      "clear_field",
      "increment_field",
      "copy_field_from_association",
      "associate_records",
      "disassociate_records",
      "assign_to",
      "rotate_assign",
    ],
  },
  {
    label: "Criar registro",
    actions: [
      "create_lead",
      "create_contact",
      "create_company",
      "create_deal",
      "open_deal_dialog",
      "create_ticket",
      "create_task",
    ],
  },
  // "Registros (qualquer módulo)" agora é renderizado via RECORD_ACTION_MODULES
  // com submenu por módulo → entidade → operação. Mantido fora do array plano.

  {
    label: "Comunicação",
    actions: [
      "create_activity",
      "create_survey_activity",
      "send_notification",
      "send_email",
      "send_whatsapp",
      "wait_for_reply",
      "sdr_agent",
      "handoff",
      "share_booking_link",
      "share_material",
      "linkedin_task",
      "send_slack",
      "send_teams",
    ],
  },
  { label: "Sequências", actions: ["add_to_sequence"] },
  {
    label: "Recrutamento (ATS)",
    actions: [
      "create_ats_job",
      "create_ats_candidate",
      "advance_ats_application_stage",
      "assign_recruiter",
    ],
  },
  { label: "Contratos", actions: ["create_contract_from_deal", "open_contract_draft"] },
  { label: "Projetos", actions: ["ensure_deal_delivery"] },
  {
    label: "Contratação e desligamento",
    actions: [
      "create_person_from_candidate",
      "create_contract_document",
      "create_allocation",
      "create_payable_schedule",
      "create_receivable_invoice",
      "provision_workspace_user",
      "terminate_contracts",
      "close_allocations",
      "revoke_access",
      "cancel_payable_schedules",
      "disconnect_integrations",
      "transfer_portfolio",
    ],
  },
  { label: "Utilitários", actions: ["format_data"] },
  { label: "Externo", actions: ["webhook"] },
];

// Catálogo de "Registros (qualquer módulo)" agrupado por módulo com labels
// específicos por entidade. Consumido pelo ActionLibraryPanel para renderizar
// navegação módulo → entidade → operação (Criar/Editar/Excluir).
export type RecordActionEntity = {
  table: WorkflowWritableTable;
  singular: string; // rótulo curto para linha da entidade (ex.: "Projeto")
  hint?: string; // texto auxiliar opcional
};

export type RecordActionModule = {
  key: string;
  label: string;
  entities: RecordActionEntity[];
};

export const RECORD_ACTION_MODULES: RecordActionModule[] = [
  {
    key: "sales",
    label: "Vendas",
    entities: [
      { table: "leads", singular: "Lead" },
      { table: "contacts", singular: "Contato" },
      { table: "companies", singular: "Empresa" },
      { table: "deals", singular: "Negócio" },
      { table: "quotes", singular: "Cotação" },
      { table: "proposals", singular: "Proposta" },
    ],
  },
  {
    key: "support",
    label: "Atendimento",
    entities: [{ table: "tickets", singular: "Ticket" }],
  },
  {
    key: "ats",
    label: "Recrutamento (ATS)",
    entities: [
      { table: "ats_jobs", singular: "Vaga" },
      { table: "ats_candidates", singular: "Candidato" },
      { table: "ats_applications", singular: "Aplicação" },
      { table: "ats_interviews", singular: "Entrevista" },
    ],
  },
  {
    key: "projects",
    label: "Projetos",
    entities: [
      { table: "projects", singular: "Projeto" },
      { table: "project_tasks", singular: "Tarefa de projeto" },
      { table: "project_milestones", singular: "Marco de projeto" },
    ],
  },
  {
    key: "catalog",
    label: "Contratos e catálogo",
    entities: [
      { table: "contracts", singular: "Contrato" },
      { table: "services", singular: "Serviço" },
    ],
  },
  {
    key: "finance",
    label: "Financeiro",
    entities: [
      {
        table: "financial_entries",
        singular: "Lançamento financeiro",
        hint: "Contas a pagar/receber (definido pelo campo direção)",
      },
      { table: "bank_payments", singular: "Pagamento bancário" },
      { table: "customer_invoices", singular: "Fatura de cliente" },
      { table: "subscription_invoices", singular: "Fatura de assinatura" },
      { table: "recurring_plans", singular: "Plano recorrente" },
    ],
  },
  {
    key: "activities",
    label: "Atividades",
    entities: [{ table: "activities", singular: "Atividade" }],
  },
];

// Common fields by entity, used in filter dropdowns and set_field actions
export const ENTITY_FIELDS: Record<WorkflowEntity, string[]> = {
  deal_technical_scope_requests: [...TECHNICAL_SCOPE_NOTIFICATION_FIELDS],
  inbox_channel_occurrences: [...INBOX_OCCURRENCE_FIELDS],
  whatsapp_messages: [
    "id",
    "workspace_id",
    "owner_id",
    "conversation_id",
    "direction",
    "source_key",
    "phone_number_id",
    "provider",
    "occurred_at",
    "message_type",
    "assigned_to",
  ],
  ats_offers: [
    "status",
    "revision",
    "approved_revision",
    "sent_at",
    "signed_at",
    "start_date",
    "application_id",
    "candidate_id",
    "job_id",
  ],
  people_documents: ["status", "expires_at", "person_id"],
  hiring_preparation_requests: ["status", "revision", "kind"],
  leads: [
    "first_name",
    "last_name",
    "email",
    "phone",
    "company_name",
    "source",
    "status",
    "score",
    "label",
    "owner_id",
    "stage_substatus_id",
  ],
  contacts: [
    "first_name",
    "last_name",
    "email",
    "phone",
    "job_title",
    "company_name",
    "label",
    "score",
    "owner_id",
  ],
  companies: [
    "name",
    "domain",
    "industry",
    "size",
    "city",
    "state",
    "country",
    "is_target_account",
    "owner_id",
  ],
  deals: [
    "name",
    "value",
    "currency",
    "stage",
    "stage_id",
    "pipeline_id",
    "expected_close_date",
    "owner_id",
    "stage_substatus_id",
  ],
  tickets: [
    "subject",
    "description",
    "status",
    "priority",
    "source",
    "assignee_id",
    "pipeline_id",
    "contact_id",
    "company_id",
    "deal_id",
    "due_at",
  ],
  ats_jobs: [
    "title",
    "status",
    "seniority",
    "employment_type",
    "location",
    "remote_mode",
    "pipeline_id",
    "hiring_manager_id",
    "recruiter_id",
    "company_id",
    "deal_id",
  ],
  ats_candidates: [
    "full_name",
    "email",
    "phone",
    "source",
    "score",
    "location",
    "current_position",
    "current_company",
    "relationship_status",
    "relationship_owner_id",
    "owner_id",
  ],
  ats_applications: [
    "job_id",
    "candidate_id",
    "stage_value",
    "status",
    "source",
    "ai_match_score",
    "position",
  ],
  ats_interviews: [
    "job_id",
    "candidate_id",
    "application_id",
    "interviewer_id",
    "status",
    "kind",
    "scheduled_at",
    "duration_min",
    "stage_value",
  ],
  projects: ["name", "status", "company_id", "deal_id", "starts_at", "due_at", "owner_id"],
  project_tasks: ["title", "status", "priority", "assignee_id", "project_id", "due_at"],
  project_milestones: ["name", "status", "due_at", "project_id"],
  contracts: [
    "title",
    "status",
    "value",
    "currency",
    "start_date",
    "end_date",
    "company_id",
    "deal_id",
    "owner_id",
  ],
  hiring_fiscal_documents: [
    "id",
    "request_id",
    "start_id",
    "kind",
    "doc_type",
    "status",
    "registered_at",
    "issued_on",
  ],
  financial_entries: [
    "description",
    "kind",
    "status",
    "amount",
    "due_date",
    "paid_at",
    "category_id",
    "cost_center_id",
    "legal_entity_id",
    "bank_account_id",
    "owner_id",
  ],
  bank_payments: ["description", "status", "amount", "due_date", "paid_at", "bank_account_id"],
  quotes: [
    "title",
    "status",
    "total",
    "currency",
    "deal_id",
    "company_id",
    "valid_until",
    "owner_id",
  ],
  proposals: [
    "title",
    "status",
    "value",
    "deal_id",
    "company_id",
    "sent_at",
    "accepted_at",
    "owner_id",
  ],
  services: ["name", "unit_price", "duration_min", "active", "category", "owner_id"],
  recurring_plans: ["name", "amount", "currency", "interval", "active", "owner_id"],
  subscription_invoices: ["number", "status", "amount", "due_date", "paid_at", "subscription_id"],
  customer_invoices: ["number", "status", "amount", "due_date", "paid_at", "company_id"],
  people: [
    "full_name",
    "email",
    "status",
    "employment_type",
    "role_title",
    "hire_date",
    "termination_date",
    "candidate_id",
  ],
};

export const FILTER_OPS: Array<{ value: FilterOp; label: string }> = [
  { value: "eq", label: "é igual a" },
  { value: "neq", label: "é diferente de" },
  { value: "in", label: "está em (lista separada por vírgula)" },
  { value: "contains", label: "contém" },
  { value: "gt", label: "maior que" },
  { value: "lt", label: "menor que" },
  { value: "changed_to", label: "mudou para" },
  { value: "is_empty", label: "está vazio" },
  { value: "is_not_empty", label: "não está vazio" },
];
