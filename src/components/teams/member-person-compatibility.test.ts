import { expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  MemberInviteIdentityBoundary,
  MemberLegacyAccountsBoundary,
} from "./member-person-compatibility";

function identityFields() {
  return createElement(
    "label",
    null,
    "Pessoa no TechPeople",
    createElement("input", {
      defaultValue: "Pessoa protegida",
    }),
  );
}

it("preserves the legacy invite without exposing HR identities or guessing the workspace policy", () => {
  const html = renderToStaticMarkup(
    createElement(MemberInviteIdentityBoundary, {
      allowed: false,
      legacyAllowed: true,
      isError: false,
      ready: false,
      children: identityFields(),
    }),
  );
  expect(html).toContain("Regras de identidade serão verificadas antes do envio");
  expect(html).not.toContain("Pessoa protegida");
  expect(html).not.toContain("<input");
  expect(html).not.toMatch(/opcional neste workspace|regra desativada/);
});

it.each([
  { allowed: false, isError: false, ready: false },
  { allowed: true, isError: true, ready: true },
  { allowed: true, isError: false, ready: false },
])(
  "does not render identities when permission or a fresh policy read is unresolved: %j",
  (state) => {
    const html = renderToStaticMarkup(
      createElement(MemberInviteIdentityBoundary, {
        ...state,
        legacyAllowed: false,
        children: identityFields(),
      }),
    );
    expect(html).not.toContain("Pessoa protegida");
    expect(html).not.toContain("<input");
    expect(html).not.toContain("Regras de identidade serão verificadas antes do envio");
  },
);

it("offers the explicit Person selection only after the authorized policy read", () => {
  const html = renderToStaticMarkup(
    createElement(MemberInviteIdentityBoundary, {
      allowed: true,
      legacyAllowed: false,
      isError: false,
      ready: true,
      children: identityFields(),
    }),
  );
  expect(html).toContain("Pessoa protegida");
  expect(html).toContain("<input");
});

it("a required policy removes legacy direct association and guides the administrator to the governed invite", () => {
  const html = renderToStaticMarkup(
    createElement(MemberLegacyAccountsBoundary, {
      policyRequired: true,
      children: createElement("button", null, "Vincular conta sem Pessoa"),
    }),
  );
  expect(html).not.toContain("Vincular conta sem Pessoa");
  expect(html).toContain("Convidar usuário");
  expect(html).toContain("confira a Pessoa");
  expect(html).toContain("exceção justificada");
});

it.each([false, undefined])(
  "keeps the existing association flow when the UI cannot assert a required policy: %s",
  (required) => {
    const html = renderToStaticMarkup(
      createElement(MemberLegacyAccountsBoundary, {
        policyRequired: required,
        children: createElement("button", null, "Consultar contas sem workspace"),
      }),
    );
    expect(html).toContain("Consultar contas sem workspace");
    expect(html).not.toMatch(/regra desativada|Pessoa opcional/);
  },
);
