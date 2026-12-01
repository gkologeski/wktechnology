// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { MemberPersonLinkCard } from "./member-person-link-card";

const mocks = vi.hoisted(() => ({
  actor: "actor-a" as string | null,
  workspace: "workspace-a",
  loading: false,
  failed: false,
  permissions: new Set<string>(),
  view: null as null | {
    viewId: string;
    mode: "user" | "role";
    readOnly: boolean;
    expiresAt: string;
    admin: { access_token: string; refresh_token: string };
  },
  result: {} as Record<string, unknown>,
  queryOptions: [] as Array<{ queryKey: unknown[]; enabled: boolean }>,
}));
vi.mock("@/lib/people/people.functions", () => ({ PEOPLE_STATUS_LABELS: { active: "Ativo" } }));
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ user: mocks.actor ? { id: mocks.actor } : null }),
}));
vi.mock("@/lib/access-control/use-permissions", () => ({
  usePermissions: () => ({
    workspaceId: mocks.workspace,
    isLoading: mocks.loading,
    isError: mocks.failed,
    permissions: mocks.permissions,
    can: (key: string) => mocks.permissions.has(key),
    canAny: (keys: string[]) => keys.some((key) => mocks.permissions.has(key)),
  }),
}));
vi.mock("@/lib/view-as-client", () => ({ readViewAs: () => mocks.view }));
vi.mock("@tanstack/react-query", () => ({
  useQuery: (options: { queryKey: unknown[]; enabled: boolean }) => {
    mocks.queryOptions.push(options);
    return mocks.result;
  },
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: unknown }) => createElement("a", null, children as never),
}));
vi.mock("@/components/ui/dialog", () => {
  const part = ({ children }: { children?: ReactNode }) => createElement("div", null, children);
  return {
    Dialog: ({ open, children }: { open: boolean; children?: ReactNode }) =>
      open ? createElement("section", { role: "dialog" }, children) : null,
    DialogContent: part,
    DialogHeader: part,
    DialogFooter: part,
    DialogTitle: part,
    DialogDescription: part,
  };
});
vi.mock("@/lib/people/member-links.functions", () => ({
  MEMBER_PERSON_VIEW: "techpeople.member_links.view.workspace",
  MEMBER_PERSON_MANAGE: "techpeople.member_links.manage.workspace",
  getMemberPersonContext: vi.fn(),
  setMemberPersonLink: vi.fn(),
}));

function render() {
  return renderToStaticMarkup(createElement(MemberPersonLinkCard, { personId: "person-a" }));
}
beforeEach(() => {
  mocks.actor = "actor-a";
  mocks.workspace = "workspace-a";
  mocks.loading = false;
  mocks.failed = false;
  mocks.view = null;
  mocks.permissions = new Set([
    "techpeople.member_links.view.workspace",
    "techpeople.member_links.manage.workspace",
    "system.members.manage.workspace",
  ]);
  mocks.queryOptions = [];
  mocks.result = {
    isFetchedAfterMount: true,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
    data: {
      canManage: true,
      links: [
        {
          memberId: "member-a",
          memberName: "Conta de RH protegida",
          memberStatus: "active",
          identityKind: "collaborator",
          person: { id: "person-a", label: "Pessoa protegida" },
          linkStatus: "linked",
          revision: 2,
        },
      ],
      people: [],
      members: [],
      history: [],
    },
  };
});
it("renders only the authorized minimal account link, without financial or HR private fields", () => {
  const html = render();
  expect(html).toContain("Conta de RH protegida");
  expect(html).toContain("Acesso ao TechERP");
  expect(html).not.toMatch(/salário|pix|psicossocial|bank_account/);
});
it.each([{ isFetching: true }, { isError: true }, { isFetchedAfterMount: false }])(
  "never displays cached account identity while the new read is unresolved or failed: %j",
  (state) => {
    mocks.result = { ...mocks.result, ...state };
    const html = render();
    expect(html).not.toContain("Conta de RH protegida");
    expect(html).not.toContain("Consultar membro");
  },
);
it("permission failure and logout block the loader and suppress cached identity", () => {
  mocks.failed = true;
  expect(render()).toBe("");
  expect(mocks.queryOptions.at(-1)?.enabled).toBe(false);
  mocks.failed = false;
  mocks.actor = null;
  expect(render()).toBe("");
  expect(mocks.queryOptions.at(-1)?.enabled).toBe(false);
});
it("actor, workspace and view-as identity separate caches without copying administrator tokens", () => {
  render();
  const first = JSON.stringify(mocks.queryOptions.at(-1)?.queryKey);
  mocks.actor = "actor-b";
  render();
  const actor = JSON.stringify(mocks.queryOptions.at(-1)?.queryKey);
  expect(actor).not.toBe(first);
  mocks.workspace = "workspace-b";
  render();
  const workspace = JSON.stringify(mocks.queryOptions.at(-1)?.queryKey);
  expect(workspace).not.toBe(actor);
  mocks.view = {
    viewId: "view-b",
    mode: "role",
    readOnly: true,
    expiresAt: "2030-01-01",
    admin: { access_token: "PRIVATE_ACCESS_TOKEN", refresh_token: "PRIVATE_REFRESH_TOKEN" },
  };
  const html = render();
  const view = JSON.stringify(mocks.queryOptions.at(-1)?.queryKey);
  expect(view).not.toBe(workspace);
  expect(view).not.toMatch(/PRIVATE_ACCESS_TOKEN|PRIVATE_REFRESH_TOKEN/);
  expect(html).not.toContain("Gerenciar vínculo da conta");
});
it("an unavailable HR association is not disclosed through the member label", () => {
  const data = mocks.result.data as { links: Array<{ linkStatus: string }> };
  data.links[0].linkStatus = "unavailable";
  const html = render();
  expect(html).not.toContain("Conta de RH protegida");
  expect(html).toContain("Vínculo indisponível");
});

it("member administration alone does not expose the TechPeople association", () => {
  mocks.permissions = new Set(["system.members.manage.workspace"]);
  expect(render()).toBe("");
  expect(mocks.queryOptions.at(-1)?.enabled).toBe(false);
});

it("closes an open association draft immediately when the authenticated actor changes", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(createElement(MemberPersonLinkCard, { personId: "person-a" })),
    );
    const manage = [...host.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Gerenciar vínculo"),
    );
    expect(manage).toBeDefined();
    await act(async () => manage!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(host.querySelector('[role="dialog"]')).not.toBeNull();
    mocks.actor = "actor-b";
    await act(async () =>
      root.render(createElement(MemberPersonLinkCard, { personId: "person-a" })),
    );
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
