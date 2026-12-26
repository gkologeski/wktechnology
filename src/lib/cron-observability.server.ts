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
  fn: () => Promise<T>,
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
    return { status: "error", duration_ms: Date.now() - t0,
      metrics: { skipped: "admission_unavailable" }, error: "Cron admission unavailable" };
  }
  const logId = admission.logId;
  const finish = async (fields: Record<string, unknown>) => {
    try {
      const { data, error } = await (supabaseAdmin as any).from("cron_run_logs")
        .update({ ...fields, finished_at: new Date().toISOString() })
        .eq("id", logId).eq("job_name", jobName).eq("status", "running")
        .is("finished_at", null).select("id,status,finished_at").single();
      return !error && data?.id === logId && data.status === fields.status && !!data.finished_at;
    } catch {
      return false;
    }
  };
  const uncertain = (duration_ms: number): CronRunResult<T> => {
    console.warn("[cron] completion unconfirmed", { jobName, logId });
    return { status: "error", duration_ms, metrics: { completion: "unknown", retry: false },
      error: "Cron completion unconfirmed. Do not replay." };
  };

  try {
    const result = await fn();
    const durationMs = Date.now() - t0;

    if (!(await finish({ duration_ms: durationMs, status: "success", metrics: result })))
      return uncertain(durationMs);
    console.log(`[cron:${jobName}] success`, { duration_ms: durationMs, ...result });
    return { status: "success", duration_ms: durationMs, metrics: result, result };
  } catch (e) {
    const durationMs = Date.now() - t0;
    const message = e instanceof Error ? e.message : String(e);
    console.error(`[cron:${jobName}] error`, { duration_ms: durationMs, error: message });

    if (!(await finish({ duration_ms: durationMs, status: "error", error: message })))
      return uncertain(durationMs);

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
