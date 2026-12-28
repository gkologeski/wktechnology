import { runCronWithLogging } from "@/lib/cron-observability.server";

// Caller must authenticate first. Keep response content out of the audit log.
export async function scheduledResponse(
  name: "recurrences-tick" | "channel-health" | "dunning-tick" | "forsign-sync",
  work: () => Promise<Response>,
): Promise<Response> {
  let response: Response | undefined;
  const run = await runCronWithLogging(name, async () => {
    try {
      response = await work();
    } catch {
      throw new Error("Scheduled handler failed");
    }
    if (!response.ok) throw new Error("Scheduled handler failed");
    return { httpStatus: response.status };
  });
  if (run.status !== "success") return Response.json({ ok: false, retry: false }, { status: 503 });
  if (run.metrics.skipped === "write_barrier")
    return Response.json({ ok: true, skipped: "write_barrier" });
  return response ?? new Response(null, { status: 503 });
}
