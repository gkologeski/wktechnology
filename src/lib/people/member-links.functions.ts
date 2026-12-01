import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertPermission, getActiveWorkspaceId } from "@/lib/access-control/enforce.server";
import { workRpc } from "@/lib/access-control/work-core.server";

export const MEMBER_PERSON_VIEW = "techpeople.member_links.view.workspace";
export const MEMBER_PERSON_MANAGE = "techpeople.member_links.manage.workspace";
export type MemberIdentityKind = "collaborator" | "external" | "technical";
export type MemberPersonOption = { id: string; label: string; status: string; archived: boolean };
export type MemberPersonLink = {
  memberId: string;
  memberName: string;
  memberStatus: string;
  identityKind: MemberIdentityKind;
  exceptionReason: string | null;
  revision: number;
  person: MemberPersonOption | null;
  linkStatus: "linked" | "pending" | "unavailable" | "ambiguous";
};
export type MemberPersonContext = {
  canManage: boolean;
  policyRequired: boolean;
  policyRevision: number;
  links: MemberPersonLink[];
  people: MemberPersonOption[];
  members: { id: string; label: string; status: string }[];
  history: {
    revision: number;
    kind: MemberIdentityKind;
    reason: string;
    personId: string | null;
    actorName: string | null;
    createdAt: string;
  }[];
};

const contextSchema = z.object({
  memberId: z.string().uuid().optional(),
  personId: z.string().uuid().optional(),
  search: z.string().trim().max(120).default(""),
});
const mutationSchema = z.object({
  memberId: z.string().uuid(),
  personId: z.string().uuid().nullable(),
  kind: z.enum(["collaborator", "external", "technical"]),
  reason: z.string().trim().min(10).max(2000),
  expectedPerson: z.string().uuid().nullable(),
  revision: z.number().int().nonnegative(),
});

/** Read only the identity projection authorized by the active caller's SQL context. */
export const getMemberPersonContext = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => contextSchema.parse(input ?? {}))
  .handler(async ({ data, context }) => {
    const workspace = await getActiveWorkspaceId(context.supabase, context.userId);
    await assertPermission(context.supabase, context.userId, workspace, MEMBER_PERSON_VIEW);
    return workRpc<MemberPersonContext>(context.supabase, "member_person_context", {
      w: workspace,
      p_member: data.memberId ?? null,
      p_person: data.personId ?? null,
      p_search: data.search,
    });
  });

/** Changing identity requires its own permission in addition to member administration. */
export const setMemberPersonLink = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => mutationSchema.parse(input))
  .handler(async ({ data, context }) => {
    const workspace = await getActiveWorkspaceId(context.supabase, context.userId);
    for (const key of [MEMBER_PERSON_VIEW, MEMBER_PERSON_MANAGE, "system.members.manage.workspace"])
      await assertPermission(context.supabase, context.userId, workspace, key);
    // SQL repeats active membership/deny/workspace/HR-row checks, locks both identities
    // and compares the expected revision and previous person before writing the audit.
    return workRpc<MemberPersonContext>(context.supabase, "member_person_link_set", {
      w: workspace,
      p_member: data.memberId,
      p_person: data.personId,
      p_kind: data.kind,
      p_reason: data.reason,
      p_expected_person: data.expectedPerson,
      p_revision: data.revision,
    });
  });

/** Workspace policy is explicit and versioned; existing sessions are never revoked here. */
export const setMemberPersonPolicy = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z
      .object({
        required: z.boolean(),
        revision: z.number().int().nonnegative(),
        reason: z.string().trim().min(10).max(2000),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const workspace = await getActiveWorkspaceId(context.supabase, context.userId);
    for (const key of [MEMBER_PERSON_VIEW, MEMBER_PERSON_MANAGE, "system.members.manage.workspace"])
      await assertPermission(context.supabase, context.userId, workspace, key);
    return workRpc<MemberPersonContext>(context.supabase, "member_person_policy_set", {
      w: workspace,
      p_required: data.required,
      p_expected_revision: data.revision,
      p_reason: data.reason,
    });
  });
