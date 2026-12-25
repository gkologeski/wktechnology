import { beforeEach, describe, expect, it, vi } from "vitest";

// Envio de mídia pelo servidor. O controle da reserva é o real (workRpc →
// shared_media_begin no cliente do usuário); banco, armazenamento e barreira
// são fictícios. Nenhum serviço real é chamado.
const mocks = vi.hoisted(() => ({
  adminRpc: vi.fn(),
  upload: vi.fn(),
  workspace: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validator: ((d: unknown) => unknown) | undefined;
    const chain = {
      middleware: () => chain,
      inputValidator(fn: (d: unknown) => unknown) {
        validator = fn;
        return chain;
      },
      handler:
        (fn: (a: { data: unknown; context: unknown }) => unknown) =>
        async (a: { data?: unknown; context: unknown }) =>
          fn({ data: validator ? validator(a.data) : a.data, context: a.context }),
    };
    return chain;
  },
}));
vi.mock("@/lib/access-control/shared-permission.middleware", () => ({
  requireSharedPermission: () => ({}),
}));
vi.mock("@/lib/active-workspace.server", () => ({ resolveActiveWorkspace: mocks.workspace }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { rpc: mocks.adminRpc, storage: { from: () => ({ upload: mocks.upload }) } },
}));
import { uploadMediaFile } from "./media.functions";
import { buildUploadForm } from "@/lib/upload-form";

const WS = "aaaaaaaa-0000-4000-8000-00000000000a";
const RESERVED = `${WS}/2026/12/11111111-1111-4111-8111-111111111111-logo.png`;
const callerRpc = vi.fn();
const send = async (file?: File) =>
  (uploadMediaFile as unknown as (a: unknown) => Promise<Record<string, unknown>>)({
    data: await buildUploadForm(
      file ?? new File([new Uint8Array(64)], "Logo.PNG", { type: "image/png" }),
      { filename: "Logo.PNG" },
    ),
    context: { supabase: { rpc: callerRpc }, userId: "ator-ficticio" },
  });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.workspace.mockResolvedValue(WS);
  callerRpc.mockResolvedValue({ data: RESERVED, error: null });
  mocks.adminRpc.mockImplementation(async (name: string) =>
    name === "migration_p2_admit_server"
      ? { data: { admitted: true, admission_id: "adm-ficticia", version: 0 }, error: null }
      : { data: name === "migration_p2_complete" ? true : { recorded: true }, error: null },
  );
  mocks.upload.mockImplementation(async (path: string) => ({
    data: { id: "objeto-ficticio", path },
    error: null,
  }));
});

describe("media upload routed through the server", () => {
  it("stores the file at the path reserved for the caller and returns no write link", async () => {
    const result = await send();
    expect(callerRpc).toHaveBeenCalledWith("shared_media_begin", {
      filename: "Logo.png",
      folder: null,
    });
    expect(Object.keys(result).sort()).toEqual([
      "bucket",
      "filename",
      "path",
      "sha256",
      "size_bytes",
      "workspace_id",
    ]);
    expect(result["path"]).toBe(RESERVED);
    expect(mocks.upload).toHaveBeenCalledTimes(1);
    expect(mocks.upload.mock.calls[0]![0]).toBe(RESERVED);
    expect(mocks.upload.mock.calls[0]![2]).toEqual({ contentType: "image/png", upsert: false });
  });

  it("writes nothing when the database refuses the reservation", async () => {
    callerRpc.mockResolvedValue({
      data: null,
      error: { message: "Sem permissão para esta ação." },
    });
    await expect(send()).rejects.toThrow("Sem permissão");
    expect(mocks.adminRpc).not.toHaveBeenCalled();
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it("refuses a file type outside the list before reserving anything", async () => {
    await expect(
      send(new File([new Uint8Array(8)], "script.sh", { type: "application/x-sh" })),
    ).rejects.toThrow("Tipo de arquivo não permitido");
    expect(callerRpc).not.toHaveBeenCalled();
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it("stops at the write barrier, keeps an unconfirmed send blocked and never falls back", async () => {
    mocks.adminRpc.mockResolvedValueOnce({
      data: { admitted: false, reason: "barrier_active" },
      error: null,
    });
    await expect(send()).rejects.toThrow("temporariamente suspenso");
    expect(mocks.upload).not.toHaveBeenCalled();
    mocks.upload.mockRejectedValueOnce(new Error("timeout"));
    await expect(send()).rejects.toThrow("Não foi possível confirmar o envio");
    // Only the admission was recorded: no receipt and no terminal state for the unconfirmed send.
    expect(mocks.adminRpc.mock.calls.map((c) => c[0])).toEqual([
      "migration_p2_admit_server",
      "migration_p2_admit_server",
    ]);
  });
});
