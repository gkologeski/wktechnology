import { z } from "zod";
import { standaloneServiceReasonSchema } from "@/lib/services/standalone-execution";
import type { ContractCandidate } from "@/lib/services/contract-association";

export const FINANCIAL_CONTRACT_RECONCILIATION_PERMISSION =
  "techfinance.entries.reconcile_contract.workspace";

export type CompatibleServiceAssociation = { id: string; name: string };
export type FinancialContractReconciliationContext = {
  linked: boolean;
  association: {
    id: string;
    contract: ContractCandidate | null;
    service: CompatibleServiceAssociation | null;
    actorName: string | null;
    createdAt: string;
    reason: string;
  } | null;
  canManage: boolean;
};
export type FinancialContractReconciliationResult = FinancialContractReconciliationContext & {
  duplicate: boolean;
};
export type ReconciledContractEntries = {
  available: boolean;
  rows: {
    id: string;
    description: string;
    direction: "receivable" | "payable";
    status: string;
  }[];
  hasMore?: boolean;
};

export const financialReconciliationIdentitySchema = z
  .object({ entryId: z.string().uuid() })
  .strict();
export const financialReconciliationSearchSchema = financialReconciliationIdentitySchema
  .extend({ search: z.string().trim().max(160) })
  .strict();
export const financialReconciliationServicesSchema = financialReconciliationIdentitySchema
  .extend({ contractId: z.string().uuid() })
  .strict();
export const financialContractReconciliationSchema = financialReconciliationServicesSchema
  .extend({
    serviceId: z.string().uuid().nullable().optional(),
    requestId: z.string().uuid(),
    reason: standaloneServiceReasonSchema,
  })
  .strict();
