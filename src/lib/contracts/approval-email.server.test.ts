import { beforeEach, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

const { sendTemplateEmail } = vi.hoisted(() => ({ sendTemplateEmail: vi.fn() }));
vi.mock("@/lib/email-templates/send-email", () => ({ sendTemplateEmail }));
import {
  dispatchContractApprovalEmails,
  type ContractApprovalEmailNotice,
} from "./approval-email.server";

const notice: ContractApprovalEmailNotice = {
  handoffId: "10000000-0000-4000-8000-000000000001",
  workspaceId: "20000000-0000-4000-8000-000000000001",
  contractId: "30000000-0000-4000-8000-000000000001",
  approvalId: "40000000-0000-4000-8000-000000000001",
  recipientId: "50000000-0000-4000-8000-000000000001",
  attempt: 1,
  step: "approval_purchasing",
  subject: "Aprovar contrato — Compras",
  href: "/contracts/30000000-0000-4000-8000-000000000001",
};

function fixture() {
  const rows: Record<string, unknown> = {
    contract_handoffs: { id: notice.handoffId },
    contract_approvals: { id: notice.approvalId, sort_order: 0 },
    contracts: { id: notice.contractId, title: "Compra de serviços" },
    workspace_members: { user_id: notice.recipientId },
  };
  const events: Record<string, unknown>[] = [];
  const getUserById = vi.fn().mockResolvedValue({
    data: { user: { email: "compras@example.com" } },
    error: null,
  });
  const client = {
    rpc: vi.fn().mockResolvedValue({ data: true, error: null }),
    auth: { admin: { getUserById } },
    from(table: string) {
      if (table === "contract_handoff_events") {
        return {
          insert: async (row: Record<string, unknown>) => {
            events.push(row);
            return { error: null };
          },
        };
      }
      const query = {
        select: () => query,
        eq: () => query,
        is: () => query,
        lt: () => query,
        neq: () => query,
        maybeSingle: async () => ({ data: rows[table] ?? null, error: null }),
        limit: async () => ({ data: [], error: null }),
      };
      return query;
    },
  } as unknown as SupabaseClient;
  return { client, rows, events, getUserById };
}

beforeEach(() => {
  sendTemplateEmail.mockReset();
  sendTemplateEmail.mockImplementation(async (_name, _to, options) => {
    await options.beforeSend?.();
    return { sent: true };
  });
});

it("sends the fixed purchase approval email with canonical link and idempotency", async () => {
  const { client, events } = fixture();
  await expect(dispatchContractApprovalEmails(client, [notice])).resolves.toMatchObject({
    attempted: 1,
    accepted: 1,
    failed: 0,
  });
  expect(sendTemplateEmail).toHaveBeenCalledExactlyOnceWith(
    "contract-approval-pending",
    "compras@example.com",
    expect.objectContaining({
      templateData: {
        contractTitle: "Compra de serviços",
        stageLabel: "Compras",
        link: `https://app.wktechnology.com.br/contracts/${notice.contractId}`,
      },
      idempotencyKey: `contract-approval-${notice.handoffId}-1-${notice.recipientId}`,
      requireProviderAcceptance: true,
      beforeSend: expect.any(Function),
    }),
  );
  expect(events[0]).toMatchObject({ kind: "approval_email_accepted" });
  expect(JSON.stringify(events)).not.toContain("compras@example.com");
});

it("does not send when the stage or approver is no longer current", async () => {
  const { client, rows, events } = fixture();
  rows.contract_approvals = null;
  await expect(dispatchContractApprovalEmails(client, [notice])).resolves.toMatchObject({
    attempted: 0,
    skipped: 1,
  });
  expect(sendTemplateEmail).not.toHaveBeenCalled();
  expect(events[0]).toMatchObject({ kind: "approval_email_skipped" });
});

it("does not send to an inactive member", async () => {
  const { client, rows } = fixture();
  rows.workspace_members = null;
  await expect(dispatchContractApprovalEmails(client, [notice])).resolves.toMatchObject({
    attempted: 0,
    skipped: 1,
  });
  expect(sendTemplateEmail).not.toHaveBeenCalled();
});

it("does not send when effective permission is denied", async () => {
  const { client } = fixture();
  vi.mocked(client.rpc).mockResolvedValue({ data: false, error: null } as never);
  await expect(dispatchContractApprovalEmails(client, [notice])).resolves.toMatchObject({
    attempted: 0,
    skipped: 1,
  });
  expect(sendTemplateEmail).not.toHaveBeenCalled();
});

it("rechecks permission after dispatch and blocks revoked access before provider acceptance", async () => {
  const { client, events } = fixture();
  vi.mocked(client.rpc)
    .mockResolvedValueOnce({ data: true, error: null } as never)
    .mockResolvedValueOnce({ data: false, error: null } as never);
  await expect(dispatchContractApprovalEmails(client, [notice])).resolves.toMatchObject({
    attempted: 1,
    accepted: 0,
    failed: 1,
  });
  expect(client.rpc).toHaveBeenCalledTimes(2);
  expect(events[0]).toMatchObject({ kind: "approval_email_failed" });
});

it("records suppression without retrying or claiming acceptance", async () => {
  const { client, events } = fixture();
  sendTemplateEmail.mockResolvedValue({ sent: false, reason: "recipient_suppressed" });
  await expect(dispatchContractApprovalEmails(client, [notice])).resolves.toMatchObject({
    attempted: 1,
    accepted: 0,
    suppressed: 1,
    failed: 0,
  });
  expect(sendTemplateEmail).toHaveBeenCalledTimes(1);
  expect(events[0]).toMatchObject({ kind: "approval_email_suppressed" });
});

it("sanitizes provider failure and preserves the handoff", async () => {
  const { client, events } = fixture();
  sendTemplateEmail.mockRejectedValue(
    Object.assign(new Error("private provider detail"), { code: "rate_limited" }),
  );
  await expect(dispatchContractApprovalEmails(client, [notice])).resolves.toMatchObject({
    attempted: 1,
    accepted: 0,
    failed: 1,
  });
  expect(sendTemplateEmail).toHaveBeenCalledTimes(1);
  expect(events[0]).toMatchObject({ kind: "approval_email_failed" });
  expect(JSON.stringify(events)).toContain("rate_limited");
  expect(JSON.stringify(events)).not.toContain("private provider detail");
});
