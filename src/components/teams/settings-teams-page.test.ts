// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const mocks = vi.hoisted(() => ({
  listTeamMembers: vi.fn(),
  listPendingTeamInvites: vi.fn(),
  listWorkspaceJobRoles: vi.fn(),
  listWorkspacePermissionSets: vi.fn(),
  getMemberPersonContext: vi.fn(),
  setWorkspaceMemberStatus: vi.fn(),
  navigate: vi.fn(),
  search: {} as Record<string, unknown>,
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({
    options,
    useSearch: () => mocks.search,
    useNavigate: () => mocks.navigate,
  }),
  Link: ({ children }: { children?: ReactNode }) => createElement("a", null, children),
}));
vi.mock("@tanstack/react-start", () => ({
  useServerFn: (fn: unknown) => fn,
}));
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ user: { id: "u-active" } }),
}));
vi.mock("@/lib/access-control/use-permissions", () => {
  const perms = new Set([
    "system.members.view.workspace",
    "system.members.manage.workspace",
    "techpeople.member_links.view.workspace",
    "techpeople.member_links.manage.workspace",
  ]);
  return {
    usePermissions: () => ({
      workspaceId: "ws-1",
      isLoading: false,
      isError: false,
      permissions: perms,
      can: (k: string) => perms.has(k),
      canAny: (keys: string[]) => keys.some((k) => perms.has(k)),
    }),
    Can: ({ children }: { children?: ReactNode }) => createElement("span", null, children),
  };
});
vi.mock("@/lib/view-as-client", () => ({ readViewAs: () => null }));
vi.mock("@/lib/use-entitlements", () => ({
  useEntitlements: () => ({ plan: "pro", info: () => ({ limit: null }) }),
}));
vi.mock("@/lib/teams.functions", () => ({
  listTeamMembers: mocks.listTeamMembers,
  listPendingTeamInvites: mocks.listPendingTeamInvites,
  countAssignedToTeamMember: vi.fn(),
  updateTeamMember: vi.fn(),
  removeTeamMember: vi.fn(),
  listWorkspaceJobRoles: mocks.listWorkspaceJobRoles,
  listWorkspacePermissionSets: mocks.listWorkspacePermissionSets,
  setMemberJobRoles: vi.fn(),
  TEAM_ROLE_LABELS: { admin: "Admin", manager: "Gestor", member: "Membro" },
}));
vi.mock("@/lib/integrations/hubspot-owners.functions", () => ({
  setWorkspaceMemberStatus: mocks.setWorkspaceMemberStatus,
}));
vi.mock("@/lib/workspace-invites.functions", () => ({
  createWorkspaceInvite: vi.fn(),
  resendWorkspaceInvite: vi.fn(),
  revokeWorkspaceInvite: vi.fn(),
  bulkRevokeInvalidWorkspaceInvites: vi.fn(),
}));
vi.mock("@/lib/people/member-links.functions", () => ({
  MEMBER_PERSON_VIEW: "techpeople.member_links.view.workspace",
  MEMBER_PERSON_MANAGE: "techpeople.member_links.manage.workspace",
  getMemberPersonContext: mocks.getMemberPersonContext,
  setMemberPersonLink: vi.fn(),
  setMemberPersonPolicy: vi.fn(),
}));
vi.mock("@/lib/people/people.functions", () => ({
  PEOPLE_STATUS_LABELS: { active: "Ativo" },
}));
vi.mock("@/components/teams/unlinked-accounts-card", () => ({
  UnlinkedAccountsCard: () => createElement("div", null, "Unlinked"),
}));
vi.mock("@/components/teams/deactivate-member-dialog", () => ({
  DeactivateMemberDialog: () => null,
}));

import { Route } from "@/routes/_authenticated/settings.teams";

describe("settings.teams page", () => {
  let host: HTMLDivElement;
  let root: Root;
  let qc: QueryClient;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    vi.clearAllMocks();
    mocks.search = {};
    mocks.listTeamMembers.mockResolvedValue([
      {
        id: "ws-1:u-active",
        user_id: "u-active",
        full_name: "Ana Carvalho",
        phone: "+5548999990001",
        email: "ana@wktechnology.com.br",
        role: "admin",
        is_owner: true,
        pending: false,
        created_at: "2025-03-12T18:45:00.000Z",
        status: "active",
        primary_role_id: "jr-1",
        role_ids: ["jr-1"],
        extra_set_ids: ["ps-1"],
      },
      {
        id: "ws-1:u-inactive",
        user_id: "u-inactive",
        full_name: "Bruno Inativo",
        phone: "",
        email: "bruno@wktechnology.com.br",
        role: "member",
        is_owner: false,
        pending: false,
        created_at: "2024-01-10T10:00:00.000Z",
        status: "inactive",
        primary_role_id: null,
        role_ids: [],
        extra_set_ids: [],
      },
    ]);
    mocks.listPendingTeamInvites.mockResolvedValue([]);
    mocks.listWorkspaceJobRoles.mockResolvedValue([
      {
        id: "jr-1",
        name: "Comercial",
        description: null,
        color: null,
        is_system: false,
        data_scope: "workspace",
      },
    ]);
    mocks.listWorkspacePermissionSets.mockResolvedValue([
      {
        id: "ps-1",
        name: "Vendas",
        module: "crm",
        description: null,
        is_system: false,
        permission_keys: [],
      },
    ]);
    mocks.getMemberPersonContext.mockResolvedValue({
      canManage: true,
      policyRequired: false,
      policyRevision: 1,
      links: [],
      people: [],
      members: [],
      history: [],
    });

    qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    qc.clear();
    host.remove();
    vi.unstubAllGlobals();
  });

  it("carrega apenas membros ativos, oculta inativos, exibe Membro desde sem hora e não consulta vínculos ao abrir", async () => {
    const Component = Route.options.component as () => ReactNode;
    await act(async () => {
      root.render(createElement(QueryClientProvider, { client: qc }, createElement(Component)));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(mocks.listTeamMembers).toHaveBeenCalledWith({ data: { status: "active" } });
    expect(mocks.getMemberPersonContext).not.toHaveBeenCalled();

    const text = host.textContent ?? "";
    expect(text).toContain("1 membro ativo");
    expect(text).toContain("Ana Carvalho");
    expect(text).not.toContain("Bruno Inativo");
    expect(text).toContain("12/03/2025");
    expect(text).not.toMatch(/12\/03\/2025\s+\d{2}:\d{2}/);
    expect(text).not.toContain("GMT");
    expect(text).not.toContain("Conferindo regra do workspace");
  });

  it("consulta inativos sob demanda quando status=inactive, exibe selo Inativo e mantém vínculos sem consulta automática", async () => {
    mocks.search = { status: "inactive" };
    mocks.listTeamMembers.mockResolvedValue([
      {
        id: "ws-1:u-inactive",
        user_id: "u-inactive",
        full_name: "Bruno Inativo",
        phone: "",
        email: "bruno@wktechnology.com.br",
        role: "member",
        is_owner: false,
        pending: false,
        created_at: "2024-01-10T10:00:00.000Z",
        status: "inactive",
        primary_role_id: null,
        role_ids: [],
        extra_set_ids: [],
      },
    ]);

    const Component = Route.options.component as () => ReactNode;
    await act(async () => {
      root.render(createElement(QueryClientProvider, { client: qc }, createElement(Component)));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(mocks.listTeamMembers).toHaveBeenCalledWith({ data: { status: "inactive" } });
    expect(mocks.getMemberPersonContext).not.toHaveBeenCalled();

    const text = host.textContent ?? "";
    expect(text).toContain("1 membro inativo");
    expect(text).toContain("Bruno Inativo");
    expect(text).toContain("Inativo");
    expect(text).not.toContain("Ana Carvalho");
    expect(text).toContain("10/01/2024");
  });

  it("exibe estado vazio específico quando não há membros inativos", async () => {
    mocks.search = { status: "inactive" };
    mocks.listTeamMembers.mockResolvedValue([]);

    const Component = Route.options.component as () => ReactNode;
    await act(async () => {
      root.render(createElement(QueryClientProvider, { client: qc }, createElement(Component)));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(mocks.listTeamMembers).toHaveBeenCalledWith({ data: { status: "inactive" } });
    const text = host.textContent ?? "";
    expect(text).toContain("Nenhum membro inativo");
    expect(text).toContain("Ver membros ativos");
  });
});
