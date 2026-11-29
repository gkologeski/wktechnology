// @vitest-environment jsdom
import { act, createElement, type PropsWithChildren } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  prepare: vi.fn(),
  send: vi.fn(),
  share: vi.fn(),
  error: vi.fn(),
  sent: vi.fn(),
  close: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({
    data: {
      items: [
        {
          id: "account",
          provider: "gmail",
          status: "connected",
          owner_id: "user",
          email: "sender@example.com",
        },
      ],
    },
    isSuccess: true,
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: PropsWithChildren) => createElement("a", null, children),
}));
vi.mock("@/hooks/use-current-user-id", () => ({ useCurrentUserId: () => "user" }));
vi.mock("@/hooks/use-message-send-attempt", () => ({
  useEmailSendAttempt: () => ({
    canSend: true,
    prepare: (input: unknown) => input,
    complete: vi.fn(),
  }),
}));
vi.mock("@/lib/email-accounts.functions", () => ({ listEmailAccounts: vi.fn() }));
vi.mock("@/lib/email-send.functions", () => ({ sendGmailEmail: m.send }));
vi.mock("@/lib/access-control/sales-sharing.functions", () => ({ getSalesPublicToken: m.share }));
vi.mock("@/lib/proposals/proposal-technical-scope.functions", () => ({
  prepareProposalEmail: m.prepare,
}));
vi.mock("@/lib/app-url", () => ({ getPublicAppUrl: () => "https://example.com" }));
vi.mock("@/components/sales-access", () => ({
  SalesAction: ({ children }: PropsWithChildren) => createElement("div", null, children),
}));
vi.mock("sonner", () => ({ toast: { error: m.error, success: vi.fn() } }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ children, open }: PropsWithChildren<{ open: boolean }>) =>
    open ? createElement("div", null, children) : null,
  DialogContent: ({ children }: PropsWithChildren) => createElement("div", null, children),
  DialogHeader: ({ children }: PropsWithChildren) => createElement("header", null, children),
  DialogTitle: ({ children }: PropsWithChildren) => createElement("h2", null, children),
  DialogDescription: ({ children }: PropsWithChildren) => createElement("p", null, children),
  DialogFooter: ({ children }: PropsWithChildren) => createElement("footer", null, children),
}));
import { SendProposalEmailDialog } from "./send-proposal-email-dialog";

let host: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.clearAllMocks();
  m.prepare.mockReset();
  m.prepare.mockResolvedValue({ ok: true });
  m.share.mockResolvedValue("approved-public-token");
  m.send.mockResolvedValue({ ok: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
async function render(blocked = false) {
  await act(async () =>
    root.render(
      createElement(SendProposalEmailDialog, {
        open: true,
        onOpenChange: m.close,
        proposalId: "10000000-0000-4000-8000-000000000001",
        title: "Proposta de consultoria",
        dealId: null,
        company: "Cliente",
        contact: "Contato",
        contactEmail: "recipient@example.com",
        onSent: m.sent,
        technicalReviewBlocked: blocked,
        sealed: false,
      }),
    ),
  );
}
async function send() {
  const button = Array.from(host.querySelectorAll("button")).find(
    (button) => button.textContent?.trim() === "Enviar",
  )!;
  await act(async () => button.click());
}

it("does not create a link or send an email when the atomic seal rejects a pending review", async () => {
  m.prepare.mockRejectedValue(new Error("Solicite e aplique nova revisão técnica."));
  await render();
  await send();
  expect(m.prepare).toHaveBeenCalledOnce();
  expect(m.share).not.toHaveBeenCalled();
  expect(m.send).not.toHaveBeenCalled();
  expect(m.error).toHaveBeenCalledWith(expect.stringContaining("nova revisão técnica"));
});

it("keeps an atomic authorization failure visible without sending or creating a public link", async () => {
  m.prepare.mockRejectedValue(new Error("Revisão indisponível"));
  await render();
  await send();
  expect(m.error).toHaveBeenCalledWith("Revisão indisponível");
  expect(m.share).not.toHaveBeenCalled();
  expect(m.send).not.toHaveBeenCalled();
  expect(host.querySelector("#pe-msg")).not.toBeNull();
});

it("disables sending without closing or clearing the composed message when the page gate changes", async () => {
  await render();
  const message = host.querySelector("#pe-msg") as HTMLTextAreaElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
      message,
      "Mensagem comercial preservada",
    );
    message.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await render(true);
  await send();
  expect((host.querySelector("#pe-msg") as HTMLTextAreaElement).value).toBe(
    "Mensagem comercial preservada",
  );
  expect(host.textContent).toContain("Sua mensagem permanece neste formulário");
  expect(m.prepare).not.toHaveBeenCalled();
  expect(m.send).not.toHaveBeenCalled();
});

it("commits the authorized seal before creating the public link and invoking email transport", async () => {
  await render();
  await send();
  expect(m.send).toHaveBeenCalledOnce();
  expect(m.prepare).toHaveBeenCalledOnce();
  expect(m.prepare.mock.invocationCallOrder[0]).toBeLessThan(m.share.mock.invocationCallOrder[0]!);
  expect(m.share.mock.invocationCallOrder[0]).toBeLessThan(m.send.mock.invocationCallOrder[0]!);
  expect(m.sent).toHaveBeenCalledOnce();
});

it("a failed email keeps the sealed version and retries through the same authorized preparation without unsealing", async () => {
  m.send.mockRejectedValueOnce(new Error("Falha de transporte"));
  await render();
  await send();
  expect(m.error).toHaveBeenCalledWith(
    expect.stringContaining("Proposta selada; e-mail não confirmado"),
  );
  expect(m.close).not.toHaveBeenCalled();
  expect(m.sent).toHaveBeenCalledOnce();
  const firstBody = m.send.mock.calls[0]![0].data.body_html;
  await send();
  expect(m.prepare).toHaveBeenCalledTimes(2);
  expect(m.prepare.mock.calls[1]).toEqual(m.prepare.mock.calls[0]);
  expect(m.send.mock.calls[1]![0].data.body_html).toBe(firstBody);
  expect(m.close).toHaveBeenCalledWith(false);
});
