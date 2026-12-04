import { classifyVoiceCallOutcome, type VoiceCallOutcome } from "./voice-call-outcome";

type AttemptEvidence = {
  status: string;
  transcript?: string | null;
  summary?: string | null;
  ended_reason?: string | null;
  variant_id?: string | null;
  success_evaluation?: string | null;
  duration_seconds?: number | null;
};

export const voiceCallOutcomeLabels: Record<VoiceCallOutcome, string> = {
  human: "Conversa humana",
  screening_only: "Triagem automática",
  voicemail: "Caixa postal",
  ivr: "URA",
  unknown: "Sem confirmação de pessoa",
  failed: "Falha técnica",
};

/** Read-only projection over the caller's already-authorized attempts. */
export function callAttemptOutcome(attempt: AttemptEvidence) {
  if (["queued", "ringing", "in_progress", "canceled"].includes(attempt.status)) return null;
  return classifyVoiceCallOutcome({
    transcript: attempt.transcript,
    summary: attempt.summary,
    endedReason: attempt.ended_reason,
    savedAuditSummary: true,
  });
}

export function voiceVariantStats(attempts: AttemptEvidence[]) {
  const stats: Record<
    string,
    { total: number; answered: number; success: number; durations: number[] }
  > = {};
  for (const attempt of attempts) {
    const row = (stats[attempt.variant_id ?? "none"] ??= {
      total: 0,
      answered: 0,
      success: 0,
      durations: [],
    });
    row.total += 1;
    const result = callAttemptOutcome(attempt);
    if (result?.humanSpoke) {
      row.answered += 1;
      if (/^(true|success|passed)$/i.test(attempt.success_evaluation?.trim() ?? ""))
        row.success += 1;
    }
    if (attempt.duration_seconds) row.durations.push(attempt.duration_seconds);
  }
  return stats;
}
