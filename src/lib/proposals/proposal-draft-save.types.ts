import { technicalFiles } from "./technical-files";
import { z } from "zod";
import { proposalServiceScopeSchema } from "./proposal-service-scope";
import { standaloneReasonSchema } from "@/lib/sales/standalone-entry";
import {
  proposalTechnicalScopeReferenceSchema,
  proposalTechnicalScopeCommercialCompletionSchema,
} from "./proposal-technical-scope-types";

const sourceSchema = z
  .object({
    proposalId: z.string().uuid().optional(),
    quoteId: z.string().uuid().optional(),
    dealId: z.string().uuid().optional(),
  })
  .strict()
  .refine((value) => Object.values(value).filter(Boolean).length === 1, {
    message: "Informe uma única origem para a proposta.",
  });

/** The wizard owns the full draft; arbitrary variables and status never cross this boundary. */
export const proposalDraftSaveSchema = z
  .object({
    source: sourceSchema,
    standaloneReason: standaloneReasonSchema.optional(),
    expectedVersion: z.number().int().min(1).optional(),
    title: z.string().trim().min(1).max(255),
    body: z.string().max(500_000),
    designJson: z.unknown().nullable(),
    totalAmount: z.number().finite().nonnegative().nullable(),
    currency: z.string().regex(/^[A-Z]{3}$/),
    expiresAt: z.string().nullable(),
    assignedTo: z.string().uuid().nullable(),
    proposalTemplateId: z.string().uuid().nullable(),
    legalEntityId: z.string().uuid(),
    installmentsCount: z.number().int().min(1).max(120).nullable(),
    installmentsDueDay: z.number().int().min(1).max(31).nullable(),
    validityDays: z.number().int().min(1).max(3650).nullable(),
    paymentMethod: z.string().max(100).nullable(),
    paymentNotes: z.string().max(12_000).nullable(),
    paymentTerms: z.unknown().nullable(),
    technicalFiles: technicalFiles.optional(),
    serviceScope: proposalServiceScopeSchema.nullable().optional(),
    technicalScopeReference: proposalTechnicalScopeReferenceSchema.optional(),
    technicalScopeCommercialCompletion: proposalTechnicalScopeCommercialCompletionSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.source.dealId && !value.standaloneReason)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["standaloneReason"],
        message: "Informe o motivo para criar a proposta sem cotação.",
      });
    if (!value.source.dealId && value.standaloneReason !== undefined)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["standaloneReason"],
        message: "O motivo de entrada avulsa só pode ser informado na criação sem cotação.",
      });
  })
  .refine((value) => !value.source.proposalId || value.expectedVersion !== undefined, {
    path: ["expectedVersion"],
    message: "Informe a versão do rascunho para salvar a proposta.",
  });

export type ProposalDraftSaveInput = z.infer<typeof proposalDraftSaveSchema>;
export type ProposalDraftSaveResult = { id: string; reused: boolean; version: number };
