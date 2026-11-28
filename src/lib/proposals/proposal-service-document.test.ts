import { beforeEach, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildInitialServiceScope, type ProposalServiceScope } from "./proposal-service-scope";
import { loadProposalDocument } from "./proposal-document.server";
import { createBlankVisualDesign } from "./visual-design";

const mocks = vi.hoisted(() => ({ snapshot: vi.fn(), visualContext: vi.fn() }));
vi.mock("@/lib/access-control/work-core.server", () => ({ workRpc: mocks.snapshot }));
vi.mock("./proposal-assets.server", () => ({ buildProposalVisualContext: mocks.visualContext }));

const P = "10000000-0000-4000-8000-000000000001";
const technical = (objective: string): ProposalServiceScope => ({
  ...buildInitialServiceScope([]),
  general: { ...buildInitialServiceScope([]).general, objective },
});
const row = () => ({
  id: P,
  workspace_id: "20000000-0000-4000-8000-000000000001",
  title: "Proposta",
  body: "<p>Texto manual</p>",
  design_json: null as unknown,
  variables: { service_scope: technical("ESCOPO-ATUAL"), private_cost: "CUSTO-PRIVADO" },
  status: "draft",
  locked: false,
  version: 2,
  total_amount: 1000,
  currency: "BRL",
  expires_at: null,
  sent_at: null as string | null,
  decided_at: null,
  created_at: "2026-11-28T12:00:00Z",
  owner_id: P,
  company_id: null,
  contact_id: null,
  deal_id: null,
  quote_id: null,
});
function client(proposal: ReturnType<typeof row>) {
  const from = vi.fn((table: string) => {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({
        data: table === "proposals" ? proposal : { full_name: "Comercial" },
        error: null,
      }),
    };
    return query;
  });
  return { from } as unknown as SupabaseClient;
}
beforeEach(() => {
  mocks.snapshot.mockReset();
  mocks.visualContext.mockResolvedValue({});
});

it("uses the same active scope in the rich internal and public document projection", async () => {
  const proposal = row();
  const doc = await loadProposalDocument(client(proposal), { id: P });
  expect(doc.proposal.body).toContain("ESCOPO-ATUAL");
  expect(doc.proposal.body).toContain("Texto manual");
  expect(JSON.stringify(doc)).not.toContain("CUSTO-PRIVADO");
  expect(mocks.snapshot).not.toHaveBeenCalled();
});

it("renders a sealed public proposal from its scope snapshot, excluding mutable live scope", async () => {
  const proposal = row();
  proposal.locked = true;
  proposal.status = "sent";
  proposal.sent_at = "2026-11-28T12:00:00Z";
  mocks.snapshot.mockResolvedValue({
    proposal: { ...proposal, variables: undefined, service_scope: technical("ESCOPO-ENVIADO") },
    items: [],
    company: null,
    contact: null,
    agent: null,
  });
  const doc = await loadProposalDocument(client(proposal), { token: "public-token" });
  expect(doc.proposal.body).toContain("ESCOPO-ENVIADO");
  expect(JSON.stringify(doc)).not.toMatch(/ESCOPO-ATUAL|CUSTO-PRIVADO/);
});

it("does not add new technical sections to legacy sealed documents without a scope snapshot", async () => {
  const proposal = row();
  proposal.locked = true;
  proposal.status = "accepted";
  proposal.sent_at = "2026-11-28T12:00:00Z";
  mocks.snapshot.mockResolvedValue({
    proposal: { ...proposal, variables: undefined },
    items: [],
    company: null,
    contact: null,
    agent: null,
  });
  const doc = await loadProposalDocument(client(proposal), { token: "legacy-token" });
  expect(doc.proposal.body).toBe("<p>Texto manual</p>");
});

it("includes the same scope in visual output and rich fallback used for proposal export", async () => {
  const proposal = row();
  proposal.design_json = createBlankVisualDesign();
  const doc = await loadProposalDocument(client(proposal), { id: P });
  expect(doc.visualHtml).toContain("ESCOPO-ATUAL");
  expect(doc.proposal.body).toContain("ESCOPO-ATUAL");
  expect(JSON.stringify(doc)).not.toContain("CUSTO-PRIVADO");
});
