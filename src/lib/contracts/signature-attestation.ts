import { z } from "zod";

export const HISTORICAL_ATTEST_PERMISSION = "techcontracts.signature_evidence.attest.workspace";

export const historicalChecklistSchema = z.object({
  pdf_reviewed: z.boolean(),
  parties_match: z.boolean(),
  values_and_payment_match: z.boolean(),
  term_and_scope_match: z.boolean(),
  no_material_changes: z.boolean(),
});

export type HistoricalChecklist = z.infer<typeof historicalChecklistSchema>;

export const EMPTY_HISTORICAL_CHECKLIST: HistoricalChecklist = {
  pdf_reviewed: false,
  parties_match: false,
  values_and_payment_match: false,
  term_and_scope_match: false,
  no_material_changes: false,
};

export const HISTORICAL_CHECKLIST_ITEMS: ReadonlyArray<{
  key: keyof HistoricalChecklist;
  label: string;
  requiredForDivergent?: boolean;
}> = [
  {
    key: "pdf_reviewed",
    label:
      "Abri e revisei o PDF assinado completo (texto, valores, anexos e trilha de assinatura).",
    requiredForDivergent: true,
  },
  {
    key: "parties_match",
    label:
      "Partes contratantes (nome ou razão social e CPF/CNPJ) do PDF conferem com o contrato atual.",
  },
  {
    key: "values_and_payment_match",
    label: "Valores, quantidades e condições de pagamento do PDF conferem com o contrato atual.",
  },
  {
    key: "term_and_scope_match",
    label: "Vigência, objeto e escopo dos serviços no PDF conferem com o contrato atual.",
  },
  {
    key: "no_material_changes",
    label:
      "Confirmo que a divergência de hash decorre apenas de evento operacional histórico, sem alteração contratual não assinada.",
  },
];

export const attestHistoricalEvidenceSchema = z
  .object({
    contractId: z.string().uuid(),
    evidenceId: z.string().uuid(),
    expectedCurrentFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    decision: z.enum(["attested", "divergent"]),
    checklist: historicalChecklistSchema,
    justification: z.string().trim().min(20).max(2000),
    confirmed: z.literal(true),
  })
  .superRefine((val, ctx) => {
    if (!val.checklist.pdf_reviewed) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["checklist", "pdf_reviewed"],
        message: "Confirme a leitura do PDF assinado antes de concluir.",
      });
    }
    if (
      val.decision === "attested" &&
      (!val.checklist.parties_match ||
        !val.checklist.values_and_payment_match ||
        !val.checklist.term_and_scope_match ||
        !val.checklist.no_material_changes)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["checklist"],
        message: "Conclua todos os itens obrigatórios do checklist antes de atestar.",
      });
    }
  });

export type AttestHistoricalEvidenceInput = z.infer<typeof attestHistoricalEvidenceSchema>;

export type HistoricalAttestationSummary = {
  id: string;
  evidence_id: string;
  signed_fingerprint: string;
  current_fingerprint: string;
  matches_current: boolean;
  effective: boolean;
  superseded: boolean;
  decision: "attested" | "divergent";
  justification: string;
  attested_by: string;
  attested_by_name: string | null;
  attested_at: string;
  revoked_at: string | null;
};

export type HistoricalSignerInfo = {
  name?: string | null;
  email?: string | null;
  role?: string | null;
  status?: string | null;
  signedAt?: string | null;
  signed_at?: string | null;
};

export type HistoricalEvidenceCandidate = {
  evidence_id: string;
  signed_fingerprint: string;
  file_hash: string;
  signed_on: string | null;
  recorded_at: string;
  reference: string | null;
  note: string;
  storage_verified: boolean;
  caller_is_signer: boolean;
  forsign_operation_id: number | string | null;
  forsign_completed_at: string | null;
  signers: HistoricalSignerInfo[];
  subsequent_services: { id: string; name: string; status: string; updated_at: string }[];
  subsequent_drafts: {
    id: string;
    title: string;
    status: string;
    revision: number;
    client_decided_at: string | null;
    client_note: string | null;
    updated_at: string;
  }[];
  subsequent_events: { id: string; event_type: string; created_at: string }[];
  attestations: Omit<HistoricalAttestationSummary, "evidence_id">[];
};

export type HistoricalEvidenceDiagnostic = {
  contract_id: string;
  current_fingerprint: string;
  journey_reason: string | null;
  can_attest: boolean;
  hiring_origin: boolean;
  has_service_anchor: boolean;
  comparison: {
    available: boolean;
    contract_fields_available: boolean;
    parties_available: boolean;
    services_available: boolean;
    drafts_available: boolean;
    events_available: boolean;
  };
  contract_summary: {
    number: string | null;
    title: string;
    role: string;
    document_kind: string | null;
    status: string;
    starts_at: string | null;
    ends_at: string | null;
    total_value: number | null;
    deal_id: string | null;
    counterparty_name: string | null;
    counterparty_cnpj: string | null;
    counterparty_document_kind?: "CPF" | "CNPJ" | null;
    issuer_name: string | null;
    issuer_cnpj: string | null;
    services: {
      id: string;
      name: string;
      status: string;
      quantity: number | null;
      unit_price: number | null;
      currency: string | null;
      starts_at: string | null;
      updated_at: string;
    }[];
  };
  candidates: HistoricalEvidenceCandidate[];
};

export function explainHistoricalDivergence(
  diagnostic: Pick<HistoricalEvidenceDiagnostic, "has_service_anchor"> &
    Partial<Pick<HistoricalEvidenceDiagnostic, "comparison">>,
  candidate: Pick<
    HistoricalEvidenceCandidate,
    "subsequent_services" | "subsequent_drafts" | "subsequent_events"
  >,
): string[] {
  const causes: string[] = [];
  if (
    diagnostic.comparison &&
    (!diagnostic.comparison.parties_available ||
      !diagnostic.comparison.contract_fields_available ||
      !diagnostic.comparison.services_available ||
      !diagnostic.comparison.drafts_available ||
      !diagnostic.comparison.events_available)
  )
    causes.push(
      "Parte dos dados para a conferência não está disponível neste acesso. A ausência de dados exibidos não comprova ausência de alterações.",
    );
  if (!diagnostic.has_service_anchor && candidate.subsequent_services.length > 0) {
    causes.push(
      "Serviço vinculado foi alterado ou ativado após a assinatura sem âncora histórica de estado, alterando o hash recalculado do contrato.",
    );
  } else if (candidate.subsequent_services.length > 0) {
    causes.push("Serviço vinculado foi atualizado após o registro da assinatura externa.");
  }
  if (candidate.subsequent_drafts.length > 0) {
    causes.push(
      "Houve movimentação ou novo aceite de minuta após a assinatura; confira se houve mudança de texto ou apenas registro operacional.",
    );
  }
  if (candidate.subsequent_events.length > 0) {
    causes.push(
      `${candidate.subsequent_events.length} evento(s) no contrato ocorreram após o registro da assinatura externa.`,
    );
  }
  if (causes.length === 0) {
    causes.push(
      "O hash atual do contrato difere do hash gravado na assinatura. Compare o PDF assinado com todos os dados atuais antes de decidir.",
    );
  }
  return causes;
}

export function shortFingerprint(hash: string): string {
  return hash.length > 16 ? `${hash.slice(0, 8)}…${hash.slice(-6)}` : hash;
}

export function historicalAttestationStatus(
  attestation: Pick<
    HistoricalAttestationSummary,
    "decision" | "effective" | "superseded" | "matches_current" | "revoked_at"
  >,
): string {
  if (attestation.decision === "divergent") return "Divergência material registrada";
  if (attestation.superseded) return "Atestação histórica superada por conferência posterior";
  if (attestation.revoked_at) return "Atestação histórica revogada";
  if (attestation.effective === true && attestation.matches_current)
    return "Atestação histórica válida para a versão atual";
  if (!attestation.matches_current)
    return "Atestação histórica anterior (superada por alteração posterior)";
  return "Atestação histórica sem validade confirmada nesta versão";
}

export function historicalDecisionBlockReason(params: {
  canAttest: boolean;
  hiringOrigin: boolean;
  candidate: Pick<HistoricalEvidenceCandidate, "storage_verified" | "caller_is_signer">;
  readOnlyView: boolean;
}): string | null {
  if (params.hiringOrigin) {
    return "Contratos de formalização TechHire não aceitam atestação histórica comercial.";
  }
  if (params.readOnlyView) {
    return "Modo de visualização somente leitura não permite registrar atestação histórica.";
  }
  if (!params.canAttest) {
    return "Sua conta tem acesso apenas para consulta do diagnóstico. Para atestar ou registrar divergência, solicite a permissão 'Atestar evidência histórica de assinatura'.";
  }
  if (!params.candidate.storage_verified) {
    return "O PDF original assinado não foi verificado no armazenamento privado. Não é possível atestar esta evidência.";
  }
  if (params.candidate.caller_is_signer) {
    return "Segregação de funções: quem assinou o documento não pode atestar a própria evidência histórica. Outro revisor autorizado deve concluir esta conferência.";
  }
  return null;
}
