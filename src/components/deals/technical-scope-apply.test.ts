import { describe, expect, it } from "vitest";
import { buildInitialServiceScope } from "@/lib/proposals/proposal-service-scope";
import type { DealTechnicalScopeRequest } from "@/lib/deals/technical-scope-types";
import { applyTechnicalScopeResponse } from "./technical-scope-apply";
const DEAL = "10000000-0000-4000-8000-000000000001",
  ITEM = "10000000-0000-4000-8000-000000000002";
const scope = () => ({
  ...buildInitialServiceScope([]),
  services: [
    {
      id: ITEM,
      origin: "item" as const,
      service_catalog_id: null,
      name: "Serviço",
      serviceType: "consultoria" as const,
      modality: "hourly" as const,
      answers: { methodology: "Diagnóstico" },
      freeNotes: "",
      modalityNotes: "",
    },
  ],
});
const request = () =>
  ({
    dealId: DEAL,
    quoteId: null,
    proposalId: null,
    status: "ready",
    capabilities: { canApply: true },
    responseScope: scope(),
  }) as unknown as DealTechnicalScopeRequest;
describe("technical scope response application", () => {
  it("copies only technical answers and preserves current names and internal archives", () => {
    const current = scope();
    current.services[0]!.name = "Nome atual";
    const next = applyTechnicalScopeResponse(current, request(), { dealId: DEAL });
    expect(next.services[0]!.name).toBe("Nome atual");
    expect(next.services[0]!.answers).toEqual({ methodology: "Diagnóstico" });
    expect(next.archivedServices).toBe(current.archivedServices);
    expect(Object.keys(next)).toEqual(["version", "general", "services", "archivedServices"]);
  });
  it("rejects a response from another deal", () => {
    expect(() =>
      applyTechnicalScopeResponse(scope(), request(), {
        dealId: "20000000-0000-4000-8000-000000000001",
      }),
    ).toThrow("origem");
  });
  it("rejects matching catalogue labels with different source line IDs", () => {
    const r = request();
    r.responseScope!.services[0]!.id = "30000000-0000-4000-8000-000000000001";
    expect(() => applyTechnicalScopeResponse(scope(), r, { dealId: DEAL })).toThrow("vínculo");
  });
  it("rejects changed family and manual origin instead of guessing a match", () => {
    const r = request();
    r.responseScope!.services[0]!.origin = "manual";
    expect(() => applyTechnicalScopeResponse(scope(), r, { dealId: DEAL })).toThrow("vínculo");
  });
  it("rejects a ready response when application permission is denied", () => {
    const r = request();
    r.capabilities.canApply = false;
    expect(() => applyTechnicalScopeResponse(scope(), r, { dealId: DEAL })).toThrow("disponível");
  });
  it("rejects pending responses and a different quotation", () => {
    const r = request();
    r.status = "working";
    expect(() => applyTechnicalScopeResponse(scope(), r, { dealId: DEAL })).toThrow("disponível");
    r.status = "ready";
    r.quoteId = "30000000-0000-4000-8000-000000000001";
    expect(() => applyTechnicalScopeResponse(scope(), r, { dealId: DEAL })).toThrow("origem");
  });
});
