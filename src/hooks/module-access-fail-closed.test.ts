import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({
  data: undefined as unknown,
  isLoading: false,
  isError: false,
  refetch: vi.fn(),
  actor: "member",
  workspace: "wk",
  permissionLoading: false,
  permissionError: false,
  keys: ["techpeople.people.view.own"],
}));
const mocks = vi.hoisted(() => ({ query: vi.fn(), session: vi.fn() }));
vi.mock("@tanstack/react-query", () => ({
  useQuery: (options: unknown) => {
    mocks.query(options);
    return state;
  },
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: () => vi.fn() }));
vi.mock("@/lib/modules/module-access.functions", () => ({ getMyModuleAccess: vi.fn() }));
vi.mock("@/lib/modules/licenses.functions", () => ({ getModuleLicenses: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getSession: mocks.session } },
}));
vi.mock("@/lib/access-control/permissions.functions", () => ({ getMyPermissions: vi.fn() }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: state.actor } }) }));
vi.mock("@/lib/access-control/use-permissions", async (original) => ({
  ...(await original<typeof import("@/lib/access-control/use-permissions")>()),
  usePermissions: () => ({
    workspaceId: state.workspace,
    isLoading: state.permissionLoading,
    isError: state.permissionError,
    permissions: new Set(state.keys),
  }),
}));
import { Can } from "@/lib/access-control/use-permissions";
import { useModuleAccess } from "./use-module-access";
import { useModuleLicenses } from "./use-module-licenses";
beforeEach(() => {
  vi.clearAllMocks();
  state.data = undefined;
  state.isLoading = false;
  state.isError = false;
  state.actor = "member";
  state.workspace = "wk";
  state.keys = ["techpeople.people.view.own"];
  state.permissionLoading = false;
  state.permissionError = false;
});
it.each(["loading", "error", "no-data", "no-workspace"])(
  "module and license queries deny during %s",
  (condition) => {
    state.data = {
      workspaceId: "wk",
      unrestricted: true,
      allowed: ["people"],
      enabled: ["people"],
    };
    if (condition === "loading") state.isLoading = true;
    if (condition === "error") state.isError = true;
    if (condition === "no-data") state.data = undefined;
    if (condition === "no-workspace")
      state.data = { workspaceId: null, unrestricted: true, allowed: ["people"] };
    expect(useModuleAccess().canAccessModule("people")).toBe(false);
    expect(useModuleAccess().soleModule).toBeNull();
    expect(useModuleLicenses().isLicensed("people")).toBe(false);
  },
);
it("a confirmed unrestricted configuration remains supported", () => {
  state.data = { workspaceId: "wk", unrestricted: true, allowed: [], enabled: [] };
  expect(useModuleAccess().canAccessModule("people")).toBe(true);
  expect(useModuleLicenses().isLicensed("people")).toBe(true);
});
it("confirmed restricted configuration only enables allowed modules", () => {
  state.data = { workspaceId: "wk", unrestricted: false, allowed: ["people"], enabled: ["people"] };
  expect(useModuleAccess().canAccessModule("people")).toBe(true);
  expect(useModuleAccess().canAccessModule("finance")).toBe(false);
  expect(useModuleAccess().soleModule).toBe("people");
  expect(useModuleLicenses().isLicensed("finance")).toBe(false);
});
it("missing login session returns a closed configuration", async () => {
  mocks.session.mockResolvedValue({ data: { session: null } });
  useModuleAccess();
  let opts = mocks.query.mock.calls.at(-1)?.[0] as {
    queryFn: () => Promise<{ unrestricted: boolean }>;
  };
  expect((await opts.queryFn()).unrestricted).toBe(false);
  useModuleLicenses();
  opts = mocks.query.mock.calls.at(-1)?.[0] as {
    queryFn: () => Promise<{ unrestricted: boolean }>;
  };
  expect((await opts.queryFn()).unrestricted).toBe(false);
});

it("a generic action Can cannot reuse a cached permission after an error", () => {
  state.data = { workspace_id: "wk", permissions: ["techpeople.people.update.workspace"] };
  let html = renderToStaticMarkup(
    h(Can, {
      permission: "techpeople.people.update.workspace",
      children: h("button", null, "save"),
    }),
  );
  expect(html).toContain("save");
  state.isError = true;
  html = renderToStaticMarkup(
    h(Can, {
      permission: "techpeople.people.update.workspace",
      children: h("button", null, "save"),
    }),
  );
  expect(html).not.toContain("save");
});

it("module cache keys separate actor workspace and effective grants", () => {
  useModuleAccess();
  const first = mocks.query.mock.calls.at(-1)?.[0].queryKey;
  state.actor = "other";
  useModuleAccess();
  expect(mocks.query.mock.calls.at(-1)?.[0].queryKey).not.toEqual(first);
  state.actor = "member";
  state.workspace = "other-ws";
  useModuleAccess();
  expect(mocks.query.mock.calls.at(-1)?.[0].queryKey).not.toEqual(first);
  state.workspace = "wk";
  state.keys = ["techprojects.projects.view.own"];
  useModuleAccess();
  expect(mocks.query.mock.calls.at(-1)?.[0].queryKey).not.toEqual(first);
});
it("module access rejects a cached response from another workspace", () => {
  state.data = { workspaceId: "previous", unrestricted: true, allowed: [] };
  expect(useModuleAccess().canAccessModule("finance")).toBe(false);
});
it("module access denies while effective permission refresh failed", () => {
  state.data = { workspaceId: "wk", unrestricted: true, allowed: [] };
  state.permissionError = true;
  expect(useModuleAccess().canAccessModule("finance")).toBe(false);
});
