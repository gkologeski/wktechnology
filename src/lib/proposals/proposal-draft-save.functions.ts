import { createServerFn } from "@tanstack/react-start";
import { requireSalesPermission } from "@/lib/access-control/sales-permission.middleware";
import { proposalDraftSaveSchema } from "./proposal-draft-save.types";

export const saveProposalDraft = createServerFn({ method: "POST" })
  .middleware([requireSalesPermission("techsales.proposals", ["create", "update"])])
  .inputValidator((value) => proposalDraftSaveSchema.parse(value))
  .handler(async ({ data, context }) => {
    const { saveProposalDraftAtomic } = await import("./proposal-draft-save.server");
    return saveProposalDraftAtomic(context.supabase, context.userId, data);
  });
