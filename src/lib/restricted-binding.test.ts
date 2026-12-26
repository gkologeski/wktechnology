import { expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { withServerTransport, bindReservation, attest } from "./restricted.server";
vi.mock("@tanstack/react-start/server", () => ({
  getRequest: () => ({ headers: new Headers({ authorization: "Bearer fixture" }) }),
}));
vi.mock("./access-control/user-data-context.server", () => ({
  requireRequestClient: () => ({
    auth: { getClaims: async () => ({ data: { claims: { sub: id(1) } } }) },
  }),
}));
vi.mock("./access-control/enforce.server", () => ({ getActiveWorkspaceId: async () => id(2) }));
const id = (n: number) => "00000000-0000-4000-8000-00000000000" + n;
async function run(kind: string, mode: string) {
  const bytes = new TextEncoder().encode("%PDF-synthetic");
  const b = {
    workspaceId: id(mode === "foreign_workspace" ? 9 : 2),
    actorId: id(1),
    reservation: id(3),
    business: id(4),
    path: "test/object",
    mime: "application/pdf",
    size: bytes.length,
    bucket: kind === "legacy" ? "contract-signature-evidence" : "hiring-fiscal-documents",
    digest: createHash("sha256").update(bytes).digest("hex"),
  };
  const issue = vi.fn(async () => (mode === "allowed" ? "issued" : "denied"));
  const read = vi.fn(async () => ({ bytes, mime: b.mime }));
  const recover = vi.fn(
    async (_token: string, _binding: unknown, action: string) =>
      ({ status: "denied", renew: id(5), admit: "admitted", close: "closed" })[action],
  );
  const putOnce = vi.fn(async () => true);
  const service = { issue, read, recover, putOnce };
  const result = withServerTransport(
    mode === "missing_permission" ? {} : { RESTRICTED_RESERVATIONS: service },
    () => bindReservation(b, () => attest(b, () => b.mime, bytes)),
  );
  if (mode === "allowed") {
    await result;
    expect(read).toHaveBeenCalledOnce();
    expect(putOnce).toHaveBeenCalledOnce();
    return recover.mock.calls.at(-1)?.[2];
  }
  await expect(result).rejects.toThrow(
    mode === "foreign_workspace"
      ? "workspace"
      : mode === "missing_permission"
        ? "transport"
        : "issuance",
  );
  expect(read).not.toHaveBeenCalled();
  expect(putOnce).not.toHaveBeenCalled();
  return issue.mock.calls.length;
}
it("restricted legacy allowed", async () => {
  expect(await run("legacy", "allowed")).toBe("close");
});
it("restricted legacy missing_permission", async () => {
  expect(await run("legacy", "missing_permission")).toBe(0);
});
it("restricted legacy explicit_deny", async () => {
  expect(await run("legacy", "explicit_deny")).toBe(1);
});
it("restricted legacy foreign_workspace", async () => {
  expect(await run("legacy", "foreign_workspace")).toBe(0);
});
it("restricted legacy inactive_member", async () => {
  expect(await run("legacy", "inactive_member")).toBe(1);
});
it("restricted fiscal allowed", async () => {
  expect(await run("fiscal", "allowed")).toBe("close");
});
it("restricted fiscal missing_permission", async () => {
  expect(await run("fiscal", "missing_permission")).toBe(0);
});
it("restricted fiscal explicit_deny", async () => {
  expect(await run("fiscal", "explicit_deny")).toBe(1);
});
it("restricted fiscal foreign_workspace", async () => {
  expect(await run("fiscal", "foreign_workspace")).toBe(0);
});
it("restricted fiscal inactive_member", async () => {
  expect(await run("fiscal", "inactive_member")).toBe(1);
});
