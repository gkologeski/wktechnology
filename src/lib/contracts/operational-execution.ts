import { z } from "zod";
import {
  serviceExecutionDateSchema,
  standaloneServiceReasonSchema,
} from "@/lib/services/standalone-execution";
export const OPERATIONAL_EXECUTION_PERMISSIONS = {
  view: "techcontracts.operational_execution.view.workspace",
  manage: "techcontracts.operational_execution.manage.workspace",
} as const;
export const OPERATIONAL_ACTION_LABEL = {
  release: "Liberar prestação",
  start: "Registrar início real",
  suspend: "Suspender prestação",
  resume: "Retomar prestação",
} as const;
export const OPERATIONAL_STATE_LABEL = {
  not_released: "Sem liberação registrada",
  released: "Prestação liberada",
  in_progress: "Em execução operacional",
  suspended: "Prestação suspensa",
} as const;
export type OperationalAction = keyof typeof OPERATIONAL_ACTION_LABEL;
export type OperationalState = keyof typeof OPERATIONAL_STATE_LABEL;
export type OperationalResponsible = { id: string; label: string };
export type OperationalHistory = {
  revision: number;
  action: OperationalAction;
  effectiveOn: string;
  timeZone: string;
  reason: string;
  responsible: { id: string; name: string | null };
  actorName: string | null;
  createdAt: string;
  schedule: { revisionId: string; revision: number; sourceHash: string } | null;
};
export type OperationalExecutionContext = {
  revision: number;
  state: OperationalState;
  sourceHash: string;
  sourceChanged: boolean;
  today: string;
  timeZone: string;
  lastEffectiveOn: string | null;
  blocker: string | null;
  canManage: boolean;
  actions: OperationalAction[];
  history: OperationalHistory[];
  historyHasMore: boolean;
};
export type OperationalExecutionResult = OperationalExecutionContext & {
  duplicate: boolean;
  operationRevision: number;
};
export const operationalContextSchema = z
  .object({ contractId: z.string().uuid(), timeZone: z.string().trim().min(1).max(100) })
  .strict();
export const operationalSearchSchema = z
  .object({ contractId: z.string().uuid(), search: z.string().trim().max(160) })
  .strict();
export const operationalTransitionSchema = operationalContextSchema
  .extend({
    expectedRevision: z.number().int().nonnegative().max(2147483647),
    expectedSource: z.string().regex(/^[a-f0-9]{64}$/),
    requestId: z.string().uuid(),
    action: z.enum(["release", "start", "suspend", "resume"]),
    effectiveOn: serviceExecutionDateSchema,
    responsibleId: z.string().uuid(),
    reason: standaloneServiceReasonSchema,
  })
  .strict();
export type OperationalTransition = z.infer<typeof operationalTransitionSchema>;
