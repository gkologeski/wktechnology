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

  it("impede uma saudação extra antes da abertura configurada, inclusive Olá. Olá", () => {
    const prompt = buildVoiceConversationPrompt("Olá, Guilherme. Você consegue me ouvir bem?");
    expect(prompt).toContain("começando diretamente pelo primeiro caractere dele");
    expect(prompt).toContain("Não acrescente antes nenhuma saudação");
    expect(prompt).toContain('não produza "Olá. Olá"');
    expect(prompt).toContain("Não duplique nenhuma parte do texto");
    expect(prompt.match(/Texto da abertura:/g)).toHaveLength(1);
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

  it("reconhece a triagem real com Olá inicial sem consumir a abertura humana", () => {
    const prompt = buildVoiceConversationPrompt("Olá, Guilherme. Você consegue me ouvir bem?");
    expect(prompt).toContain(
      "Olá, se você disser seu nome e o motivo da chamada, poderei ver se esta pessoa está disponível",
    );
    expect(prompt).toContain('mesmo começando com "Olá"');
    expect(prompt).toContain("sem precisar presumir a marca do aparelho ou do robô");
    expect(prompt).toContain("A resposta curta à triagem não consome a abertura humana");
    expect(prompt).toContain("UMA frase declarativa");
    expect(prompt).toContain("Não use saudação ao destinatário, pergunta de áudio");
  });

  it("distingue espera fragmentada da entrada humana combinada e impede repetição", () => {
    const prompt = buildVoiceConversationPrompt("Olá, Guilherme. Você consegue me ouvir bem?");
    expect(prompt).toContain('"Permaneça na linha" e um novo "Alô?"');
    expect(prompt).toContain("não retorne espaço de espera");
    expect(prompt).toContain("depois que a abertura completa tiver sido falada em qualquer turno");
    expect(prompt).toContain("nunca a repita");
    expect(prompt).toContain("procure no histórico uma fala anterior da assistente");
    expect(prompt).toContain("toda formulação automática posterior de nome e motivo");
    expect(prompt).toContain("mesmo com outras palavras");
    expect(prompt).toContain("exige somente o espaço ASCII de espera");
    expect(prompt).toContain(
      "Se você disser seu nome e o motivo da chamada, verei se a pessoa está disponível",
    );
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
    expect(prompt).toContain('UM espaço ASCII (U+0020), como " "');
    expect(prompt).toContain("somente durante espera da triagem");
    expect(prompt).toContain("Ela não é uma resposta para um cumprimento humano contextual");
    expect(prompt).toContain('Não diga "Aguardando em silêncio"');
    expect(prompt).toContain("Passagem do tempo não é nova fala");
    expect(prompt).toContain("sem fala e sem ferramenta");
  });

  it("preserva a abertura sem serializar objetos de controle no prompt falado", () => {
    const opening = 'Bom dia, Joice.\nPosso explicar o motivo "desta ligação"?';
    const prompt = buildVoiceConversationPrompt(opening);
    const renderedOpening = prompt.split("Texto da abertura: ")[1].split("\n")[0];
    expect(JSON.parse(renderedOpening)).toBe(opening);
    expect(prompt.match(/Texto da abertura:/g)).toHaveLength(1);
    expect(prompt).not.toContain("Exemplos de controle");
    expect(prompt).not.toMatch(/\{\s*"(?:recebido|contexto|texto|ferramentas)"\s*:/);
    expect(prompt).not.toMatch(/"(?:recebido|contexto|texto|ferramentas)"\s*:/);
  });

  it("prioriza encerramento de máquina e resposta declarativa antes de espera ou abertura humana", () => {
    const prompt = buildVoiceConversationPrompt("Olá, posso apresentar o motivo?");
    const openingEnd = prompt.indexOf('Texto da abertura: "Olá, posso apresentar o motivo?"');
    const decisions = prompt.split("## Decisão do turno atual")[1];
    expect(prompt.indexOf("## Decisão do turno atual")).toBeGreaterThan(openingEnd);
    const ordered = [...decisions.matchAll(/^([1-4])\. (.+)$/gm)];
    expect(ordered.map((match) => match[1])).toEqual(["1", "2", "3", "4"]);
    expect(ordered[0][2]).toContain(`execute agora a ferramenta nativa ${VOICE_TOOL_END_CALL}`);
    expect(ordered[0][2]).toContain("Não fale nem retorne espaço de espera");
    expect(ordered[1][2]).toContain("UMA frase declarativa curta");
    expect(ordered[1][2]).toContain("Nunca use a abertura humana nem faça QUALQUER pergunta");
    expect(ordered[2][2]).toContain("somente um espaço ASCII, sem fala e sem ferramenta");
    expect(ordered[3][2]).toContain("confirmação posterior da pessoa");
  });

  it("encerra pela ferramenta real após despedida humana e protege perguntas ou espera", () => {
    const closing = ruleSection("Encerramento confirmado pela pessoa");
    expect(closing).toContain(`invoque a ferramenta nativa ${voiceScreeningTools()[0].type}`);
    expect(closing).toContain("uma única vez, sem fala adicional");
    expect(closing).toContain('"Mais alguma coisa?" não é confirmação de encerramento');
    expect(closing).toContain("pergunta pendente ou pedido para esperar");
    expect(closing).toContain("não substitua sua execução por uma mensagem");
    expect(closing).toContain(
      `não invoque ${VOICE_TOOL_END_CALL} no mesmo turno desse reconhecimento`,
    );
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
