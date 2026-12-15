import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { attachAcceptedProposal } from "./sales-flow.server";

const client = (error: { code: string; message: string } | null) => {
  const rpc = vi.fn(async () => ({ data: error ? null : { ok: true }, error }));
  return { rpc, supabase: { rpc } as unknown as SupabaseClient };
};

describe("proposta aceita como anexo do contrato", () => {
  it("vincula a proposta de origem ao contrato pela ação de vínculo da ficha", async () => {
    const { rpc, supabase } = client(null);
    const out = await attachAcceptedProposal(supabase, "contract-1", "proposal-1");
    expect(out).toEqual({ proposalAttached: true });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("contract_attachment_manage", {
      p_contract: "contract-1",
      p_action: "link",
      p_data: { kind: "proposal", source_id: "proposal-1" },
    });
  });

  it("não desfaz o contrato quando o vínculo é negado e devolve o aviso", async () => {
    const { supabase } = client({ code: "42501", message: "Contrato indisponível." });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const out = await attachAcceptedProposal(supabase, "contract-1", "proposal-1");
    spy.mockRestore();
    expect(out.proposalAttached).toBe(false);
    expect(out.warning).toContain("Anexos do contrato");
  });
});
