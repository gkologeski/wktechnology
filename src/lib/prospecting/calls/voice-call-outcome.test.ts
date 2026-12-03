import { describe, expect, it } from "vitest";
import { classifyVoiceCallOutcome, voiceOutcomeSummary } from "./voice-call-outcome";

const call = (transcript: string, endedReason = "assistant-ended-call", analysis?: unknown) =>
  classifyVoiceCallOutcome({ transcript, endedReason, analysis });

describe("voice call evidence", () => {
  it("classifies screening then voicemail without crediting the assistant pitch", () => {
    expect(
      call(
        [
          "AI: Olá, sou a assistente da WK Technology. Pode falar?",
          "User: Ver se esta pessoa está disponível.",
          "AI: Nosso software pode ajudar sua empresa.",
          "User: Permaneça na linha.",
          "AI: Você ainda está aí?",
          "User: Esta pessoa não está disponível. Se desejar deixe outra mensagem após o sinal.",
        ].join("\n"),
      ),
    ).toMatchObject({
      outcome: "voicemail",
      humanSpoke: false,
      screeningDetected: true,
      attemptStatus: "no_answer",
    });
  });
  it("does not treat a screening availability announcement or hangup as human", () => {
    expect(
      call(
        "User: Pessoa está disponível.\nAI: Sou eu, gostaria de apresentar nossos serviços.",
        "customer-ended-call",
      ),
    ).toMatchObject({ outcome: "screening_only", humanSpoke: false });
  });
  it("recognizes relayed refusal as machine and does not infer a direct human refusal", () => {
    expect(
      call(
        "User: A pessoa disse não tem interesse por agora. Se quiser deixe uma mensagem após o sinal.",
      ),
    ).toMatchObject({ outcome: "voicemail", humanSpoke: false, screeningDetected: true });
    expect(call("User: A pessoa disse: não tenho interesse por agora.")).toMatchObject({
      outcome: "screening_only",
      humanSpoke: false,
    });
    expect(call("User: Aqui é a atendente virtual. Pode falar.")).toMatchObject({
      outcome: "screening_only",
      humanSpoke: false,
    });
  });
  it("recognizes a human after screening and a directly spoken refusal", () => {
    expect(
      call("User: Permaneça na linha.\nAI: Olá?\nUser: Sim, sou eu, pode falar."),
    ).toMatchObject({ outcome: "human", humanSpoke: true, screeningDetected: true });
    expect(call("AI: Posso explicar?\nUser: Não tenho interesse, obrigado.")).toMatchObject({
      outcome: "human",
      humanSpoke: true,
    });
  });
  it.each([
    "Meu nome é Bruno. Pode deixar uma mensagem no WhatsApp?",
    "Pode me deixar uma mensagem no WhatsApp, estou em reunião.",
  ])("does not mistake a person's WhatsApp request for voicemail: %s", (utterance) => {
    expect(call(`User: ${utterance}`)).toMatchObject({ outcome: "human", humanSpoke: true });
  });
  it("detects conventional IVR and separates structured message roles", () => {
    expect(
      classifyVoiceCallOutcome({
        messages: [
          { role: "assistant", message: "Sou eu. Não tenho interesse." },
          { role: "user", message: "Para falar com vendas, digite 1." },
        ],
      }),
    ).toMatchObject({ outcome: "ivr", humanSpoke: false });
  });
  it("requires positive remote speech even when structured analysis claims human", () => {
    const analysis = { structuredData: { callOutcome: "human", humanSpoke: true } };
    expect(call("AI: Sim, sou eu. Pode falar.", "assistant-ended-call", analysis).outcome).toBe(
      "unknown",
    );
    expect(call("User: Pessoa está disponível.", "customer-ended-call", analysis).outcome).toBe(
      "screening_only",
    );
    expect(
      call("User: Gostaria de conhecer melhor esse serviço.", "customer-ended-call", analysis)
        .outcome,
    ).toBe("human");
  });
  it("uses structured machine analysis without promoting it to human", () => {
    for (const outcome of ["screening_only", "voicemail", "ivr"] as const)
      expect(
        call("", "assistant-ended-call", {
          structuredData: { callOutcome: outcome, humanSpoke: false },
        }).outcome,
      ).toBe(outcome);
  });
  it("leaves missing or unlabelled speech unknown and connection errors failed", () => {
    for (const endedReason of [
      "assistant-ended-call",
      "customer-ended-call",
      "exceeded-max-duration",
      "silence-timed-out",
      "",
    ]) {
      expect(call("", endedReason).outcome).toBe("unknown");
      expect(call("Sim, sou eu. Pode falar.", endedReason).outcome).toBe("unknown");
    }
    expect(call("", "pipeline-error-twilio-failed-to-connect-call")).toMatchObject({
      outcome: "failed",
      attemptStatus: "failed",
    });
    expect(call("", "customer-did-not-answer").attemptStatus).toBe("no_answer");
    expect(call("", "customer-busy").attemptStatus).toBe("busy");
    for (const reason of ["customer-did-not-answer", "customer-busy", "canceled"])
      expect(call("", reason).outcome).toBe("unknown");
  });
  it("round trips its audit marker for list projections without trusting provider prose", () => {
    const result = call("User: Ver se esta pessoa está disponível.");
    const summary = voiceOutcomeSummary(result, "A assistente apresentou os serviços.");
    expect(summary).toBe(
      "[Atendimento: triagem automática; humano: não; triagem: sim]\nA assistente apresentou os serviços.",
    );
    expect(classifyVoiceCallOutcome({ summary, savedAuditSummary: true })).toEqual(result);
    expect(
      classifyVoiceCallOutcome({ summary: "A pessoa atendeu e conversou com a IA." }).outcome,
    ).toBe("unknown");
    expect(
      classifyVoiceCallOutcome({ summary: "[Atendimento: humano; humano: não; triagem: não]" })
        .outcome,
    ).toBe("unknown");
  });
  it("keeps structured outcomes consistent when list projections omit analysis", () => {
    const transcript = "User: Gostaria de conhecer melhor esse serviço.";
    const result = call(transcript, "customer-ended-call", {
      structuredData: { callOutcome: "human", humanSpoke: true },
    });
    const summary = voiceOutcomeSummary(result);
    expect(classifyVoiceCallOutcome({ transcript, summary, savedAuditSummary: true }).outcome).toBe(
      "human",
    );
    expect(
      classifyVoiceCallOutcome({ transcript: "User: Pessoa está disponível.", summary }).outcome,
    ).toBe("screening_only");
    const mailbox = call("User: Permaneça na linha.", "assistant-ended-call", {
      structuredData: { callOutcome: "voicemail", humanSpoke: false },
    });
    expect(
      classifyVoiceCallOutcome({
        transcript: "User: Permaneça na linha.",
        summary: voiceOutcomeSummary(mailbox),
        savedAuditSummary: true,
      }).outcome,
    ).toBe("voicemail");
  });
  it("preserves a merged human handoff without crediting a bot that introduces itself", () => {
    expect(
      call("User: Permaneça na linha. Alô, sou eu, pode falar.", "assistant-ended-call", {
        structuredData: { callOutcome: "human", humanSpoke: true },
      }),
    ).toMatchObject({ outcome: "human", screeningDetected: true });
    expect(
      call(
        "User: Eu sou um assistente automático de chamadas. Diga o seu nome.",
        "assistant-ended-call",
        {
          structuredData: { callOutcome: "screening_only", humanSpoke: false },
        },
      ),
    ).toMatchObject({ outcome: "screening_only", humanSpoke: false });
  });
  it("detects direct and relayed refusal without treating a request for time as refusal", () => {
    for (const transcript of [
      "User: Não tenho interesse.",
      "User: A pessoa disse não tem interesse por agora.",
      "User: Não liguem mais.",
    ])
      expect(call(transcript).declined).toBe(true);
    for (const transcript of [
      "User: Não posso falar agora, estou ocupado.",
      "AI: Não tenho interesse.\nUser: Pode falar.",
    ])
      expect(call(transcript).declined).toBe(false);
  });
  it("does not accept an inbound provider summary as an audited human result", () => {
    expect(
      classifyVoiceCallOutcome({
        summary: "[Atendimento: humano; humano: sim; triagem: não]",
      }).humanSpoke,
    ).toBe(false);
  });
});
