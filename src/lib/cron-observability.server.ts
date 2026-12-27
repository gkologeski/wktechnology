// Fase 4 — Observabilidade de crons.
// Envolve a execução de um cron com log estruturado (cron_run_logs)
// e dispara um platform_alert_event em caso de falha.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { beginScheduledJob } from "@/lib/migration/write-barrier.server";

export type CronRunResult<T> = {
  status: "success" | "error";
  duration_ms: number;
  metrics: Record<string, unknown>;
  result?: T;
  error?: string;
};

export async function runCronWithLogging<T extends Record<string, unknown>>(
  jobName: string,
  fn: (run: Readonly<{ admissionId: string; receiptId: string }>) => Promise<T>,
): Promise<CronRunResult<T>> {
  const t0 = Date.now();

  // Migração P2: a abertura do registro passa pela barreira de escrita. Com a
  // barreira ativa a tarefa não inicia (filas e entradas ficam preservadas).
  const admission = await beginScheduledJob(supabaseAdmin, jobName);
  if (admission.kind === "blocked") {
    console.log(`[cron:${jobName}] skipped: write barrier active`);
    return { status: "success", duration_ms: 0, metrics: { skipped: "write_barrier" } };
  }
  if (admission.kind !== "admitted" || !admission.logId?.trim()) {
    return {
      status: "error",
      duration_ms: Date.now() - t0,
      metrics: { skipped: "admission_unavailable" },
      error: "Cron admission unavailable",
    };
  }
  const logId = admission.logId;
  // Correlação produzida no servidor, nunca na URL ou em cabeçalhos externos.
  const receiptId = crypto.randomUUID();
  const trace = Object.freeze({ admissionId: logId, receiptId });
  console.info("[cron] admitted", { jobName, ...trace });

  // O efeito ocorre apenas aqui. Uma falha de persistência nunca muda o desfecho.
  let outcome: { status: "success"; result: T } | { status: "error"; message: string };
  try {
    outcome = { status: "success", result: await fn(trace) };
  } catch (e) {
    outcome = { status: "error", message: e instanceof Error ? e.message : String(e) };
  }
  const end = Math.max(Date.now(), t0);
  const durationMs = end - t0;
  const status = outcome.status;
  console.info("[cron] callback settled", { jobName, ...trace, status, durationMs });

  const finish = async () => {
    // Gravação única condicional. A resposta perdida permite reler o mesmo
    // recibo, nunca dar baixa em outra admissão ou importar uma baixa alheia.
    const projection =
      "id,job_name,workspace_id,status,finished_at,duration_ms,receipt:metrics->>_p2_receipt";
    const row = (q: any) => q.eq("id", logId).eq("job_name", jobName).is("workspace_id", null);
    const same = (r: any) => r?.id === logId && r.job_name === jobName && r.workspace_id === null;
    const matches = (r: any) =>
      same(r) &&
      r.status === status &&
      r.receipt === receiptId &&
      r.duration_ms === durationMs &&
      typeof r.finished_at === "string" &&
      Date.parse(r.finished_at) === end;
    const fields = {
      status,
      duration_ms: durationMs,
      finished_at: new Date(end).toISOString(),
      metrics: { ...(outcome.status === "success" ? outcome.result : {}), _p2_receipt: receiptId },
      ...(outcome.status === "error" ? { error: outcome.message } : {}),
    };
    const table = () => (supabaseAdmin as any).from("cron_run_logs");
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const { data, error } = await row(table().update(fields))
          .eq("status", "running")
          .is("finished_at", null)
          .is("duration_ms", null)
          .is("metrics->>_p2_receipt", null)
          .select(projection)
          .single();
        if (error === null && data) return matches(data);
      } catch {
        // A perda da resposta não comprova que a transação falhou.
      }
      const { data, error } = await row(table().select(projection)).single();
      if (error !== null || !same(data)) return false;
      if (matches(data)) return true;
      if (
        data.status !== "running" ||
        data.finished_at !== null ||
        data.duration_ms !== null ||
        data.receipt !== null
      )
        return false;
    }
    return false;
  };

  if (!(await finish().catch(() => false))) {
    console.warn("[cron] completion unconfirmed", { jobName, ...trace });
    return {
      status: "error",
      duration_ms: durationMs,
      metrics: { completion: "unknown", retry: false },
      error: "Cron completion unconfirmed. Do not replay.",
    };
  }
  console.info("[cron] confirmed", { jobName, ...trace, status, durationMs });
  if (outcome.status === "success") {
    return { status, duration_ms: durationMs, metrics: outcome.result, result: outcome.result };
  }
  const message = outcome.message;
  // Dispara alerta na plataforma (visível apenas para platform admins).
  try {
    await (supabaseAdmin as any).from("platform_alert_events").insert({
      severity: "error",
      message: `Cron "${jobName}" falhou: ${message}`,
      context: { job_name: jobName, duration_ms: durationMs, error: message },
    });
  } catch (alertErr) {
    console.warn(`[cron:${jobName}] failed to emit platform alert`, alertErr);
  }

  return { status: "error", duration_ms: durationMs, metrics: {}, error: message };
}

/**
 * Registra em cron_run_logs uma tentativa de execução recusada por credencial
 * inválida (401). Sem isso, um job agendado com segredo errado falha
 * silenciosamente: o agendador marca "succeeded" e a aplicação nunca roda.
 */
export async function logCronRejection(jobName: string, reason = "Unauthorized (401)") {
  try {
    const now = new Date().toISOString();
    await (supabaseAdmin as any).from("cron_run_logs").insert({
      job_name: jobName,
      started_at: now,
      finished_at: now,
      duration_ms: 0,
      status: "error",
      error: reason,
    });
  } catch (e) {
    console.warn(`[cron:${jobName}] failed to log rejection`, e);
  }
}
