import { expect, it } from "vitest";
import {
  serviceContractAssociationSchema,
  serviceAssociationSearchSchema,
} from "./contract-association";
import {
  financialContractReconciliationSchema,
  financialReconciliationSearchSchema,
} from "@/lib/finance/contract-reconciliation";

const serviceId = "11111111-1111-4111-8111-111111111111";
const contractId = "22222222-2222-4222-8222-222222222222";
const requestId = "33333333-3333-4333-8333-333333333333";
const reason = "Associação posterior conferida na documentação.";

it("não aceita alterar execução, identidade ou economia junto da associação", () => {
  const command = { serviceId, contractId, requestId, reason };
  expect(serviceContractAssociationSchema.parse(command)).toEqual(command);
  for (const field of [
    "status",
    "amount",
    "unit_price",
    "role",
    "workspace_id",
    "signed_at",
    "starts_at",
    "auto_billing",
  ]) {
    expect(
      serviceContractAssociationSchema.safeParse({ ...command, [field]: "injetado" }).success,
    ).toBe(false);
  }
});

it("concilia referências sem aceitar um título novo, baixa ou condições financeiras", () => {
  const command = { entryId: serviceId, contractId, requestId, reason };
  expect(financialContractReconciliationSchema.parse(command)).toEqual(command);
  expect(
    financialContractReconciliationSchema.parse({ ...command, serviceId: null }).serviceId,
  ).toBeNull();
  for (const field of [
    "amount",
    "due_date",
    "paid_amount",
    "payments",
    "direction",
    "origin_type",
    "counterparty_company_id",
    "metadata",
  ]) {
    expect(
      financialContractReconciliationSchema.safeParse({ ...command, [field]: "injetado" }).success,
    ).toBe(false);
  }
});

it("exige motivo e identidade estável da confirmação nos dois caminhos", () => {
  for (const [schema, command] of [
    [serviceContractAssociationSchema, { serviceId, contractId, requestId, reason }],
    [financialContractReconciliationSchema, { entryId: serviceId, contractId, requestId, reason }],
  ] as const) {
    expect(schema.safeParse({ ...command, reason: "curto" }).success).toBe(false);
    expect(schema.safeParse({ ...command, reason: "a".repeat(2001) }).success).toBe(false);
    expect(schema.safeParse({ ...command, requestId: undefined }).success).toBe(false);
    expect(schema.safeParse({ ...command, contractId: "nome digitado" }).success).toBe(false);
  }
});

it("mantém buscas limitadas sem aceitar contexto de workspace fornecido pelo navegador", () => {
  expect(serviceAssociationSearchSchema.parse({ serviceId, search: "  C-123  " }).search).toBe(
    "C-123",
  );
  expect(financialReconciliationSearchSchema.parse({ entryId: serviceId, search: "" }).search).toBe(
    "",
  );
  expect(
    serviceAssociationSearchSchema.safeParse({ serviceId, search: "x".repeat(161) }).success,
  ).toBe(false);
  expect(
    financialReconciliationSearchSchema.safeParse({
      entryId: serviceId,
      search: "C-123",
      workspaceId: serviceId,
    }).success,
  ).toBe(false);
});
