import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { rpc: mocks.rpc } }));
import {
  assertLegacyInviteAllowed,
  requiresMemberPersonIdentity,
} from "./member-link-policy.server";
beforeEach(() => vi.clearAllMocks());
it("preserves the legacy path only when the selected workspace policy is explicitly off", async () => {
  mocks.rpc.mockResolvedValue({ data: false, error: null });
  await expect(assertLegacyInviteAllowed("workspace-a")).resolves.toBeUndefined();
  expect(mocks.rpc).toHaveBeenCalledWith("member_person_policy_required", { w: "workspace-a" });
});
it("redirects legacy account creation to the reviewed invitation before any account action", async () => {
  mocks.rpc.mockResolvedValue({ data: true, error: null });
  const account = vi.fn();
  await expect(
    (async () => {
      await assertLegacyInviteAllowed("workspace-b");
      account();
    })(),
  ).rejects.toThrow("Use o convite por link em Membros");
  expect(account).not.toHaveBeenCalled();
});
it.each([
  { data: null, error: null },
  { data: false, error: { message: "denied" } },
])("fails closed when policy verification is unavailable: %j", async (result) => {
  mocks.rpc.mockResolvedValue(result);
  await expect(requiresMemberPersonIdentity("workspace-a")).rejects.toThrow("conferir a política");
});
