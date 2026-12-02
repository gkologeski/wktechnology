import { describe, it, expect } from "vitest";
import { assertAccessManagementPermission } from "./access-admin-guard.server";
const client = (data: unknown, error: unknown = null) => ({ rpc: async () => ({ data, error }) });
describe("access management matrix guard", () => {
  it("accepts only the effective workspace key from the canonical object map", async () => {
    expect(
      await assertAccessManagementPermission(
        client({ workspace: "A", keys: { "system.roles.view.workspace": true }, read_only: false }),
        "view",
        "A",
      ),
    ).toBe("A");
    await expect(
      assertAccessManagementPermission(
        client({ workspace: "A", keys: { "system.roles.view.own": true } }),
        "view",
        "A",
      ),
    ).rejects.toThrow();
    await expect(
      assertAccessManagementPermission(
        client({ workspace: "A", keys: { "system.roles.view.workspace": false } }),
        "view",
        "A",
      ),
    ).rejects.toThrow();
  });
  it("rejects workspace changes, read-only writes and context errors", async () => {
    const ctx = {
      workspace: "A",
      keys: { "system.roles.manage.workspace": true },
      read_only: true,
    };
    await expect(assertAccessManagementPermission(client(ctx), "manage", "A")).rejects.toThrow();
    await expect(
      assertAccessManagementPermission(client({ ...ctx, read_only: false }), "manage", "B"),
    ).rejects.toThrow();
    await expect(
      assertAccessManagementPermission(client(null, { message: "unavailable" }), "view"),
    ).rejects.toThrow("unavailable");
  });

  it("permite gerenciar matriz de permissões para membro ativo com system.roles.manage.workspace", async () => {
    expect(
      await assertAccessManagementPermission(
        client({
          workspace: "A",
          keys: { "system.roles.manage.workspace": true },
          read_only: false,
        }),
        "manage",
        "A",
      ),
    ).toBe("A");
  });

  it("bloqueia alteração da matriz de permissões quando falta system.roles.manage.workspace", async () => {
    await expect(
      assertAccessManagementPermission(
        client({ workspace: "A", keys: { "system.roles.view.workspace": true }, read_only: false }),
        "manage",
        "A",
      ),
    ).rejects.toThrow("Sem permissão");
  });

  it("bloqueia alteração da matriz de permissões quando há deny explícito", async () => {
    await expect(
      assertAccessManagementPermission(
        client({
          workspace: "A",
          keys: { "system.roles.manage.workspace": false },
          read_only: false,
        }),
        "manage",
        "A",
      ),
    ).rejects.toThrow("Sem permissão");
  });

  it("bloqueia alteração da matriz de permissões para outro workspace", async () => {
    await expect(
      assertAccessManagementPermission(
        client({
          workspace: "A",
          keys: { "system.roles.manage.workspace": true },
          read_only: false,
        }),
        "manage",
        "B",
      ),
    ).rejects.toThrow("Sem permissão");
  });

  it("bloqueia alteração da matriz de permissões para membro inativo sem workspace ativo", async () => {
    await expect(
      assertAccessManagementPermission(
        client({ workspace: null, keys: {}, read_only: false }),
        "manage",
        "A",
      ),
    ).rejects.toThrow("Sem permissão");
  });
});
