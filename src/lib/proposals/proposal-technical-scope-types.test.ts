import { expect, it } from "vitest";
import { proposalServiceScopeSchema } from "./proposal-service-scope";
import {
  changedTechnicalScopeFields,
  technicalScopeProjection,
  proposalTechnicalScopeReferenceSchema,
  proposalTechnicalScopeCommercialCompletionSchema,
} from "./proposal-technical-scope-types";
const scope = () =>
  proposalServiceScopeSchema.parse({
    version: 2,
    general: { objective: "Desenvolver aplicação" },
    services: [
      {
        id: "50000000-0000-4000-8000-000000000003",
        origin: "manual",
        service_catalog_id: null,
        name: "Desenvolvimento",
        serviceType: "fabrica_software",
        modality: "fixed_price",
        answers: { features: "Login", acceptance: "Testes de acesso" },
        freeNotes: "",
        modalityNotes: "",
      },
    ],
    archivedServices: [],
  });
it("compares technical fields without interpreting semantic edits as safe wording", () => {
  const a = scope(),
    b = scope();
  b.services[0].answers.features = "Login com biometria";
  expect(changedTechnicalScopeFields(a, b)).toEqual(["Detalhamento técnico dos serviços"]);
  b.general.timeline = "20 dias úteis";
  expect(changedTechnicalScopeFields(a, b)).toEqual([
    "Escopo técnico geral",
    "Detalhamento técnico dos serviços",
  ]);
});
it("keeps display labels and archived historical services out of the active review comparison", () => {
  const a = scope(),
    b = scope();
  b.services[0].name = "Novo rótulo comercial";
  b.archivedServices = [{ ...a.services[0], id: "50000000-0000-4000-8000-000000000004" }];
  expect(changedTechnicalScopeFields(a, b)).toEqual([]);
  expect(JSON.stringify(technicalScopeProjection(b))).not.toContain("Novo rótulo");
});
it("compares answer keys independently of serialization order without mutating either draft", () => {
  const a = scope(),
    b = scope();
  b.services[0].answers = { acceptance: "Testes de acesso", features: "Login" };
  const before = JSON.stringify(b);
  expect(changedTechnicalScopeFields(a, b)).toEqual([]);
  expect(JSON.stringify(b)).toBe(before);
});
it("treats service identity, family and modality changes as material", () => {
  for (const field of ["id", "serviceType", "modality"]) {
    const a = scope(),
      b = scope();
    if (field === "id") b.services[0].id = "50000000-0000-4000-8000-000000000009";
    if (field === "serviceType") b.services[0].serviceType = "consultoria";
    if (field === "modality") b.services[0].modality = "hourly";
    expect(changedTechnicalScopeFields(a, b)).toEqual(["Detalhamento técnico dos serviços"]);
  }
});
it("accepts only response identities and an explicit meaningful commercial reason, never asserted authorship", () => {
  expect(
    proposalTechnicalScopeReferenceSchema.safeParse({
      requestId: "50000000-0000-4000-8000-000000000003",
      responseVersion: 2,
      authorKind: "technical",
    }).success,
  ).toBe(false);
  for (const reason of [null, 42, " ", "curto"])
    expect(proposalTechnicalScopeCommercialCompletionSchema.safeParse({ reason }).success).toBe(
      false,
    );
  expect(
    proposalTechnicalScopeCommercialCompletionSchema.safeParse({
      reason: "Comercial conferiu e concluiu o escopo.",
    }).success,
  ).toBe(true);
});
