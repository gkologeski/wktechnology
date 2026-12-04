import { describe, expect, it } from "vitest";
import { callAttemptOutcome, voiceVariantStats } from "./voice-call-metrics";

describe("voice campaign human metrics", () => {
  it("counts actual human evidence and never completed alone or an assistant pitch", () => {
    const stats = voiceVariantStats([
      {
        status: "completed",
        transcript: "AI: Olá, temos uma oferta.",
        success_evaluation: "success",
      },
      {
        status: "completed",
        transcript: "User: Permaneça na linha.\nAI: Você ainda está aí?",
        success_evaluation: "true",
      },
      {
        status: "completed",
        transcript: "User: Deixe uma mensagem após o sinal.",
        success_evaluation: "success",
      },
      {
        status: "completed",
        transcript: "User: Alô, sou eu, pode falar.",
        success_evaluation: "true",
      },
      {
        status: "completed",
        transcript: "User: Pode me explicar o motivo?",
        success_evaluation: "unsuccessful",
      },
    ]).none;
    expect(stats).toMatchObject({ total: 5, answered: 2, success: 1 });
  });
  it("does not count partial or canceled calls even with a transcript", () => {
    for (const status of ["queued", "ringing", "in_progress", "canceled"]) {
      expect(callAttemptOutcome({ status, transcript: "User: Sou eu, pode falar." })).toBeNull();
    }
  });
  it("keeps unknown historical evidence separate without mutating the stored attempt", () => {
    const row = Object.freeze({
      status: "completed",
      ended_reason: "customer-ended-call",
      summary: "Ligação concluída.",
    });
    expect(callAttemptOutcome(row)?.outcome).toBe("unknown");
    expect(row.status).toBe("completed");
  });
  it("keeps variant totals and durations while separating human success", () => {
    expect(
      voiceVariantStats([
        {
          status: "completed",
          variant_id: "a",
          transcript: "User: Pode falar.",
          duration_seconds: 25,
          success_evaluation: "false",
        },
        {
          status: "no_answer",
          variant_id: "b",
          transcript: "User: Permaneça na linha.",
          duration_seconds: 50,
        },
      ]),
    ).toEqual({
      a: { total: 1, answered: 1, success: 0, durations: [25] },
      b: { total: 1, answered: 0, success: 0, durations: [50] },
    });
  });
});
