import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { assertChannelAccountOwnerOrAdmin } from "./channel-account-guard.server";

// O cliente simula a resposta da política restritiva channel_account_owner_or_admin:
// a linha só volta para o dono ou para o administrador ativo do mesmo workspace.
type Actor = { user: string; workspace: string; admin: boolean; active: boolean };
const row = { id: "acc-1", owner_id: "owner", workspace_id: "ws-1" };
function clientFor(actor: Actor): SupabaseClient {
  const visible =
    actor.user === row.owner_id ||
    (actor.workspace === row.workspace_id && actor.admin && actor.active);
  const q = {
    select: () => q,
    eq: () => q,
    maybeSingle: async () => ({ data: visible ? { id: row.id } : null, error: null }),
  };
  const profile = {
    select: () => profile,
    eq: () => profile,
    maybeSingle: async () => ({ data: { active_workspace_id: actor.workspace }, error: null }),
  };
  return { from: (t: string) => (t === "profiles" ? profile : q) } as unknown as SupabaseClient;
}
const run = (a: Actor) =>
  assertChannelAccountOwnerOrAdmin(clientFor(a), "email_accounts", row.id, a.user);

describe("conta conectada: dono ou admin", () => {
  it("channel account permits owner and active workspace admin", async () => {
    await expect(
      run({ user: "owner", workspace: "ws-1", admin: false, active: true }),
    ).resolves.toBeUndefined();
    await expect(
      run({ user: "adm", workspace: "ws-1", admin: true, active: true }),
    ).resolves.toBeUndefined();
  });
  it("channel account rejects colleague without admin key", async () => {
    await expect(
      run({ user: "colega", workspace: "ws-1", admin: false, active: true }),
    ).rejects.toThrow("própria conta de e-mail");
  });
  it("channel account rejects explicit deny even with workspace scope", async () => {
    await expect(
      run({ user: "gestor", workspace: "ws-1", admin: false, active: true }),
    ).rejects.toThrow();
  });
  it("channel account rejects admin of a foreign workspace", async () => {
    await expect(
      run({ user: "adm2", workspace: "ws-2", admin: true, active: true }),
    ).rejects.toThrow();
  });
  it("channel account rejects inactive admin membership", async () => {
    await expect(
      run({ user: "adm", workspace: "ws-1", admin: true, active: false }),
    ).rejects.toThrow();
    await expect(
      assertChannelAccountOwnerOrAdmin(
        clientFor({ user: "x", workspace: "ws-1", admin: true, active: false }),
        "calendar_accounts",
        "c",
        "x",
      ),
    ).rejects.toThrow("própria agenda");
  });
});
