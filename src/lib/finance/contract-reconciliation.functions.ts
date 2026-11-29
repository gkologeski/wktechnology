import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertFinanceEntry, financeRpc } from "@/lib/access-control/finance-records.server";
import {
  contractAssociationIdentitySchema,
  type ContractCandidate,
} from "@/lib/services/contract-association";
import {
  financialReconciliationIdentitySchema,
  financialReconciliationSearchSchema,
  financialReconciliationServicesSchema,
  financialContractReconciliationSchema,
  type CompatibleServiceAssociation,
  type FinancialContractReconciliationContext,
  type FinancialContractReconciliationResult,
  type ReconciledContractEntries,
} from "./contract-reconciliation";

/** Finance visibility remains independent of access to the contract's technical data. */
export const getReconciledEntriesForContract = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(contractAssociationIdentitySchema)
  .handler(async ({ data, context }) =>
    financeRpc<ReconciledContractEntries>(context.supabase, "contract_financial_reconciliations", {
      p_contract: data.contractId,
    }),
  );

/** No service client or generic update: Finance and target record scope are checked afresh. */
export const getFinancialContractReconciliation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(financialReconciliationIdentitySchema)
  .handler(async ({ data, context }) => {
    await assertFinanceEntry(context.supabase, data.entryId, "view");
    return financeRpc<FinancialContractReconciliationContext>(
      context.supabase,
      "finance_contract_reconciliation_context",
      { p_entry: data.entryId },
    );
  });

export const searchFinanceReconciliationContracts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(financialReconciliationSearchSchema)
  .handler(async ({ data, context }) => {
    await assertFinanceEntry(context.supabase, data.entryId, "view");
    return financeRpc<ContractCandidate[]>(context.supabase, "finance_contract_candidates", {
      p_entry: data.entryId,
      p_query: data.search,
    });
  });

export const listCompatibleServiceAssociations = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(financialReconciliationServicesSchema)
  .handler(async ({ data, context }) => {
    await assertFinanceEntry(context.supabase, data.entryId, "view");
    return financeRpc<CompatibleServiceAssociation[]>(
      context.supabase,
      "finance_contract_service_candidates",
      { p_entry: data.entryId, p_contract: data.contractId },
    );
  });

export const reconcileFinancialEntry = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(financialContractReconciliationSchema)
  .handler(async ({ data, context }) => {
    await assertFinanceEntry(context.supabase, data.entryId, "view");
    await assertFinanceEntry(context.supabase, data.entryId, "update");
    return financeRpc<FinancialContractReconciliationResult>(
      context.supabase,
      "finance_contract_reconcile",
      {
        p_entry: data.entryId,
        p_contract: data.contractId,
        p_service: data.serviceId ?? null,
        p_request: data.requestId,
        p_reason: data.reason,
      },
    );
  });
