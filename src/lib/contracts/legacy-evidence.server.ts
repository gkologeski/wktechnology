import { attest } from "../restricted.server";
import { LEGACY_EVIDENCE_MAX_BYTES, isPdfBytes } from "./legacy-types";

const LEGACY_EVIDENCE_BUCKET = "contract-signature-evidence";

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return Array.from(new Uint8Array(digest), (x) => x.toString(16).padStart(2, "0")).join("");
}

export async function storeAndAttestLegacyEvidence(input: {
  workspaceId: string;
  evidenceId: string;
  actorId: string;
  path: string;
  bytes: Uint8Array;
  expectedSha256: string;
}): Promise<void> {
  const { bytes } = input;
  if (bytes.length < 5 || bytes.length > LEGACY_EVIDENCE_MAX_BYTES || !isPdfBytes(bytes))
    throw new Error("Envie o PDF do original assinado (até 5 MB).");
  const sent = await sha256Hex(bytes);
  if (sent !== input.expectedSha256) throw new Error("Arquivo enviado difere do reservado.");

  await attest(
    {
      workspaceId: input.workspaceId,
      actorId: input.actorId,
      reservation: input.evidenceId,
      path: input.path,
      bucket: LEGACY_EVIDENCE_BUCKET,
      size: bytes.length,
      digest: sent,
      mime: "application/pdf",
    },
    (b) => (isPdfBytes(b) ? "application/pdf" : null),
    bytes,
  );
}
