import { beforeEach, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";

import { withServerTransport } from "@/lib/restricted.server";
vi.mock("@tanstack/react-start/server", () => ({
  getRequest: () => ({ headers: new Headers({ authorization: "Bearer synthetic" }) }),
}));
vi.mock("@/lib/access-control/user-data-context.server", () => ({
  requireRequestClient: () => ({
    auth: {
      getClaims: async (token: string) => ({
        data: {
          claims: { sub: token === "synthetic" ? "00000000-0000-4000-8000-000000000001" : null },
        },
      }),
    },
  }),
}));
vi.mock("@/lib/access-control/enforce.server", () => ({
  getActiveWorkspaceId: async () => "00000000-0000-4000-8000-000000000002",
}));
import { bindReservation } from "@/lib/restricted.server";
import { attestReservedFiscalFile as verifyFile } from "./fiscal-attestation.server";
const bytes = new TextEncoder().encode("%PDF-1.7\nFiscal document fixture\n%%EOF");
const input = {
  workspaceId: "00000000-0000-4000-8000-000000000002",
  requestId: "00000000-0000-4000-8000-000000000003",
  documentId: "00000000-0000-4000-8000-000000000004",
  actorId: "00000000-0000-4000-8000-000000000001",
  path: "workspace/request/document",
  sha256: createHash("sha256").update(bytes).digest("hex"),
  size: bytes.length,
  mime: "application/pdf",
};

const id = "00000000-0000-4000-8000-000000000010";
const read = vi.fn(),
  issue = vi.fn(),
  recover = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  read.mockResolvedValue({ bytes, mime: input.mime });
  issue.mockResolvedValue("issued");
  recover.mockImplementation(
    async (_token: string, _: unknown, a: string) =>
      ({ status: "denied", renew: id, admit: "admitted", close: "closed" })[a],
  );
});
function run(x = input) {
  const b = {
    workspaceId: x.workspaceId,
    actorId: x.actorId,
    reservation: x.documentId,
    business: x.requestId,
    path: x.path,
    bucket: "hiring-fiscal-documents",
    size: x.size,
    digest: x.sha256,
    mime: x.mime,
  };
  return withServerTransport(
    { RESTRICTED_RESERVATIONS: { read, issue, recover, putOnce: vi.fn() } },
    () => bindReservation(b, () => verifyFile(x)),
  );
}
it("checks the complete fiscal reservation before closing", async () => {
  await run();
  const b = {
    workspaceId: input.workspaceId,
    actorId: input.actorId,
    reservation: input.documentId,
    business: input.requestId,
    path: input.path,
    bucket: "hiring-fiscal-documents",
    size: bytes.length,
    digest: input.sha256,
    mime: input.mime,
  };
  expect(issue).toHaveBeenCalledWith("synthetic", b);
  expect(read).toHaveBeenCalledWith("synthetic", b, id);
  expect(recover.mock.calls.slice(2)).toEqual([
    ["synthetic", b, "admit", id],
    ["synthetic", b, "close", id],
  ]);
});
it("rejects altered bytes even at equal size", async () => {
  const changed = bytes.slice();
  changed[12] ^= 1;
  read.mockResolvedValue({ bytes: changed, mime: input.mime });
  await expect(run()).rejects.toThrow("Integrity mismatch");
  expect(recover.mock.calls.map((c) => c[2])).toEqual(["status", "renew"]);
});
it("rejects incompatible MIME and size", async () => {
  for (const x of [
    { ...input, mime: "image/png" },
    { ...input, size: input.size + 1 },
  ])
    await expect(run(x)).rejects.toThrow("Integrity mismatch");
  expect(recover.mock.calls.map((c) => c[2])).toEqual(["status", "renew", "status", "renew"]);
});
it("fails closed without leaking provider errors", async () => {
  read.mockRejectedValueOnce(Error("private provider detail"));
  await expect(run()).rejects.toThrow("Storage unavailable");
  expect(recover.mock.calls.map((c) => c[2])).toEqual(["status", "renew"]);
});
it("rejects a different workspace or actor before issuing", async () => {
  for (const x of [
    { ...input, actorId: input.workspaceId },
    { ...input, workspaceId: input.actorId },
  ])
    await expect(run(x)).rejects.toThrow("Invalid reservation");
  expect(issue).not.toHaveBeenCalled();
});
it("resumes only after a fresh read and integrity check", async () => {
  issue.mockResolvedValueOnce("resume");
  await run();
  expect(read).toHaveBeenCalledTimes(1);
  expect(recover.mock.calls.map((c) => c[2])).toEqual(["status", "renew", "admit", "close"]);
});
it("refuses a changed object during recovery", async () => {
  issue.mockResolvedValueOnce("resume");
  read.mockResolvedValueOnce({ bytes: new Uint8Array(bytes.length), mime: input.mime });
  await expect(run()).rejects.toThrow("Integrity mismatch");
  expect(recover.mock.calls.map((c) => c[2])).toEqual(["status", "renew"]);
});
it("denies unknown issuance states before access", async () => {
  issue.mockResolvedValueOnce("unknown");
  await expect(run()).rejects.toThrow("Reservation issuance refused");
  expect(read).not.toHaveBeenCalled();
});
