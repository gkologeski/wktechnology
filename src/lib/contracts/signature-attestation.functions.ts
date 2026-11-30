import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertPermission, getActiveWorkspaceId } from "@/lib/access-control/enforce.server";
import { workRpc } from "@/lib/access-control/work-core.server";
import {
  attestHistoricalEvidenceSchema,
  HISTORICAL_ATTEST_PERMISSION,
  type HistoricalEvidenceDiagnostic,
} from "./signature-attestation";

export const getHistoricalEvidenceDiagnostic = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ contractId: z.string().uuid() }))
  .handler(async ({ context, data }) => {
    const ws = await getActiveWorkspaceId(context.supabase, context.userId);
    await assertPermission(
      context.supabase,
      context.userId,
      ws,
      "techcontracts.signature_evidence.view.workspace",
    );
    return workRpc<HistoricalEvidenceDiagnostic>(
      context.supabase,
      "contract_historical_evidence_diagnostic",
      { p_ws: ws, p_contract: data.contractId },
    );
  });

export const attestHistoricalEvidence = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(attestHistoricalEvidenceSchema)
  .handler(async ({ context, data }) => {
    const ws = await getActiveWorkspaceId(context.supabase, context.userId);
    await assertPermission(
      context.supabase,
      context.userId,
      ws,
      "techcontracts.signature_evidence.view.workspace",
    );
    await assertPermission(context.supabase, context.userId, ws, HISTORICAL_ATTEST_PERMISSION);
    const attestationId = await workRpc<string>(
      context.supabase,
      "contract_attest_historical_evidence",
      {
        p_ws: ws,
        p_contract: data.contractId,
        p_evidence: data.evidenceId,
        p_expected_current_fingerprint: data.expectedCurrentFingerprint,
        p_decision: data.decision,
        p_checklist: data.checklist,
        p_justification: data.justification,
        p_confirmed: data.confirmed,
      },
    );
    const { data: row } = await context.supabase
      .from("contract_signature_attestations")
      .select("decision, approval_status, attestation_mode")
      .eq("id", attestationId)
      .eq("workspace_id", ws)
      .maybeSingle();
    return {
      attestationId,
      decision: (row?.decision as "attested" | "divergent" | undefined) ?? data.decision,
      approvalStatus:
        row?.approval_status === "pending_second_approval" || row?.approval_status === "completed"
          ? row.approval_status
          : null,
      attestationMode:
        row?.attestation_mode === "independent" || row?.attestation_mode === "joint_signers"
          ? row.attestation_mode
          : null,
    };
  });
