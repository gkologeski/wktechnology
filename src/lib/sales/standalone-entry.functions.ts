import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSalesPermission } from "@/lib/access-control/sales-permission.middleware";
import { requireWorkPermission } from "@/lib/access-control/work-permission.middleware";
import { workRpc } from "@/lib/access-control/work-core.server";
import { standaloneReasonSchema, type StandaloneDocumentEntry } from "./standalone-entry";

const identity = z.object({ id: z.string().uuid() }).strict();
export const getStandaloneProposalEntry = createServerFn({ method: "POST" })
  .middleware([requireSalesPermission("techsales.proposals", "view")])
  .inputValidator(identity)
  .handler(async ({ data, context }) =>
    workRpc<StandaloneDocumentEntry | null>(context.supabase, "sales_document_entry_get", {
      p_kind: "proposal",
      p_document: data.id,
    }),
  );
export const getStandaloneDraftEntry = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techcontracts.contract_drafts", "view")])
  .inputValidator(identity)
  .handler(async ({ data, context }) =>
    workRpc<StandaloneDocumentEntry | null>(context.supabase, "sales_document_entry_get", {
      p_kind: "draft",
      p_document: data.id,
    }),
  );
export const getStandaloneContractEntry = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techcontracts.contracts", "view")])
  .inputValidator(identity)
  .handler(async ({ data, context }) =>
    workRpc<StandaloneDocumentEntry | null>(context.supabase, "sales_document_entry_get", {
      p_kind: "contract",
      p_document: data.id,
    }),
  );

export const prepareStandaloneContractDraft = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techcontracts.contract_drafts", "create")])
  .inputValidator(
    z
      .object({
        dealId: z.string().uuid(),
        reason: standaloneReasonSchema,
        title: z.string().trim().min(1).max(255),
        body: z.string().max(500_000),
        legalEntityId: z.string().uuid().nullable().optional(),
      })
      .strict(),
  )
  .handler(async ({ data, context }) =>
    workRpc<{ draft_id: string; created: boolean }>(
      context.supabase,
      "sales_standalone_draft_prepare",
      {
        p_deal: data.dealId,
        p_reason: data.reason,
        p_title: data.title,
        p_body: data.body,
        p_legal_entity: data.legalEntityId ?? null,
      },
    ),
  );

export const createContractFromStandaloneDraft = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techcontracts.contracts", "create")])
  .inputValidator(
    z
      .object({
        draftId: z.string().uuid(),
        reason: standaloneReasonSchema,
        fields: z
          .object({
            total_value: z.number().finite().nonnegative(),
            currency: z.string().regex(/^[A-Z]{3}$/),
          })
          .strict(),
      })
      .strict(),
  )
  .handler(async ({ data, context }) => {
    const result = await workRpc<{ contract_id: string; created: boolean }>(
      context.supabase,
      "sales_standalone_contract_from_draft",
      { p_draft: data.draftId, p_reason: data.reason, p_fields: data.fields },
    );
    return { contract: { id: result.contract_id }, created: result.created };
  });
