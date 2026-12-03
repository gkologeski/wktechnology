import { describe, it, expect } from "vitest";
import {
  firstNameOf,
  buildVoiceConversationPrompt,
  VOICE_CONVERSATION_RULES,
  VOICE_TOOL_END_VOICEMAIL,
  voiceAnalysisPlan,
  voiceScreeningAssistantConfig,
  voiceScreeningTools,
} from "./voice-conversation-rules";
import { voiceBookingTools } from "./voice-booking";

describe("regras de conversa da voz", () => {
  it("usa só o primeiro nome", () => {
    expect(firstNameOf("Joice Maria", "x")).toBe("Joice");
    expect(firstNameOf(null, "Joice Fidelis")).toBe("Joice");
    expect(firstNameOf("", "")).toBe("");
  });
  it("espera por quem atende sem forçar fala nem mensagem de presença durante a triagem", () => {
    expect(voiceScreeningAssistantConfig.firstMessageMode).toBe("assistant-waits-for-user");
    expect(voiceScreeningAssistantConfig.silenceTimeoutSeconds).toBe(60);
    expect(voiceScreeningAssistantConfig).not.toHaveProperty("firstMessage");
    expect(voiceScreeningAssistantConfig).not.toHaveProperty("messagePlan");
    expect(voiceScreeningAssistantConfig).not.toHaveProperty("maxDurationSeconds");
    expect(voiceScreeningAssistantConfig).not.toHaveProperty("hooks");
    expect(VOICE_CONVERSATION_RULES).toContain("primeiro nome");
    expect(VOICE_CONVERSATION_RULES).not.toMatch(/Você ainda está aí|10 segundos/);
  });

  it("leva a abertura configurada ao prompt apenas para uso após pessoa real", () => {
    const firstMessage = 'Bom dia, Joice!\nPodemos conversar sobre "desenvolvimento de software"?';
    const prompt = buildVoiceConversationPrompt(firstMessage);
    const openingPosition = prompt.indexOf(JSON.stringify(firstMessage));
    expect(openingPosition).toBeGreaterThan(0);
    expect(prompt.slice(0, openingPosition)).toContain(
      "Somente depois de confirmar uma pessoa real",
    );
    expect(prompt.slice(0, openingPosition)).toContain(
      "Não o leia para triagem, URA ou caixa postal",
    );
    expect(prompt).toContain("use este texto de abertura uma única vez");
  });

  it("mantém identificação e motivo verdadeiros mesmo sem abertura configurada", () => {
    const prompt = buildVoiceConversationPrompt(" \n ");
    expect(prompt).toContain("assistente virtual da WK Technology");
    expect(prompt).toContain("motivo verdadeiro do roteiro");
    expect(prompt).not.toContain("Texto da abertura:");
    expect(prompt).toContain("Não finja ser humano");
  });
});

describe("ferramenta nativa de caixa postal", () => {
  it("substitui o detector paralelo por uma ferramenta sem mensagem nem webhook", () => {
    const tools = voiceScreeningTools();
    expect(voiceScreeningAssistantConfig.voicemailDetection).toBe("off");
    expect(voiceScreeningAssistantConfig.voicemailMessage).toBe("");
    expect(tools).toHaveLength(1);
    expect(tools[0].type).toBe("voicemail");
    expect(tools[0].function.name).toBe(VOICE_TOOL_END_VOICEMAIL);
    expect(tools[0].messages).toEqual([]);
    expect(tools[0]).not.toHaveProperty("server");
    expect(tools[0].function.description).toContain("Não use para triagem");
  });

  it("isola arrays e objetos por chamada ao combinar agendamento autorizado", () => {
    const first = voiceScreeningTools();
    const second = voiceScreeningTools();
    const booking = voiceBookingTools("https://example.test/vapi", "test-secret");
    const combined = [...first, ...booking];

    expect(combined.map((tool) => tool.function.name)).toEqual([
      VOICE_TOOL_END_VOICEMAIL,
      "consultar_horarios",
      "marcar_reuniao",
    ]);
    expect(first).toHaveLength(1);
    expect(booking).toHaveLength(2);
    expect(second).not.toBe(first);
    expect(second[0]).not.toBe(first[0]);
    expect(second[0].function).not.toBe(first[0].function);
    expect(second[0].messages).not.toBe(first[0].messages);
    first[0].function.description = "alteração local";
    expect(second[0].function.description).not.toBe("alteração local");
  });
});

describe("VOZ-HUMANO-URA", () => {
  function ruleSection(heading: string) {
    const section = VOICE_CONVERSATION_RULES.split(`## ${heading}\n`)[1];
    expect(section).toBeDefined();
    return section!.split("\n## ")[0];
  }

  it("aguarda a transferência sem tomar disponibilidade automática como fala humana", () => {
    const screening = ruleSection("Triagem automática antes de transferir para a pessoa");
    for (const transcript of [
      "Ver se esta pessoa está disponível",
      "Pessoa está disponível",
      "Permaneça na linha",
    ]) {
      expect(screening).toContain(transcript);
    }
    expect(screening).toContain("Aguarde em silêncio durante a transferência");
    expect(screening).toContain("isoladamente não confirmam pessoa real, caixa postal ou recusa");
    expect(screening).toContain("Não leia o pitch completo");
    expect(screening).toContain("Não tente contornar, enganar ou convencer");
  });

  it("encerra sem recado na indisponibilidade seguida de convite para deixar mensagem", () => {
    const automated = ruleSection("Caixa postal e URA convencional");
    expect(automated).toContain(
      "esta pessoa não está disponível; se desejar, deixe uma mensagem após o sinal",
    );
    expect(automated).toContain(`invoque ${VOICE_TOOL_END_VOICEMAIL} no máximo uma vez`);
    expect(automated).toContain("Não fale antes nem depois da ferramenta");
    expect(automated).toContain("não deixe recado");
    expect(automated).toContain(
      "Não invoque a ferramenta de caixa postal por essas palavras isoladas",
    );
  });

  it("separa menu convencional de triagem e de caixa postal", () => {
    const automated = ruleSection("Caixa postal e URA convencional");
    expect(automated).toContain("digite 1 para vendas");
    expect(automated).toContain("não são caixa postal nem a triagem de disponibilidade");
    expect(automated).toContain(`não use ${VOICE_TOOL_END_VOICEMAIL}`);
    expect(automated).toContain("função nativa de encerrar a ligação sem falar");
  });

  it("não continua o pitch após recusa humana ou pedido de espera", () => {
    const refusal = ruleSection("Pedido de tempo ou recusa de uma pessoa real");
    expect(refusal).toContain('"só 1 minuto" ou "rapidinho", aguarde em silêncio');
    expect(refusal).toContain("pedir que não ligue mais");
    expect(refusal).toContain("reconheça brevemente e encerre");
    expect(refusal).toContain(
      "Não argumente, não repita o pitch, não qualifique e não tente agendar",
    );
  });
});

describe("voiceAnalysisPlan", () => {
  it("pede resumo em português e só avalia sucesso comercial com pessoa real", () => {
    expect(voiceAnalysisPlan.summaryPlan.messages[0].content).toContain("português do Brasil");
    expect(voiceAnalysisPlan.summaryPlan.messages[1].content).toContain("{{transcript}}");
    expect(voiceAnalysisPlan.successEvaluationPlan.messages[0].content).toContain(
      "Se só houve triagem automática, URA, caixa postal, silêncio ou fala da assistente, responda false",
    );
  });

  it("exige o desfecho e evidência humana no formato consumido pelo retorno", () => {
    const plan = voiceAnalysisPlan.structuredDataPlan;
    expect(plan.enabled).toBe(true);
    expect(plan.schema.type).toBe("object");
    expect(plan.schema.required).toEqual(["callOutcome", "humanSpoke"]);
    expect(plan.schema.properties.callOutcome.enum).toEqual([
      "human",
      "screening_only",
      "voicemail",
      "ivr",
      "unknown",
    ]);
    expect(plan.schema.properties.humanSpoke.type).toBe("boolean");
    expect(plan.messages[1].content).toContain("{{transcript}}");
    expect(plan.messages[1].content).toContain("{{endedReason}}");
  });

  it.each([
    ['"Ver se esta pessoa está disponível" → "Permaneça na linha"', "screening_only, false"],
    [
      '"Ver se esta pessoa está disponível" → "Esta pessoa não está disponível. Se desejar, deixe uma mensagem após o sinal"',
      "voicemail, false",
    ],
    ['"Permaneça na linha" → "Alô, sou a Joice. Quem fala?"', "human, true"],
    ['"Digite 1 para vendas"', "ivr, false"],
  ])("documenta o desfecho conservador de %s", (received, expected) => {
    expect(voiceAnalysisPlan.structuredDataPlan.messages[0].content).toContain(
      `${received} = ${expected}`,
    );
  });

  it("não usa o pitch da assistente nem o rótulo User como evidência humana", () => {
    const analysisInstructions = voiceAnalysisPlan.structuredDataPlan.messages[0].content;
    expect(analysisInstructions).toContain("User pode ser gravação ou triagem");
    expect(analysisInstructions).toContain("só a assistente falou");
    expect(analysisInstructions).toContain("não presuma atendimento humano pela duração");
    expect(analysisInstructions).toContain(
      "Se só a assistente repetir o pitch, isso não muda a classificação para human",
    );
  });
});
