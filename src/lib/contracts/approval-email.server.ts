import type { SupabaseClient } from "@supabase/supabase-js";
import { CANONICAL_APP_ORIGIN } from "@/lib/platform-domains";
import { sendTemplateEmail } from "@/lib/email-templates/send-email";

const STAGES = {
  approval_legal: "Jurídico",
  approval_finance: "Financeiro",
  approval_purchasing: "Compras",
} as const;

type ApprovalStep = keyof typeof STAGES;

export type ContractApprovalEmailNotice = {
  handoffId: string;
  workspaceId: string;
  contractId: string;
  approvalId: string;
  recipientId: string;
  attempt: number;
  step: ApprovalStep;
  subject: string;
  href: string;
};

export type ContractHandoffTickResult = {
  processed: number;
  finished: number;
  blocked: number;
  notices: ContractApprovalEmailNotice[];
};

export type ContractApprovalEmailSummary = {
  attempted: number;
  accepted: number;
  suppressed: number;
  skipped: number;
  failed: number;
  auditFailures: number;
};

async function loadCurrentNotice(client: SupabaseClient, notice: ContractApprovalEmailNotice) {
  if (
    !(notice.step in STAGES) ||
    notice.href !== `/contracts/${notice.contractId}` ||
    !Number.isInteger(notice.attempt) ||
    notice.attempt < 1
  )
    return null;

  const eligibility = await client.rpc("contract_handoff_user_ready", {
    p_ws: notice.workspaceId,
    p_user: notice.recipientId,
    p_step: notice.step,
  });
  if (eligibility.error || eligibility.data !== true) return null;

  const [handoffResult, approvalResult, contractResult, memberResult] = await Promise.all([
    client
      .from("contract_handoffs")
      .select("id,status,attempt,step,assignee_id")
      .eq("id", notice.handoffId)
      .eq("workspace_id", notice.workspaceId)
      .eq("contract_id", notice.contractId)
      .eq("source_id", notice.approvalId)
      .eq("status", "pending")
      .eq("attempt", notice.attempt)
      .eq("step", notice.step)
      .eq("assignee_id", notice.recipientId)
      .maybeSingle(),
    client
      .from("contract_approvals")
      .select("id,stage,status,sort_order")
      .eq("id", notice.approvalId)
      .eq("workspace_id", notice.workspaceId)
      .eq("contract_id", notice.contractId)
      .eq("stage", notice.step.replace("approval_", ""))
      .eq("status", "pending")
      .eq("approver_id", notice.recipientId)
      .is("superseded_at", null)
      .maybeSingle(),
    client
      .from("contracts")
      .select("id,title,status")
      .eq("id", notice.contractId)
      .eq("workspace_id", notice.workspaceId)
      .eq("status", "in_review")
      .maybeSingle(),
    client
      .from("workspace_members")
      .select("user_id")
      .eq("workspace_id", notice.workspaceId)
      .eq("user_id", notice.recipientId)
      .eq("status", "active")
      .maybeSingle(),
  ]);
  if (
    handoffResult.error ||
    approvalResult.error ||
    contractResult.error ||
    memberResult.error ||
    !handoffResult.data ||
    !approvalResult.data ||
    !contractResult.data ||
    !memberResult.data
  )
    return null;

  const earlier = await client
    .from("contract_approvals")
    .select("id")
    .eq("workspace_id", notice.workspaceId)
    .eq("contract_id", notice.contractId)
    .is("superseded_at", null)
    .lt("sort_order", approvalResult.data.sort_order)
    .neq("status", "approved")
    .limit(1);
  if (earlier.error || earlier.data.length > 0) return null;

  return {
    contractTitle: contractResult.data.title || "Contrato",
    stageLabel: STAGES[notice.step],
    link: `${CANONICAL_APP_ORIGIN}/contracts/${notice.contractId}`,
  };
}

function errorReason(error: unknown) {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && /^[a-z0-9_]{1,60}$/.test(code)) return code;
  }
  return "send_failed";
}

export async function dispatchContractApprovalEmails(
  client: SupabaseClient,
  notices: ContractApprovalEmailNotice[],
): Promise<ContractApprovalEmailSummary> {
  const summary: ContractApprovalEmailSummary = {
    attempted: 0,
    accepted: 0,
    suppressed: 0,
    skipped: 0,
    failed: 0,
    auditFailures: 0,
  };

  for (const notice of notices.slice(0, 30)) {
    const record = async (kind: string, reason?: string) => {
      const { error } = await client.from("contract_handoff_events").insert({
        workspace_id: notice.workspaceId,
        handoff_id: notice.handoffId,
        actor_id: null,
        kind,
        detail: {
          attempt: notice.attempt,
          recipient_id: notice.recipientId,
          ...(reason ? { reason } : {}),
        },
      });
      if (error) summary.auditFailures += 1;
    };

    const current = await loadCurrentNotice(client, notice);
    if (!current) {
      summary.skipped += 1;
      await record("approval_email_skipped", "stale_or_ineligible");
      continue;
    }

    summary.attempted += 1;
    try {
      const { data: recipient, error: recipientError } = await client.auth.admin.getUserById(
        notice.recipientId,
      );
      if (recipientError || !recipient.user?.email) {
        summary.failed += 1;
        await record("approval_email_failed", "recipient_unavailable");
        continue;
      }
      const result = await sendTemplateEmail("contract-approval-pending", recipient.user.email, {
        templateData: current,
        idempotencyKey: `contract-approval-${notice.handoffId}-${notice.attempt}-${notice.recipientId}`,
        requireProviderAcceptance: true,
        beforeSend: async () => {
          const stillCurrent = await loadCurrentNotice(client, notice);
          if (!stillCurrent) throw new Error("A etapa ou o responsável mudou antes do envio.");
        },
      });
      if (result.sent) {
        summary.accepted += 1;
        await record("approval_email_accepted");
      } else {
        summary.suppressed += 1;
        await record("approval_email_suppressed", result.reason);
      }
    } catch (error) {
      summary.failed += 1;
      await record("approval_email_failed", errorReason(error));
    }
  }
  return summary;
}
