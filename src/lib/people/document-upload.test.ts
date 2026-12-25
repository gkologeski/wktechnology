import { beforeEach, describe, expect, it, vi } from "vitest";

// Envio de documento de pessoa pelo servidor. O controle de acesso é o real
// (assertHrRecordAccess → hr_record_access no cliente do usuário); o banco, o
// armazenamento e a barreira são fictícios. Nenhum serviço real é chamado.
const mocks = vi.hoisted(() => ({ adminRpc: vi.fn(), upload: vi.fn(), bucket: vi.fn() }));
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
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/lib/access-control/active-workspace.middleware", () => ({
  requireWorkspaceContext: () => ({}),
}));
vi.mock("@/lib/access-control/enforce.server", () => ({
  getActiveWorkspaceId: vi.fn(),
  assertAnyPermission: vi.fn(),
}));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc: mocks.adminRpc,
    storage: { from: (bucket: string) => (mocks.bucket(bucket), { upload: mocks.upload }) },
  },
}));
import { createDocumentUpload } from "./documents.functions";
import { buildUploadForm } from "@/lib/upload-form";

const PERSON = "aaaaaaaa-0000-4000-8000-000000000001";
const DOCUMENT = "bbbbbbbb-0000-4000-8000-000000000001";
const OWNER = "cccccccc-0000-4000-8000-000000000001";
type Access = { data: unknown; error: { message: string } | null };
/** Cliente fictício do usuário: decisão do banco e linhas visíveis sob RLS. */
function caller(opts: { access?: Access; person?: unknown; document?: unknown }) {
  const rpc = vi.fn(async (_name: string, _args: Record<string, unknown>) => {
    return opts.access ?? { data: true, error: null };
  });
  const from = vi.fn((table: string) => ({
    select: () => ({
      eq: () => ({
        maybeSingle: async () => ({
          data:
            table === "people"
              ? opts.person === undefined
                ? { owner_id: OWNER }
                : opts.person
              : (opts.document ?? null),
          error: null,
        }),
      }),
    }),
  }));
  return { rpc, from };
}
const form = (meta: Record<string, unknown> = {}) =>
  buildUploadForm(new File(["conteudo-ficticio"], "RG frente.pdf", { type: "application/pdf" }), {
    person_id: PERSON,
    file_name: "RG frente.pdf",
    ...meta,
  });
const send = async (client: ReturnType<typeof caller>, data?: FormData) =>
  (createDocumentUpload as unknown as (a: unknown) => Promise<Record<string, unknown>>)({
    data: data ?? (await form()),
    context: { supabase: client, userId: "ator-ficticio" },
  });
const untouched = () => {
  expect(mocks.adminRpc).not.toHaveBeenCalled();
  expect(mocks.upload).not.toHaveBeenCalled();
};

beforeEach(() => {
  vi.clearAllMocks();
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

describe("person document upload routed through the server", () => {
  it("document upload allowed: the server stores it under the person and returns no write link", async () => {
    const client = caller({});
    const result = await send(client);
    expect(client.rpc).toHaveBeenCalledWith("hr_record_access", {
      _resource: "person_documents",
      _action: "create",
      _id: PERSON,
    });
    expect(Object.keys(result)).toEqual(["path"]);
    expect(String(result["path"])).toMatch(
      new RegExp(`^${OWNER}/${PERSON}/[0-9a-f-]{36}-RG_frente\\.pdf$`),
    );
    expect(mocks.bucket).toHaveBeenCalledWith("people-documents");
    expect(mocks.upload).toHaveBeenCalledTimes(1);
    expect(mocks.upload.mock.calls[0]![0]).toBe(result["path"]);
    expect(mocks.upload.mock.calls[0]![2]).toEqual({
      contentType: "application/pdf",
      upsert: false,
    });
    expect(mocks.adminRpc.mock.calls.map((c) => c[0])).toEqual([
      "migration_p2_admit_server",
      "migration_p2_upload_proof",
      "migration_p2_complete",
    ]);
  });

  it("document upload without the permission is refused before any admission or storage write", async () => {
    await expect(send(caller({ access: { data: false, error: null } }))).rejects.toThrow(
      "sem permissão",
    );
    untouched();
  });

  it("document upload under an explicit deny is refused before any admission or storage write", async () => {
    await expect(
      send(caller({ access: { data: null, error: { message: "Ação negada por política." } } })),
    ).rejects.toThrow("Ação negada por política.");
    untouched();
  });

  it("document upload for a person of another workspace is refused before any storage write", async () => {
    // RLS hides the person of another workspace even when a stale decision says yes.
    await expect(send(caller({ person: null }))).rejects.toThrow("Pessoa não encontrada");
    // Replacing a file: the document must belong to the informed person.
    const client = caller({ document: { person_id: "dddddddd-0000-4000-8000-000000000009" } });
    await expect(send(client, await form({ document_id: DOCUMENT }))).rejects.toThrow(
      "não pertence à pessoa",
    );
    expect(client.rpc).toHaveBeenCalledWith("hr_record_access", {
      _resource: "documents",
      _action: "update",
      _id: DOCUMENT,
    });
    untouched();
  });

  it("document upload by an inactive member is refused before any admission or storage write", async () => {
    await expect(
      send(
        caller({ access: { data: null, error: { message: "Membro inativo neste workspace." } } }),
      ),
    ).rejects.toThrow("Membro inativo");
    untouched();
  });

  it("document upload stops at the write barrier and never falls back to another path", async () => {
    mocks.adminRpc.mockResolvedValue({
      data: { admitted: false, reason: "barrier_active" },
      error: null,
    });
    await expect(send(caller({}))).rejects.toThrow("temporariamente suspenso");
    expect(mocks.upload).not.toHaveBeenCalled();
  });
});
