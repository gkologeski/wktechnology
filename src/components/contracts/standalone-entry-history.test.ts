// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  workspace: "workspace-one" as string | null,
  user: "user-one" as string | null,
  permitted: true,
  loading: false,
  error: false,
  query: vi.fn(),
  proposal: vi.fn(),
  draft: vi.fn(),
  contract: vi.fn(),
  state: { data: null as null | Record<string, unknown>, isError: false },
}));
vi.mock("@/lib/access-control/use-permissions", () => ({
  usePermissions: () => ({
    workspaceId: m.workspace,
    canAny: () => m.permitted,
    isLoading: m.loading,
    isError: m.error,
    permissions: new Set(m.permitted ? ["view"] : []),
  }),
}));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: m.user ? { id: m.user } : null }) }));
vi.mock("@tanstack/react-query", () => ({
  useQuery: (options: unknown) => {
    m.query(options);
    return m.state;
  },
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/sales/standalone-entry.functions", () => ({
  getStandaloneProposalEntry: m.proposal,
  getStandaloneDraftEntry: m.draft,
  getStandaloneContractEntry: m.contract,
}));
vi.mock("@/lib/crm", () => ({ formatDateTime: (value: string) => value }));
import { StandaloneEntryHistory } from "./standalone-entry-history";
import type { StandaloneDocumentKind } from "@/lib/sales/standalone-entry";
let host: HTMLDivElement;
let root: Root;
const entry = {
  reason: "Motivo privado registrado",
  actor_name: "Editor autorizado",
  created_at: "2026-11-29T12:00:00Z",
  skipped_steps: ["Cotação"],
};
beforeEach(() => {
  vi.clearAllMocks();
  m.workspace = "workspace-one";
  m.user = "user-one";
  m.permitted = true;
  m.loading = false;
  m.error = false;
  m.state = { data: entry, isError: false };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
async function render(kind: StandaloneDocumentKind = "proposal", documentId = "document-one") {
  await act(async () => root.render(createElement(StandaloneEntryHistory, { kind, documentId })));
}

it("renders internal provenance without treating skipped steps as accepted", async () => {
  await render();
  expect(host.textContent).toContain(entry.reason);
  expect(host.textContent).toContain(entry.actor_name);
  expect(host.textContent).toContain("Não representam aprovações ou aceites");
});
it("removes cached reason immediately when current document-view permission is revoked", async () => {
  await render();
  m.permitted = false;
  await render();
  expect(host.textContent).toBe("");
  expect(m.query.mock.lastCall?.[0].enabled).toBe(false);
});
it.each(["loading", "error"] as const)(
  "suppresses private history during permission %s",
  async (field) => {
    m[field] = true;
    await render();
    expect(host.textContent).toBe("");
    expect(m.query.mock.lastCall?.[0].enabled).toBe(false);
  },
);
it("partitions the history cache by actor, workspace, document kind, ID and live grants", async () => {
  await render();
  const key = m.query.mock.lastCall?.[0].queryKey;
  m.workspace = "workspace-two";
  m.user = "user-two";
  await render("draft", "document-two");
  const next = m.query.mock.lastCall?.[0].queryKey;
  expect(next).not.toEqual(key);
  expect(next).toEqual(
    expect.arrayContaining(["user-two", "workspace-two", "draft", "document-two"]),
  );
});
it.each(["user", "workspace"] as const)("does not query when %s is absent", async (field) => {
  m[field] = null;
  m.state.data = null;
  await render();
  expect(m.query.mock.lastCall?.[0].enabled).toBe(false);
  expect(host.textContent).toBe("");
});
it.each(["proposal", "draft", "contract"] as const)(
  "uses only the %s-specific caller/RLS endpoint",
  async (kind) => {
    await render(kind);
    await m.query.mock.lastCall?.[0].queryFn();
    expect(m[kind]).toHaveBeenCalledWith({ data: { id: "document-one" } });
    for (const other of ["proposal", "draft", "contract"] as const)
      if (other !== kind) expect(m[other]).not.toHaveBeenCalled();
  },
);
it("shows a load failure and keeps a historical document without provenance free of invented metadata", async () => {
  m.state = { data: null, isError: true };
  await render();
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  m.state = { data: null, isError: false };
  await render();
  expect(host.textContent).toBe("");
});
