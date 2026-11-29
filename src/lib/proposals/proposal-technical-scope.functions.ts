import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSalesPermission } from "@/lib/access-control/sales-permission.middleware";
import { assertSalesRecord } from "@/lib/access-control/sales-core.server";
import { workRpc } from "@/lib/access-control/work-core.server";
import type { ProposalTechnicalScopeReview } from "./proposal-technical-scope-types";

/** Internal-only metadata. Public proposal/PDF loaders do not call this endpoint. */
export const getProposalTechnicalScopeReview = createServerFn({ method: "POST" })
  .middleware([requireSalesPermission("techsales.proposals", "view")])
  .inputValidator((input) => z.object({ id: z.string().uuid() }).strict().parse(input))
  .handler(async ({ context, data }): Promise<ProposalTechnicalScopeReview | null> => {
    await assertSalesRecord(context.supabase, "proposals", data.id, "view");
    return workRpc<ProposalTechnicalScopeReview | null>(
      context.supabase,
      "proposal_technical_scope_review",
      { p_proposal: data.id },
    );
  });

/** Seal through the user's RLS transaction before any external email transport. */
export const prepareProposalEmail = createServerFn({ method: "POST" })
  .middleware([requireSalesPermission("techsales.proposal_send", "manage")])
  .inputValidator((input) => z.object({ id: z.string().uuid() }).strict().parse(input))
  .handler(async ({ context, data }) =>
    workRpc<{ ok: boolean }>(context.supabase, "proposal_technical_scope_prepare_email", {
      p_proposal: data.id,
    }),
  );
