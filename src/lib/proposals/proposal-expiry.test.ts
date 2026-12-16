import { describe, expect, it } from "vitest";
import { formatProposalExpiry, isProposalExpired, proposalExpiryDay } from "./proposal-expiry";

describe("validade civil da proposta", () => {
  it("não considera vencida uma proposta com validade no próprio dia", () => {
    expect(isProposalExpired("2026-12-16", new Date("2026-12-16T19:02:56.000Z"))).toBe(false);
  });

  it("inclui o dia escolhido até 23:59 em São Paulo", () => {
    expect(
      isProposalExpired("2026-12-16T00:00:00.000Z", new Date("2026-12-17T02:59:59.000Z")),
    ).toBe(false);
  });

  it("expira no início do dia seguinte em São Paulo", () => {
    expect(
      isProposalExpired("2026-12-16T00:00:00.000Z", new Date("2026-12-17T03:00:00.000Z")),
    ).toBe(true);
  });

  it("mantém ontem vencido e amanhã válido", () => {
    const now = new Date("2026-12-16T19:02:56.000Z");
    expect(isProposalExpired("2026-12-15", now)).toBe(true);
    expect(isProposalExpired("2026-12-17", now)).toBe(false);
  });

  it("preserva o comportamento para validade vazia ou inválida", () => {
    const now = new Date("2026-12-16T19:02:56.000Z");
    expect(isProposalExpired(null, now)).toBe(false);
    expect(isProposalExpired("data inválida", now)).toBe(false);
    expect(proposalExpiryDay("data inválida")).toBeNull();
  });

  it("exibe o dia escolhido, sem horário nem mudança de dia pelo fuso", () => {
    expect(formatProposalExpiry("2026-12-16T00:00:00.000Z")).toBe("16/12/2026");
    expect(formatProposalExpiry(null)).toBe("");
  });
});
