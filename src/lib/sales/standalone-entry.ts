import { z } from "zod";

/** Internal creation provenance; never part of an external document or its scope. */
export const standaloneReasonSchema = z
  .string()
  .trim()
  .min(10, "Informe o motivo com pelo menos 10 caracteres.")
  .max(2000);
export const STANDALONE_ENTRY_PERMISSIONS = {
  proposal: "techsales.proposals.create_without_quote.workspace",
  draft: "techcontracts.contract_drafts.create_without_proposal.workspace",
  contract: "techcontracts.contracts.create_without_origin.workspace",
} as const;
export type StandaloneDocumentKind = keyof typeof STANDALONE_ENTRY_PERMISSIONS;
export type StandaloneDocumentEntry = {
  kind: StandaloneDocumentKind;
  document_id: string;
  workspace_id: string;
  reason: string;
  actor_id: string;
  actor_name: string | null;
  created_at: string;
  skipped_steps: string[];
  source_draft_id?: string | null;
};
