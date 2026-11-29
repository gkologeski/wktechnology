import { afterEach, describe, expect, it, vi } from "vitest";
import {
  canDiagnoseApolloConnection,
  diagnoseApolloConnection,
} from "./apollo-connection-health.server";

const mock = vi.hoisted(() => ({ admin: vi.fn() }));
vi.mock("@/lib/access-control/access-admin-guard.server", () => ({
  assertActiveWorkspaceAdmin: mock.admin,
}));
const actor = {
  supabase: {},
  userId: "actor",
} as Parameters<typeof diagnoseApolloConnection>[0];

function prepare() {
  vi.stubEnv("APOLLO_MOBILE_5000_WORKSPACE_ID", "workspace");
  vi.stubEnv("APOLLO_API_KEY", "fake-test-connection-key");
  vi.stubEnv("APOLLO_MOBILE_5000_SINGLE_TEST", "");
  vi.stubEnv("APOLLO_MOBILE_5000_VERIFIED_UNIT_MAX", "");
  vi.stubEnv("APOLLO_MOBILE_5000_VERIFIED_CONNECTION", "");
  vi.stubEnv("LOVABLE_API_KEY", "fake-gateway");
  mock.admin.mockResolvedValue("workspace");
  const request = vi.fn();
  vi.stubGlobal("fetch", request);
  return request;
}

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Apollo health diagnosis", () => {
  it("usa exclusivamente a mesma conexão existente e o GET gratuito, sem incluir contato", async () => {
    const request = prepare();
    request.mockResolvedValue(
      Response.json({ healthy: true, is_logged_in: true, raw: "not forwarded" }),
    );
    expect(await canDiagnoseApolloConnection(actor)).toBe(true);
    expect(request).not.toHaveBeenCalled();
    expect(await diagnoseApolloConnection(actor)).toBe("authenticated");
    expect(mock.admin).toHaveBeenCalledWith(actor.supabase, actor.userId);
    expect(request).toHaveBeenCalledOnce();
    const [url, init] = request.mock.calls[0];
    expect(String(url)).toBe("https://connector-gateway.lovable.dev/apollo/api/v1/auth/health");
    expect(init).toMatchObject({
      method: "GET",
      redirect: "error",
      headers: {
        Authorization: "Bearer fake-gateway",
        "X-Connection-Api-Key": "fake-test-connection-key",
      },
    });
    expect(init.body).toBeUndefined();
  });

  it.each(["sem acesso", "deny explícito", "membro inativo", "sessão somente leitura"])(
    "nega sem chamar o provedor: %s",
    async (reason) => {
      const request = prepare();
      mock.admin.mockRejectedValue(new Error(reason));
      expect(await canDiagnoseApolloConnection(actor)).toBe(false);
      expect(await diagnoseApolloConnection(actor)).toBe("forbidden");
      expect(request).not.toHaveBeenCalled();
    },
  );

  it("nega outro workspace, mesmo se o ator for administrador", async () => {
    const request = prepare();
    mock.admin.mockResolvedValue("another");
    expect(await diagnoseApolloConnection(actor)).toBe("forbidden");
    expect(request).not.toHaveBeenCalled();
  });

  it("não chama o Apollo quando não há conexão configurada", async () => {
    const request = prepare();
    vi.stubEnv("APOLLO_API_KEY", "");
    expect(await diagnoseApolloConnection(actor)).toBe("not_configured");
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    [401, "denied"],
    [403, "denied"],
    [429, "rate_limited"],
    [400, "unexpected_response"],
    [200, "unexpected_response"],
  ])("não repassa corpo ou credenciais para HTTP %i", async (http, status) => {
    const request = prepare();
    request.mockResolvedValue(new Response("provider body not forwarded", { status: http }));
    expect(await diagnoseApolloConnection(actor)).toBe(status);
    expect(request).toHaveBeenCalledOnce();
  });

  it.each([{ healthy: false, is_logged_in: true }, { is_logged_in: true }, { healthy: true }])(
    "não confirma autenticação sem os dois sinais positivos: %j",
    async (body) => {
      const request = prepare();
      request.mockResolvedValue(Response.json(body));
      expect(await diagnoseApolloConnection(actor)).toBe("unexpected_response");
    },
  );

  it("não confunde HTTP 200 com autenticação negada", async () => {
    const request = prepare();
    request.mockResolvedValue(Response.json({ is_logged_in: false }));
    expect(await diagnoseApolloConnection(actor)).toBe("denied");
  });

  it("separa tempo esgotado dos outros erros de conexão, sem repetir", async () => {
    const request = prepare();
    vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(AbortSignal.abort());
    request.mockRejectedValue(new Error("undisclosed connection details"));
    expect(await diagnoseApolloConnection(actor)).toBe("timeout");
    expect(request).toHaveBeenCalledOnce();
    expect(await diagnoseApolloConnection(actor)).toBe("connection_error");
    vi.restoreAllMocks();
  });
});
