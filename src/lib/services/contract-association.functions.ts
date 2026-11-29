import { createServerFn } from "@tanstack/react-start";
import { requireWorkPermission } from "@/lib/access-control/work-permission.middleware";
import { assertWorkRecord, workRpc } from "@/lib/access-control/work-core.server";
import {
  serviceAssociationIdentitySchema,
  serviceAssociationSearchSchema,
  serviceContractAssociationSchema,
  type ContractCandidate,
  type ServiceContractAssociationContext,
  type ServiceContractAssociationResult,
  type LaterServiceAssociations,
  contractAssociationIdentitySchema,
} from "./contract-association";

/** A separate internal projection, never the signed contract's service composition. */
export const getLaterServicesForContract = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techcontracts.contracts", "view")])
  .inputValidator(contractAssociationIdentitySchema)
  .handler(async ({ data, context }) =>
    workRpc<LaterServiceAssociations>(context.supabase, "contract_later_service_associations", {
      p_contract: data.contractId,
    }),
  );

/** All target reads and mutations run as the current caller through RLS-checked RPCs. */
export const getServiceContractAssociation = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techservice.services", "view")])
  .inputValidator(serviceAssociationIdentitySchema)
  .handler(async ({ data, context }) => {
    await assertWorkRecord(context.supabase, "techservice.services", data.serviceId, "view");
    return workRpc<ServiceContractAssociationContext>(
      context.supabase,
      "service_contract_association_context",
      { p_service: data.serviceId },
    );
  });

export const searchServiceAssociationContracts = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techservice.services", "view")])
  .inputValidator(serviceAssociationSearchSchema)
  .handler(async ({ data, context }) => {
    await assertWorkRecord(context.supabase, "techservice.services", data.serviceId, "view");
    return workRpc<ContractCandidate[]>(context.supabase, "service_contract_candidates", {
      p_service: data.serviceId,
      p_query: data.search,
    });
  });

export const associateServiceContract = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techservice.services", "update")])
  .inputValidator(serviceContractAssociationSchema)
  .handler(async ({ data, context }) => {
    await assertWorkRecord(context.supabase, "techservice.services", data.serviceId, "view");
    await assertWorkRecord(context.supabase, "techservice.services", data.serviceId, "update");
    return workRpc<ServiceContractAssociationResult>(
      context.supabase,
      "service_contract_associate",
      {
        p_service: data.serviceId,
        p_contract: data.contractId,
        p_request: data.requestId,
        p_reason: data.reason,
      },
    );
  });
