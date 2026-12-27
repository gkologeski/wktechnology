import { vi, it, expect } from "vitest";
const admin = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: admin }));
import { runCronWithLogging } from "./cron-observability.server";

it.each([
  // Cenário, gravações de recibo, releituras, resultado.
  ["resposta perdida depois de gravar", 1, 1, "ok"],
  ["resposta perdida antes de gravar", 2, 1, "ok"],
  ["recibo de outra execução", 1, 1, "unknown"],
  ["continua aberto", 2, 2, "unknown"],
  ["falha também na releitura", 1, 1, "unknown"],
  ["tarefa falhou e confirmação se perdeu", 1, 1, "error"],
] as const)("%s", async (mode, writes, reads, expected) => {
  const id = "sintetico",
    name = "synthetic-tick";
  const open = {
    id,
    job_name: name,
    workspace_id: null,
    status: "running",
    duration_ms: null,
    finished_at: null,
    receipt: null,
  };
  let state: Record<string, unknown> = open;
  const attempts: any[] = [];
  let lookups = 0;
  const insert = vi.fn();
  admin.rpc.mockResolvedValue({ data: { admitted: true, log_id: id }, error: null });
  admin.from.mockImplementation((table) => {
    if (table === "platform_alert_events") return { insert };
    const filters: Record<string, unknown> = {};
    let fields: any;
    const q = {
      update(x: unknown) {
        fields = x;
        return q;
      },
      eq(k: string, v: unknown) {
        filters[k] = v;
        return q;
      },
      is(k: string, v: unknown) {
        filters[k] = v;
        return q;
      },
      select: () => q,
      async single() {
        if (
          table !== "cron_run_logs" ||
          filters.id !== id ||
          filters.job_name !== name ||
          filters.workspace_id !== null
        )
          throw Error("wrong scope");
        if (!fields) {
          lookups++;
          if (mode === "falha também na releitura") throw Error("unreachable");
          return { data: state, error: null };
        }
        if (
          filters.status !== "running" ||
          filters.finished_at !== null ||
          filters.duration_ms !== null ||
          filters["metrics->>_p2_receipt"] !== null
        )
          throw Error("unsafe update");
        attempts.push(fields);
        if (
          mode === "continua aberto" ||
          (attempts.length === 1 && mode === "resposta perdida antes de gravar")
        )
          throw Error("connection failed");
        state = {
          ...open,
          ...fields,
          receipt: mode === "recibo de outra execução" ? "other" : fields.metrics._p2_receipt,
        };
        if (attempts.length === 1) throw Error("response lost");
        return { error: null, data: state };
      },
    };
    return q;
  });
  const fn = vi.fn(async (_run: { admissionId: string; receiptId: string }) => {
    if (expected === "error") throw Error("synthetic");
    return { count: 2 };
  });
  const result = await runCronWithLogging(name, fn);
  expect(fn).toHaveBeenCalledTimes(1);
  expect(attempts).toHaveLength(writes);
  expect(lookups).toEqual(reads);
  expect(fn.mock.calls[0][0]).toEqual({
    admissionId: id,
    receiptId: attempts[0].metrics._p2_receipt,
  });
  expect(attempts[0].metrics._p2_receipt).toBeTruthy();
  if (writes === 2) expect(attempts[0]).toEqual(attempts[1]);
  expect(result.status).toBe(expected === "ok" ? "success" : "error");
  if (expected === "ok") expect(result.metrics).toEqual({ count: 2 });
  if (expected === "unknown")
    expect(result.metrics).toEqual({ completion: "unknown", retry: false });
  if (expected === "error") expect(result.error).toEqual("synthetic");
  expect(insert).toHaveBeenCalledTimes(expected === "error" ? 1 : 0);
});
