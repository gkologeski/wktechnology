import { describe, expect, it } from "vitest";
import {
  attestHistoricalEvidenceSchema,
  EMPTY_HISTORICAL_CHECKLIST,
  explainHistoricalDivergence,
  findActivePendingAttestation,
  historicalDecisionBlockReason,
  historicalAttestationStatus,
  resolveHistoricalApprovalFlow,
  shortFingerprint,
  type HistoricalAttestationSummary,
} from "./signature-attestation";

const VALID_ID = "11111111-1111-4111-8111-111111111111";
const VALID_HASH = "a".repeat(64);
const FULL_CHECKLIST = {
  pdf_reviewed: true,
  parties_match: true,
  values_and_payment_match: true,
  term_and_scope_match: true,
  no_material_changes: true,
};

describe("signature-attestation rules", () => {
  it("does not present an old matching fingerprint as a currently effective attestation", () => {
    const current = {
      decision: "attested" as const,
      effective: true,
      superseded: false,
      matches_current: true,
      revoked_at: null,
    };
    expect(historicalAttestationStatus(current)).toContain("válida para a versão atual");
    expect(historicalAttestationStatus({ ...current, effective: false })).toContain(
      "sem validade confirmada",
    );
    expect(historicalAttestationStatus({ ...current, superseded: true })).toContain(
      "superada por conferência posterior",
    );
    expect(
      historicalAttestationStatus({ ...current, revoked_at: "2026-11-30T10:00:00Z" }),
    ).toContain("revogada");
    expect(historicalAttestationStatus({ ...current, decision: "divergent" })).toContain(
      "Divergência material",
    );
    expect(
      historicalAttestationStatus({
        ...current,
        approval_status: "pending_second_approval",
        attestation_mode: "joint_signers",
      }),
    ).toContain("Aguardando 2ª aprovação");
    expect(
      historicalAttestationStatus({
        ...current,
        approval_status: "completed",
        attestation_mode: "joint_signers",
      }),
    ).toContain("válida para a versão atual (aprovação conjunta)");
  });

  it("does not interpret an unavailable history as proof of no subsequent changes", () => {
    const causes = explainHistoricalDivergence(
      {
        has_service_anchor: false,
        comparison: {
          available: false,
          contract_fields_available: true,
          parties_available: true,
          services_available: false,
          drafts_available: false,
          events_available: false,
        },
      },
      { subsequent_services: [], subsequent_drafts: [], subsequent_events: [] },
    );
    expect(causes).toHaveLength(1);
    expect(causes[0]).toContain("não comprova ausência de alterações");
  });

  it("accepts complete attested payload with 20+ char justification and explicit confirmation", () => {
    const parsed = attestHistoricalEvidenceSchema.safeParse({
      contractId: VALID_ID,
      evidenceId: VALID_ID,
      expectedCurrentFingerprint: VALID_HASH,
      decision: "attested",
      checklist: FULL_CHECKLIST,
      justification: "Conferi o PDF assinado no ForSign 803 e o texto confere com a versão atual.",
      confirmed: true,
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects attested decision when any mandatory checklist item is unchecked", () => {
    const parsed = attestHistoricalEvidenceSchema.safeParse({
      contractId: VALID_ID,
      evidenceId: VALID_ID,
      expectedCurrentFingerprint: VALID_HASH,
      decision: "attested",
      checklist: { ...FULL_CHECKLIST, no_material_changes: false },
      justification: "Conferi o PDF assinado no ForSign 803 e o texto confere com a versão atual.",
      confirmed: true,
    });
    expect(parsed.success).toBe(false);
  });

  it("accepts divergent decision with pdf_reviewed true and justification", () => {
    const parsed = attestHistoricalEvidenceSchema.safeParse({
      contractId: VALID_ID,
      evidenceId: VALID_ID,
      expectedCurrentFingerprint: VALID_HASH,
      decision: "divergent",
      checklist: { ...EMPTY_HISTORICAL_CHECKLIST, pdf_reviewed: true },
      justification:
        "O valor mensal no PDF assinado diverge da cláusula 4 atual; colher nova assinatura.",
      confirmed: true,
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects short justification or missing confirmation", () => {
    const shortJust = attestHistoricalEvidenceSchema.safeParse({
      contractId: VALID_ID,
      evidenceId: VALID_ID,
      expectedCurrentFingerprint: VALID_HASH,
      decision: "attested",
      checklist: FULL_CHECKLIST,
      justification: "Curta demais",
      confirmed: true,
    });
    expect(shortJust.success).toBe(false);

    const unconfirmed = attestHistoricalEvidenceSchema.safeParse({
      contractId: VALID_ID,
      evidenceId: VALID_ID,
      expectedCurrentFingerprint: VALID_HASH,
      decision: "attested",
      checklist: FULL_CHECKLIST,
      justification: "Conferi o PDF assinado no ForSign 803 e o texto confere com a versão atual.",
      confirmed: false,
    });
    expect(unconfirmed.success).toBe(false);
  });

  it("explains unanchored post-signature service activation and draft movement", () => {
    const causes = explainHistoricalDivergence(
      { has_service_anchor: false },
      {
        subsequent_services: [
          {
            id: VALID_ID,
            name: "Consultoria Técnica",
            status: "active",
            updated_at: "2026-11-16T15:37:57Z",
          },
        ],
        subsequent_drafts: [
          {
            id: VALID_ID,
            title: "Minuta",
            status: "accepted",
            revision: 2,
            client_decided_at: "2026-11-27T10:00:00Z",
            client_note: null,
            updated_at: "2026-11-27T10:00:00Z",
          },
        ],
        subsequent_events: [],
      },
    );
    expect(causes.some((c) => c.includes("sem âncora histórica"))).toBe(true);
    expect(causes.some((c) => c.includes("minuta"))).toBe(true);
  });

  it("blocks missing permission, read-only mode, unverified PDF, TechHire origin and duplicate 1st approver", () => {
    const pendingByU1: Omit<HistoricalAttestationSummary, "evidence_id"> = {
      id: VALID_ID,
      signed_fingerprint: VALID_HASH,
      current_fingerprint: VALID_HASH,
      matches_current: true,
      effective: false,
      superseded: false,
      decision: "attested",
      attestation_mode: "joint_signers",
      approval_status: "pending_second_approval",
      first_actor_is_signer: true,
      justification: "1ª conferência realizada no PDF assinado.",
      attested_by: "user-1",
      attested_by_name: "Guilherme",
      attested_at: "2026-11-30T10:00:00Z",
      second_attested_by: null,
      second_attested_by_name: null,
      second_attested_at: null,
      second_justification: null,
      second_actor_is_signer: null,
      revoked_at: null,
      revocation_reason: null,
    };

    const base = {
      canAttest: true,
      hiringOrigin: false,
      readOnlyView: false,
      candidate: { storage_verified: true, caller_is_signer: false, attestations: [] },
    };
    expect(historicalDecisionBlockReason(base)).toBeNull();
    // Signer is no longer hard-blocked; enters 2-step joint approval flow instead
    expect(
      historicalDecisionBlockReason({
        ...base,
        candidate: { storage_verified: true, caller_is_signer: true, attestations: [] },
      }),
    ).toBeNull();
    // Same signer cannot approve a second time
    expect(
      historicalDecisionBlockReason({
        ...base,
        callerUserId: "user-1",
        decision: "attested",
        candidate: { storage_verified: true, caller_is_signer: true, attestations: [pendingByU1] },
      }),
    ).toContain("já registrou a 1ª aprovação");
    // Same signer may still record divergence
    expect(
      historicalDecisionBlockReason({
        ...base,
        callerUserId: "user-1",
        decision: "divergent",
        candidate: { storage_verified: true, caller_is_signer: true, attestations: [pendingByU1] },
      }),
    ).toBeNull();
    expect(historicalDecisionBlockReason({ ...base, canAttest: false })).toContain("permissão");
    expect(historicalDecisionBlockReason({ ...base, readOnlyView: true })).toContain(
      "somente leitura",
    );
    expect(historicalDecisionBlockReason({ ...base, hiringOrigin: true })).toContain("TechHire");
    expect(
      historicalDecisionBlockReason({
        ...base,
        candidate: { storage_verified: false, caller_is_signer: false, attestations: [] },
      }),
    ).toContain("armazenamento privado");
    expect(shortFingerprint(VALID_HASH)).toBe("aaaaaaaa…aaaaaa");
  });

  it("resolves independent single-step, joint first-step, joint second-step and ignores superseded/revoked pending rows", () => {
    const activePending: Omit<HistoricalAttestationSummary, "evidence_id"> = {
      id: VALID_ID,
      signed_fingerprint: VALID_HASH,
      current_fingerprint: VALID_HASH,
      matches_current: true,
      effective: false,
      superseded: false,
      decision: "attested",
      attestation_mode: "joint_signers",
      approval_status: "pending_second_approval",
      first_actor_is_signer: true,
      justification: "Conferi todas as cláusulas do PDF assinado.",
      attested_by: "user-signer-1",
      attested_by_name: "Guilherme",
      attested_at: "2026-11-30T10:00:00Z",
      revoked_at: null,
    };

    const independent = resolveHistoricalApprovalFlow({
      canAttest: true,
      hiringOrigin: false,
      readOnlyView: false,
      callerUserId: "user-reviewer",
      candidate: { storage_verified: true, caller_is_signer: false, attestations: [] },
    });
    expect(independent.step).toBe("independent_single");
    expect(independent.reducedSegregationNotice).toBeNull();
    expect(independent.attestBlockReason).toBeNull();

    const signerFirst = resolveHistoricalApprovalFlow({
      canAttest: true,
      hiringOrigin: false,
      readOnlyView: false,
      callerUserId: "user-signer-1",
      candidate: { storage_verified: true, caller_is_signer: true, attestations: [] },
    });
    expect(signerFirst.step).toBe("joint_first");
    expect(signerFirst.reducedSegregationNotice).toContain("segregação reduzida");
    expect(signerFirst.attestBlockReason).toBeNull();

    const sameSignerBlocked = resolveHistoricalApprovalFlow({
      canAttest: true,
      hiringOrigin: false,
      readOnlyView: false,
      callerUserId: "user-signer-1",
      candidate: { storage_verified: true, caller_is_signer: true, attestations: [activePending] },
    });
    expect(sameSignerBlocked.step).toBe("joint_second");
    expect(sameSignerBlocked.attestBlockReason).toContain("1ª aprovação");

    const secondSigner = resolveHistoricalApprovalFlow({
      canAttest: true,
      hiringOrigin: false,
      readOnlyView: false,
      callerUserId: "user-signer-2",
      candidate: { storage_verified: true, caller_is_signer: true, attestations: [activePending] },
    });
    expect(secondSigner.step).toBe("joint_second");
    expect(secondSigner.attestBlockReason).toBeNull();
    expect(secondSigner.reducedSegregationNotice).toContain("segregação reduzida");
    expect(secondSigner.reducedSegregationNotice).toContain("Guilherme");

    const superseded = { ...activePending, matches_current: false };
    const revoked = { ...activePending, revoked_at: "2026-11-30T11:00:00Z" };
    const laterDecision = { ...activePending, superseded: true };
    expect(findActivePendingAttestation([superseded, revoked, laterDecision])).toBeNull();
  });
});
