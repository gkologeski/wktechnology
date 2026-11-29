import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { workRpc } from "@/lib/access-control/work-core.server";
import {
  buildInitialServiceScope,
  parseProposalServiceScope,
  proposalServiceScopeSchema,
  toPublicServiceScope,
} from "@/lib/proposals/proposal-service-scope";
import {
  TECHNICAL_SCOPE_ACTIONS,
  type DealTechnicalScopeContext,
  type DealTechnicalScopeRequest,
  type TechnicalScopePerson,
  type TechnicalScopeQueuePage,
  type TechnicalScopeHistoryPage,
} from "./technical-scope-types";

const sourceSchema = z
  .object({
    dealId: z.string().uuid(),
    quoteId: z.string().uuid().nullish(),
    proposalId: z.string().uuid().nullish(),
  })
  .strict();
const date = z.string().datetime({ offset: true });
const message = z.string().trim().min(10).max(6000);
const offset = z.number().int().min(0).max(1000000).optional();
export const getDealTechnicalScope = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(sourceSchema.extend({ requestId: z.string().uuid().optional(), offset }).strict())
  .handler(async ({ context, data }): Promise<DealTechnicalScopeContext> => {
    const result = await workRpc<DealTechnicalScopeContext>(
      context.supabase,
      "deal_technical_scope_context",
      {
        p_deal: data.dealId,
        p_quote: data.quoteId ?? null,
        p_proposal: data.proposalId ?? null,
        p_request: data.requestId ?? null,
        p_offset: data.offset ?? 0,
      },
    );
    return {
      ...result,
      initialScope: buildInitialServiceScope(
        result.items,
        parseProposalServiceScope(result.initialScope),
      ),
    };
  });
export const createDealTechnicalScopeRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    sourceSchema
      .extend({
        operationId: z.string().uuid(),
        title: z.string().trim().min(3).max(240),
        question: message,
        assigneeId: z.string().uuid(),
        firstResponseDueAt: date,
        deliveryDueAt: date,
        urgent: z.boolean(),
        initialScope: proposalServiceScopeSchema,
        parentRequestId: z.string().uuid().optional(),
      })
      .strict(),
  )
  .handler(({ context, data }) => {
    const { operationId, ...payload } = data;
    return workRpc<DealTechnicalScopeRequest>(context.supabase, "deal_technical_scope_create", {
      p_operation: operationId,
      p_data: { ...payload, initialScope: toPublicServiceScope(data.initialScope) },
    });
  });
export const manageDealTechnicalScopeRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z
      .object({
        id: z.string().uuid(),
        version: z.number().int().positive(),
        operationId: z.string().uuid(),
        action: z.enum(TECHNICAL_SCOPE_ACTIONS),
        message,
        responseScope: proposalServiceScopeSchema.optional(),
        firstResponseDueAt: date.optional(),
        deliveryDueAt: date.optional(),
      })
      .strict(),
  )
  .handler(({ context, data }) =>
    workRpc<DealTechnicalScopeRequest>(context.supabase, "deal_technical_scope_manage", {
      p_id: data.id,
      p_version: data.version,
      p_operation: data.operationId,
      p_action: data.action,
      p_data: {
        message: data.message,
        ...(data.responseScope ? { responseScope: toPublicServiceScope(data.responseScope) } : {}),
        ...(data.firstResponseDueAt ? { firstResponseDueAt: data.firstResponseDueAt } : {}),
        ...(data.deliveryDueAt ? { deliveryDueAt: data.deliveryDueAt } : {}),
      },
    }),
  );
export const configureDealTechnicalScope = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z
      .object({
        managerId: z.string().uuid(),
        substituteId: z.string().uuid().nullable(),
        operationId: z.string().uuid(),
      })
      .strict(),
  )
  .handler(({ context, data }) =>
    workRpc<{ configured: true }>(context.supabase, "deal_technical_scope_configure", {
      p_manager: data.managerId,
      p_substitute: data.substituteId,
      p_operation: data.operationId,
    }),
  );
export const getTechnicalScopeMembers = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ search: z.string().trim().max(120) }).strict())
  .handler(({ context, data }) =>
    workRpc<TechnicalScopePerson[]>(context.supabase, "deal_technical_scope_members", {
      p_search: data.search,
    }),
  );
export const getTechnicalScopeQueue = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ offset }).strict())
  .handler(({ context, data }) =>
    workRpc<TechnicalScopeQueuePage>(context.supabase, "deal_technical_scope_queue", {
      p_offset: data.offset ?? 0,
    }),
  );
export const getTechnicalScopeHistory = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z
      .object({ id: z.string().uuid(), offset, version: z.number().int().positive().optional() })
      .strict(),
  )
  .handler(({ context, data }) =>
    workRpc<TechnicalScopeHistoryPage>(context.supabase, "deal_technical_scope_history", {
      p_id: data.id,
      p_offset: data.offset ?? 0,
      p_version: data.version ?? null,
    }),
  );
