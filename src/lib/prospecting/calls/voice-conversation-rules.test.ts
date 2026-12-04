import { describe, it, expect } from "vitest";
import {
  firstNameOf,
  buildVoiceConversationPrompt,
  VOICE_CONVERSATION_RULES,
  VOICE_TOOL_END_CALL,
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
      "Após um cumprimento humano natural, mesmo curto",
    );
    expect(prompt.slice(0, openingPosition)).toContain(
      "Não o leia para triagem, URA ou caixa postal",
    );
    expect(prompt).toContain("use este texto de abertura uma única vez");
    expect(prompt).not.toContain("Somente depois de confirmar uma pessoa real");
    expect(prompt).not.toContain("Na dúvida, permaneça em silêncio");
  });

  it("mantém identificação e motivo verdadeiros mesmo sem abertura configurada", () => {
    const prompt = buildVoiceConversationPrompt(" \n ");
    expect(prompt).toContain("assistente virtual da WK Technology");
    expect(prompt).toContain("motivo verdadeiro do roteiro");
    expect(prompt).not.toContain("Texto da abertura:");
    expect(prompt).toContain("Não finja ser humano");
  });
});

describe("encerramento nativo controlado pelo contexto", () => {
  it("usa uma única ferramenta com mensagem vazia explícita, sem despedida automática", () => {
    const tools = voiceScreeningTools();
    expect(voiceScreeningAssistantConfig.voicemailDetection).toBe("off");
    expect(voiceScreeningAssistantConfig.voicemailMessage).toBe("");
    expect(voiceScreeningAssistantConfig.endCallMessage).toBe("");
    expect(tools).toHaveLength(1);
    expect(tools[0].type).toBe(VOICE_TOOL_END_CALL);
    expect(tools[0].messages).toEqual([{ type: "request-start", content: "" }]);
    expect(tools[0]).not.toHaveProperty("server");
    expect(tools[0]).not.toHaveProperty("function");
  });

  it("isola arrays e objetos por chamada ao combinar agendamento autorizado", () => {
    const first = voiceScreeningTools();
    const second = voiceScreeningTools();
    const booking = voiceBookingTools("https://example.test/vapi", "test-secret");
    const combined = [...first, ...booking];

    expect(combined.map((tool) => ("function" in tool ? tool.function.name : tool.type))).toEqual([
      VOICE_TOOL_END_CALL,
      "consultar_horarios",
      "marcar_reuniao",
    ]);
    expect(first).toHaveLength(1);
    expect(booking).toHaveLength(2);
    expect(second).not.toBe(first);
    expect(second[0]).not.toBe(first[0]);
    expect(second[0].messages).not.toBe(first[0].messages);
    expect(second[0].messages[0]).not.toBe(first[0].messages[0]);
    first[0].messages[0].content = "alteração local";
    expect(second[0].messages[0].content).toBe("");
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
    expect(automated).toContain(`invoque ${VOICE_TOOL_END_CALL} no máximo uma vez`);
    expect(automated).toContain("Não fale antes nem depois da ferramenta");
    expect(automated).toContain("não deixe recado");
    expect(automated).toContain(`Não invoque ${VOICE_TOOL_END_CALL} por essas palavras isoladas`);
  });

  it("separa menu convencional de triagem e de caixa postal", () => {
    const automated = ruleSection("Caixa postal e URA convencional");
    expect(automated).toContain("digite 1 para vendas");
    expect(automated).toContain("não são caixa postal nem a triagem de disponibilidade");
    expect(automated).toContain(VOICE_TOOL_END_CALL);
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

  it("em espera retorna só o espaço ASCII documentado, sem rubricas nem ferramentas", () => {
    const prompt = buildVoiceConversationPrompt("Olá, Joice, posso explicar o motivo?");
    const examples = prompt
      .split("\n")
      .filter((line) => line.startsWith('{"recebido":'))
      .map(
        (line) =>
          JSON.parse(line) as {
            recebido: string;
            contexto: string;
            texto: string;
            ferramentas: string[];
          },
      );
    const waiting = examples.filter((example) => /triagem|transferência/.test(example.contexto));
    expect(waiting).toHaveLength(3);
    for (const example of waiting) {
      expect(example.texto.length).toBe(1);
      expect(example.texto.charCodeAt(0)).toBe(0x20);
      expect(example.ferramentas).toEqual([]);
    }
    expect(prompt).toContain('Não diga "Aguardando em silêncio"');
    expect(prompt).toContain("Passagem do tempo não é nova fala");
    expect(prompt).toContain("sem fala e sem ferramenta");
  });

  it("distingue o primeiro Alô dos turnos humanos posteriores e da caixa postal", () => {
    const opening = 'Bom dia, Joice.\nPosso explicar o motivo "desta ligação"?';
    const prompt = buildVoiceConversationPrompt(opening);
    const examples = prompt
      .split("\n")
      .filter((line) => line.startsWith('{"recebido":'))
      .map(
        (line) =>
          JSON.parse(line) as {
            recebido: string;
            contexto: string;
            texto: string;
            ferramentas: string[];
          },
      );
    const firstHello = examples.find(
      (example) => example.recebido === "Alô?" && example.contexto.includes("atendimento direto"),
    );
    expect(firstHello).toMatchObject({ texto: opening, ferramentas: [] });

    const ongoing = examples.filter((example) => example.contexto.includes("conversa humana"));
    expect(ongoing.map((example) => example.recebido)).toEqual([
      "Como é seu nome?",
      "Alô?",
      "Voltei, pode falar.",
    ]);
    for (const example of ongoing) {
      expect(example.contexto).toContain("abertura já utilizada");
      expect(example.texto.trim()).not.toBe("");
      expect(example.texto).not.toBe(opening);
      expect(example.ferramentas).toEqual([]);
    }
    const recordedHello = examples.find((example) =>
      example.contexto.includes("caixa postal explícita"),
    );
    expect(recordedHello?.recebido).toMatch(/^Alô/);
    expect(recordedHello).toMatchObject({ texto: "", ferramentas: [VOICE_TOOL_END_CALL] });
  });

  it("reconhece pedido humano de WhatsApp antes de desligar sem prometer ação não confirmada", () => {
    const refusal = ruleSection("Pedido de tempo ou recusa de uma pessoa real");
    expect(refusal).toContain("Entendi sua preferência por WhatsApp, obrigado por avisar.");
    expect(refusal).toContain(
      "Não prometa envio, agendamento ou ação que nenhuma ferramenta confirmou",
    );
    expect(refusal).toContain(`NÃO chame ${VOICE_TOOL_END_CALL} nesse mesmo turno`);
    expect(refusal).toContain("Aguarde a resposta ou o encerramento do cliente");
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
    expect(plan.schema.additionalProperties).toBe(false);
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

  it("exige apenas as chaves exatas e oferece saídas JSON válidas para cada desfecho", () => {
    const plan = voiceAnalysisPlan.structuredDataPlan;
    const examples = plan.messages[0].content
      .split("\n")
      .filter((line) => line.startsWith('{"callOutcome":'))
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(examples.map((example) => example.callOutcome)).toEqual(
      plan.schema.properties.callOutcome.enum,
    );
    for (const example of examples) {
      expect(Object.keys(example)).toEqual(plan.schema.required);
      expect(typeof example.humanSpoke).toBe("boolean");
      expect(example.humanSpoke).toBe(example.callOutcome === "human");
    }
    expect(plan.messages[0].content).toContain(
      "Nunca substitua esses nomes por call_type, call_classification ou classification",
    );
    expect(plan.messages[1].content).toContain(
      "Preserve exatamente essas duas chaves, sem campos extras",
    );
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
