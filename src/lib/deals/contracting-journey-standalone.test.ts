import { expect, it } from "vitest";
import {
  journeyOrigins,
  selectJourney,
  type JourneyData,
  type JourneyDraft,
  type JourneyContract,
} from "./contracting-journey";
const draft = (id = "own-draft"): JourneyDraft => ({
  id,
  title: "Minuta sem proposta",
  status: "awaiting_legal",
  created_at: "2026-11-29",
  proposal_id: null,
  revision: 1,
  client_decided_at: null,
  client_note: null,
  missing_template: false,
});
const contract = (id = "own-contract"): JourneyContract => ({
  id,
  title: "Contrato sem proposta",
  status: "draft",
  created_at: "2026-11-29",
  proposal_id: null,
  quote_id: null,
  number: null,
  document_kind: "main",
  starts_at: null,
  ends_at: null,
});
const empty = (): JourneyData => ({
  quotes: [],
  proposals: [],
  drafts: [],
  contracts: [],
  access: { quotes: true, proposals: true, drafts: true, contracts: true },
  truncated: false,
});

it("lists and selects an orphan draft without inventing quote or proposal acceptance", () => {
  const d = { ...empty(), drafts: [draft()] };
  expect(journeyOrigins(d)).toEqual([
    { id: "draft:own-draft", label: "Minuta sem proposta · revisão 1" },
  ]);
  const j = selectJourney(d, "draft:own-draft");
  expect(j.draft?.id).toBe("own-draft");
  expect(j.quote).toBeNull();
  expect(j.proposal).toBeNull();
  expect(j.proposalSigned).toBe(false);
  expect(j.clausesApproved).toBe(false);
  expect(j.stage).toBe(2);
});
it("requires the orphan draft's actual client decision before counting accepted clauses", () => {
  const d = { ...empty(), drafts: [{ ...draft(), status: "accepted" }] };
  expect(selectJourney(d, null).clausesApproved).toBe(false);
  d.drafts[0]!.client_decided_at = "2026-11-29";
  expect(selectJourney(d, null).clausesApproved).toBe(true);
  expect(selectJourney(d, null).proposalSigned).toBe(false);
});
it("collapses an accepted standalone draft into its real contract lineage without duplicating origins", () => {
  const c = { ...contract(), accepted_draft_id: "own-draft" };
  const d = {
    ...empty(),
    drafts: [{ ...draft(), status: "accepted", client_decided_at: "2026-11-29" }],
    contracts: [c],
  };
  expect(journeyOrigins(d).map((o) => o.id)).toEqual(["contract:own-contract"]);
  const j = selectJourney(d, "contract:own-contract");
  expect(j.draft?.id).toBe("own-draft");
  expect(j.contract?.id).toBe(c.id);
  expect(j.proposal).toBeNull();
  expect(j.clausesSource).toBe("draft");
});
it("never joins another standalone draft to a contract without a proof link", () => {
  const d = {
    ...empty(),
    drafts: [{ ...draft(), status: "accepted", client_decided_at: "2026-11-29" }],
    contracts: [contract()],
  };
  const j = selectJourney(d, "contract:own-contract");
  expect(j.draft).toBeNull();
  expect(j.clausesApproved).toBe(false);
  expect(j.proposalSigned).toBe(false);
});
it("does not use an unrelated proposal or legal approval to approve an unaccepted linked draft", () => {
  const d = {
    ...empty(),
    drafts: [draft()],
    contracts: [{ ...contract(), accepted_draft_id: "own-draft", legal_approved: true }],
  };
  expect(selectJourney(d, "contract:own-contract").clausesApproved).toBe(false);
});
