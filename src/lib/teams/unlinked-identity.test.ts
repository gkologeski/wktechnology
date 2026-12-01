import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  guard: vi.fn(),
  from: vi.fn(),
  permission: vi.fn(),
  workspace: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock("@/lib/people/member-link-policy.server", () => ({
  assertLegacyInviteAllowed: mocks.guard,
}));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: mocks.from } }));
vi.mock("@/lib/access-control/enforce.server", () => ({
  assertPermission: mocks.permission,
  getActiveWorkspaceId: mocks.workspace,
}));
import { assertWorkspaceAdmin, linkAccountToWorkspace } from "./unlinked.server";
const client = { rpc: mocks.rpc } as unknown as SupabaseClient;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.permission.mockResolvedValue(undefined);
  mocks.workspace.mockResolvedValue("workspace");
  mocks.rpc.mockResolvedValue({ data: false, error: null });
  mocks.from.mockImplementation((table: string) => {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({
        data: table === "platform_admins" ? null : { role: "admin", status: "active" },
        error: null,
      }),
    };
    return query;
  });
});
it("blocks orphan-account activation under a mandatory person policy before all writes", async () => {
  mocks.guard.mockRejectedValue(new Error("Use o convite por link em Membros"));
  await expect(
    linkAccountToWorkspace({
      workspaceId: "workspace",
      workspaceCreatedBy: "owner",
      userId: "target",
      role: "member",
    }),
  ).rejects.toThrow("Use o convite por link em Membros");
  expect(mocks.guard).toHaveBeenCalledWith("workspace");
  expect(mocks.from).not.toHaveBeenCalled();
});
it("requires the actual active workspace and effective member-management permission", async () => {
  await expect(assertWorkspaceAdmin("workspace", "actor", client)).resolves.toBeUndefined();
  expect(mocks.permission).toHaveBeenCalledWith(
    client,
    "actor",
    "workspace",
    "system.members.manage.workspace",
  );
});
it.each(["missing", "deny"])(
  "rejects %s permissions without activating an account",
  async (mode) => {
    mocks.permission.mockRejectedValue(new Error("Permission " + mode));
    await expect(assertWorkspaceAdmin("workspace", "actor", client)).rejects.toThrow(
      "Permission " + mode,
    );
  },
);
it("rejects a different workspace even when its legacy role is administrator", async () => {
  mocks.workspace.mockResolvedValue("another-workspace");
  await expect(assertWorkspaceAdmin("workspace", "actor", client)).rejects.toThrow(
    "Workspace ativo incompatível",
  );
  expect(mocks.permission).not.toHaveBeenCalled();
});
it("does not permit an inactive legacy administrator to manage orphan accounts", async () => {
  mocks.from.mockImplementation((table: string) => {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({
        data: table === "platform_admins" ? null : { role: "admin", status: "inactive" },
        error: null,
      }),
    };
    return query;
  });
  await expect(assertWorkspaceAdmin("workspace", "actor", client)).rejects.toThrow("Apenas admins");
  expect(mocks.permission).not.toHaveBeenCalled();
});
it("preserves the explicit platform-administrator exception but refuses read-only views", async () => {
  mocks.from.mockImplementation(() => {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({ data: { user_id: "platform-actor" }, error: null }),
    };
    return query;
  });
  await expect(
    assertWorkspaceAdmin("workspace", "platform-actor", client),
  ).resolves.toBeUndefined();
  expect(mocks.permission).not.toHaveBeenCalled();
  mocks.rpc.mockResolvedValue({ data: true, error: null });
  await expect(assertWorkspaceAdmin("workspace", "platform-actor", client)).rejects.toThrow(
    "sessão de visualização",
  );
});
it("does not expand service-backed legacy member consultation to ordinary members with a view grant", async () => {
  mocks.from.mockImplementation((table: string) => {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({
        data: table === "platform_admins" ? null : { role: "member", status: "active" },
        error: null,
      }),
    };
    return query;
  });
  await expect(assertWorkspaceAdmin("workspace", "actor", client, "read")).rejects.toThrow(
    "Apenas admins",
  );
  expect(mocks.permission).not.toHaveBeenCalled();
});
it("allows an active administrator to consult with view permission in read-only mode without requiring manage", async () => {
  mocks.rpc.mockResolvedValue({ data: true, error: null });
  await expect(assertWorkspaceAdmin("workspace", "actor", client, "read")).resolves.toBeUndefined();
  expect(mocks.rpc).not.toHaveBeenCalled();
  expect(mocks.permission).toHaveBeenCalledWith(
    client,
    "actor",
    "workspace",
    "system.members.view.workspace",
  );
  await expect(assertWorkspaceAdmin("workspace", "actor", client, "mutate")).rejects.toThrow(
    "sessão de visualização",
  );
});
it("does not leak member consultation when its separate view key is denied", async () => {
  mocks.permission.mockRejectedValue(new Error("View permission denied"));
  await expect(assertWorkspaceAdmin("workspace", "actor", client, "read")).rejects.toThrow(
    "View permission denied",
  );
  expect(mocks.permission).toHaveBeenCalledWith(
    client,
    "actor",
    "workspace",
    "system.members.view.workspace",
  );
});
