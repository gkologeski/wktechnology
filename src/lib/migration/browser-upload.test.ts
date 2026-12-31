import { expect, it, vi, beforeEach } from "vitest";
import { uploadViaSession } from "./browser-upload.functions";
const t = vi.hoisted(() => ({
  scope: vi.fn(),
  upload: vi.fn(),
  rpc: vi.fn(),
  adminStorage: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { rpc: t.rpc, storage: { from: t.adminStorage } },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => ({
    middleware: () => ({
      inputValidator: (validate: any) => ({
        handler:
          (fn: any) =>
          ({ data }: any) =>
            fn({
              data: validate(data),
              context: {
                userId: "u",
                supabase: { rpc: t.scope, storage: { from: () => ({ upload: t.upload }) } },
              },
            }),
      }),
    }),
  }),
}));
beforeEach(() => {
  vi.resetAllMocks();
  t.scope.mockResolvedValue({ data: true });
  t.rpc.mockImplementation(async (name: string) => ({
    data: name.endsWith("admit_server")
      ? { admitted: true, admission_id: "fake", version: 1 }
      : name.endsWith("proof")
        ? { recorded: true }
        : true,
  }));
  t.upload.mockImplementation(async (path: string) => ({ data: { id: "x", path }, error: null }));
});
const send = (bucket = "user-files", path = "u/f") =>
  uploadViaSession(bucket, path, new File(["abc"], "a"), { upsert: false });
it("sends only with the user session and records completion", async () => {
  await send();
  expect(t.adminStorage).not.toHaveBeenCalled();
  expect(t.upload).toHaveBeenCalledOnce();
  expect(t.rpc.mock.calls.map((c) => c[0])).toEqual([
    "migration_p2_admit_server",
    "migration_p2_upload_proof",
    "migration_p2_complete",
  ]);
  expect(t.upload.mock.calls[0][2].upsert).toBe(false);
});
it("rejects foreign keys and traversal before admission", async () => {
  for (const path of [
    "other/f",
    "u/../f",
    "u/%2e%2e/f",
    "u/f?x",
    "u/f#x",
    "u/f\\x",
    ...Array.from({ length: 32 }, (_, code) => "u/f" + String.fromCharCode(code)),
  ])
    await expect(send("user-files", path)).rejects.toThrow();
  await expect(send("unknown")).rejects.toThrow();
  expect(t.rpc).not.toHaveBeenCalled();
});
it("does not dispatch during a hold", async () => {
  t.rpc.mockResolvedValue({ data: { admitted: false, reason: "barrier_active" } });
  await expect(send()).rejects.toThrow();
  expect(t.upload).not.toHaveBeenCalled();
});
it("never settles an uncertain transfer", async () => {
  t.upload.mockRejectedValue(Error("timeout"));
  await expect(send()).rejects.toThrow();
  expect(t.rpc).toHaveBeenCalledOnce();
});
it("denies an ATS key belonging to another user before admission", async () => {
  await expect(send("ats-cvs", "other/cv.pdf")).rejects.toThrow();
  expect(t.rpc).not.toHaveBeenCalled();
});
it("preserves a definitive storage rejection without changing identity", async () => {
  t.upload.mockResolvedValue({
    data: null,
    error: { __isStorageError: true, name: "StorageApiError", status: 403, message: "denied" },
  });
  expect(await send()).toEqual({ error: { message: "denied" } });
  expect(t.rpc.mock.calls[1][1].p_outcome).toBe("failed");
  expect(t.adminStorage).not.toHaveBeenCalled();
});

it("upload policy permits scoped creation", async () => {
  await send();
  expect(t.scope).toHaveBeenCalledWith("shared_storage_object_access", {
    b: "user-files",
    p: "u/f",
    a: "create",
  });
  expect(t.upload).toHaveBeenCalledOnce();
});
it("upload policy requires permission", async () => {
  t.scope.mockResolvedValueOnce({ data: true }).mockResolvedValueOnce({ data: null });
  await expect(send()).rejects.toThrow("sem autorização");
  expect(t.rpc).not.toHaveBeenCalled();
});
it("upload policy enforces explicit deny", async () => {
  t.scope.mockResolvedValueOnce({ data: true }).mockResolvedValueOnce({ data: false });
  await expect(send("contract-attachments", "w/doc")).rejects.toThrow("sem autorização");
  expect(t.scope).toHaveBeenCalledWith("contract_attachment_storage_allowed", {
    p_path: "w/doc",
    p_write: true,
  });
  expect(t.upload).not.toHaveBeenCalled();
});
it("upload policy blocks foreign workspace", async () => {
  t.scope
    .mockResolvedValueOnce({ data: true })
    .mockResolvedValueOnce({ error: { message: "foreign" }, data: false });
  await expect(send("chat-attachments", "ws/foreign/msg/file")).rejects.toThrow();
  expect(t.rpc).not.toHaveBeenCalled();
});
it("upload policy blocks inactive member", async () => {
  t.scope.mockResolvedValueOnce({ data: false });
  await expect(send()).rejects.toThrow("Sessão");
  expect(t.scope).toHaveBeenCalledTimes(1);
  expect(t.rpc).not.toHaveBeenCalled();
});
