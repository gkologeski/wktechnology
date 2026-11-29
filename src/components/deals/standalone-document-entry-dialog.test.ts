// @vitest-environment jsdom
import { act, createElement, type PropsWithChildren } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { STANDALONE_ENTRY_PERMISSIONS } from "@/lib/sales/standalone-entry";
import { STANDALONE_SERVICE_PERMISSIONS } from "@/lib/services/standalone-execution";

const m = vi.hoisted(() => ({
  workspace: "workspace-one",
  user: "user-one",
  loading: false,
  error: false,
  readOnly: false,
  denied: new Set<string>(),
  prepare: vi.fn(),
  proposal: vi.fn(),
  contract: vi.fn(),
  draft: vi.fn(),
  service: vi.fn(),
  close: vi.fn(),
  success: vi.fn(),
  toastError: vi.fn(),
}));
vi.mock("@/lib/access-control/use-permissions", () => ({
  usePermissions: () => ({
    workspaceId: m.workspace,
    isLoading: m.loading,
    isError: m.error,
    permissions: new Set(
      [
        ...Object.values(STANDALONE_ENTRY_PERMISSIONS),
        ...Object.values(STANDALONE_SERVICE_PERMISSIONS),
      ].filter((key) => !m.denied.has(key)),
    ),
    can: (key: string) => !m.denied.has(key),
    canAny: (keys: string[]) => keys.some((key) => !m.denied.has(key)),
  }),
}));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: m.user } }) }));
vi.mock("@/lib/view-as-client", () => ({ readViewAs: () => ({ readOnly: m.readOnly }) }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/sales/standalone-entry.functions", () => ({
  prepareStandaloneContractDraft: m.prepare,
}));
vi.mock("sonner", () => ({ toast: { success: m.success, error: m.toastError } }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ children }: PropsWithChildren) => createElement("div", null, children),
  DialogContent: ({ children }: PropsWithChildren) =>
    createElement("div", { role: "dialog" }, children),
  DialogHeader: ({ children }: PropsWithChildren) => createElement("header", null, children),
  DialogTitle: ({ children }: PropsWithChildren) => createElement("h2", null, children),
  DialogDescription: ({ children }: PropsWithChildren) => createElement("p", null, children),
  DialogFooter: ({ children }: PropsWithChildren) => createElement("footer", null, children),
}));
vi.mock("@/components/word-editor-lazy", () => ({
  WordEditor: ({ value, onChange }: { value: string; onChange: (value: string) => void }) =>
    createElement("textarea", {
      id: "test-draft-body",
      value,
      onChange: (event: { target: { value: string } }) => onChange(event.target.value),
    }),
}));

import { StandaloneDocumentEntryDialog } from "./standalone-document-entry-dialog";
const DEAL = "10000000-0000-4000-8000-000000000001";
const REASON = "Cliente solicitou iniciar por este documento.";
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.clearAllMocks();
  m.workspace = "workspace-one";
  m.user = "user-one";
  m.loading = false;
  m.error = false;
  m.readOnly = false;
  m.denied = new Set();
  m.prepare.mockResolvedValue({ draft_id: "new-draft", created: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
async function render(dealId = DEAL) {
  await act(async () =>
    root.render(
      createElement(StandaloneDocumentEntryDialog, {
        key: `${m.user}:${m.workspace}:${dealId}`,
        dealId,
        onClose: m.close,
        onProposal: m.proposal,
        onContract: m.contract,
        onDraft: m.draft,
        onService: m.service,
      }),
    ),
  );
}
function button(text: string) {
  const b = Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim() === text);
  if (!b) throw new Error(`Missing ${text}`);
  return b;
}
async function click(text: string) {
  await act(async () => button(text).click());
}
async function type(id: string, value: string) {
  const field = host.querySelector(`#${id}`) as HTMLTextAreaElement | HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      field instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype,
      "value",
    )!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("requires 10 nonblank reason characters and opens the canonical proposal form without creating a predecessor", async () => {
  await render();
  expect(button("Continuar").disabled).toBe(true);
  await type("standalone-entry-reason", "curto");
  expect(button("Continuar").disabled).toBe(true);
  await type("standalone-entry-reason", `  ${REASON}  `);
  await click("Continuar");
  expect(m.proposal).toHaveBeenCalledWith(REASON);
  expect(m.prepare).not.toHaveBeenCalled();
  expect(m.contract).not.toHaveBeenCalled();
});
it("rejects a missing special key even when normal view/create are present", async () => {
  m.denied.add(STANDALONE_ENTRY_PERMISSIONS.proposal);
  await render();
  await type("standalone-entry-reason", REASON);
  expect(button("Proposta sem cotação").disabled).toBe(true);
  expect(button("Continuar").disabled).toBe(true);
  await click("Continuar");
  expect(m.proposal).not.toHaveBeenCalled();
});
it("reacts to a live permission revocation before navigation", async () => {
  await render();
  await type("standalone-entry-reason", REASON);
  m.denied.add(STANDALONE_ENTRY_PERMISSIONS.proposal);
  await render();
  await click("Continuar");
  expect(m.proposal).not.toHaveBeenCalled();
});
it.each(["view", "create"])(
  "requires ordinary %s access in addition to the special key",
  async (action) => {
    for (const scope of ["own", "team", "workspace"])
      m.denied.add(`techsales.proposals.${action}.${scope}`);
    await render();
    await type("standalone-entry-reason", REASON);
    expect(button("Continuar").disabled).toBe(true);
  },
);
it.each(["loading", "error", "readOnly"] as const)("blocks every entry when %s", async (state) => {
  m[state] = true;
  await render();
  await type("standalone-entry-reason", REASON);
  expect(button("Proposta sem cotação").disabled).toBe(true);
  expect(button("Minuta sem proposta").disabled).toBe(true);
  expect(button("Contrato sem minuta ou proposta").disabled).toBe(true);
  await click("Continuar");
  expect(m.proposal).not.toHaveBeenCalled();
});
it("creates an own draft for legal review with a private reason, without pretending proposal acceptance", async () => {
  await render();
  await click("Minuta sem proposta");
  await type("standalone-entry-reason", REASON);
  expect(button("Criar para revisão jurídica").disabled).toBe(true);
  await type("standalone-draft-title", "Minuta de venda");
  await type("test-draft-body", "Cláusulas para o Jurídico.");
  await click("Criar para revisão jurídica");
  expect(m.prepare).toHaveBeenCalledWith({
    data: {
      dealId: DEAL,
      reason: REASON,
      title: "Minuta de venda",
      body: "Cláusulas para o Jurídico.",
    },
  });
  expect(m.draft).toHaveBeenCalledWith("new-draft");
  expect(m.proposal).not.toHaveBeenCalled();
  expect(m.contract).not.toHaveBeenCalled();
});
it("uses the canonical contract form and its permissions instead of creating the contract in the dialog", async () => {
  await render();
  await click("Contrato sem minuta ou proposta");
  await type("standalone-entry-reason", REASON);
  await click("Continuar");
  expect(m.contract).toHaveBeenCalledWith(REASON);
  expect(m.prepare).not.toHaveBeenCalled();
});
it("opens a separate operational service form without fabricating a document predecessor", async () => {
  await render();
  await click("Serviço sem contrato");
  await type("standalone-entry-reason", REASON);
  await click("Continuar");
  expect(m.service).toHaveBeenCalledWith(REASON);
  expect(m.prepare).not.toHaveBeenCalled();
  expect(m.proposal).not.toHaveBeenCalled();
  expect(m.contract).not.toHaveBeenCalled();
  expect(host.textContent).toContain("não gera cobranças ou pagamentos automaticamente");
});
it("does not offer the service entry with a denied service permission", async () => {
  m.denied.add(STANDALONE_SERVICE_PERMISSIONS.create);
  await render();
  expect(button("Serviço sem contrato").disabled).toBe(true);
  expect(m.service).not.toHaveBeenCalled();
});
it("preserves the draft and reports a creation failure without inventing an ID", async () => {
  m.prepare.mockRejectedValueOnce(new Error("Permissão de minuta revogada"));
  await render();
  await click("Minuta sem proposta");
  await type("standalone-entry-reason", REASON);
  await type("standalone-draft-title", "Meu texto");
  await click("Criar para revisão jurídica");
  expect(m.toastError).toHaveBeenCalledWith("Permissão de minuta revogada");
  expect(m.draft).not.toHaveBeenCalled();
  expect((host.querySelector("#standalone-draft-title") as HTMLInputElement).value).toBe(
    "Meu texto",
  );
});
it("clears private form values after switching the active workspace", async () => {
  await render();
  await type("standalone-entry-reason", REASON);
  m.workspace = "workspace-two";
  await render();
  expect((host.querySelector("#standalone-entry-reason") as HTMLTextAreaElement).value).toBe("");
});
it("ignores a late draft result after the actor or deal changes", async () => {
  let resolve!: (value: { draft_id: string; created: boolean }) => void;
  m.prepare.mockReturnValueOnce(
    new Promise((r) => {
      resolve = r;
    }),
  );
  await render();
  await click("Minuta sem proposta");
  await type("standalone-entry-reason", REASON);
  await type("standalone-draft-title", "Minuta");
  await click("Criar para revisão jurídica");
  m.user = "user-two";
  await render("other-deal");
  await act(async () => resolve({ draft_id: "stale", created: true }));
  expect(m.draft).not.toHaveBeenCalled();
  expect(m.success).not.toHaveBeenCalled();
  expect(button("Cancelar").disabled).toBe(false);
});

it("ignores a late draft result when the special permission is revoked during the request", async () => {
  let resolve!: (value: { draft_id: string; created: boolean }) => void;
  m.prepare.mockReturnValueOnce(
    new Promise((r) => {
      resolve = r;
    }),
  );
  await render();
  await click("Minuta sem proposta");
  await type("standalone-entry-reason", REASON);
  await type("standalone-draft-title", "Minuta");
  await click("Criar para revisão jurídica");
  m.denied.add(STANDALONE_ENTRY_PERMISSIONS.draft);
  await render();
  await act(async () => resolve({ draft_id: "stale", created: true }));
  expect(m.draft).not.toHaveBeenCalled();
  expect(m.success).not.toHaveBeenCalled();
  expect(button("Cancelar").disabled).toBe(false);
});
