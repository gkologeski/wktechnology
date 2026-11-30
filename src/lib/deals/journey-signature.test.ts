import { expect, it } from "vitest";
import { journeySignatureReason } from "./journey-signature";

it("signed amendment advances the commercial journey without releasing the hiring gate", () => {
  const context = {
    reason: "Use o contrato principal de prestação ao cliente.",
    journey_reason: null,
  };
  expect(journeySignatureReason(context)).toBeNull();
  expect(context.reason).toBe("Use o contrato principal de prestação ao cliente.");
});
it("unsigned amendment remains pending in the commercial journey", () => {
  expect(journeySignatureReason({ reason: null, journey_reason: "Assinatura incompleta" })).toBe(
    "Assinatura incompleta",
  );
});
it("older signature contexts preserve their original validation", () => {
  expect(journeySignatureReason({ reason: "Evidência revogada" })).toBe("Evidência revogada");
  expect(journeySignatureReason({ reason: null })).toBeNull();
});
