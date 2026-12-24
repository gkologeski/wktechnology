import { describe, expect, it, vi } from "vitest";
import {
  readTransferConfig,
  runArmedSelectiveTransfer,
  signReceipt,
  signTransfer,
  TRANSFER_EXPECTED_ROWS,
} from "./selective-transport.server";
import { sha256Hex } from "./write-barrier.server";

// Somente dados fictícios: destino inexistente, chave de teste e linhas inventadas.
const KEY = "chave-ficticia-de-teste-com-mais-de-32-caracteres";
const ENV = {
  TECHERP_PROD_TRANSFER_URL: "https://destino-ficticio.example/receber",
  TECHERP_PROD_TRANSFER_SIGNING_KEY: KEY,
};
const DIGEST = "a".repeat(64);
const ID = "11111111-1111-4111-8111-111111111111";

async function rows(count = TRANSFER_EXPECTED_ROWS) {
  return Promise.all(
    Array.from({ length: count }, async (_, i) => {
      const row_text = JSON.stringify({ id: i, note: "linha fictícia" });
      return {
        table: "whatsapp_messages",
        id: `row-${i}`,
        sha256: await sha256Hex(row_text),
        row_text,
      };
    }),
  );
}

function client(claim: unknown) {
  const rpc = vi.fn(async (name: string, _args?: Record<string, unknown>) =>
    name === "migration_p2_transfer_claim"
      ? { data: claim, error: null }
      : { data: true, error: null },
  );
  return { rpc };
}
const receiptOf = (c: ReturnType<typeof client>) =>
  c.rpc.mock.calls.find((call) => call[0] === "migration_p2_transfer_receipt")?.[1];

async function claimed(overrides: Record<string, unknown> = {}) {
  return {
    claimed: true,
    transfer_id: ID,
    manifest_digest: DIGEST,
    issued_at: 1_800_000_000,
    expires_at: 1_800_000_300,
    rows: await rows(),
    ...overrides,
  };
}

async function goodReceipt() {
  return JSON.stringify({
    transfer_id: ID,
    manifest_digest: DIGEST,
    accepted_rows: TRANSFER_EXPECTED_ROWS,
    signature: `v1=${await signReceipt(KEY, ID, DIGEST, TRANSFER_EXPECTED_ROWS)}`,
  });
}

describe("selective transport adapter", () => {
  it("stays closed without a secure destination and key, touching nothing", async () => {
    for (const env of [
      {},
      { ...ENV, TECHERP_PROD_TRANSFER_SIGNING_KEY: "curta" },
      { ...ENV, TECHERP_PROD_TRANSFER_URL: "http://destino-ficticio.example/receber" },
      { ...ENV, TECHERP_PROD_TRANSFER_URL: "https://user:pass@destino-ficticio.example/" },
      { ...ENV, TECHERP_PROD_TRANSFER_URL: "https://127.0.0.1/receber" },
      { ...ENV, TECHERP_PROD_TRANSFER_URL: "https://localhost/receber" },
    ]) {
      const c = client(await claimed());
      const fetchMock = vi.fn();
      expect(readTransferConfig(env)).toBeNull();
      expect(await runArmedSelectiveTransfer({ env, client: c, fetch: fetchMock })).toEqual({
        status: "closed",
        reason: "not_configured",
      });
      expect(c.rpc).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    }
  });

  it("stays closed when the database control is not armed", async () => {
    const c = client({ claimed: false, reason: "not_armed" });
    const fetchMock = vi.fn();
    expect(await runArmedSelectiveTransfer({ env: ENV, client: c, fetch: fetchMock })).toEqual({
      status: "closed",
      reason: "not_armed",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends once to the fixed destination, signed, without following redirects", async () => {
    const c = client(await claimed());
    const fetchMock = vi.fn(
      async (_url: string, _init: RequestInit) =>
        new Response(await goodReceipt(), { status: 200 }),
    );
    const outcome = await runArmedSelectiveTransfer({
      env: ENV,
      client: c,
      fetch: fetchMock as unknown as typeof fetch,
    });
    expect(outcome).toEqual({ status: "accepted", transferId: ID });
    expect(JSON.stringify(outcome)).not.toContain("linha fictícia");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(ENV.TECHERP_PROD_TRANSFER_URL);
    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("manual");
    const headers = init.headers as Record<string, string>;
    const bodySha = await sha256Hex(init.body as string);
    expect(headers["x-techerp-body-sha256"]).toBe(bodySha);
    expect(headers["idempotency-key"]).toBe(DIGEST);
    expect(headers["x-techerp-signature"]).toBe(
      `v1=${await signTransfer(KEY, ID, 1_800_000_000, 1_800_000_300, bodySha)}`,
    );
    expect(JSON.stringify(headers)).not.toContain(KEY);
    const receipt = receiptOf(c)!;
    expect(receipt["p_state"]).toBe("accepted");
    expect(receipt["p_http_status"]).toBe(200);
    expect(receipt["p_receipt_digest"]).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(receipt)).not.toContain("linha fictícia");
  });

  it("rejects redirects and client errors without retrying", async () => {
    for (const status of [302, 307, 401, 409]) {
      const c = client(await claimed());
      const fetchMock = vi.fn(
        async () => new Response(null, { status, headers: { location: "https://outro.example/" } }),
      );
      const outcome = await runArmedSelectiveTransfer({
        env: ENV,
        client: c,
        fetch: fetchMock as unknown as typeof fetch,
      });
      expect(outcome.status).toBe("rejected");
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(receiptOf(c)!["p_state"]).toBe("rejected");
    }
  });

  it("treats network failure, server error and bad receipts as uncertain, never as success", async () => {
    const cases: Array<() => Promise<Response>> = [
      async () => {
        throw new Error("timeout");
      },
      async () => new Response("erro", { status: 503 }),
      async () => new Response("não é json", { status: 200 }),
      async () =>
        new Response(
          JSON.stringify({
            transfer_id: ID,
            manifest_digest: DIGEST,
            accepted_rows: TRANSFER_EXPECTED_ROWS,
            signature: "v1=" + "0".repeat(64),
          }),
          { status: 200 },
        ),
      async () =>
        new Response(
          JSON.stringify({
            transfer_id: ID,
            manifest_digest: DIGEST,
            accepted_rows: 31,
            signature: `v1=${await signReceipt(KEY, ID, DIGEST, 31)}`,
          }),
          { status: 200 },
        ),
      async () => new Response("x".repeat(5000), { status: 200 }),
    ];
    for (const respond of cases) {
      const c = client(await claimed());
      const outcome = await runArmedSelectiveTransfer({
        env: ENV,
        client: c,
        fetch: vi.fn(respond) as unknown as typeof fetch,
      });
      expect(outcome.status).toBe("uncertain");
      expect(receiptOf(c)!["p_state"]).toBe("uncertain");
    }
  });

  it("does not send when the package is not exactly the sealed set", async () => {
    const tampered = await rows();
    tampered[3] = { ...tampered[3]!, row_text: "alterada" };
    for (const bad of [{ rows: await rows(31) }, { rows: tampered }, { rows: null }]) {
      const c = client(await claimed(bad));
      const fetchMock = vi.fn();
      const outcome = await runArmedSelectiveTransfer({ env: ENV, client: c, fetch: fetchMock });
      expect(outcome.status).toBe("rejected");
      expect(fetchMock).not.toHaveBeenCalled();
    }
  });
});
