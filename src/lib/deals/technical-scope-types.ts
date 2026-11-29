import type { ProposalServiceScope } from "@/lib/proposals/proposal-service-scope";

export const TECHNICAL_SCOPE_RESOURCE = "techsales.technical_scope";
export const TECHNICAL_SCOPE_REPLY_RESOURCE = "techsales.technical_scope_reply";
export const TECHNICAL_SCOPE_STATUSES = [
  "requested",
  "working",
  "clarification",
  "ready",
  "cancelled",
] as const;
export type TechnicalScopeStatus = (typeof TECHNICAL_SCOPE_STATUSES)[number];
export type TechnicalScopeSource = {
  dealId: string;
  quoteId?: string | null;
  proposalId?: string | null;
};
export type TechnicalScopeItem = {
  id: string;
  name: string;
  quantity: number | null;
  unit: string | null;
  service_catalog_id: string | null;
  service_catalog_name: string | null;
  service_catalog_code: string | null;
};
export type TechnicalScopePerson = {
  id: string;
  name: string;
  active: boolean;
  eligible: boolean;
  createdAt?: string;
};
export type TechnicalScopeCapabilities = {
  canCreate: boolean;
  canManage: boolean;
  canRespondTechnical: boolean;
  canRespondCommercial: boolean;
  canApply: boolean;
  canConfigure: boolean;
};
export type TechnicalScopeEvent = {
  id: string;
  version: number;
  action: string;
  actorId: string;
  actorName: string;
  authorKind: "commercial" | "technical";
  message: string;
  createdAt: string;
  details?: { firstResponseDueAt?: string; deliveryDueAt?: string };
};
export type TechnicalScopePage = { offset: number; limit: number; total: number; hasMore: boolean };
export type TechnicalScopeHistoryPage = TechnicalScopePage & {
  events: TechnicalScopeEvent[];
  version: number;
};
export type TechnicalScopeTaskSummary = {
  id: string;
  status: "pending" | "working" | "done" | "cancelled" | "blocked";
  dueAt: string;
  /** Generic task routes keep their own permissions; execute from the scoped request. */
  href: string | null;
  executeHref: string;
};
export type DealTechnicalScopeRequest = {
  id: string;
  parentRequestId?: string | null;
  dealId: string;
  quoteId: string | null;
  proposalId: string | null;
  title: string;
  question: string;
  assigneeId: string;
  assigneeName: string;
  requestedBy: string;
  requestedByName: string;
  firstResponseDueAt: string;
  deliveryDueAt: string;
  urgent: boolean;
  status: TechnicalScopeStatus;
  version: number;
  createdAt: string;
  updatedAt: string;
  firstRespondedAt: string | null;
  respondedAt: string | null;
  respondedBy: string | null;
  responseAuthorKind: "commercial" | "technical" | null;
  responseText: string | null;
  initialScope: ProposalServiceScope;
  responseScope: ProposalServiceScope | null;
  items: TechnicalScopeItem[];
  history: TechnicalScopeEvent[];
  historyTotal: number;
  capabilities: TechnicalScopeCapabilities;
  task?: TechnicalScopeTaskSummary | null;
  substitution?: { state: "waiting" | "unavailable" | "delegated"; label: string } | null;
};
export type DealTechnicalScopeContext = {
  dealId: string;
  dealLabel: string;
  quoteId: string | null;
  proposalId: string | null;
  initialScope: ProposalServiceScope;
  items: TechnicalScopeItem[];
  requests: DealTechnicalScopeRequest[];
  requestPage: TechnicalScopePage;
  assignees: TechnicalScopePerson[];
  settings: { manager: TechnicalScopePerson | null; substitute: TechnicalScopePerson | null };
  capabilities: TechnicalScopeCapabilities;
};
export type CreateDealTechnicalScopeInput = TechnicalScopeSource & {
  /** Previous completed request. The server validates tenant, source and visibility. */
  parentRequestId?: string;
  operationId: string;
  title: string;
  question: string;
  assigneeId: string;
  firstResponseDueAt: string;
  deliveryDueAt: string;
  urgent: boolean;
  initialScope: ProposalServiceScope;
};
export const TECHNICAL_SCOPE_ACTIONS = [
  "start",
  "request_information",
  "add_information",
  "reschedule",
  "respond_technical",
  "respond_commercial",
  "cancel",
] as const;
export type ManageDealTechnicalScopeInput = {
  id: string;
  version: number;
  operationId: string;
  action: (typeof TECHNICAL_SCOPE_ACTIONS)[number];
  message: string;
  responseScope?: ProposalServiceScope;
  firstResponseDueAt?: string;
  deliveryDueAt?: string;
};
export type TechnicalScopeQueueItem = Pick<
  DealTechnicalScopeRequest,
  | "id"
  | "dealId"
  | "quoteId"
  | "proposalId"
  | "title"
  | "status"
  | "firstResponseDueAt"
  | "deliveryDueAt"
  | "assigneeId"
  | "assigneeName"
  | "urgent"
  | "firstRespondedAt"
  | "task"
  | "capabilities"
>;
export type TechnicalScopeQueuePage = TechnicalScopePage & { items: TechnicalScopeQueueItem[] };
