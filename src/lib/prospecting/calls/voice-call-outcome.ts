export type VoiceCallOutcome =
  | "human"
  | "screening_only"
  | "voicemail"
  | "ivr"
  | "unknown"
  | "failed";

export type VoiceCallClassification = {
  outcome: VoiceCallOutcome;
  humanSpoke: boolean;
  screeningDetected: boolean;
  declined: boolean;
  attemptStatus: "completed" | "no_answer" | "busy" | "failed";
};

type Evidence = {
  transcript?: unknown;
  messages?: unknown;
  analysis?: unknown;
  endedReason?: unknown;
  summary?: unknown;
  savedAuditSummary?: boolean;
};
const normalize = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {};
const text = (value: unknown) => (typeof value === "string" ? value : "");

/**
 * Only provider reasons that unequivocally precede a connection may settle
 * without a report. Generic pipeline/in-progress errors can follow real speech.
 * https://docs.vapi.ai/calls/call-ended-reason
 */
export function isDefinitiveVoiceConnectionEnd(reason: unknown): boolean {
  const value = normalize(text(reason));
  return (
    /^call\.start\.error-[a-z0-9][a-z0-9-]*$/.test(value) ||
    /^(?:pipeline-error-twilio-failed-to-connect-call|twilio-failed-to-connect-call|vonage-failed-to-connect-call|call-start-error-neither-assistant-nor-server-set|call\.in-progress\.error-(?:vapifault|providerfault)-transport-never-connected|call\.in-progress\.error-sip-outbound-call-failed-to-connect)$/.test(
      value,
    )
  );
}

// Only the remote speaker's turns are evidence. The assistant's pitch and an
// unlabelled transcript cannot establish that a person ever spoke.
function remoteTurns(evidence: Evidence): string[] {
  if (Array.isArray(evidence.messages)) {
    const turns = evidence.messages.flatMap((raw) => {
      const row = object(raw);
      return /^(user|customer|human)$/i.test(text(row.role))
        ? [text(row.message) || text(row.content)]
        : [];
    });
    if (turns.some(Boolean)) return turns.filter(Boolean);
  }
  const transcript = text(evidence.transcript);
  const turns: string[] = [];
  const pattern =
    /(?:^|\n)\s*(AI|Assistant|Assistente|User|Customer|Human|Cliente|Usu[aá]rio|System|Tool)\s*:\s*([\s\S]*?)(?=(?:\n\s*(?:AI|Assistant|Assistente|User|Customer|Human|Cliente|Usu[aá]rio|System|Tool)\s*:)|$)/gi;
  for (const match of transcript.matchAll(pattern))
    if (/^(user|customer|human|cliente|usu[aá]rio)$/i.test(match[1])) turns.push(match[2]);
  return turns.filter((turn) => turn.trim());
}

const SCREENING =
  /(?:ver|veja|verei|vou (?:ver|verificar)|verificar|checando).{0,45}(?:pessoa|disponivel|pode atender)|(?:esta |essa |a )?pessoa (?:esta|nao esta|disse|pediu|recusou|aceitou)|(?:assistente|atendente|secretaria|sistema) (?:virtual|automatic[oa])|(?:permane[cç]a|aguarde|espere|mantenha-se) (?:um (?:momento|instante)|na linha)|(?:diga|informe).{0,35}(?:nome|motivo).{0,50}(?:ligacao|chamada)|call screen|screening|please hold|(?:person|subscriber).{0,25}(?:available|unavailable)/;
const VOICEMAIL =
  /caixa postal|correio de voz|voicemail|(?:deix[ae]|gravar|grave).{0,35}(?:mensagem|recado)|apos o (?:sinal|tom)|depois do (?:sinal|tom)|after the (?:beep|tone)|leave.{0,15}message/;
const IVR =
  /(?:digite|tecle|pressione|press)\s+(?:[0-9]|um|dois|tres|one|two)|menu (?:principal|de opcoes)|sua ligacao e muito importante|para falar com.{0,30}(?:digite|tecle|pressione)|opcao desejada/;
// Explicit first-person answers, questions or requests. A bare hello/yes, an
// availability announcement and machine-relayed refusal are insufficient.
const DIRECT_HUMAN =
  /\b(?:sou eu|eu sou|meu nome|aqui e (?:o |a )?[a-z]+|pode falar|pode me (?:falar|explicar|enviar)|quem (?:fala|esta falando)|com quem (?:eu )?falo|nao (?:tenho|estou com) interesse|nao (?:quero|preciso)|nao (?:me |nos )?(?:liguem?|contatem?)|parem? de (?:me |nos )?ligar|estou (?:ocupad[oa]|em reuniao)|nao posso (?:falar|atender)|pode (?:me )?(?:ligar|retornar|enviar)|me (?:mande|envie|explique)|quero (?:saber|entender)|somos (?:uma|um)|trabalho (?:na|com)|eu (?:cuido|preciso|prefiro|posso|trabalho)|sou (?:o |a )?responsavel)\b/;
// A complete first-person hearing confirmation, never a quoted phrase inside
// another utterance. The same machine-turn filters still apply before this check.
const DIRECT_HEARING =
  /^\s*(?:eu )?(?:consigo (?:(?:te )?ouvir|ouvir voce)|estou (?:(?:te )?ouvindo|ouvindo voce))(?: sim)?[.!?]*\s*$/;
const DECLINED =
  /\bnao (?:tenho|tem|temos|ha|existe) interesse\b|\bsem interesse\b|\bnao (?:me |nos )?(?:liguem?|contatem?|procurem?)\b|\bparem? de (?:me |nos )?(?:ligar|contatar)\b|\bnao entrem? em contato\b|\bnao (?:quero|queremos|preciso|precisamos) (?:contratar|comprar|receber (?:propostas|ofertas|ligacoes|chamadas)|o servico|os servicos)\b/;

function isVoicemailTurn(turn: string): boolean {
  // A person asking for a WhatsApp message is not a mailbox announcement.
  const conversationalMessageRequest =
    /whats\s?app/.test(turn) &&
    DIRECT_HUMAN.test(turn) &&
    !/caixa postal|correio de voz|voicemail|(?:apos|depois d[oe]) o?\s*(?:sinal|tom)|after the (?:beep|tone)/.test(
      turn,
    );
  return VOICEMAIL.test(turn) && !conversationalMessageRequest;
}

const LABELS: Record<VoiceCallOutcome, string> = {
  human: "humano",
  screening_only: "triagem automática",
  voicemail: "caixa postal",
  ivr: "URA",
  unknown: "desconhecido",
  failed: "falha",
};

/** Conservative, pure classification; timestamps/end reasons never prove a human. */
export function classifyVoiceCallOutcome(evidence: Evidence): VoiceCallClassification {
  const turns = remoteTurns(evidence).map(normalize);
  const reason = normalize(text(evidence.endedReason));
  const structured = object(object(evidence.analysis).structuredData);
  const screeningDetected =
    turns.some((turn) => SCREENING.test(turn)) ||
    (structured.callOutcome === "screening_only" && structured.humanSpoke === false);
  const voicemail =
    turns.some(isVoicemailTurn) ||
    /voicemail/.test(reason) ||
    (structured.callOutcome === "voicemail" && structured.humanSpoke === false);
  const ivr =
    turns.some((turn) => IVR.test(turn)) ||
    (structured.callOutcome === "ivr" && structured.humanSpoke === false);
  // Providers may merge the last waiting instruction and the new human into
  // one user turn. Remove only that fixed waiting prelude, never a relayed quote.
  const candidateTurns = turns
    .map((turn) =>
      turn.replace(
        /^(?:(?:permane[cç]a|aguarde|espere|mantenha-se) (?:um (?:momento|instante)|na linha)[.!?]\s*)+/,
        "",
      ),
    )
    .filter((turn) => !SCREENING.test(turn) && !isVoicemailTurn(turn) && !IVR.test(turn));
  const explicitHuman = candidateTurns.some(
    (turn) => DIRECT_HUMAN.test(turn) || DIRECT_HEARING.test(turn),
  );
  const analyzedHuman =
    structured.callOutcome === "human" &&
    structured.humanSpoke === true &&
    candidateTurns.some((turn) => turn.trim().split(/\s+/).length >= 4);
  let outcome: VoiceCallOutcome;
  if (explicitHuman || analyzedHuman) outcome = "human";
  else if (voicemail) outcome = "voicemail";
  else if (screeningDetected) outcome = "screening_only";
  else if (ivr) outcome = "ivr";
  else if (/failed|error/.test(reason)) outcome = "failed";
  else outcome = "unknown";

  // Read our exact leading audit marker back for projections that omit the
  // structured analysis/messages. Free-form summaries are never human evidence.
  // Explicit speech still wins over a contradictory non-human marker; a saved
  // human result cannot turn machine-only remote turns into human evidence.
  let screening = screeningDetected;
  const marker =
    evidence.savedAuditSummary &&
    text(evidence.summary).match(
      /^\[Atendimento: (humano|triagem automática|caixa postal|URA|desconhecido|falha); humano: (sim|não); triagem: (sim|não)\]/,
    );
  const saved =
    marker && (Object.keys(LABELS) as VoiceCallOutcome[]).find((key) => LABELS[key] === marker[1]);
  if (
    marker &&
    saved &&
    (saved === "human") === (marker[2] === "sim") &&
    (!turns.length ||
      (saved === "human"
        ? candidateTurns.some(
            (turn) => DIRECT_HUMAN.test(turn) || turn.trim().split(/\s+/).length >= 4,
          )
        : !explicitHuman))
  ) {
    outcome = saved;
    screening = marker[3] === "sim";
  }
  return {
    outcome,
    humanSpoke: outcome === "human",
    screeningDetected: screening,
    declined: turns.some((turn) => DECLINED.test(turn)),
    attemptStatus:
      outcome === "human"
        ? "completed"
        : ["screening_only", "voicemail", "ivr"].includes(outcome) ||
            /no-answer|did-not-answer/.test(reason)
          ? "no_answer"
          : /busy/.test(reason)
            ? "busy"
            : "failed",
  };
}

export function voiceOutcomeSummary(result: VoiceCallClassification, summary?: unknown): string {
  const prefix = `[Atendimento: ${LABELS[result.outcome]}; humano: ${result.humanSpoke ? "sim" : "não"}; triagem: ${result.screeningDetected ? "sim" : "não"}]`;
  const providerSummary = text(summary)
    .replace(/^\[Atendimento:[^\]]*\]\s*/, "")
    .trim();
  return providerSummary ? `${prefix}\n${providerSummary}` : prefix;
}
