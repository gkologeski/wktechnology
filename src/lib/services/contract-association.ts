import { z } from "zod";
import { standaloneServiceReasonSchema } from "./standalone-execution";

/** A later internal association never changes a signed document or financial origin. */
export const SERVICE_CONTRACT_ASSOCIATION_PERMISSION =
  "techservice.services.associate_contract.workspace";

export type ContractCandidate = {
  id: string;
  label: string;
  role: "provider" | "client";
  status: string;
};
export type ServiceContractAssociationContext = {
  linked: boolean;
  association: {
    id: string;
    contract: ContractCandidate | null;
    actorName: string | null;
    createdAt: string;
    reason: string;
  } | null;
  canManage: boolean;
};
export type ServiceContractAssociationResult = ServiceContractAssociationContext & {
  duplicate: boolean;
};
export type LaterServiceAssociations = {
  available: boolean;
  rows: { id: string; name: string; status: string }[];
  hasMore?: boolean;
};

export const contractAssociationIdentitySchema = z
  .object({ contractId: z.string().uuid() })
  .strict();

export const serviceAssociationIdentitySchema = z.object({ serviceId: z.string().uuid() }).strict();
export const serviceAssociationSearchSchema = serviceAssociationIdentitySchema
  .extend({ search: z.string().trim().max(160) })
  .strict();
export const serviceContractAssociationSchema = serviceAssociationIdentitySchema
  .extend({
    contractId: z.string().uuid(),
    requestId: z.string().uuid(),
    reason: standaloneServiceReasonSchema,
  })
  .strict();
