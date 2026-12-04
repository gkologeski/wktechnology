// Vapi webhook — receives status-update, end-of-call-report, transcript events.
// Auth: header `x-vapi-secret`/signature or Vapi assistant.server.secret payload
// compared against VAPI_WEBHOOK_SECRET.
import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { isRetriableEndedReason } from "@/lib/prospecting-ended-reason";
import {
  classifyVoiceCallOutcome,
  isDefinitiveVoiceConnectionEnd,
  voiceOutcomeSummary,
} from "@/lib/prospecting/calls/voice-call-outcome";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const sb = supabaseAdmin as any;

const ACTIVE_ATTEMPT_STATUSES = ["queued", "ringing", "in_progress"];
const STOPPING_ATTEMPT_STATUSES = ["failed", "no_answer", "busy", "canceled"];

async function maybeRequeueAttempt(
  row: {
    id: string;
    workspace_id: string;
    owner_id?: string | null;
    campaign_id: string | null;
    lead_id: string | null;
    contact_id: string | null;
    attempt_number: number | null;
  } | null,
  endedReason: string | null,
): Promise<boolean> {
  if (!row?.campaign_id || (!row.lead_id && !row.contact_id)) return false;
  const col = row.contact_id ? "contact_id" : "lead_id";
  const target = (row.contact_id ?? row.lead_id) as string;
  if (!isRetriableEndedReason(endedReason)) return false;

  const { data: c } = await sb
    .from("prospecting_campaigns")
    .select("status, max_attempts, retry_interval_minutes")
    .eq("id", row.campaign_id)
    .maybeSingle();
  // A callback may arrive after the user paused a campaign. Never resume it.
  if (!c || c.status !== "running") return false;
  const maxAttempts = (c.max_attempts as number | undefined) ?? 1;
  const retryMin = (c.retry_interval_minutes as number | undefined) ?? 240;
  const current = row.attempt_number ?? 1;
  if (current >= maxAttempts) return false;

  // Conta tentativas existentes do lead para evitar duplicar enfileiramento.
  const { data: existing } = await sb
    .from("prospecting_call_attempts")
    .select("status, attempt_number")
    .eq("campaign_id", row.campaign_id)
    .eq(col, target);
  const rows = (existing ?? []) as Array<{ status: string; attempt_number: number | null }>;
  const hasPending = rows.some((r) => ACTIVE_ATTEMPT_STATUSES.includes(r.status));
  if (hasPending) return false;
  const highest = rows.reduce((m, r) => Math.max(m, r.attempt_number ?? 0), 0);
  if (highest >= maxAttempts) return false;

  const scheduledAt = new Date(Date.now() + retryMin * 60_000).toISOString();
  await sb.from("prospecting_call_attempts").insert({
    workspace_id: row.workspace_id,
    owner_id: row.owner_id ?? row.workspace_id,
    campaign_id: row.campaign_id,
    [col]: target,
    status: "queued",
    attempt_number: highest + 1,
    scheduled_at: scheduledAt,
  });

  return true;
}

async function settleCampaignIfIdle(campaignId: string | null | undefined, attemptStatus: unknown) {
  if (!campaignId || typeof attemptStatus !== "string") return;
  const { count } = await sb
    .from("prospecting_call_attempts")
    .select("id", { count: "exact", head: true })
    .eq("campaign_id", campaignId)
    .in("status", ACTIVE_ATTEMPT_STATUSES);
  if ((count ?? 0) > 0) return;

  const nextStatus =
    attemptStatus === "completed"
      ? "done"
      : STOPPING_ATTEMPT_STATUSES.includes(attemptStatus)
        ? "paused"
        : null;
  if (!nextStatus) return;
  await sb
    .from("prospecting_campaigns")
    .update({ status: nextStatus })
    .eq("id", campaignId)
    .eq("status", "running");
}

// Autenticação do retorno da Vapi: segredo compartilhado (VAPI_WEBHOOK_SECRET)
// no cabeçalho x-vapi-secret/x-vapi-signature ou no campo `secret` da mensagem.
function verifyVapiWebhook(
  request: Request,
  payloadSecret?: string | null,
): { ok: true } | { ok: false; response: Response } {
  const expected = process.env.VAPI_WEBHOOK_SECRET;
  if (!expected)
    return { ok: false, response: new Response("Server misconfigured", { status: 500 }) };
  const got = request.headers.get("x-vapi-secret") ?? request.headers.get("x-vapi-signature") ?? "";
  if (got === expected || (payloadSecret ?? "") === expected) return { ok: true };
  return { ok: false, response: new Response("Unauthorized", { status: 401 }) };
}

export const Route = createFileRoute("/api/public/hooks/vapi")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        let body: { message?: Record<string, unknown> } & Record<string, unknown>;
        try {
          body = (await request.json()) as typeof body;
        } catch {
          return new Response("Bad JSON", { status: 400 });
        }
        const msg = (body.message ?? body) as Record<string, unknown>;
        const auth = verifyVapiWebhook(request, String(msg.secret ?? body.secret ?? ""));
        if (!auth.ok) return auth.response;

        const { handleSequenceVoiceEvent } =
          await import("@/lib/prospecting/sequences/voice.server");
        try {
          if (await handleSequenceVoiceEvent(supabaseAdmin, msg))
            return Response.json({ ok: true });
        } catch {
          return Response.json(
            { ok: false, error: "sequence_call_event_unavailable" },
            { status: 503 },
          );
        }
        const type = String(msg.type ?? "");
        const call = (msg.call as Record<string, unknown> | undefined) ?? undefined;
        const callId = (call?.id as string | undefined) ?? (msg.callId as string | undefined);
        if (!callId) return Response.json({ ok: true, skipped: "no call id" });

        // Funções da assistente durante a ligação (consultar/marcar agenda).
        if (type === "tool-calls") {
          const { parseVoiceToolCalls } = await import("@/lib/prospecting/calls/voice-booking");
          const { handleVoiceToolCalls } =
            await import("@/lib/prospecting/calls/voice-booking.server");
          const results = await handleVoiceToolCalls(callId, parseVoiceToolCalls(msg));
          return Response.json({ results });
        }

        const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
        const isReport = type === "end-of-call-report";
        const terminalEvent =
          isReport ||
          (type === "status-update" &&
            msg.status === "ended" &&
            isDefinitiveVoiceConnectionEnd(msg.endedReason ?? call?.endedReason));
        let allowedStatuses = ACTIVE_ATTEMPT_STATUSES;
        let classification: ReturnType<typeof classifyVoiceCallOutcome> | undefined;

        if (type === "status-update" && !terminalEvent) {
          const status = String(msg.status ?? "").toLowerCase();
          const map: Record<string, string> = {
            queued: "queued",
            ringing: "ringing",
            "in-progress": "in_progress",
            forwarding: "in_progress",
          };
          // Only the final report can settle a call. Earlier/later progress
          // events cannot regress a more advanced or already terminal attempt.
          if (!map[status]) return Response.json({ ok: true, skipped: "awaiting final report" });
          updates.status = map[status];
          allowedStatuses =
            status === "queued"
              ? ["queued"]
              : status === "ringing"
                ? ["queued", "ringing"]
                : ACTIVE_ATTEMPT_STATUSES;
        } else if (terminalEvent) {
          updates.ended_at = new Date().toISOString();
          if (typeof msg.durationSeconds === "number")
            updates.duration_seconds = Math.round(msg.durationSeconds);
          if (typeof msg.cost === "number") updates.cost_usd = msg.cost;
          const artifact = isReport
            ? (msg.artifact as Record<string, unknown> | undefined)
            : undefined;
          if (artifact) {
            if (typeof artifact.recordingUrl === "string")
              updates.recording_url = artifact.recordingUrl;
            if (typeof artifact.transcript === "string") updates.transcript = artifact.transcript;
          }
          if (isReport && !updates.transcript && typeof msg.transcript === "string")
            updates.transcript = msg.transcript;
          const analysis = isReport
            ? (msg.analysis as Record<string, unknown> | undefined)
            : undefined;
          if (analysis) {
            if (typeof analysis.successEvaluation === "string")
              updates.success_evaluation = analysis.successEvaluation;
          }
          const endedReason = msg.endedReason ?? call?.endedReason;
          if (typeof endedReason === "string") updates.ended_reason = endedReason;
          classification = classifyVoiceCallOutcome({
            transcript: isReport ? updates.transcript : undefined,
            messages: isReport ? (artifact?.messages ?? msg.messages) : undefined,
            analysis: isReport ? analysis : undefined,
            endedReason,
          });
          updates.status = classification.attemptStatus;
          updates.summary = voiceOutcomeSummary(classification, analysis?.summary);
          if (!classification.humanSpoke) updates.success_evaluation = "false";
        } else return Response.json({ ok: true, skipped: "unsupported event" });

        const { data: row, error } = await sb
          .from("prospecting_call_attempts")
          .update(updates)
          .eq("vapi_call_id", callId)
          .in("status", allowedStatuses)
          .select(
            "id, workspace_id, owner_id, campaign_id, lead_id, contact_id, summary, attempt_number",
          )
          .maybeSingle();
        if (error) {
          console.error("[vapi-hook]", error);
          return Response.json({ ok: false, error: error.message }, { status: 500 });
        }
        // Atomic active-status compare-and-set: only the first final report can
        // create activities, follow-ups or retry effects. No historical rewrite.
        if (!row) return Response.json({ ok: true, skipped: "unchanged attempt" });

        if (terminalEvent && (row?.lead_id || row?.contact_id)) {
          const { error: actErr } = await sb.from("activities").insert({
            workspace_id: row.workspace_id,
            // Dono = quem iniciou a ligação (o workspace não é usuário: violava a FK).
            owner_id: row.owner_id,
            type: "call",
            related_lead_id: row.lead_id ?? null,
            related_contact_id: row.contact_id ?? null,
            subject: "Ligação do agente de voz",
            body: row.summary ?? (updates.transcript as string | undefined) ?? null,
            external_ids: { call_attempt_id: row.id },
          });
          if (actErr) console.error("[vapi-hook] activity", actErr.message);
          // Cartão "Ligação" na conversa da Inbox (best-effort).
          const { recordCallInInbox } = await import("@/lib/prospecting/calls/call-inbox.server");
          await recordCallInInbox(row.id as string).catch((e) =>
            console.error("[vapi-hook] inbox", e),
          );
        }

        // Preserve retries only for explicit connection failures in a running
        // campaign. Machines, relayed refusals and unknown outcomes never retry.
        let requeued = false;
        const isFinal = terminalEvent;
        if (isFinal && classification?.outcome === "failed") {
          requeued = await maybeRequeueAttempt(
            row,
            (updates.ended_reason as string | undefined) ?? null,
          );
        }
        if (isFinal && row?.id) {
          // WhatsApp de apoio (best-effort; nunca derruba o retorno da Vapi).
          if (!classification?.declined) {
            const { sendCallFollowup } = await import("@/lib/prospecting-call-followup.server");
            await sendCallFollowup(row.id as string).catch((e) =>
              console.error("[vapi-hook] followup", e),
            );
          }
          const { sendMeetingWhatsApp } =
            await import("@/lib/prospecting/calls/voice-booking.server");
          await sendMeetingWhatsApp(row.id as string).catch((e) =>
            console.error("[vapi-hook] meeting whatsapp", e),
          );
        }
        if (!requeued) {
          await settleCampaignIfIdle(row?.campaign_id as string | null | undefined, updates.status);
        }

        return Response.json({ ok: true });
      },
      GET: async ({ request }) => {
        const auth = verifyVapiWebhook(request);
        if (!auth.ok) return auth.response;
        return Response.json({ ok: true, info: "Vapi webhook — POST with x-vapi-secret header" });
      },
    },
  },
});
