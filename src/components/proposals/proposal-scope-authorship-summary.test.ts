// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  get: vi.fn(),
  allowed: true,
  technicalAllowed: true,
  workspace: "workspace-one",
  user: "user-one",
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/proposals/proposal-technical-scope.functions", () => ({
  getProposalTechnicalScopeReview: m.get,
}));
vi.mock("@/lib/access-control/use-permissions", () => ({
  usePermissions: () => ({
    workspaceId: m.workspace,
    isLoading: false,
    isError: false,
    can: (key: string) =>
      key.startsWith("techsales.technical_scope.") ? m.technicalAllowed : m.allowed,
  }),
}));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: m.user } }) }));
import { ProposalScopeAuthorshipSummary } from "./proposal-scope-authorship-summary";

const ID = "10000000-0000-4000-8000-000000000001";
let host: HTMLDivElement, root: Root, qc: QueryClient;
const onStatus = vi.fn();
beforeEach(() => {
  m.get.mockReset();
  m.allowed = true;
  m.technicalAllowed = true;
  m.workspace = "workspace-one";
  m.user = "user-one";
  onStatus.mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  qc = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  await act(async () => root.unmount());
  qc.clear();
  host.remove();
});
async function render() {
  await act(async () =>
    root.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(ProposalScopeAuthorshipSummary, { id: ID, onStatusChange: onStatus }),
      ),
    ),
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 25));
  });
}

it("shows a pending review on the private page and reports its gate before sending", async () => {
  m.get.mockResolvedValue({
    state: "requires_review",
    actorName: "Editor",
    authorKind: "technical",
    sourceActorName: "Autor",
    requestId: ID,
    responseVersion: 2,
    reviewedScope: null,
    updatedAt: "2026-11-29T12:00:00Z",
    changedFields: ["Escopo técnico geral"],
  });
  await render();
  expect(host.textContent).toContain("Nova revisão técnica necessária");
  expect(onStatus).toHaveBeenLastCalledWith(ID, "requires_review");
  expect(host.querySelector("button")).toBeNull();
});

it("allows a legacy proposal with no registered contribution but exposes failure instead of fabricating that state", async () => {
  m.get.mockResolvedValue(null);
  await render();
  expect(onStatus).toHaveBeenLastCalledWith(ID, "none");
  expect(host.textContent).toContain("Nenhuma resposta técnica vinculada");
  m.workspace = "workspace-two";
  m.get.mockRejectedValue(new Error("Acesso negado"));
  await render();
  expect(onStatus).toHaveBeenLastCalledWith(ID, "error");
  expect(host.textContent).toContain("Não foi possível conferir a revisão técnica");
  expect(host.textContent).not.toContain("Nenhuma resposta técnica vinculada");
});

it("hides prior provenance when workspace changes and does not query without permission", async () => {
  m.get.mockResolvedValue({
    state: "technical",
    actorName: "Editor",
    authorKind: "technical",
    sourceActorName: "AUTOR_ANTIGO",
    requestId: ID,
    responseVersion: 2,
    reviewedScope: null,
    updatedAt: "2026-11-29T12:00:00Z",
    changedFields: [],
  });
  await render();
  expect(host.textContent).toContain("AUTOR_ANTIGO");
  m.workspace = "workspace-two";
  m.get.mockImplementation(() => new Promise(() => {}));
  await render();
  expect(host.textContent).not.toContain("AUTOR_ANTIGO");
  expect(onStatus).toHaveBeenLastCalledWith(ID, "loading");
  const calls = m.get.mock.calls.length;
  m.allowed = false;
  await render();
  expect(host.textContent).toBe("");
  expect(m.get).toHaveBeenCalledTimes(calls);
  expect(onStatus).toHaveBeenLastCalledWith(ID, "error");
});

it("redacts cached request provenance immediately when technical permission is revoked while proposal reading remains", async () => {
  m.get.mockResolvedValue({
    state: "requires_review",
    actorName: "Editor comercial",
    authorKind: "technical",
    sourceActorName: "AUTOR_TECNICO_PRIVADO",
    requestId: ID,
    responseVersion: 27,
    reviewedScope: { general: { objective: "BASELINE_PRIVADA" } },
    updatedAt: "2026-11-29T12:00:00Z",
    changedFields: ["Escopo técnico geral"],
  });
  await render();
  expect(host.textContent).toContain("AUTOR_TECNICO_PRIVADO");
  expect(host.textContent).toContain("resposta versão 27");
  const calls = m.get.mock.calls.length;
  m.technicalAllowed = false;
  await render();
  expect(m.allowed).toBe(true);
  expect(m.get).toHaveBeenCalledTimes(calls);
  expect(host.textContent).not.toContain("AUTOR_TECNICO_PRIVADO");
  expect(host.textContent).not.toContain("resposta versão 27");
  expect(host.textContent).not.toContain("BASELINE_PRIVADA");
  expect(host.textContent).toContain("Nova revisão técnica necessária");
  expect(host.textContent).toContain("Última alteração por Editor comercial");
  expect(onStatus).toHaveBeenLastCalledWith(ID, "requires_review");
});
