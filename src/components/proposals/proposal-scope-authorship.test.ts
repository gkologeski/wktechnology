// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ProposalScopeAuthorship } from "./proposal-scope-authorship";
import type { ProposalTechnicalScopeReview } from "@/lib/proposals/proposal-technical-scope-types";

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
const review = (state: ProposalTechnicalScopeReview["state"]): ProposalTechnicalScopeReview => ({
  state,
  actorName: "Editor comercial",
  authorKind: "technical",
  sourceActorName: "Autor técnico",
  requestId: "10000000-0000-4000-8000-000000000001",
  responseVersion: 3,
  reviewedScope: null,
  updatedAt: "2026-11-29T12:00:00Z",
  changedFields: [],
});
const defaults = {
  changedFields: [],
  requiresReview: false,
  canCompleteCommercial: false,
  completionReason: null,
  disabled: false,
};

it("distinguishes the original technical contributor from the actual commercial editor", async () => {
  await act(async () =>
    root.render(
      createElement(ProposalScopeAuthorship, {
        ...defaults,
        review: review("technical"),
      }),
    ),
  );
  expect(host.querySelector("h3")?.textContent).toBe("Contribuição da Área Técnica");
  expect(host.textContent).toContain("Autor técnico");
  expect(host.textContent).toContain("Última alteração por Editor comercial");
  expect(host.textContent).not.toContain("validado");
});

it("does not claim a selected response is already recorded or validated", async () => {
  await act(async () =>
    root.render(
      createElement(ProposalScopeAuthorship, {
        ...defaults,
        selectedReference: {
          requestId: "10000000-0000-4000-8000-000000000001",
          responseVersion: 3,
        },
      }),
    ),
  );
  expect(host.querySelector("h3")?.textContent).toBe("Resposta selecionada para o rascunho");
  expect(host.textContent).toContain("conferidos pelo servidor ao salvar");
  expect(host.textContent).not.toContain("Autor técnico");
});

it("does not invent commercial authorship for a legacy document without a recorded contribution", async () => {
  await act(async () =>
    root.render(
      createElement(ProposalScopeAuthorship, {
        ...defaults,
        review: null,
      }),
    ),
  );
  expect(host.querySelector("h3")?.textContent).toBe("Autoria ainda não registrada");
  expect(host.textContent).not.toContain("Escopo do Comercial");
  expect(host.textContent).not.toContain("Última alteração por");
  expect(host.textContent).toContain(
    "não é atribuída autoria aos documentos anteriores automaticamente",
  );
});

it("records commercial completion intent only after the deliberate action and a typed reason", async () => {
  const changed = vi.fn();
  function Harness() {
    const [reason, setReason] = useState<string | null>(null);
    return createElement(ProposalScopeAuthorship, {
      ...defaults,
      review: review("requires_review"),
      requiresReview: true,
      canCompleteCommercial: true,
      completionReason: reason,
      onCompletionChange: (next: string | null) => {
        changed(next);
        setReason(next);
      },
    });
  }
  await act(async () => root.render(createElement(Harness)));
  expect(changed).not.toHaveBeenCalled();
  await act(async () => host.querySelector("button")!.click());
  expect(changed).toHaveBeenLastCalledWith("");
  const reason = host.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
      reason,
      "Informações confirmadas pelo Comercial.",
    );
    reason.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(changed).toHaveBeenLastCalledWith("Informações confirmadas pelo Comercial.");
  expect(host.textContent).toContain("não valida as alterações atuais");
  const cancel = Array.from(host.querySelectorAll("button")).find(
    (button) => button.textContent === "Manter a revisão técnica pendente",
  )!;
  await act(async () => cancel.click());
  expect(changed).toHaveBeenLastCalledWith(null);
  expect(host.querySelector("textarea")).toBeNull();
});

it("does not execute completion in read-only mode or expose the action without permission", async () => {
  const changed = vi.fn();
  const props = {
    ...defaults,
    review: review("requires_review"),
    requiresReview: true,
    onCompletionChange: changed,
  };
  await act(async () =>
    root.render(
      createElement(ProposalScopeAuthorship, {
        ...props,
        canCompleteCommercial: true,
        disabled: true,
      }),
    ),
  );
  expect(host.querySelector("button")?.disabled).toBe(true);
  await act(async () => host.querySelector("button")!.click());
  expect(changed).not.toHaveBeenCalled();
  await act(async () =>
    root.render(createElement(ProposalScopeAuthorship, { ...props, canCompleteCommercial: false })),
  );
  expect(host.querySelector("button")).toBeNull();
  expect(changed).not.toHaveBeenCalled();
});
